import type { Response } from 'express'
import { Prisma, type NotificationType, type SocialPost } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { parse } from '../lib/pm/http'
import { recordActivity } from '../lib/audit'
import { pmNotify, fmtDue, trunc } from '../lib/pm/pmNotify'
import { BLOCKED_EXT, MAX_FILE_BYTES, cleanName, extOf, removeStored } from '../lib/pm/files'
import { sendStored, storeBytes } from './pmFilesController'
import { loadSocial, loadSocialByPost, managerIds, needWork, socialMe, type SocialCtx } from '../lib/social/access'
import { APPROVED_FIELDS, FORMATS, STEPS, STAGE_LABEL, isStage, stageAfter, type Stage, type Step } from '../lib/social/flow'
import { NETWORKS, isSocialAccount, powersOf } from '../lib/social/out'
import { listPosts, postDetail } from '../lib/social/read'
import { isOn } from '../lib/flags'
import { canAuto, checkTarget, defaultKind, optionsSchema, readOptions, stops } from '../lib/social/rules'
import { rulePost, ruleTarget, sendPostNow, settle, midSend, mayBeOut, varsOf } from '../lib/social/publish'
import { imageSize, mediaType, storedPath } from '../lib/social/media'
import { frameOf, sendLight, warmLight } from '../lib/videoLight'

/**
 * /api/social: the posts of a social project. A post is written, handed to a designer, sent to a
 * chosen person for approval, scheduled and published; every step is one call to `step`, checked
 * against lib/social/flow.ts, and leaves an event the history and the work numbers are read from.
 */

const MAX_ASSETS = 20
const text = (max: number) => z.string().max(max)
const optional = (max: number) => text(max).nullish().transform((v) => (v && v.trim() ? v : null))
const webAddress = z.string().trim().max(1000).nullish().transform((v) => (v ? v : null))
  .refine((v) => !v || /^https?:\/\/\S+$/i.test(v), 'A link starts with http:// or https://')
const moment = z.string().datetime({ offset: true, message: 'That is not a date and time' }).nullish().transform((v) => (v ? new Date(v) : null))
const count = z.number().int().min(0).max(2_000_000_000).nullish()

const linkOf = (ctx: SocialCtx, postId: string) => `/app/social/p/${encodeURIComponent(ctx.brand.slug)}?post=${encodeURIComponent(postId)}`

type Tx = Prisma.TransactionClient

function eventRow(ctx: SocialCtx, post: { id: string; title: string }, type: string, extra: { subjectId?: string | null; note?: string | null; data?: Prisma.InputJsonValue } = {}): Prisma.SocialPostEventUncheckedCreateInput {
  return { brandId: ctx.brand.id, postId: post.id, postTitle: post.title, type, actorId: ctx.me.id, subjectId: extra.subjectId ?? null, note: extra.note ?? null, ...(extra.data !== undefined ? { data: extra.data } : {}) }
}

async function tell(ctx: SocialCtx, post: { id: string; title: string }, to: (string | null | undefined)[], type: NotificationType, title: string, body: string, email?: { subject: string; cta: string }): Promise<void> {
  await pmNotify({
    userIds: to, actorId: ctx.me.id, type, title, body, link: linkOf(ctx, post.id),
    ...(email ? { email: { pref: 'emailAssigned' as const, subject: email.subject, heading: title, lines: [body, `Project: ${ctx.brand.name}`], cta: email.cta } } : {}),
  })
}

async function actorName(ctx: SocialCtx): Promise<string> {
  return (await prisma.user.findUnique({ where: { id: ctx.me.id }, select: { name: true } }))?.name ?? 'Someone'
}

/** The people a post of this project can be handed or sent to: its team, and the people who run everything. */
async function pickable(ctx: SocialCtx): Promise<{ workers: Set<string>; approvers: Set<string> }> {
  const [members, leads] = await Promise.all([
    prisma.socialMember.findMany({ where: { brandId: ctx.brand.id, user: { isActive: true } }, select: { userId: true, role: true } }),
    prisma.user.findMany({ where: { isActive: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'TEAM_LEAD', departmentId: ctx.brand.departmentId }] }, select: { id: true } }),
  ])
  const leadIds = leads.map((l) => l.id)
  return {
    workers: new Set([...members.filter((m) => m.role !== 'VIEWER').map((m) => m.userId), ...leadIds]),
    approvers: new Set([...members.map((m) => m.userId), ...leadIds]),
  }
}

// ---------- Reading ----------

/** GET /api/social/posts?project=&from=&to=&stage=&mine=1&all=1&archived=1 */
export async function list(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const q = req.query
  const day = /^\d{4}-\d{2}-\d{2}$/
  const start = typeof q.from === 'string' && day.test(q.from) ? new Date(`${q.from}T00:00:00Z`) : undefined
  const end = typeof q.to === 'string' && day.test(q.to) ? new Date(Date.parse(`${q.to}T00:00:00Z`) + 86400000) : undefined
  const posts = await listPosts(me, {
    slug: typeof q.project === 'string' && q.project ? q.project : null,
    // A day either side, so a post late in the evening of the company's time zone is not missed; the screen puts it on its day.
    start: start && end ? new Date(start.getTime() - 86400000) : undefined,
    end: start && end ? new Date(end.getTime() + 86400000) : undefined,
    stage: typeof q.stage === 'string' && isStage(q.stage) ? q.stage : null,
    mine: q.mine === '1',
    all: q.all === '1',
    archived: q.archived === '1',
  })
  res.json({ posts })
}

/** GET /api/social/posts/:id */
export async function get(req: AuthedRequest, res: Response): Promise<void> {
  res.json({ post: await postDetail(await socialMe(req), req.params.id) })
}

// ---------- Writing ----------

const fields = {
  title: text(140).transform((v) => v.trim()).refine((v) => v.length > 0, 'Give the post a title'),
  format: z.enum(FORMATS),
  caption: optional(40000),
  hashtags: optional(2000),
  firstComment: optional(8000),
  link: webAddress,
  pillarId: z.string().nullish().transform((v) => v || null),
  brief: optional(8000),
  briefSize: optional(120),
  briefLink: webAddress,
  designDueAt: moment,
  ownerId: z.string().nullish().transform((v) => v || null),
  scheduledAt: moment,
  /** The accounts the post goes to. */
  accountIds: z.array(z.string().min(1)).max(40),
  /** A caption of its own for an account (empty: the post's caption). */
  captions: z.record(z.string(), optional(40000)),
  /** What an account gets of its own: the kind of post, a title, privacy, tags... (lib/social/rules.ts). */
  options: z.record(z.string(), optionsSchema),
  /** Per account: Metriq posts it itself at the time (true), or a person does (false). */
  autos: z.record(z.string(), z.boolean()),
  position: z.number().finite(),
}
const createSchema = z.object({ ...fields, format: fields.format.default('IMAGE'), accountIds: fields.accountIds.default([]), captions: fields.captions.default({}), options: fields.options.default({}), autos: fields.autos.default({}) })
  .partial({ caption: true, hashtags: true, firstComment: true, link: true, pillarId: true, brief: true, briefSize: true, briefLink: true, designDueAt: true, ownerId: true, scheduledAt: true, position: true })
const updateSchema = z.object(fields).partial()

async function checkRefs(ctx: SocialCtx, d: { pillarId?: string | null; ownerId?: string | null; accountIds?: string[] }): Promise<void> {
  if (d.pillarId) {
    const ok = await prisma.socialPillar.findFirst({ where: { id: d.pillarId, brandId: ctx.brand.id }, select: { id: true } })
    if (!ok) throw new HttpError(422, 'That pillar is not in this project')
  }
  if (d.ownerId && d.ownerId !== ctx.me.id) {
    if (!(await pickable(ctx)).workers.has(d.ownerId)) throw new HttpError(422, 'The owner has to be someone who works in this project')
  }
  if (d.accountIds?.length) {
    const rows = await prisma.brandProfile.findMany({ where: { brandId: ctx.brand.id, id: { in: d.accountIds } }, select: { id: true, platform: true } })
    const ok = new Set(rows.filter((r) => isSocialAccount(r.platform)).map((r) => r.id))
    if (d.accountIds.some((id) => !ok.has(id))) throw new HttpError(422, 'One of those accounts is not in this project')
  }
}

/**
 * For each account: does Metriq post it itself? What the person chose; otherwise yes when the account is
 * connected, the kind of post is one Metriq can send, and posting from Metriq is switched on.
 */
async function autoFor(ctx: SocialCtx, format: string, accountIds: string[], asked: Record<string, boolean> = {}, options: Record<string, unknown> = {}): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>()
  if (!accountIds.length) return out
  const on = await isOn('social-publish', ctx.me.companyId)
  const rows = await prisma.brandProfile.findMany({ where: { id: { in: accountIds } }, select: { id: true, platform: true, externalId: true, connectionId: true } })
  for (const r of rows) {
    const connected = !!r.externalId && !!r.connectionId
    if (asked[r.id] === true && !on) throw new HttpError(409, 'Posting from Metriq is switched off for this company')
    if (asked[r.id] === true && !connected) throw new HttpError(422, 'Metriq can only post to a connected account: connect it in the project settings first')
    const kind = readOptions(options[r.id]).kind ?? defaultKind(r.platform, format)
    if (asked[r.id] === true && !canAuto(r.platform, kind)) throw new HttpError(422, `${NETWORKS[r.platform]?.label ?? 'This network'} does not let Metriq post this kind of post: it is posted by hand`)
    out.set(r.id, asked[r.id] ?? (on && connected && canAuto(r.platform, kind)))
  }
  return out
}

/** A scheduled post: the accounts Metriq posts wait for the time; the ones a person posts do not. */
async function queue(tx: Tx, postId: string, publish: boolean): Promise<void> {
  // Posting from Metriq is switched off for the company: nothing waits to go out by itself, whatever an account was set to.
  if (publish) await tx.socialPostTarget.updateMany({ where: { postId, auto: true, publishState: null, publishedUrl: null }, data: { publishState: 'WAITING', publishError: null, attempts: 0, step: Prisma.DbNull, claimedAt: null } })
  await tx.socialPostTarget.updateMany({ where: { postId, ...(publish ? { auto: false } : {}), publishState: { in: ['WAITING', 'FAILED'] } }, data: { publishState: null, publishError: null, step: Prisma.DbNull, claimedAt: null } })
}

/** Everything the networks would refuse, or that is worth knowing, about a post as it stands. */
async function problemsOf(postId: string) {
  const row = await prisma.socialPost.findUniqueOrThrow({
    where: { id: postId },
    include: { assets: true, targets: { include: { profile: { select: { platform: true, externalId: true, connectionId: true } } } } },
  })
  const post = rulePost(row, row.assets, await varsOf(row.brandId))
  return row.targets.flatMap((t) => checkTarget(post, ruleTarget(t)))
}

/** POST /api/social/projects/:slug/posts */
export async function create(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needWork(ctx)
  const d = parse(createSchema, req.body)
  await checkRefs(ctx, d)
  const top = await prisma.socialPost.aggregate({ where: { brandId: ctx.brand.id, stage: 'DRAFT', archivedAt: null }, _min: { position: true } })
  const accountIds = [...new Set(d.accountIds)]
  const autos = await autoFor(ctx, d.format, accountIds, d.autos, d.options)
  const post = await prisma.$transaction(async (tx) => {
    const p = await tx.socialPost.create({
      data: {
        brandId: ctx.brand.id, title: d.title, format: d.format, stage: 'DRAFT',
        caption: d.caption ?? null, hashtags: d.hashtags ?? null, firstComment: d.firstComment ?? null, link: d.link ?? null,
        pillarId: d.pillarId ?? null, brief: d.brief ?? null, briefSize: d.briefSize ?? null, briefLink: d.briefLink ?? null,
        designDueAt: d.designDueAt ?? null, scheduledAt: d.scheduledAt ?? null,
        createdById: ctx.me.id, ownerId: d.ownerId ?? ctx.me.id,
        position: d.position ?? (top._min.position ?? 1) - 1,
        targets: { create: accountIds.map((profileId) => ({ profileId, caption: d.captions[profileId] ?? null, auto: autos.get(profileId) ?? false, ...(d.options[profileId] ? { options: d.options[profileId] as Prisma.InputJsonObject } : {}) })) },
      },
    })
    await tx.socialPostEvent.create({ data: eventRow(ctx, p, 'CREATED') })
    return p
  })
  res.status(201).json({ post: await postDetail(ctx.me, post.id) })
}

export async function postCtx(req: AuthedRequest): Promise<{ ctx: SocialCtx; post: SocialPost }> {
  const me = await socialMe(req)
  const ctx = await loadSocialByPost(me, req.params.id)
  const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: req.params.id } })
  return { ctx, post }
}

/** Not while Metriq is half way through posting it: what was sent to the network cannot follow a change any more. */
export async function needQuiet(postId: string, what = 'change it once it is out'): Promise<void> {
  const rows = await prisma.socialPostTarget.findMany({ where: { postId, publishState: { in: ['SENDING', 'WAITING'] } }, select: { publishState: true, step: true } })
  if (rows.some(midSend)) throw new HttpError(409, `Metriq is posting this right now: ${what}`)
}

export function needEdit(ctx: SocialCtx, post: SocialPost): void {
  needWork(ctx)
  if (post.archivedAt) throw new HttpError(409, 'This post is archived: bring it back first')
}

const approved = (stage: string) => stage === 'APPROVED' || stage === 'SCHEDULED'

/** After a change to an approved post: it is marked, and whoever approved it is told (once, until it is approved again). */
export async function flagChanged(tx: Tx, ctx: SocialCtx, post: SocialPost, what: string): Promise<boolean> {
  if (!approved(post.stage) || post.changedAfterApproval) return false
  await tx.socialPost.update({ where: { id: post.id }, data: { changedAfterApproval: true } })
  await tx.socialPostEvent.create({ data: eventRow(ctx, post, 'EDITED', { subjectId: post.approvedById, note: what }) })
  return true
}

export async function tellChanged(ctx: SocialCtx, post: SocialPost, what: string): Promise<void> {
  const name = await actorName(ctx)
  await tell(ctx, post, [post.approvedById], 'SOCIAL_POST_UPDATE', 'Changed after you approved it', `${name} changed ${what} of "${trunc(post.title, 60)}" after it was approved.`)
}

/** PATCH /api/social/posts/:id */
export async function update(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needEdit(ctx, post)
  const d = parse(updateSchema, req.body)
  await checkRefs(ctx, d)
  if (post.stage === 'SCHEDULED' && d.scheduledAt === null) throw new HttpError(422, 'A scheduled post needs its time')
  const data: Prisma.SocialPostUncheckedUpdateInput = {}
  const changed: string[] = []
  for (const k of ['title', 'format', 'caption', 'hashtags', 'firstComment', 'link', 'pillarId', 'brief', 'briefSize', 'briefLink', 'ownerId', 'position'] as const) {
    if (d[k] !== undefined && d[k] !== post[k]) { (data as Record<string, unknown>)[k] = d[k]; changed.push(k) }
  }
  for (const k of ['designDueAt', 'scheduledAt'] as const) {
    if (d[k] !== undefined && (d[k]?.getTime() ?? null) !== (post[k]?.getTime() ?? null)) { data[k] = d[k]; changed.push(k) }
  }
  const have = await prisma.socialPostTarget.findMany({ where: { postId: post.id }, select: { id: true, profileId: true, caption: true, options: true, auto: true, publishState: true, step: true, profile: { select: { platform: true } } } })
  const want = d.accountIds ? [...new Set(d.accountIds)] : null
  const add = want ? want.filter((id) => !have.some((h) => h.profileId === id)) : []
  const drop = want ? have.filter((h) => !want.includes(h.profileId)) : []
  const recaption = have.filter((h) => !drop.includes(h) && d.captions && h.profileId in d.captions && (d.captions[h.profileId] ?? null) !== h.caption)
  const kept = have.filter((h) => !drop.includes(h))
  const reoption = kept.filter((h) => d.options && h.profileId in d.options && JSON.stringify(d.options[h.profileId]) !== JSON.stringify(readOptions(h.options)))
  const format = d.format ?? post.format
  // Who posts each account: asked for now, or decided for an account that is new on the post.
  const asked = Object.fromEntries(Object.entries(d.autos ?? {}).filter(([id]) => add.includes(id) || kept.some((h) => h.profileId === id)))
  // The kind an account ends up with: the one it has, unless this change gives it another.
  const optionsAfter = { ...Object.fromEntries(kept.map((h) => [h.profileId, h.options as unknown])), ...(d.options ?? {}) }
  const autos = await autoFor(ctx, format, [...add, ...Object.keys(asked).filter((id) => !add.includes(id))], asked, optionsAfter)
  const reauto = kept.filter((h) => h.profileId in asked && asked[h.profileId] !== h.auto)
  // An account Metriq was to post that now gets a kind of post it cannot send (a story on Facebook): a person posts it.
  const byHand = kept.filter((h) => h.auto && h.publishState !== 'SENDING' && h.publishState !== 'SENT' && asked[h.profileId] !== true && !canAuto(h.profile.platform, readOptions(d.options && h.profileId in d.options ? d.options[h.profileId] : h.options).kind ?? defaultKind(h.profile.platform, format)))
  const publishOn = await isOn('social-publish', ctx.me.companyId)
  if (reauto.some((h) => h.publishState === 'SENDING' || h.publishState === 'SENT')) throw new HttpError(409, 'That account is being posted or is already out')
  const words = changed.some((k) => (APPROVED_FIELDS as readonly string[]).includes(k)) || recaption.length > 0
  // Half way through being posted (a video the network is still working on): what was sent cannot follow a change any more.
  if (have.some(midSend) && (changed.some((k) => k !== 'position') || add.length || drop.length || recaption.length || reoption.length || reauto.length)) throw new HttpError(409, 'Metriq is posting this right now: change it once it is out')
  const what = words ? 'the words' : add.length || drop.length ? 'the accounts' : reoption.length ? 'what an account gets' : null

  let flagged = false
  await prisma.$transaction(async (tx) => {
    if (Object.keys(data).length) await tx.socialPost.update({ where: { id: post.id }, data })
    if (drop.length) await tx.socialPostTarget.deleteMany({ where: { id: { in: drop.map((h) => h.id) } } })
    for (const profileId of add) await tx.socialPostTarget.create({ data: { postId: post.id, profileId, caption: d.captions?.[profileId] ?? null, auto: autos.get(profileId) ?? false, ...(d.options?.[profileId] ? { options: d.options[profileId] as Prisma.InputJsonObject } : {}) } })
    for (const h of recaption) await tx.socialPostTarget.update({ where: { id: h.id }, data: { caption: d.captions![h.profileId] ?? null } })
    for (const h of reoption) await tx.socialPostTarget.update({ where: { id: h.id }, data: { options: d.options![h.profileId] as Prisma.InputJsonObject } })
    for (const h of reauto) await tx.socialPostTarget.update({ where: { id: h.id }, data: { auto: asked[h.profileId] } })
    for (const h of byHand) await tx.socialPostTarget.update({ where: { id: h.id }, data: { auto: false } })
    if (post.stage === 'SCHEDULED') await queue(tx, post.id, publishOn)
    if (what) flagged = await flagChanged(tx, ctx, post, what)
  })
  if (flagged && what) await tellChanged(ctx, post, what)
  res.json({ post: await postDetail(ctx.me, post.id) })
}

// ---------- Steps ----------

const stepSchema = z.object({
  step: z.enum(STEPS),
  designerId: z.string().nullish(),
  designDueAt: moment,
  brief: optional(8000).optional(),
  briefSize: optional(120).optional(),
  briefLink: webAddress.optional(),
  reviewerId: z.string().nullish(),
  note: optional(2000),
  /** CHANGES: the creative has to be made again (a new round opens for the designer). */
  redo: z.boolean().optional(),
  scheduledAt: moment,
  /** SCHEDULE: it goes out now, by the server's clock (the clock of someone's PC may be minutes off). */
  now: z.boolean().optional(),
  publishedAt: moment,
  /** PUBLISH: where each account's post is. */
  links: z.array(z.object({ accountId: z.string().min(1), url: webAddress })).max(40).optional(),
})

/** POST /api/social/posts/:id/step */
export async function step(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  const d = parse(stepSchema, req.body)
  const stage = (isStage(post.stage) ? post.stage : 'DRAFT') as Stage
  const allowed = powersOf({ id: ctx.me.id, role: ctx.role }, post, ctx.brand.isActive).steps
  if (!allowed.includes(d.step)) {
    if (!ctx.brand.isActive) throw new HttpError(409, 'This project is archived')
    if (post.archivedAt) throw new HttpError(409, 'This post is archived')
    throw new HttpError(403, `You cannot do that with a post that is ${STAGE_LABEL[stage].toLowerCase()}`)
  }
  const next = stageAfter(d.step, { stage })
  const data: Prisma.SocialPostUncheckedUpdateInput = { stage: next }
  // A post that changes stage goes to the top of its new column on the board, for everyone.
  if (next !== stage) {
    const top = await prisma.socialPost.aggregate({ where: { brandId: ctx.brand.id, stage: next, archivedAt: null, id: { not: post.id } }, _min: { position: true } })
    data.position = (top._min.position ?? 1) - 1
  }
  const events: Prisma.SocialPostEventUncheckedCreateInput[] = []
  const now = new Date()
  const sender = post.sentById ?? post.ownerId ?? post.createdById
  const name = await actorName(ctx)
  const title = trunc(post.title, 60)
  let after: () => Promise<void> = async () => undefined

  switch (d.step as Step) {
    case 'BRIEF': {
      const designerId = d.designerId || post.designerId
      if (!designerId) throw new HttpError(422, 'Pick the designer')
      if (!(await pickable(ctx)).workers.has(designerId)) throw new HttpError(422, 'The designer has to be someone who works in this project: add them in Settings first')
      Object.assign(data, {
        designerId, designDueAt: d.designDueAt ?? null, designReadyAt: null, round: Math.max(post.round, 1),
        ...(d.brief !== undefined ? { brief: d.brief } : {}), ...(d.briefSize !== undefined ? { briefSize: d.briefSize } : {}), ...(d.briefLink !== undefined ? { briefLink: d.briefLink } : {}),
      })
      events.push(eventRow(ctx, post, 'BRIEFED', { subjectId: designerId, note: d.note, data: { dueAt: d.designDueAt ? d.designDueAt.toISOString() : null } }))
      after = () => tell(ctx, post, [designerId], 'SOCIAL_POST_ASSIGNED', 'A post to design', `${name} asked you to design "${title}"${d.designDueAt ? `, due ${fmtDue(d.designDueAt)}` : ''}.`, { subject: `A post to design: ${title}`, cta: 'Open the post' })
      break
    }
    case 'READY': {
      const round = Math.max(post.round, 1)
      const made = await prisma.socialAsset.count({ where: { postId: post.id, round } })
      if (!made) throw new HttpError(422, post.round > 1 ? 'Add the new creative first (a file or a link)' : 'Add the creative first (a file or a link)')
      Object.assign(data, { designReadyAt: now, round })
      events.push(eventRow(ctx, post, 'DELIVERED', { note: d.note }))
      after = () => tell(ctx, post, [post.ownerId, post.createdById], 'SOCIAL_POST_UPDATE', 'The design is ready', `${name} finished the design of "${title}".`)
      break
    }
    case 'SUBMIT': {
      const reviewerId = d.reviewerId || null
      if (reviewerId) {
        if (reviewerId === ctx.me.id) throw new HttpError(422, 'Send it to someone else: nobody approves their own post')
        if (!(await pickable(ctx)).approvers.has(reviewerId)) throw new HttpError(422, 'That person cannot open this project: add them in Settings first')
      }
      Object.assign(data, { reviewerId, sentAt: now, sentById: ctx.me.id, changesNote: null })
      events.push(eventRow(ctx, post, 'SUBMITTED', { subjectId: reviewerId, note: d.note }))
      after = async () => {
        const to = reviewerId ? [reviewerId] : await managerIds(ctx.brand.id, ctx.brand.departmentId)
        await tell(ctx, post, to, 'SOCIAL_REVIEW_REQUESTED', 'A post waits for your approval', `${name} sent "${title}" for approval${d.note ? `: ${trunc(d.note, 1500)}` : '.'}`, { subject: `For your approval: ${title}`, cta: 'Review the post' })
      }
      break
    }
    case 'APPROVE': {
      Object.assign(data, { approvedById: ctx.me.id, approvedAt: now, reviewerId: null, changedAfterApproval: false, changesNote: null })
      events.push(eventRow(ctx, post, 'APPROVED', { subjectId: sender === ctx.me.id ? null : sender, note: d.note, data: { direct: stage !== 'REVIEW' || sender === ctx.me.id, ...(approved(stage) ? { again: true } : {}) } }))
      after = () => tell(ctx, post, [sender, post.ownerId, post.designerId], 'SOCIAL_REVIEWED', 'Post approved', `${name} approved "${title}"${d.note ? `: ${trunc(d.note, 1500)}` : '.'}`)
      break
    }
    case 'CHANGES': {
      if (!d.note) throw new HttpError(422, 'Say what has to change')
      const redo = !!d.redo && !!post.designerId
      const made = redo ? await prisma.socialAsset.count({ where: { postId: post.id, round: Math.max(post.round, 1) } }) : 0
      Object.assign(data, { changesNote: d.note, reviewerId: null, ...(redo ? { designReadyAt: null, round: Math.max(post.round, 1) + (made ? 1 : 0) } : {}) })
      events.push(eventRow(ctx, post, 'CHANGES', { subjectId: sender === ctx.me.id ? null : sender, note: d.note }))
      if (redo) events.push(eventRow(ctx, post, 'BRIEFED', { subjectId: post.designerId, note: d.note, data: { dueAt: null, redo: true } }))
      after = () => tell(ctx, post, [sender, post.ownerId, redo ? post.designerId : null], 'SOCIAL_REVIEWED', 'Changes needed', `${name} asked for changes to "${title}": ${trunc(d.note!, 1500)}`)
      break
    }
    case 'SCHEDULE': {
      await needQuiet(post.id, 'move its time once it is out')
      if (d.now) d.scheduledAt = now
      if (!d.scheduledAt) throw new HttpError(422, 'Pick the day and time it goes out')
      if (d.scheduledAt.getTime() < now.getTime() - 60000) throw new HttpError(422, 'That time has passed: mark the post published instead')
      if (await isOn('social-publish', ctx.me.companyId)) {
        const refused = stops(await problemsOf(post.id))
        if (refused.length) throw new HttpError(422, `Not scheduled. ${refused.slice(0, 3).map((p) => p.message).join(' · ')}${refused.length > 3 ? ` · and ${refused.length - 3} more` : ''}`)
      }
      Object.assign(data, { scheduledAt: d.scheduledAt })
      events.push(eventRow(ctx, post, 'SCHEDULED', { note: d.note, data: { at: d.scheduledAt.toISOString() } }))
      break
    }
    case 'PUBLISH': {
      const at = d.publishedAt ?? now
      if (at.getTime() > now.getTime() + 5 * 60000) throw new HttpError(422, 'That time has not come yet: schedule the post instead')
      Object.assign(data, { publishedAt: at, scheduledAt: post.scheduledAt ?? at })
      events.push(eventRow(ctx, post, 'PUBLISHED', { note: d.note }))
      after = () => tell(ctx, post, [post.ownerId, post.approvedById], 'SOCIAL_POST_UPDATE', 'Post published', `${name} marked "${title}" as published.`)
      break
    }
    case 'REOPEN': {
      await needQuiet(post.id, 'take it back once it is out')
      Object.assign(data, { reviewerId: null, approvedById: null, approvedAt: null, changedAfterApproval: false, publishedAt: null })
      events.push(eventRow(ctx, post, 'MOVED', { note: `Back to draft from ${STAGE_LABEL[stage].toLowerCase()}${d.note ? `: ${d.note}` : ''}` }))
      break
    }
  }

  await prisma.$transaction(async (tx) => {
    // Only if nobody moved it meanwhile (two people answering the same request at once).
    const done = await tx.socialPost.updateMany({ where: { id: post.id, stage: post.stage, archivedAt: null }, data })
    if (!done.count) throw new HttpError(409, 'Someone else just moved this post: look at it again')
    for (const e of events) await tx.socialPostEvent.create({ data: e })
    if (d.step === 'PUBLISH' && d.links?.length) {
      for (const l of d.links) await tx.socialPostTarget.updateMany({ where: { postId: post.id, profileId: l.accountId }, data: { publishedUrl: l.url } })
    }
    // Scheduled: the accounts Metriq posts wait for the time (one that failed before is tried again at the new time).
    if (d.step === 'SCHEDULE') {
      // Not the ones that may be out all the same: those wait for a person who has looked at the account ("Send again", or its link).
      const failed = await tx.socialPostTarget.findMany({ where: { postId: post.id, auto: true, publishState: 'FAILED' }, select: { id: true, publishState: true, step: true } })
      await tx.socialPostTarget.updateMany({ where: { id: { in: failed.filter((f) => !mayBeOut(f)).map((f) => f.id) }, publishState: 'FAILED' }, data: { publishState: null } })
      await tx.socialPostTarget.updateMany({ where: { postId: post.id }, data: { remindedAt: null } })
      await queue(tx, post.id, await isOn('social-publish', ctx.me.companyId))
    }
    // Marked published by a person, or taken back to draft: nothing is left waiting to go out by itself.
    if (d.step === 'PUBLISH' || d.step === 'REOPEN') {
      await tx.socialPostTarget.updateMany({ where: { postId: post.id, publishState: { in: ['WAITING', 'FAILED'] } }, data: { publishState: null, publishError: null, step: Prisma.DbNull, claimedAt: null } })
    }
  })
  await after()
  // Due now ("Post now"): it does not wait for the next minute.
  if (d.step === 'SCHEDULE' && d.scheduledAt && d.scheduledAt.getTime() <= Date.now() + 5000 && process.env.NODE_ENV !== 'test') void sendPostNow(post.id).catch((e) => console.error('[social-publish]', e))
  if (d.step === 'APPROVE' || d.step === 'PUBLISH') {
    await recordActivity(ctx.me.id, `social.post.${d.step.toLowerCase()}`, 'SocialPost', post.id, { after: { summary: `${d.step === 'APPROVE' ? 'Approved' : 'Published'} the post "${title}" of ${ctx.brand.name}` } })
  }
  res.json({ post: await postDetail(ctx.me, post.id) })
}

/** DELETE /api/social/posts/:id: archives it (whoever runs the project; its owner while it is a draft). */
export async function archive(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needWork(ctx)
  const own = post.stage === 'DRAFT' && (post.ownerId === ctx.me.id || post.createdById === ctx.me.id)
  if (!ctx.manages && !own) throw new HttpError(403, 'Only someone who runs the project archives a post that is past draft')
  if (!post.archivedAt) {
    await needQuiet(post.id, 'archive it once it is out')
    await prisma.socialPost.update({ where: { id: post.id }, data: { archivedAt: new Date() } })
    await recordActivity(ctx.me.id, 'social.post.archive', 'SocialPost', post.id, { after: { summary: `Archived the post "${trunc(post.title, 60)}" of ${ctx.brand.name}` } })
  }
  res.json({ ok: true })
}

/** POST /api/social/posts/:id/restore */
export async function restore(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needWork(ctx)
  // The same rule as archiving: its owner while it is a draft, whoever runs the project after that.
  const own = post.stage === 'DRAFT' && (post.ownerId === ctx.me.id || post.createdById === ctx.me.id)
  if (!ctx.manages && !own) throw new HttpError(403, 'Only someone who runs the project brings back a post that is past draft')
  await prisma.socialPost.update({ where: { id: post.id }, data: { archivedAt: null } })
  res.json({ post: await postDetail(ctx.me, post.id) })
}

/** POST /api/social/posts/:id/duplicate: the same words and accounts as a new draft (no creative, no history). */
export async function duplicate(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needWork(ctx)
  const targets = await prisma.socialPostTarget.findMany({ where: { postId: post.id }, select: { profileId: true, caption: true, options: true, auto: true } })
  const top = await prisma.socialPost.aggregate({ where: { brandId: ctx.brand.id, stage: 'DRAFT', archivedAt: null }, _min: { position: true } })
  const copy = await prisma.$transaction(async (tx) => {
    const p = await tx.socialPost.create({
      data: {
        brandId: ctx.brand.id, title: `${post.title.slice(0, 132)} (copy)`, format: post.format, stage: 'DRAFT',
        caption: post.caption, hashtags: post.hashtags, firstComment: post.firstComment, link: post.link, pillarId: post.pillarId,
        brief: post.brief, briefSize: post.briefSize, briefLink: post.briefLink,
        createdById: ctx.me.id, ownerId: ctx.me.id, position: (top._min.position ?? 1) - 1,
        targets: { create: targets.map((t) => ({ profileId: t.profileId, caption: t.caption, auto: t.auto, ...(t.options ? { options: t.options as Prisma.InputJsonObject } : {}) })) },
      },
    })
    await tx.socialPostEvent.create({ data: eventRow(ctx, p, 'CREATED', { note: `A copy of "${trunc(post.title, 80)}"` }) })
    return p
  })
  res.status(201).json({ post: await postDetail(ctx.me, copy.id) })
}

// ---------- The creative ----------

export async function nextSlot(post: SocialPost): Promise<{ round: number; position: number }> {
  const round = Math.max(post.round, 1)
  const have = await prisma.socialAsset.count({ where: { postId: post.id, round, role: 'MEDIA' } })
  if (have >= MAX_ASSETS) throw new HttpError(422, `A round holds ${MAX_ASSETS} files at most`)
  return { round, position: have }
}

export interface NewAsset { name: string; storedName?: string; url?: string; mimeType?: string; size?: number; role?: 'MEDIA' | 'COVER'; width?: number | null; height?: number | null; durationMs?: number | null; altText?: string | null }

/** Adds a file or a link to the round being worked on. A new cover takes the place of the one before. */
export async function addAsset(ctx: SocialCtx, post: SocialPost, row: NewAsset): Promise<void> {
  const cover = row.role === 'COVER'
  const slot = cover ? { round: Math.max(post.round, 1), position: 0 } : await nextSlot(post)
  const old = cover ? await prisma.socialAsset.findMany({ where: { postId: post.id, role: 'COVER' }, select: { id: true, storedName: true, originalName: true } }) : []
  let flagged = false
  await prisma.$transaction(async (tx) => {
    if (old.length) await tx.socialAsset.deleteMany({ where: { id: { in: old.map((o) => o.id) } } })
    await tx.socialAsset.create({ data: {
      postId: post.id, round: slot.round, position: slot.position, name: row.name, storedName: row.storedName ?? null, url: row.url ?? null, mimeType: row.mimeType ?? null, size: row.size ?? 0,
      role: cover ? 'COVER' : 'MEDIA', width: row.width ?? null, height: row.height ?? null, durationMs: row.durationMs ?? null, altText: row.altText ?? null, uploadedById: ctx.me.id,
    } })
    if (post.round < 1) await tx.socialPost.update({ where: { id: post.id }, data: { round: 1 } })
    flagged = await flagChanged(tx, ctx, post, cover ? 'the cover' : 'the creative')
  })
  await removeStored(old.flatMap((o) => [o.storedName, o.originalName]))
  // A video's light copy is started now, so it is there when someone looks at it.
  if (row.storedName && !cover) warmLight(storedPath(row.storedName), row.name)
  if (flagged) await tellChanged(ctx, post, cover ? 'the cover' : 'the creative')
}

const whole = (v: unknown, max: number): number | null => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= max ? n : null }

/** What the browser measured of a file (a video's size and length; a picture's size is read from its bytes instead). */
/** What was done to a file that took another's place: the shape it was cut to ("4:5"), or a word such as "jpeg". */
const cropName = (asked: unknown): string => (typeof asked === 'string' && /^[A-Za-z0-9.:]{1,12}$/.test(asked) ? asked : 'changed')

export function measured(query: Record<string, unknown>, name: string, buf?: Buffer): { width: number | null; height: number | null; durationMs: number | null } {
  const real = buf && /^image\//.test(mediaType(name) ?? '') ? imageSize(buf) : null
  const w = whole(query.w, 20000), h = whole(query.h, 20000)
  // A photo taken with the phone held sideways is stored lying down and says in its EXIF how to turn it: every
  // browser and every network shows it upright, and that is how the browser measured it.
  const turned = !!real && w === real.height && h === real.width && w !== h
  return { width: turned ? w : real?.width ?? w, height: turned ? h : real?.height ?? h, durationMs: whole(query.ms, 24 * 3600_000) }
}

/** POST /api/social/posts/:id/assets?name=&role=&w=&h=&ms=&replaces= — raw binary body, one file up to 25 MB. */
export async function uploadAsset(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needEdit(ctx, post)
  await needQuiet(post.id)
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, 'No file received')
  if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'The file is larger than 25 MB: add a link to where it is kept instead')
  const name = cleanName(String(req.query.name || ''), 200) || 'file'
  if (BLOCKED_EXT.has(extOf(name))) throw new HttpError(415, 'That file type is not allowed')
  const role = req.query.role === 'COVER' ? 'COVER' as const : 'MEDIA' as const
  if (role === 'COVER' && !/^image\/(jpeg|png|webp)$/.test(mediaType(name) ?? '')) throw new HttpError(415, 'A cover is a picture (JPEG, PNG or WebP)')
  const size = measured(req.query, name, buf)
  const mimeType = mediaType(name) ?? String(req.headers['content-type'] || 'application/octet-stream').slice(0, 120)

  // A cut or a JPEG made from a file that is already there: it takes that file's place, and the file as it was uploaded is kept.
  const replaces = typeof req.query.replaces === 'string' ? req.query.replaces : ''
  if (replaces) {
    const old = await prisma.socialAsset.findFirst({ where: { id: replaces, postId: post.id } })
    if (!old || !old.storedName) throw new HttpError(404, 'The file to replace is not on this post')
    if (old.role === 'COVER' && !/^image\/(jpeg|png|webp)$/.test(mediaType(name) ?? '')) throw new HttpError(415, 'A cover is a picture (JPEG, PNG or WebP)')
    const storedName = await storeBytes(buf, extOf(name))
    let flagged = false
    try {
      await prisma.$transaction(async (tx) => {
        await tx.socialAsset.update({ where: { id: old.id }, data: { name, storedName, mimeType, size: buf.length, ...size, originalName: old.originalName ?? old.storedName, crop: cropName(req.query.crop) } })
        flagged = await flagChanged(tx, ctx, post, old.role === 'COVER' ? 'the cover' : 'the creative')
      })
    } catch (e) { await removeStored([storedName]); throw e }
    // The file it was cut from stays; an earlier cut of it goes.
    if (old.originalName) await removeStored([old.storedName])
    if (flagged) await tellChanged(ctx, post, old.role === 'COVER' ? 'the cover' : 'the creative')
    res.status(201).json({ post: await postDetail(ctx.me, post.id) })
    return
  }

  if (role === 'MEDIA') await nextSlot(post)
  const storedName = await storeBytes(buf, extOf(name))
  try {
    await addAsset(ctx, post, { name, storedName, mimeType, size: buf.length, role, ...size })
  } catch (e) {
    await removeStored([storedName])
    throw e
  }
  res.status(201).json({ post: await postDetail(ctx.me, post.id) })
}

/** POST /api/social/posts/:id/links: the creative lives somewhere else (Figma, Canva, Drive). */
export async function addLink(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needEdit(ctx, post)
  const d = parse(z.object({ url: z.string().trim().max(1000).regex(/^https?:\/\/\S+$/i, 'A link starts with http:// or https://'), name: optional(200) }), req.body)
  let host = 'Link'
  try { host = new URL(d.url).hostname.replace(/^www\./, '') } catch { /* the pattern above let it through; keep the plain word */ }
  await addAsset(ctx, post, { name: d.name?.trim() || host, url: d.url })
  res.status(201).json({ post: await postDetail(ctx.me, post.id) })
}

export async function assetCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const asset = await prisma.socialAsset.findUnique({ where: { id: req.params.id } })
  if (!asset) throw new HttpError(404, 'File not found')
  const ctx = await loadSocialByPost(me, asset.postId).catch(() => { throw new HttpError(404, 'File not found') })
  return { ctx, asset }
}

/** GET /api/social/assets/:id/file[?inline=1] */
export async function assetFile(req: AuthedRequest, res: Response): Promise<void> {
  const { asset } = await assetCtx(req)
  if (!asset.storedName) throw new HttpError(404, 'This is a link, not a file')
  // A video plays in the post window (to look at it, and to pick a frame as its cover): sent as the video it is, never as a page.
  const type = req.query.inline === '1' ? mediaType(asset.name) : null
  if (type && /^video\//.test(type)) {
    // One frame of it, for its cover (&frame=12.4, in seconds).
    if (req.query.frame !== undefined) {
      const jpg = await frameOf(storedPath(asset.storedName), asset.name, Number(req.query.frame))
      if (!jpg) throw new HttpError(404, 'That frame could not be taken')
      res.setHeader('Content-Type', 'image/jpeg')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cache-Control', 'private, no-store')
      res.end(jpg)
      return
    }
    // Asked for with its size in the address (&v=): the browser keeps it a week, so a second look is at once (a cut
    // changes the size, and with it the address).
    const keep = req.query.v === String(asset.size) ? 'private, max-age=604800' : 'private, no-cache'
    // Its light copy, for looking at it without the player running dry (&light=1, lib/videoLight.ts).
    if (await sendLight(req.query, res, storedPath(asset.storedName), asset.name, keep)) return
    res.setHeader('Content-Type', type)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', keep)
    res.setHeader('Content-Disposition', 'inline')
    await new Promise<void>((done) => res.sendFile(storedPath(asset.storedName!), (err) => { if (err && !res.headersSent) res.status(404).end(); done() }))
    return
  }
  await sendStored(req, res, asset.storedName, asset.name, 'private, max-age=300, stale-while-revalidate=604800')
}

/** DELETE /api/social/assets/:id */
export async function removeAsset(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, asset } = await assetCtx(req)
  const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: asset.postId } })
  needEdit(ctx, post)
  await needQuiet(post.id)
  let flagged = false
  await prisma.$transaction(async (tx) => {
    await tx.socialAsset.delete({ where: { id: asset.id } })
    flagged = await flagChanged(tx, ctx, post, 'the creative')
  })
  await removeStored([asset.storedName, asset.originalName])
  if (flagged) await tellChanged(ctx, post, 'the creative')
  res.json({ post: await postDetail(ctx.me, post.id) })
}

/** PUT /api/social/posts/:id/assets/order: the order of the pictures of the round being worked on (a carousel). */
export async function orderAssets(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needEdit(ctx, post)
  await needQuiet(post.id)
  const d = parse(z.object({ ids: z.array(z.string().min(1)).min(1).max(MAX_ASSETS) }), req.body)
  const have = await prisma.socialAsset.findMany({ where: { postId: post.id, round: Math.max(post.round, 1), role: 'MEDIA' }, select: { id: true } })
  const known = new Set(have.map((a) => a.id))
  if (d.ids.length !== known.size || d.ids.some((id) => !known.has(id))) throw new HttpError(422, 'Those are not the files of this round')
  await prisma.$transaction(d.ids.map((id, position) => prisma.socialAsset.update({ where: { id }, data: { position } })))
  res.json({ post: await postDetail(ctx.me, post.id) })
}

// ---------- Comments ----------

/** POST /api/social/posts/:id/comments: anyone who sees the post. */
export async function addComment(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  if (post.archivedAt) throw new HttpError(409, 'This post is archived')
  const d = parse(z.object({
    body: z.string().trim().max(4000).default(''),
    mentions: z.array(z.string().min(1)).max(20).default([]),
    /** Files uploaded for this comment (POST /posts/:id/comment-files). */
    fileIds: z.array(z.string().min(1)).max(10).default([]),
    /** Files of the post's creative the comment is about. */
    assetIds: z.array(z.string().min(1)).max(20).default([]),
  }), req.body)
  const fileIds = [...new Set(d.fileIds)]
  if (!d.body && !fileIds.length) throw new HttpError(422, 'Write the comment, or attach a file')
  const can = (await pickable(ctx)).approvers
  const mentions = [...new Set(d.mentions)].filter((id) => can.has(id) && id !== ctx.me.id)
  const assets = d.assetIds.length ? await prisma.socialAsset.findMany({ where: { id: { in: [...new Set(d.assetIds)] }, postId: post.id }, select: { id: true } }) : []
  await prisma.$transaction(async (tx) => {
    const c = await tx.socialPostComment.create({ data: { postId: post.id, authorId: ctx.me.id, body: d.body, mentions, assetIds: assets.map((a) => a.id) } })
    if (fileIds.length) {
      // Only the files this person uploaded for a comment on this post, and only once.
      const tied = await tx.socialCommentFile.updateMany({ where: { id: { in: fileIds }, postId: post.id, uploadedById: ctx.me.id, commentId: null }, data: { commentId: c.id } })
      if (tied.count !== fileIds.length) throw new HttpError(409, 'A file of this comment is no longer there: attach it again')
    }
  })
  const name = await actorName(ctx)
  const title = trunc(post.title, 60)
  // The whole comment, read in full from the notifications list (on a phone it opens in a pop-up).
  const words = d.body ? trunc(d.body, 1500) : `${fileIds.length} file${fileIds.length === 1 ? '' : 's'} attached`
  await tell(ctx, post, mentions, 'SOCIAL_COMMENT', 'You were mentioned on a post', `${name} on "${title}": ${words}`)
  const others = [post.ownerId, post.designerId, post.stage === 'REVIEW' ? post.reviewerId : null].filter((id) => id && !mentions.includes(id))
  await tell(ctx, post, others, 'SOCIAL_COMMENT', 'New comment on a post', `${name} on "${title}": ${words}`)
  res.status(201).json({ post: await postDetail(ctx.me, post.id) })
}

/** DELETE /api/social/comments/:id: its author, or whoever runs the project. */
export async function removeComment(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const c = await prisma.socialPostComment.findUnique({ where: { id: req.params.id }, select: { id: true, postId: true, authorId: true } })
  if (!c) throw new HttpError(404, 'Comment not found')
  const ctx = await loadSocialByPost(me, c.postId).catch(() => { throw new HttpError(404, 'Comment not found') })
  if (!ctx.manages && c.authorId !== me.id) throw new HttpError(403, 'Only its author, or someone who runs the project, takes a comment out')
  // Its files go with it: the rows by the database, the bytes here.
  const files = await prisma.socialCommentFile.findMany({ where: { commentId: c.id }, select: { storedName: true } })
  await prisma.socialPostComment.delete({ where: { id: c.id } })
  await removeStored(files.map((f) => f.storedName))
  res.json({ post: await postDetail(me, c.postId) })
}

// ---------- The post once it is live ----------

/** PUT /api/social/targets/:id: where the post is on that account, and its numbers. */
export async function saveTarget(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const target = await prisma.socialPostTarget.findUnique({ where: { id: req.params.id }, select: { id: true, postId: true } })
  if (!target) throw new HttpError(404, 'Not found')
  const ctx = await loadSocialByPost(me, target.postId).catch(() => { throw new HttpError(404, 'Not found') })
  needWork(ctx)
  const d = parse(z.object({ publishedUrl: webAddress.optional(), reach: count, views: count, likes: count, comments: count, shares: count, saves: count, clicks: count }), req.body)
  const numbers = (['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const).filter((k) => d[k] !== undefined)
  await prisma.socialPostTarget.update({
    where: { id: target.id },
    data: {
      ...(d.publishedUrl !== undefined ? { publishedUrl: d.publishedUrl } : {}),
      ...Object.fromEntries(numbers.map((k) => [k, d[k] ?? null])),
      ...(numbers.length ? { metricsAt: new Date(), metricsById: me.id } : {}),
    },
  })
  // Someone posted it by hand and gave its link: Metriq does not post it a second time at the time.
  if (d.publishedUrl) {
    await prisma.socialPostTarget.updateMany({ where: { id: target.id, publishState: { in: ['WAITING', 'FAILED'] }, claimedAt: null }, data: { publishState: null, publishError: null, step: Prisma.DbNull } })
    await settle(target.postId, me.id).catch((e) => console.error('[social-publish]', e))
  }
  res.json({ post: await postDetail(me, target.postId) })
}

/** POST /api/social/targets/:id/send: Metriq posts this account of a scheduled post (again after it failed, or for the first time). */
export async function sendTargetNow(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const target = await prisma.socialPostTarget.findUnique({ where: { id: req.params.id }, include: { post: true, profile: { select: { platform: true, externalId: true, connectionId: true } } } })
  if (!target) throw new HttpError(404, 'Not found')
  const ctx = await loadSocialByPost(me, target.postId).catch(() => { throw new HttpError(404, 'Not found') })
  needEdit(ctx, target.post)
  if (!(await isOn('social-publish', me.companyId))) throw new HttpError(409, 'Posting from Metriq is switched off for this company')
  if (target.post.stage !== 'SCHEDULED') throw new HttpError(409, 'Schedule the post first')
  if (target.publishState === 'SENT' || target.publishState === 'SENDING') throw new HttpError(409, target.publishState === 'SENT' ? 'This account is already out' : 'This account is being posted right now')
  if (!target.profile.externalId || !target.profile.connectionId) throw new HttpError(422, 'Connect the account in the project settings first')
  if (target.post.changedAfterApproval) throw new HttpError(409, 'The post was changed after it was approved: approve the changes first, then send it')
  // Checked as an account Metriq posts, whatever it was set to before.
  const refused = stops(checkTarget(rulePost(target.post, await prisma.socialAsset.findMany({ where: { postId: target.postId } }), await varsOf(target.post.brandId)), { ...ruleTarget(target), auto: true }))
  if (refused.length) throw new HttpError(422, refused.slice(0, 3).map((p) => p.message).join(' · '))
  // Taken from "not posted" (or "by hand") to "waiting" once: pressed twice, or by two people at the same
  // moment, the second finds it waiting or being posted and changes nothing, so it cannot go out twice.
  // The mark in "step" says a person asked for it now, so it is not given up as too late.
  const asked = await prisma.socialPostTarget.updateMany({
    where: { id: target.id, OR: [{ publishState: null }, { publishState: 'FAILED' }] },
    data: { auto: true, publishState: 'WAITING', publishError: null, attempts: 0, step: { notBefore: Date.now() }, claimedAt: null },
  })
  if (!asked.count) throw new HttpError(409, 'This account is already waiting or being posted')
  if (target.post.scheduledAt && target.post.scheduledAt.getTime() <= Date.now() && process.env.NODE_ENV !== 'test') void sendPostNow(target.postId).catch((e) => console.error('[social-publish]', e))
  res.json({ post: await postDetail(me, target.postId) })
}

/** GET /api/social/posts/:id/check: what the networks would refuse, and what is worth knowing, before it is scheduled. */
export async function check(req: AuthedRequest, res: Response): Promise<void> {
  const { post } = await postCtx(req)
  res.json({ problems: await problemsOf(post.id) })
}

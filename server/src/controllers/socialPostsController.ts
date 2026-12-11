import type { Response } from 'express'
import type { NotificationType, Prisma, SocialPost } from '@prisma/client'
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
import { isSocialAccount, powersOf } from '../lib/social/out'
import { listPosts, postDetail } from '../lib/social/read'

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
  position: z.number().finite(),
}
const createSchema = z.object({ ...fields, format: fields.format.default('IMAGE'), accountIds: fields.accountIds.default([]), captions: fields.captions.default({}) })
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

/** POST /api/social/projects/:slug/posts */
export async function create(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needWork(ctx)
  const d = parse(createSchema, req.body)
  await checkRefs(ctx, d)
  const top = await prisma.socialPost.aggregate({ where: { brandId: ctx.brand.id, stage: 'DRAFT', archivedAt: null }, _min: { position: true } })
  const accountIds = [...new Set(d.accountIds)]
  const post = await prisma.$transaction(async (tx) => {
    const p = await tx.socialPost.create({
      data: {
        brandId: ctx.brand.id, title: d.title, format: d.format, stage: 'DRAFT',
        caption: d.caption ?? null, hashtags: d.hashtags ?? null, firstComment: d.firstComment ?? null, link: d.link ?? null,
        pillarId: d.pillarId ?? null, brief: d.brief ?? null, briefSize: d.briefSize ?? null, briefLink: d.briefLink ?? null,
        designDueAt: d.designDueAt ?? null, scheduledAt: d.scheduledAt ?? null,
        createdById: ctx.me.id, ownerId: d.ownerId ?? ctx.me.id,
        position: d.position ?? (top._min.position ?? 1) - 1,
        targets: { create: accountIds.map((profileId) => ({ profileId, caption: d.captions[profileId] ?? null })) },
      },
    })
    await tx.socialPostEvent.create({ data: eventRow(ctx, p, 'CREATED') })
    return p
  })
  res.status(201).json({ post: await postDetail(ctx.me, post.id) })
}

async function postCtx(req: AuthedRequest): Promise<{ ctx: SocialCtx; post: SocialPost }> {
  const me = await socialMe(req)
  const ctx = await loadSocialByPost(me, req.params.id)
  const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: req.params.id } })
  return { ctx, post }
}

function needEdit(ctx: SocialCtx, post: SocialPost): void {
  needWork(ctx)
  if (post.archivedAt) throw new HttpError(409, 'This post is archived: bring it back first')
}

const approved = (stage: string) => stage === 'APPROVED' || stage === 'SCHEDULED'

/** After a change to an approved post: it is marked, and whoever approved it is told (once, until it is approved again). */
async function flagChanged(tx: Tx, ctx: SocialCtx, post: SocialPost, what: string): Promise<boolean> {
  if (!approved(post.stage) || post.changedAfterApproval) return false
  await tx.socialPost.update({ where: { id: post.id }, data: { changedAfterApproval: true } })
  await tx.socialPostEvent.create({ data: eventRow(ctx, post, 'EDITED', { subjectId: post.approvedById, note: what }) })
  return true
}

async function tellChanged(ctx: SocialCtx, post: SocialPost, what: string): Promise<void> {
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
  const have = await prisma.socialPostTarget.findMany({ where: { postId: post.id }, select: { id: true, profileId: true, caption: true } })
  const want = d.accountIds ? [...new Set(d.accountIds)] : null
  const add = want ? want.filter((id) => !have.some((h) => h.profileId === id)) : []
  const drop = want ? have.filter((h) => !want.includes(h.profileId)) : []
  const recaption = have.filter((h) => !drop.includes(h) && d.captions && h.profileId in d.captions && (d.captions[h.profileId] ?? null) !== h.caption)
  const words = changed.some((k) => (APPROVED_FIELDS as readonly string[]).includes(k)) || recaption.length > 0
  const what = words ? 'the words' : add.length || drop.length ? 'the accounts' : null

  let flagged = false
  await prisma.$transaction(async (tx) => {
    if (Object.keys(data).length) await tx.socialPost.update({ where: { id: post.id }, data })
    if (drop.length) await tx.socialPostTarget.deleteMany({ where: { id: { in: drop.map((h) => h.id) } } })
    for (const profileId of add) await tx.socialPostTarget.create({ data: { postId: post.id, profileId, caption: d.captions?.[profileId] ?? null } })
    for (const h of recaption) await tx.socialPostTarget.update({ where: { id: h.id }, data: { caption: d.captions![h.profileId] ?? null } })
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
        await tell(ctx, post, to, 'SOCIAL_REVIEW_REQUESTED', 'A post waits for your approval', `${name} sent "${title}" for approval${d.note ? `: ${trunc(d.note, 120)}` : '.'}`, { subject: `For your approval: ${title}`, cta: 'Review the post' })
      }
      break
    }
    case 'APPROVE': {
      Object.assign(data, { approvedById: ctx.me.id, approvedAt: now, reviewerId: null, changedAfterApproval: false, changesNote: null })
      events.push(eventRow(ctx, post, 'APPROVED', { subjectId: sender === ctx.me.id ? null : sender, note: d.note, data: { direct: stage !== 'REVIEW' || sender === ctx.me.id, ...(approved(stage) ? { again: true } : {}) } }))
      after = () => tell(ctx, post, [sender, post.ownerId, post.designerId], 'SOCIAL_REVIEWED', 'Post approved', `${name} approved "${title}"${d.note ? `: ${trunc(d.note, 120)}` : '.'}`)
      break
    }
    case 'CHANGES': {
      if (!d.note) throw new HttpError(422, 'Say what has to change')
      const redo = !!d.redo && !!post.designerId
      const made = redo ? await prisma.socialAsset.count({ where: { postId: post.id, round: Math.max(post.round, 1) } }) : 0
      Object.assign(data, { changesNote: d.note, reviewerId: null, ...(redo ? { designReadyAt: null, round: Math.max(post.round, 1) + (made ? 1 : 0) } : {}) })
      events.push(eventRow(ctx, post, 'CHANGES', { subjectId: sender === ctx.me.id ? null : sender, note: d.note }))
      if (redo) events.push(eventRow(ctx, post, 'BRIEFED', { subjectId: post.designerId, note: d.note, data: { dueAt: null, redo: true } }))
      after = () => tell(ctx, post, [sender, post.ownerId, redo ? post.designerId : null], 'SOCIAL_REVIEWED', 'Changes needed', `${name} asked for changes to "${title}": ${trunc(d.note!, 160)}`)
      break
    }
    case 'SCHEDULE': {
      if (!d.scheduledAt) throw new HttpError(422, 'Pick the day and time it goes out')
      if (d.scheduledAt.getTime() < now.getTime() - 60000) throw new HttpError(422, 'That time has passed: mark the post published instead')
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
  })
  await after()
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
  const targets = await prisma.socialPostTarget.findMany({ where: { postId: post.id }, select: { profileId: true, caption: true } })
  const top = await prisma.socialPost.aggregate({ where: { brandId: ctx.brand.id, stage: 'DRAFT', archivedAt: null }, _min: { position: true } })
  const copy = await prisma.$transaction(async (tx) => {
    const p = await tx.socialPost.create({
      data: {
        brandId: ctx.brand.id, title: `${post.title.slice(0, 132)} (copy)`, format: post.format, stage: 'DRAFT',
        caption: post.caption, hashtags: post.hashtags, firstComment: post.firstComment, link: post.link, pillarId: post.pillarId,
        brief: post.brief, briefSize: post.briefSize, briefLink: post.briefLink,
        createdById: ctx.me.id, ownerId: ctx.me.id, position: (top._min.position ?? 1) - 1,
        targets: { create: targets.map((t) => ({ profileId: t.profileId, caption: t.caption })) },
      },
    })
    await tx.socialPostEvent.create({ data: eventRow(ctx, p, 'CREATED', { note: `A copy of "${trunc(post.title, 80)}"` }) })
    return p
  })
  res.status(201).json({ post: await postDetail(ctx.me, copy.id) })
}

// ---------- The creative ----------

async function nextSlot(post: SocialPost): Promise<{ round: number; position: number }> {
  const round = Math.max(post.round, 1)
  const have = await prisma.socialAsset.count({ where: { postId: post.id, round } })
  if (have >= MAX_ASSETS) throw new HttpError(422, `A round holds ${MAX_ASSETS} files at most`)
  return { round, position: have }
}

async function addAsset(ctx: SocialCtx, post: SocialPost, row: { name: string; storedName?: string; url?: string; mimeType?: string; size?: number }): Promise<void> {
  const slot = await nextSlot(post)
  let flagged = false
  await prisma.$transaction(async (tx) => {
    await tx.socialAsset.create({ data: { postId: post.id, round: slot.round, position: slot.position, name: row.name, storedName: row.storedName ?? null, url: row.url ?? null, mimeType: row.mimeType ?? null, size: row.size ?? 0, uploadedById: ctx.me.id } })
    if (post.round < 1) await tx.socialPost.update({ where: { id: post.id }, data: { round: 1 } })
    flagged = await flagChanged(tx, ctx, post, 'the creative')
  })
  if (flagged) await tellChanged(ctx, post, 'the creative')
}

/** POST /api/social/posts/:id/assets?name= — raw binary body, one file up to 25 MB. */
export async function uploadAsset(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needEdit(ctx, post)
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, 'No file received')
  if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'The file is larger than 25 MB: add a link to where it is kept instead')
  const name = cleanName(String(req.query.name || ''), 200) || 'file'
  if (BLOCKED_EXT.has(extOf(name))) throw new HttpError(415, 'That file type is not allowed')
  await nextSlot(post)
  const storedName = await storeBytes(buf, extOf(name))
  try {
    await addAsset(ctx, post, { name, storedName, mimeType: String(req.headers['content-type'] || 'application/octet-stream').slice(0, 120), size: buf.length })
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

async function assetCtx(req: AuthedRequest) {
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
  await sendStored(req, res, asset.storedName, asset.name)
}

/** DELETE /api/social/assets/:id */
export async function removeAsset(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, asset } = await assetCtx(req)
  const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: asset.postId } })
  needEdit(ctx, post)
  let flagged = false
  await prisma.$transaction(async (tx) => {
    await tx.socialAsset.delete({ where: { id: asset.id } })
    flagged = await flagChanged(tx, ctx, post, 'the creative')
  })
  await removeStored([asset.storedName])
  if (flagged) await tellChanged(ctx, post, 'the creative')
  res.json({ post: await postDetail(ctx.me, post.id) })
}

/** PUT /api/social/posts/:id/assets/order: the order of the pictures of the round being worked on (a carousel). */
export async function orderAssets(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needEdit(ctx, post)
  const d = parse(z.object({ ids: z.array(z.string().min(1)).min(1).max(MAX_ASSETS) }), req.body)
  const have = await prisma.socialAsset.findMany({ where: { postId: post.id, round: Math.max(post.round, 1) }, select: { id: true } })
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
  const d = parse(z.object({ body: z.string().trim().min(1, 'Write the comment').max(4000), mentions: z.array(z.string().min(1)).max(20).default([]) }), req.body)
  const can = (await pickable(ctx)).approvers
  const mentions = [...new Set(d.mentions)].filter((id) => can.has(id) && id !== ctx.me.id)
  await prisma.socialPostComment.create({ data: { postId: post.id, authorId: ctx.me.id, body: d.body, mentions } })
  const name = await actorName(ctx)
  const title = trunc(post.title, 60)
  await tell(ctx, post, mentions, 'SOCIAL_COMMENT', 'You were mentioned on a post', `${name} on "${title}": ${trunc(d.body, 160)}`)
  const others = [post.ownerId, post.designerId, post.stage === 'REVIEW' ? post.reviewerId : null].filter((id) => id && !mentions.includes(id))
  await tell(ctx, post, others, 'SOCIAL_COMMENT', 'New comment on a post', `${name} on "${title}": ${trunc(d.body, 160)}`)
  res.status(201).json({ post: await postDetail(ctx.me, post.id) })
}

/** DELETE /api/social/comments/:id: its author, or whoever runs the project. */
export async function removeComment(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const c = await prisma.socialPostComment.findUnique({ where: { id: req.params.id }, select: { id: true, postId: true, authorId: true } })
  if (!c) throw new HttpError(404, 'Comment not found')
  const ctx = await loadSocialByPost(me, c.postId).catch(() => { throw new HttpError(404, 'Comment not found') })
  if (!ctx.manages && c.authorId !== me.id) throw new HttpError(403, 'Only its author, or someone who runs the project, takes a comment out')
  await prisma.socialPostComment.delete({ where: { id: c.id } })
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
  res.json({ post: await postDetail(me, target.postId) })
}

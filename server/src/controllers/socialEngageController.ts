import type { Response } from 'express'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { parse } from '../lib/pm/http'
import { isOn } from '../lib/flags'
import { loadSocial, loadSocialById, needWork, socialMe, visibleSocial, type SocialCtx, type SocialMe } from '../lib/social/access'
import { NetError } from '../lib/social/net'
import { REREAD_AFTER_MS, readsComments, replyOn, syncComments } from '../lib/social/engage'

/**
 * /api/social/engagement: one inbox of the comments under a project's posts (lib/social/engage.ts). Everyone in
 * a project reads its inbox; whoever works in it answers and marks comments as dealt with.
 */

const LIST_MAX = 600

async function scopeOf(me: SocialMe, slug: unknown): Promise<SocialCtx[]> {
  if (typeof slug === 'string' && slug) return [await loadSocial(me, slug)]
  return visibleSocial(me)
}

type Row = Prisma.SocialNetCommentGetPayload<{ include: { profile: { select: { id: true; platform: true; handle: true; externalName: true } } } }>

function out(c: Row, ctx: SocialCtx, names: Map<string, string>, parents: Map<string, { id: string; authorName: string; text: string }>) {
  const parent = c.parentExternalId ? parents.get(`${c.profileId}:${c.parentExternalId}`) ?? null : null
  return {
    id: c.id,
    project: { id: ctx.brand.id, slug: ctx.brand.slug, name: ctx.brand.name, color: ctx.brand.color },
    account: { id: c.profile.id, platform: c.profile.platform, handle: c.profile.handle, name: c.profile.externalName },
    post: { externalId: c.postExternalId, url: c.postUrl, text: c.postText },
    parent,
    author: c.authorName, mine: c.mine, text: c.text, postedAt: c.postedAt, likes: c.likes,
    state: c.state, doneAt: c.doneAt, doneBy: c.doneById ? names.get(c.doneById) ?? null : null,
    reply: c.replyText ? { text: c.replyText, at: c.repliedAt, by: c.repliedById ? names.get(c.repliedById) ?? null : null } : null,
    canAnswer: ctx.works && ctx.brand.isActive && !c.mine,
  }
}

/** GET /api/social/engagement?project=&state=open|done|all&account=&q= */
export async function list(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const scope = await scopeOf(me, req.query.project)
  const ids = scope.map((c) => c.brand.id)
  const byBrand = new Map(scope.map((c) => [c.brand.id, c]))
  const state = req.query.state === 'done' ? 'DONE' : req.query.state === 'all' ? null : 'OPEN'
  const account = typeof req.query.account === 'string' && req.query.account ? req.query.account : null
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : ''
  const base: Prisma.SocialNetCommentWhereInput = { brandId: { in: ids }, mine: false, ...(account ? { profileId: account } : {}) }
  const where: Prisma.SocialNetCommentWhereInput = {
    ...base, ...(state ? { state } : {}),
    ...(q ? { OR: [{ text: { contains: q, mode: 'insensitive' } }, { authorName: { contains: q, mode: 'insensitive' } }, { postText: { contains: q, mode: 'insensitive' } }] } : {}),
  }
  const [rows, open, done, accounts] = ids.length ? await Promise.all([
    prisma.socialNetComment.findMany({ where, include: { profile: { select: { id: true, platform: true, handle: true, externalName: true } } }, orderBy: { postedAt: 'desc' }, take: LIST_MAX }),
    prisma.socialNetComment.count({ where: { ...base, state: 'OPEN' } }),
    prisma.socialNetComment.count({ where: { ...base, state: 'DONE' } }),
    prisma.brandProfile.findMany({ where: { brandId: { in: ids }, status: { not: 'ARCHIVED' }, platform: { not: 'WEBSITE' } }, select: { id: true, brandId: true, platform: true, handle: true, externalId: true, connectionId: true, commentsAt: true, connection: { select: { status: true } } }, orderBy: { platform: 'asc' } }),
  ]) : [[], 0, 0, []]
  // The comment each answer is under, and the people named.
  const parentKeys = [...new Set(rows.filter((r) => r.parentExternalId).map((r) => r.parentExternalId!))]
  const parentRows = parentKeys.length ? await prisma.socialNetComment.findMany({ where: { brandId: { in: ids }, externalId: { in: parentKeys } }, select: { id: true, profileId: true, externalId: true, authorName: true, text: true } }) : []
  const parents = new Map(parentRows.map((p) => [`${p.profileId}:${p.externalId}`, { id: p.id, authorName: p.authorName, text: p.text.slice(0, 300) }]))
  const people = [...new Set(rows.flatMap((r) => [r.doneById, r.repliedById]).filter((x): x is string => !!x))]
  const names = new Map((people.length ? await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]))
  res.json({
    comments: rows.map((r) => out(r, byBrand.get(r.brandId)!, names, parents)),
    counts: { open, done },
    more: rows.length >= LIST_MAX,
    accounts: accounts.map((a) => {
      const connected = !!a.externalId && !!a.connectionId && a.connection?.status === 'OK'
      const ctx = byBrand.get(a.brandId)!
      return { id: a.id, platform: a.platform, handle: a.handle, project: { slug: ctx.brand.slug, name: ctx.brand.name }, connected, reads: readsComments(a.platform), readAt: a.commentsAt }
    }),
    canRead: (await isOn('social-connect', me.companyId)),
  })
}

/** POST /api/social/engagement/refresh { project }: read the comments of the connected accounts now. */
export async function refresh(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  if (!(await isOn('social-connect', me.companyId))) throw new HttpError(409, 'Connecting accounts is switched off for this company')
  const d = parse(z.object({ project: z.string().max(200).optional() }), req.body ?? {})
  const scope = (await scopeOf(me, d.project)).filter((c) => c.brand.isActive)
  const accounts = await prisma.brandProfile.findMany({
    where: { brandId: { in: scope.map((c) => c.brand.id) }, status: 'ACTIVE', externalId: { not: null }, connectionId: { not: null }, connection: { status: 'OK' } },
    select: { id: true, platform: true, handle: true, commentsAt: true },
    take: 60,
  })
  let read = 0
  let later = 0
  const errors: { account: string; error: string }[] = []
  // Four accounts at a time, and no new one is begun after 40 seconds: the page gets its answer before the
  // connection gives up, and what was not reached is read by the hourly job.
  const started = Date.now()
  const todo = accounts.filter((a) => readsComments(a.platform))
  const one = async (): Promise<void> => {
    for (let a = todo.shift(); a; a = todo.shift()) {
      // Pressed twice, or by two people: a network is not asked again within two minutes.
      if (a.commentsAt && Date.now() - a.commentsAt.getTime() < REREAD_AFTER_MS) { read++; continue }
      if (Date.now() - started > READ_NOW_BUDGET_MS) { later++; continue }
      const r = await syncComments(a.id)
      if (r.ok) read++
      else errors.push({ account: a.handle ?? a.platform, error: r.error ?? 'It could not be read' })
    }
  }
  await Promise.all([one(), one(), one(), one()])
  res.json({ read, later, errors })
}

async function commentCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const comment = await prisma.socialNetComment.findUnique({ where: { id: req.params.id } })
  if (!comment) throw new HttpError(404, 'Comment not found')
  const ctx = await loadSocialById(me, comment.brandId).catch(() => { throw new HttpError(404, 'Comment not found') })
  needWork(ctx)
  return { ctx, comment }
}

/** POST /api/social/engagement/:id/reply { text, done }: answer on the network as the account (and mark it done). */
export async function reply(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, comment } = await commentCtx(req)
  if (!(await isOn('social-connect', ctx.me.companyId))) throw new HttpError(409, 'Connecting accounts is switched off for this company')
  if (comment.mine) throw new HttpError(422, 'That is the account\'s own comment')
  const d = parse(z.object({ text: z.string().trim().min(1, 'Write the answer').max(2000), done: z.boolean().default(true) }), req.body)
  // An answer is public and cannot be called back: the same words are not posted twice (a double press), and two
  // people do not answer the same comment in the same moment.
  if (comment.repliedAt && comment.replyText === d.text && Date.now() - comment.repliedAt.getTime() < SAME_ANSWER_MS) throw new HttpError(409, 'This answer was sent a moment ago: it is under the comment already')
  if (answering.has(comment.id)) throw new HttpError(409, 'Someone is sending an answer to this comment right now: look at it again in a moment')
  answering.add(comment.id)
  let externalId: string
  try {
    // Read once more now that the turn is taken: an answer that was written between the first read and here
    // (someone else's request, a moment ago) is seen, and the same words are not sent after it.
    const fresh = await prisma.socialNetComment.findUnique({ where: { id: comment.id }, select: { repliedAt: true, replyText: true } })
    if (fresh?.repliedAt && fresh.replyText === d.text && Date.now() - fresh.repliedAt.getTime() < SAME_ANSWER_MS) throw new HttpError(409, 'This answer was sent a moment ago: it is under the comment already')
    externalId = await replyOn(comment.profileId, { externalId: comment.externalId, postExternalId: comment.postExternalId }, d.text)
  } catch (e) {
    answering.delete(comment.id)
    if (e instanceof NetError) throw new HttpError(e.unsure ? 502 : 422, e.unsure ? `${e.message.replace(/[.\s]+$/, '')}. The answer may be out all the same: look at the post before sending it again.` : e.message)
    throw e
  }
  try { await keepAnswer(ctx, comment, d, externalId) } catch (e) {
    // The network has the answer and Metriq could not write that down: said so, or the person would send it again.
    console.error('[social-engage] an answer went out and could not be kept', e)
    throw new HttpError(502, 'The answer is out on the network, but Metriq could not note it. Do not send it again: press "Read now" and it shows under the comment.')
  } finally { answering.delete(comment.id) }
  res.json({ ok: true })
}

const SAME_ANSWER_MS = 2 * 60_000
const READ_NOW_BUDGET_MS = 40_000
/** The comments an answer is on its way to, in this process. */
const answering = new Set<string>()

async function keepAnswer(ctx: Awaited<ReturnType<typeof commentCtx>>['ctx'], comment: Awaited<ReturnType<typeof commentCtx>>['comment'], d: { text: string; done: boolean }, externalId: string): Promise<void> {
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.socialNetComment.update({
      where: { id: comment.id },
      // "Leave it open" is a person's word too: with the time and the person on it, reading the account (which
      // sees the answer) does not close it.
      data: { replyText: d.text, repliedAt: now, repliedById: ctx.me.id, replyExternalId: externalId, doneAt: now, doneById: ctx.me.id, ...(d.done ? { state: 'DONE' } : {}) },
    })
    // The answer itself, so the thread shows it before the account is read again.
    await tx.socialNetComment.upsert({
      where: { profileId_externalId: { profileId: comment.profileId, externalId } },
      update: {},
      create: {
        brandId: comment.brandId, profileId: comment.profileId, externalId, postExternalId: comment.postExternalId, postUrl: comment.postUrl, postText: comment.postText,
        parentExternalId: comment.externalId, authorName: ctx.brand.name, mine: true, text: d.text, postedAt: now, state: 'DONE',
      },
    })
  })
}

/** POST /api/social/engagement/:id/state { state: "OPEN" | "DONE" } */
export async function setState(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, comment } = await commentCtx(req)
  const d = parse(z.object({ state: z.enum(['OPEN', 'DONE']) }), req.body)
  // The time and the person stay on a comment that was opened again: it is a person's word, and reading the account does not change it.
  await prisma.socialNetComment.update({ where: { id: comment.id }, data: { state: d.state, doneAt: new Date(), doneById: ctx.me.id } })
  res.json({ ok: true })
}

/** POST /api/social/engagement/done { project, account }: everything that waits is marked as dealt with. */
export async function doneAll(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const d = parse(z.object({ project: z.string().max(200).optional(), account: z.string().max(60).optional() }), req.body ?? {})
  const scope = (await scopeOf(me, d.project)).filter((c) => c.works && c.brand.isActive)
  if (!scope.length) throw new HttpError(403, 'You can read these projects, not change them')
  const r = await prisma.socialNetComment.updateMany({
    where: { brandId: { in: scope.map((c) => c.brand.id) }, state: 'OPEN', mine: false, ...(d.account ? { profileId: d.account } : {}) },
    data: { state: 'DONE', doneAt: new Date(), doneById: me.id },
  })
  res.json({ done: r.count })
}

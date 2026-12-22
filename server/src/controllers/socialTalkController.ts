import type { Response } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { parse } from '../lib/pm/http'
import { BLOCKED_EXT, MAX_FILE_BYTES, cleanName, extOf, removeStored } from '../lib/pm/files'
import { sendStored, storeBytes } from './pmFilesController'
import { loadSocialByPost, socialMe, type SocialCtx } from '../lib/social/access'
import { imageSize, mediaType, storedPath } from '../lib/social/media'
import { sendLight } from '../lib/videoLight'
import { MAX_MINUTES, remainingOf } from '../lib/duration'
import { postCtx } from './socialPostsController'

/**
 * /api/social: what is said and logged on a post, beside its steps.
 *
 *  - The files of a comment: a screenshot, a picture, a video or a document is uploaded while the comment is
 *    being written and goes out with it. Whoever can read the post can open them; they are shown in the thread
 *    (pictures and videos as they are, the rest as a file to download).
 *  - Time tracking, like a project task has: an estimate, the time people logged with what they did, and what
 *    is left (lib/duration.ts holds the "2w 4d 6h 45m" format).
 */

// ------------------------------------------------------------------ files of a comment

/** The most files one comment carries. */
export const MAX_COMMENT_FILES = 10
const DAY = 86400000

const fileOut = (f: { id: string; name: string; mimeType: string | null; size: number; width: number | null; height: number | null }) =>
  ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size, width: f.width, height: f.height })

/** POST /api/social/posts/:id/comment-files?name= (the bytes as the body): a file for the comment being written. */
export async function uploadCommentFile(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  if (post.archivedAt) throw new HttpError(409, 'This post is archived')
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, 'No file received')
  if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'The file is larger than 25 MB: put a link to where it is kept in the comment instead')
  const name = cleanName(String(req.query.name || ''), 200) || 'file'
  if (BLOCKED_EXT.has(extOf(name))) throw new HttpError(415, 'That file type is not allowed')
  // What was uploaded for a comment that was never sent is cleared after a day.
  const stale = await prisma.socialCommentFile.findMany({ where: { postId: post.id, uploadedById: ctx.me.id, commentId: null, createdAt: { lt: new Date(Date.now() - DAY) } }, select: { id: true, storedName: true } })
  if (stale.length) {
    await prisma.socialCommentFile.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } })
    await removeStored(stale.map((s) => s.storedName))
  }
  const waiting = await prisma.socialCommentFile.count({ where: { postId: post.id, uploadedById: ctx.me.id, commentId: null } })
  if (waiting >= MAX_COMMENT_FILES) throw new HttpError(422, `A comment carries ${MAX_COMMENT_FILES} files at most`)
  const size = /^image\//.test(mediaType(name) ?? '') ? imageSize(buf) : null
  const storedName = await storeBytes(buf, extOf(name))
  try {
    const f = await prisma.socialCommentFile.create({
      data: { postId: post.id, name, storedName, mimeType: mediaType(name) ?? String(req.headers['content-type'] || 'application/octet-stream').slice(0, 120), size: buf.length, width: size?.width ?? null, height: size?.height ?? null, uploadedById: ctx.me.id },
    })
    res.status(201).json({ file: fileOut(f) })
  } catch (e) {
    await removeStored([storedName])
    throw e
  }
}

async function commentFileCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const file = await prisma.socialCommentFile.findUnique({ where: { id: req.params.id } })
  if (!file) throw new HttpError(404, 'File not found')
  const ctx = await loadSocialByPost(me, file.postId).catch(() => { throw new HttpError(404, 'File not found') })
  // A file of a comment that was not sent yet is its uploader's only.
  if (!file.commentId && file.uploadedById !== me.id) throw new HttpError(404, 'File not found')
  return { ctx, file }
}

/** GET /api/social/comment-files/:id/file (?inline=1 to look at a picture, a video or a PDF in the page). */
export async function commentFile(req: AuthedRequest, res: Response): Promise<void> {
  const { file } = await commentFileCtx(req)
  const type = req.query.inline === '1' ? mediaType(file.name) : null
  if (type && /^video\//.test(type)) {
    if (await sendLight(req.query, res, storedPath(file.storedName), file.name, 'private, no-cache')) return
    res.setHeader('Content-Type', type)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'private, no-cache')
    res.setHeader('Content-Disposition', 'inline')
    await new Promise<void>((done) => res.sendFile(storedPath(file.storedName), (err) => { if (err && !res.headersSent) res.status(404).end(); done() }))
    return
  }
  await sendStored(req, res, file.storedName, file.name, 'private, max-age=300, stale-while-revalidate=604800')
}

/** DELETE /api/social/comment-files/:id: take a file off the comment being written (its uploader, before it is sent). */
export async function removeCommentFile(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, file } = await commentFileCtx(req)
  if (file.commentId) throw new HttpError(409, 'That file went out with its comment: take the comment out instead')
  if (file.uploadedById !== ctx.me.id) throw new HttpError(403, 'That is someone else’s file')
  await prisma.socialCommentFile.delete({ where: { id: file.id } })
  await removeStored([file.storedName])
  res.status(204).end()
}

// ------------------------------------------------------------------ time tracking

const minutesOf = z.number().int().min(1, 'Give the time spent.').max(MAX_MINUTES, 'One entry is at most a working year.')
const leftOf = z.number().int().min(0).max(MAX_MINUTES).nullable()
const startOf = z.string().datetime({ offset: true, message: 'That is not a date and time' })

async function timeOf(postId: string, ctx: SocialCtx) {
  const [post, rows] = await Promise.all([
    prisma.socialPost.findUniqueOrThrow({ where: { id: postId }, select: { estimateMinutes: true, remainingMinutes: true, archivedAt: true } }),
    prisma.socialPostTime.findMany({ where: { postId }, include: { user: { select: { id: true, name: true } } }, orderBy: { startedAt: 'desc' }, take: 500 }),
  ])
  const entries = rows.map((e) => ({
    id: e.id, user: e.user.name, userId: e.userId, mine: e.userId === ctx.me.id, startedAt: e.startedAt.toISOString(), endedAt: new Date(e.startedAt.getTime() + e.minutes * 60000).toISOString(),
    minutes: e.minutes, note: e.note ?? '', running: false, canChange: e.userId === ctx.me.id || ctx.manages,
  }))
  const loggedMinutes = entries.reduce((s, e) => s + e.minutes, 0)
  return {
    entries, totalMinutes: loggedMinutes, loggedMinutes, estimateMinutes: post.estimateMinutes,
    remainingMinutes: remainingOf(post.estimateMinutes, post.remainingMinutes, loggedMinutes), remainingSaid: post.remainingMinutes != null,
    running: null, canLog: ctx.works && ctx.brand.isActive && !post.archivedAt,
    // A post is the whole team's: whoever works in the project plans it.
    canEstimate: ctx.works && ctx.brand.isActive && !post.archivedAt,
  }
}

function needLog(ctx: SocialCtx, post: { archivedAt: Date | null }): void {
  if (!ctx.works) throw new HttpError(403, 'You can read this project, not log time in it')
  if (!ctx.brand.isActive) throw new HttpError(409, 'This project is archived')
  if (post.archivedAt) throw new HttpError(409, 'This post is archived')
}

/** What someone said is left moves with the time logged (or taken back, with a minus). Nothing said: nothing to move. */
async function spend(tx: Pick<typeof prisma, 'socialPost'>, postId: string, minutes: number): Promise<void> {
  if (!minutes) return
  // Written only if nobody else moved it meanwhile, and tried again if they did: two people logging at the same
  // moment both count.
  for (let turn = 0; turn < 4; turn++) {
    const p = await tx.socialPost.findUnique({ where: { id: postId }, select: { remainingMinutes: true } })
    if (!p || p.remainingMinutes == null) return
    const left = Math.min(MAX_MINUTES, Math.max(0, p.remainingMinutes - minutes))
    const done = await tx.socialPost.updateMany({ where: { id: postId, remainingMinutes: p.remainingMinutes }, data: { remainingMinutes: left } })
    if (done.count) return
  }
}

/** GET /api/social/posts/:id/time */
export async function listTime(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  res.json(await timeOf(post.id, ctx))
}

/** POST /api/social/posts/:id/time { minutes, note, startedAt, remainingMinutes } */
export async function addTime(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needLog(ctx, post)
  const b = parse(z.object({ minutes: minutesOf, note: z.string().trim().max(2000).optional(), startedAt: startOf.optional(), remainingMinutes: leftOf.optional() }), req.body)
  const start = b.startedAt ? new Date(b.startedAt) : new Date(Date.now() - b.minutes * 60000)
  if (start.getTime() > Date.now() + 5 * 60000) throw new HttpError(422, 'The work cannot start in the future.')
  await prisma.$transaction(async (tx) => {
    await tx.socialPostTime.create({ data: { postId: post.id, userId: ctx.me.id, startedAt: start, minutes: b.minutes, note: b.note || null } })
    if (b.remainingMinutes !== undefined) await tx.socialPost.update({ where: { id: post.id }, data: { remainingMinutes: b.remainingMinutes } })
    else await spend(tx, post.id, b.minutes)
  })
  res.status(201).json(await timeOf(post.id, ctx))
}

/** PUT /api/social/posts/:id/time/plan { estimateMinutes?, remainingMinutes? }: the estimate, and what is left (null: worked out again). */
export async function planTime(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needLog(ctx, post)
  const b = parse(z.object({ estimateMinutes: leftOf.optional(), remainingMinutes: leftOf.optional() }), req.body)
  await prisma.socialPost.update({
    where: { id: post.id },
    data: { ...(b.estimateMinutes !== undefined ? { estimateMinutes: b.estimateMinutes || null } : {}), ...(b.remainingMinutes !== undefined ? { remainingMinutes: b.remainingMinutes } : {}) },
  })
  res.json(await timeOf(post.id, ctx))
}

async function entryCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const e = await prisma.socialPostTime.findUnique({ where: { id: req.params.id } })
  if (!e) throw new HttpError(404, 'Entry not found')
  const ctx = await loadSocialByPost(me, e.postId).catch(() => { throw new HttpError(404, 'Entry not found') })
  if (e.userId !== me.id && !ctx.manages) throw new HttpError(403, 'That is someone else’s time.')
  const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: e.postId }, select: { archivedAt: true } })
  needLog(ctx, post)
  return { e, ctx }
}

/** PATCH /api/social/post-time/:id { minutes, note, startedAt } */
export async function updateTime(req: AuthedRequest, res: Response): Promise<void> {
  const { e, ctx } = await entryCtx(req)
  const b = parse(z.object({ minutes: minutesOf.optional(), note: z.string().trim().max(2000).nullable().optional(), startedAt: startOf.optional() }), req.body)
  const start = b.startedAt ? new Date(b.startedAt) : e.startedAt
  if (b.startedAt && start.getTime() > Date.now() + 5 * 60000) throw new HttpError(422, 'The work cannot start in the future.')
  const minutes = b.minutes ?? e.minutes
  await prisma.$transaction(async (tx) => {
    await tx.socialPostTime.update({ where: { id: e.id }, data: { minutes, startedAt: start, ...(b.note !== undefined ? { note: b.note || null } : {}) } })
    await spend(tx, e.postId, minutes - e.minutes)
  })
  res.json(await timeOf(e.postId, ctx))
}

/** DELETE /api/social/post-time/:id: what was said to be left goes back up. */
export async function removeTime(req: AuthedRequest, res: Response): Promise<void> {
  const { e, ctx } = await entryCtx(req)
  await prisma.$transaction(async (tx) => {
    await tx.socialPostTime.delete({ where: { id: e.id } })
    await spend(tx, e.postId, -e.minutes)
  })
  res.json(await timeOf(e.postId, ctx))
}

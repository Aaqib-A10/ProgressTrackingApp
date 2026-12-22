import fs from 'node:fs/promises'
import type { Response } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { parse } from '../lib/pm/http'
import { recordActivity } from '../lib/audit'
import { trunc } from '../lib/pm/pmNotify'
import { BLOCKED_EXT, MAX_FILE_BYTES, cleanName, extOf, removeStored } from '../lib/pm/files'
import { companyTz, tzLabel } from '../lib/time'
import { sendStored, storeBytes } from './pmFilesController'
import { loadSocial, loadSocialById, loadSocialByPost, needManage, needWork, socialMe, type SocialCtx } from '../lib/social/access'
import { FORMATS } from '../lib/social/flow'
import { postDetail } from '../lib/social/read'
import { imageSize, mediaType, storedPath } from '../lib/social/media'
import { sendLight } from '../lib/videoLight'
import { QUEUE_LEAD_MS, VAR_NAME, namesIn, nextFree, slotTimes, type Slot } from '../lib/social/suite'
import { SOCIAL_EVENTS, SOCIAL_EVENT_KEYS, badWebhookUrl, forgetWebhooks, newWebhookSecret, sendAgain, sendTest } from '../lib/webhooks'
import * as P from './socialPostsController'

/**
 * /api/social: what a social project keeps beside its posts, so everything is managed from one place.
 *
 *  - Media library: the project's pictures, videos and documents, used in any post (a post gets its own copy,
 *    so taking a file out of the library never changes a post). Free stock photos when the server has a key.
 *  - Templates: a post's words (and library files) kept under a name, to start a new post from.
 *  - Posting schedule: the times of the week the project posts at, and "Add to queue" (the next free time).
 *  - Hashtag groups and variables for the composer.
 *  - Webhooks of the project: an address that is told when a post is scheduled, out, or failed.
 *  - Several posts at once: archive them, or bring them back.
 */

const projectCtx = async (req: AuthedRequest): Promise<SocialCtx> => loadSocial(await socialMe(req), req.params.slug)
const PERSON = { select: { id: true, name: true } } as const
const optional = (max: number) => z.string().max(max).nullish().transform((v) => (v && v.trim() ? v : null))
const webAddress = z.string().trim().max(1000).nullish().transform((v) => (v ? v : null))
  .refine((v) => !v || /^https?:\/\/\S+$/i.test(v), 'A link starts with http:// or https://')

// ------------------------------------------------------------------ media library

const LIBRARY_MAX = 3000
const sizeFrom = (q: Record<string, unknown>, key: string, max: number): number | null => {
  const n = Number(q[key])
  return Number.isInteger(n) && n > 0 && n <= max ? n : null
}
type MediaRow = { id: string; name: string; mimeType: string | null; size: number; width: number | null; height: number | null; durationMs: number | null; source: string; credit: string | null; creditUrl: string | null; uploadedById: string; uploadedBy: { id: string; name: string }; createdAt: Date }
const kindOfFile = (m: { name: string; mimeType: string | null }): 'image' | 'video' | 'document' => {
  const t = mediaType(m.name) ?? m.mimeType ?? ''
  return /^image\//.test(t) ? 'image' : /^video\//.test(t) ? 'video' : 'document'
}
const mediaOut = (m: MediaRow, ctx: SocialCtx, templates = 0) => ({
  id: m.id, name: m.name, mimeType: mediaType(m.name) ?? m.mimeType, kind: kindOfFile(m), size: m.size, width: m.width, height: m.height, durationMs: m.durationMs,
  source: m.source, credit: m.credit, creditUrl: m.creditUrl, uploadedBy: m.uploadedBy, createdAt: m.createdAt, templates,
  canChange: ctx.brand.isActive && (ctx.manages || (ctx.works && m.uploadedById === ctx.me.id)),
})

/** GET /api/social/projects/:slug/media?q=&kind=image|video|document */
export async function listMedia(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectCtx(req)
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : ''
  const [rows, templates] = await Promise.all([
    prisma.socialMedia.findMany({ where: { brandId: ctx.brand.id, ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}) }, include: { uploadedBy: PERSON }, orderBy: { createdAt: 'desc' }, take: LIBRARY_MAX }),
    prisma.socialTemplate.findMany({ where: { brandId: ctx.brand.id }, select: { mediaIds: true } }),
  ])
  const used = new Map<string, number>()
  for (const t of templates) for (const id of t.mediaIds) used.set(id, (used.get(id) ?? 0) + 1)
  const kind = req.query.kind
  const list = rows.map((m) => mediaOut(m, ctx, used.get(m.id) ?? 0)).filter((m) => (kind === 'image' || kind === 'video' || kind === 'document' ? m.kind === kind : true))
  res.json({ media: list, canAdd: ctx.works && ctx.brand.isActive, stock: !!stockKey() })
}

async function keepInLibrary(ctx: SocialCtx, buf: Buffer, name: string, more: { width?: number | null; height?: number | null; durationMs?: number | null; source?: string; credit?: string | null; creditUrl?: string | null; mimeType?: string | null } = {}) {
  if ((await prisma.socialMedia.count({ where: { brandId: ctx.brand.id } })) >= LIBRARY_MAX) throw new HttpError(422, `A project's library holds ${LIBRARY_MAX.toLocaleString('en')} files: take out what is no longer used`)
  const real = /^image\//.test(mediaType(name) ?? '') ? imageSize(buf) : null
  const storedName = await storeBytes(buf, extOf(name))
  try {
    return await prisma.socialMedia.create({
      data: {
        brandId: ctx.brand.id, name, storedName, mimeType: mediaType(name) ?? more.mimeType ?? 'application/octet-stream', size: buf.length,
        width: real?.width ?? more.width ?? null, height: real?.height ?? more.height ?? null, durationMs: more.durationMs ?? null,
        source: more.source ?? 'UPLOAD', credit: more.credit ?? null, creditUrl: more.creditUrl ?? null, uploadedById: ctx.me.id,
      },
      include: { uploadedBy: PERSON },
    })
  } catch (e) {
    await removeStored([storedName])
    throw e
  }
}

/** POST /api/social/projects/:slug/media?name=&width=&height=&durationMs= (the bytes as the body) */
export async function uploadMedia(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectCtx(req)
  needWork(ctx)
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, 'No file received')
  if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'The file is larger than 25 MB: a larger video is added on the post itself, where it is sent in pieces')
  const name = cleanName(String(req.query.name || ''), 200) || 'file'
  if (BLOCKED_EXT.has(extOf(name))) throw new HttpError(415, 'That file type is not allowed')
  const m = await keepInLibrary(ctx, buf, name, {
    width: sizeFrom(req.query, 'width', 20000), height: sizeFrom(req.query, 'height', 20000), durationMs: sizeFrom(req.query, 'durationMs', 6 * 3600_000),
    mimeType: String(req.headers['content-type'] || '').slice(0, 120) || null,
  })
  res.status(201).json({ item: mediaOut(m, ctx) })
}

async function mediaCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const item = await prisma.socialMedia.findUnique({ where: { id: req.params.id }, include: { uploadedBy: PERSON } })
  if (!item) throw new HttpError(404, 'File not found')
  const ctx = await loadSocialById(me, item.brandId).catch(() => { throw new HttpError(404, 'File not found') })
  return { ctx, item }
}
function needOwnFile(ctx: SocialCtx, item: { uploadedById: string }): void {
  needWork(ctx)
  if (!ctx.manages && item.uploadedById !== ctx.me.id) throw new HttpError(403, 'Only whoever added the file, or someone who runs the project, changes it')
}

/** GET /api/social/library/:id/file (?inline=1 to look at it in the page) */
export async function mediaFile(req: AuthedRequest, res: Response): Promise<void> {
  const { item } = await mediaCtx(req)
  const type = req.query.inline === '1' ? mediaType(item.name) : null
  if (type && /^video\//.test(type)) {
    if (await sendLight(req.query, res, storedPath(item.storedName), item.name, 'private, no-cache')) return
    res.setHeader('Content-Type', type)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'private, no-cache')
    res.setHeader('Content-Disposition', 'inline')
    await new Promise<void>((done) => res.sendFile(storedPath(item.storedName), (err) => { if (err && !res.headersSent) res.status(404).end(); done() }))
    return
  }
  await sendStored(req, res, item.storedName, item.name, 'private, max-age=300, stale-while-revalidate=604800')
}

/** PATCH /api/social/library/:id { name } */
export async function renameMedia(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, item } = await mediaCtx(req)
  needOwnFile(ctx, item)
  const d = parse(z.object({ name: z.string().trim().min(1, 'Give the file a name').max(200) }), req.body)
  // The ending says what the file is: it stays.
  const ext = extOf(item.name)
  const base = cleanName(d.name, 200).replace(/\.[A-Za-z0-9]{1,8}$/, '') || 'file'
  const m = await prisma.socialMedia.update({ where: { id: item.id }, data: { name: ext ? `${base}.${ext}` : base }, include: { uploadedBy: PERSON } })
  res.json({ item: mediaOut(m, ctx) })
}

/** DELETE /api/social/library/:id: out of the library. Posts that used it keep their own copy; templates lose it. */
export async function removeMedia(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, item } = await mediaCtx(req)
  needOwnFile(ctx, item)
  const templates = await prisma.socialTemplate.findMany({ where: { brandId: ctx.brand.id, mediaIds: { has: item.id } }, select: { id: true, mediaIds: true } })
  await prisma.$transaction(async (tx) => {
    for (const t of templates) await tx.socialTemplate.update({ where: { id: t.id }, data: { mediaIds: t.mediaIds.filter((id) => id !== item.id) } })
    await tx.socialMedia.delete({ where: { id: item.id } })
  })
  await removeStored([item.storedName])
  res.status(204).end()
}

/** A copy of library files on a post, in the order asked for. Says how many went on. */
async function copyToPost(ctx: SocialCtx, postId: string, mediaIds: string[]): Promise<number> {
  const rows = await prisma.socialMedia.findMany({ where: { id: { in: mediaIds }, brandId: ctx.brand.id } })
  const byId = new Map(rows.map((r) => [r.id, r]))
  let n = 0
  for (const id of mediaIds) {
    const m = byId.get(id)
    if (!m) continue
    const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: postId } })
    await P.nextSlot(post)
    const buf = await fs.readFile(storedPath(m.storedName)).catch(() => null)
    if (!buf) throw new HttpError(404, `"${trunc(m.name, 60)}" is missing on the server`)
    const storedName = await storeBytes(buf, extOf(m.name))
    try {
      await P.addAsset(ctx, post, { name: m.name, storedName, mimeType: mediaType(m.name) ?? m.mimeType ?? undefined, size: m.size, role: 'MEDIA', width: m.width, height: m.height, durationMs: m.durationMs })
    } catch (e) {
      await removeStored([storedName])
      throw e
    }
    n++
  }
  return n
}

/** POST /api/social/posts/:id/assets/library { mediaIds }: files of the library onto the post's creative. */
export async function fromLibrary(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await P.postCtx(req)
  P.needEdit(ctx, post)
  await P.needQuiet(post.id)
  const d = parse(z.object({ mediaIds: z.array(z.string().min(1)).min(1, 'Pick a file').max(20) }), req.body)
  const added = await copyToPost(ctx, post.id, [...new Set(d.mediaIds)])
  if (!added) throw new HttpError(404, 'Those files are not in this project\'s library')
  res.status(201).json({ post: await postDetail(ctx.me, post.id) })
}

/** POST /api/social/assets/:id/library: keep a file of a post in the project's library. */
export async function toLibrary(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, asset } = await P.assetCtx(req)
  needWork(ctx)
  if (!asset.storedName) throw new HttpError(422, 'This is a link, not a file')
  // Asked of the row first: a post's video can be ten times what the library takes, and is not read to find that out.
  if ((asset.size ?? 0) > MAX_FILE_BYTES) throw new HttpError(413, 'The library takes files up to 25 MB')
  const buf = await fs.readFile(storedPath(asset.storedName)).catch(() => null)
  if (!buf) throw new HttpError(404, 'File missing on server')
  if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'The library takes files up to 25 MB')
  const m = await keepInLibrary(ctx, buf, asset.name, { width: asset.width, height: asset.height, durationMs: asset.durationMs, mimeType: asset.mimeType })
  res.status(201).json({ item: mediaOut(m, ctx) })
}

// ---------- free stock photos (Pexels), when the server has a key

type WebAnswer = globalThis.Response
type Fetcher = (url: string, init?: RequestInit) => Promise<WebAnswer>
let stockFetcher: Fetcher | null = null
/** Tests: answer in place of the stock site. `null` puts the real one back. */
export function setStockFetch(f: Fetcher | null): void { stockFetcher = f }
const stockKey = (): string => (process.env.PEXELS_API_KEY || '').trim()
async function stockCall(url: string, init?: RequestInit): Promise<WebAnswer> {
  const f = stockFetcher ?? (process.env.NODE_ENV === 'test' ? null : (fetch as unknown as Fetcher))
  if (!f) throw new HttpError(503, 'No stock site in tests')
  try { return await f(url, { ...init, signal: AbortSignal.timeout(20_000) }) } catch { throw new HttpError(502, 'The stock photo site did not answer: try again') }
}
type StockPhoto = { id: number; width: number; height: number; url: string; photographer: string; photographer_url: string; alt?: string; src: Record<string, string> }
const STOCK_PER_MINUTE = 30
/** When each person searched, in the last minute (kept in memory: a restart forgets it, which is fine). */
const stockAsked = new Map<string, number[]>()
const stockOut = (p: StockPhoto) =>({ id: p.id, width: p.width, height: p.height, thumb: p.src?.medium ?? p.src?.small ?? null, preview: p.src?.large ?? null, credit: p.photographer, creditUrl: p.photographer_url, page: p.url, alt: p.alt ?? '' })

/** GET /api/social/stock?q=&page=: free photos to search (only the words typed are sent to the stock site). */
export async function stockSearch(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const key = stockKey()
  if (!key) { res.json({ on: false, photos: [], more: false }); return }
  // The server's key has a quota at the stock site that everyone shares: one person does not use it up.
  const now = Date.now()
  const mine = (stockAsked.get(me.id) ?? []).filter((t) => now - t < 60_000)
  if (mine.length >= STOCK_PER_MINUTE) throw new HttpError(429, 'That is a lot of searches: wait a minute, then search again')
  mine.push(now)
  stockAsked.set(me.id, mine)
  if (stockAsked.size > 5000) for (const [id, times] of stockAsked) if (!times.some((t) => now - t < 60_000)) stockAsked.delete(id)
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : ''
  const page = Math.min(50, Math.max(1, Number(req.query.page) || 1))
  const url = q ? `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=30&page=${page}` : `https://api.pexels.com/v1/curated?per_page=30&page=${page}`
  const r = await stockCall(url, { headers: { Authorization: key } })
  if (!r.ok) throw new HttpError(502, r.status === 429 ? 'The stock photo site is busy: try again in a minute' : 'The stock photo site refused the search')
  const body = (await r.json().catch(() => ({}))) as { photos?: StockPhoto[]; next_page?: string }
  res.json({ on: true, photos: (body.photos ?? []).filter((p) => p && p.src).map(stockOut), more: !!body.next_page })
}

/** POST /api/social/projects/:slug/media/stock { id }: a stock photo into the library, with who made it. */
export async function stockSave(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectCtx(req)
  needWork(ctx)
  const key = stockKey()
  if (!key) throw new HttpError(409, 'Stock photos are not set up on this server')
  const d = parse(z.object({ id: z.number().int().positive() }), req.body)
  const r = await stockCall(`https://api.pexels.com/v1/photos/${d.id}`, { headers: { Authorization: key } })
  if (!r.ok) throw new HttpError(r.status === 404 ? 404 : 502, r.status === 404 ? 'That photo is no longer there' : 'The stock photo site refused')
  const p = (await r.json().catch(() => null)) as StockPhoto | null
  const from = p?.src?.large2x ?? p?.src?.large ?? p?.src?.original
  let host = ''
  try { host = new URL(String(from)).hostname } catch { /* not an address */ }
  // Only from the stock site's own picture server, whatever its answer names.
  if (!p || !from || host !== 'images.pexels.com') throw new HttpError(502, 'The stock photo site gave no picture')
  const file = await stockCall(from)
  if (!file.ok) throw new HttpError(502, 'The picture could not be fetched')
  const buf = Buffer.from(await file.arrayBuffer())
  if (!buf.length || buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'That picture is larger than 25 MB')
  const size = imageSize(buf)
  if (!size) throw new HttpError(502, 'What came back is not a picture')
  const ext = buf[0] === 0x89 ? 'png' : buf.toString('ascii', 0, 4) === 'RIFF' ? 'webp' : 'jpg'
  const m = await keepInLibrary(ctx, buf, `pexels-${p.id}.${ext}`, { source: 'STOCK', credit: String(p.photographer || '').slice(0, 200) || null, creditUrl: String(p.photographer_url || '').slice(0, 500) || null })
  res.status(201).json({ item: mediaOut(m, ctx) })
}

// ------------------------------------------------------------------ templates

const TEMPLATES_MAX = 300
const templateFields = {
  name: z.string().trim().min(1, 'Give the template a name').max(120),
  format: z.enum(FORMATS),
  caption: optional(40000),
  hashtags: optional(2000),
  firstComment: optional(8000),
  link: webAddress,
  mediaIds: z.array(z.string().min(1)).max(20),
}
type TemplateRow = { id: string; name: string; format: string; caption: string | null; hashtags: string | null; firstComment: string | null; link: string | null; mediaIds: string[]; createdById: string; createdBy: { id: string; name: string }; createdAt: Date; updatedAt: Date }

async function templatesOut(ctx: SocialCtx, rows: TemplateRow[]) {
  const ids = [...new Set(rows.flatMap((r) => r.mediaIds))]
  const media = ids.length ? await prisma.socialMedia.findMany({ where: { id: { in: ids }, brandId: ctx.brand.id }, include: { uploadedBy: PERSON } }) : []
  const byId = new Map(media.map((m) => [m.id, mediaOut(m, ctx)]))
  return rows.map((t) => ({
    id: t.id, name: t.name, format: t.format, caption: t.caption, hashtags: t.hashtags, firstComment: t.firstComment, link: t.link,
    media: t.mediaIds.map((id) => byId.get(id)).filter((m): m is NonNullable<typeof m> => !!m),
    createdBy: t.createdBy, createdAt: t.createdAt, updatedAt: t.updatedAt,
    canChange: ctx.brand.isActive && (ctx.manages || (ctx.works && t.createdById === ctx.me.id)),
  }))
}
const ownMedia = async (ctx: SocialCtx, ids: string[]): Promise<string[]> => {
  const unique = [...new Set(ids)]
  if (!unique.length) return []
  const have = new Set((await prisma.socialMedia.findMany({ where: { id: { in: unique }, brandId: ctx.brand.id }, select: { id: true } })).map((m) => m.id))
  return unique.filter((id) => have.has(id))
}

/** GET /api/social/projects/:slug/templates */
export async function listTemplates(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectCtx(req)
  const rows = await prisma.socialTemplate.findMany({ where: { brandId: ctx.brand.id }, include: { createdBy: PERSON }, orderBy: { updatedAt: 'desc' }, take: TEMPLATES_MAX })
  res.json({ templates: await templatesOut(ctx, rows), canAdd: ctx.works && ctx.brand.isActive })
}

/** POST /api/social/projects/:slug/templates */
export async function createTemplate(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectCtx(req)
  needWork(ctx)
  const d = parse(z.object({ ...templateFields, format: templateFields.format.default('IMAGE'), mediaIds: templateFields.mediaIds.default([]) }).partial({ caption: true, hashtags: true, firstComment: true, link: true }), req.body)
  if ((await prisma.socialTemplate.count({ where: { brandId: ctx.brand.id } })) >= TEMPLATES_MAX) throw new HttpError(422, `A project keeps ${TEMPLATES_MAX} templates: take out one that is no longer used`)
  const t = await prisma.socialTemplate.create({
    data: { brandId: ctx.brand.id, name: d.name, format: d.format, caption: d.caption ?? null, hashtags: d.hashtags ?? null, firstComment: d.firstComment ?? null, link: d.link ?? null, mediaIds: await ownMedia(ctx, d.mediaIds), createdById: ctx.me.id },
    include: { createdBy: PERSON },
  })
  res.status(201).json({ template: (await templatesOut(ctx, [t]))[0] })
}

async function templateCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const template = await prisma.socialTemplate.findUnique({ where: { id: req.params.id }, include: { createdBy: PERSON } })
  if (!template) throw new HttpError(404, 'Template not found')
  const ctx = await loadSocialById(me, template.brandId).catch(() => { throw new HttpError(404, 'Template not found') })
  return { ctx, template }
}
function needOwnTemplate(ctx: SocialCtx, t: { createdById: string }): void {
  needWork(ctx)
  if (!ctx.manages && t.createdById !== ctx.me.id) throw new HttpError(403, 'Only whoever made the template, or someone who runs the project, changes it')
}

/** PATCH /api/social/templates/:id */
export async function updateTemplate(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, template } = await templateCtx(req)
  needOwnTemplate(ctx, template)
  const d = parse(z.object(templateFields).partial(), req.body)
  const t = await prisma.socialTemplate.update({
    where: { id: template.id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}), ...(d.format !== undefined ? { format: d.format } : {}),
      ...(d.caption !== undefined ? { caption: d.caption } : {}), ...(d.hashtags !== undefined ? { hashtags: d.hashtags } : {}),
      ...(d.firstComment !== undefined ? { firstComment: d.firstComment } : {}), ...(d.link !== undefined ? { link: d.link } : {}),
      ...(d.mediaIds !== undefined ? { mediaIds: await ownMedia(ctx, d.mediaIds) } : {}),
    },
    include: { createdBy: PERSON },
  })
  res.json({ template: (await templatesOut(ctx, [t]))[0] })
}

/** DELETE /api/social/templates/:id */
export async function removeTemplate(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, template } = await templateCtx(req)
  needOwnTemplate(ctx, template)
  await prisma.socialTemplate.delete({ where: { id: template.id } })
  res.status(204).end()
}

/** POST /api/social/posts/:id/template { name }: keep this post's words and files as a template. */
export async function saveAsTemplate(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await P.postCtx(req)
  needWork(ctx)
  const d = parse(z.object({ name: z.string().trim().min(1, 'Give the template a name').max(120) }), req.body)
  if ((await prisma.socialTemplate.count({ where: { brandId: ctx.brand.id } })) >= TEMPLATES_MAX) throw new HttpError(422, `A project keeps ${TEMPLATES_MAX} templates: take out one that is no longer used`)
  // The files that would go out (the newest round), kept in the library so the template has them.
  const assets = await prisma.socialAsset.findMany({ where: { postId: post.id, role: 'MEDIA', storedName: { not: null } }, orderBy: [{ round: 'desc' }, { position: 'asc' }] })
  const latest = assets.length ? assets[0].round : 0
  // Only what the library takes, asked of the rows: a 250 MB video is not read to learn it is too large.
  const fitting = assets.filter((x) => x.round === latest && x.size <= MAX_FILE_BYTES).slice(0, 20)
  // Room for all of them is asked before the first copy, so a full library leaves no copies without a template.
  if (fitting.length && (await prisma.socialMedia.count({ where: { brandId: ctx.brand.id } })) + fitting.length > LIBRARY_MAX) throw new HttpError(422, `The project's library has no room for this post's ${fitting.length === 1 ? 'file' : `${fitting.length} files`} (it holds ${LIBRARY_MAX.toLocaleString('en')}): take out what is no longer used`)
  const mediaIds: string[] = []
  for (const a of fitting) {
    const buf = await fs.readFile(storedPath(a.storedName!)).catch(() => null)
    if (!buf || buf.length > MAX_FILE_BYTES) continue
    mediaIds.push((await keepInLibrary(ctx, buf, a.name, { width: a.width, height: a.height, durationMs: a.durationMs, mimeType: a.mimeType })).id)
  }
  const t = await prisma.socialTemplate.create({
    data: { brandId: ctx.brand.id, name: d.name, format: post.format, caption: post.caption, hashtags: post.hashtags, firstComment: post.firstComment, link: post.link, mediaIds, createdById: ctx.me.id },
    include: { createdBy: PERSON },
  })
  res.status(201).json({ template: (await templatesOut(ctx, [t]))[0] })
}

/** POST /api/social/templates/:id/use { title }: a new draft with the template's words and files. */
export async function useTemplate(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, template } = await templateCtx(req)
  needWork(ctx)
  const d = parse(z.object({ title: z.string().trim().max(140).optional() }), req.body ?? {})
  const top = await prisma.socialPost.aggregate({ where: { brandId: ctx.brand.id, stage: 'DRAFT', archivedAt: null }, _min: { position: true } })
  const post = await prisma.$transaction(async (tx) => {
    const p = await tx.socialPost.create({
      data: {
        brandId: ctx.brand.id, title: d.title || template.name.slice(0, 140), format: template.format, stage: 'DRAFT',
        caption: template.caption, hashtags: template.hashtags, firstComment: template.firstComment, link: template.link,
        createdById: ctx.me.id, ownerId: ctx.me.id, position: (top._min.position ?? 1) - 1,
      },
    })
    await tx.socialPostEvent.create({ data: { brandId: ctx.brand.id, postId: p.id, postTitle: p.title, type: 'CREATED', actorId: ctx.me.id, note: `From the template "${trunc(template.name, 80)}"` } })
    return p
  })
  // The files come after the post exists; one that is missing on the server does not stop the post.
  if (template.mediaIds.length) await copyToPost(ctx, post.id, template.mediaIds).catch((e) => { console.error('[social-template] files', e instanceof Error ? e.message : e) })
  res.status(201).json({ post: await postDetail(ctx.me, post.id) })
}

// ------------------------------------------------------------------ posting schedule and the queue

const SLOTS_MAX = 100
const QUEUE_DAYS = 14

async function scheduleOut(ctx: SocialCtx) {
  const zone = companyTz()
  const now = new Date()
  const [slots, posts] = await Promise.all([
    prisma.socialSlot.findMany({ where: { brandId: ctx.brand.id }, select: { id: true, weekday: true, minute: true }, orderBy: [{ weekday: 'asc' }, { minute: 'asc' }] }),
    prisma.socialPost.findMany({ where: { brandId: ctx.brand.id, archivedAt: null, stage: 'SCHEDULED', scheduledAt: { gte: now } }, select: { id: true, title: true, scheduledAt: true }, orderBy: { scheduledAt: 'asc' }, take: 500 }),
  ])
  const at = (d: Date) => Math.floor(d.getTime() / 60000)
  // Two posts can be on the same minute (one of them given that time by hand): each has its own line.
  const byMinute = new Map<number, typeof posts>()
  for (const p of posts) if (p.scheduledAt) byMinute.set(at(p.scheduledAt), [...(byMinute.get(at(p.scheduledAt)) ?? []), p])
  const times = slotTimes(slots, zone, now, QUEUE_DAYS)
  const inSlot = new Set(times.map(at))
  const queue = [
    ...times.flatMap((t) => {
      const here = byMinute.get(at(t)) ?? []
      return here.length ? here.map((p) => ({ at: t, slot: true, post: { id: p.id, title: p.title } as { id: string; title: string } | null })) : [{ at: t, slot: true, post: null }]
    }),
    // Scheduled at a time of its own, outside the posting times.
    ...posts.filter((p) => p.scheduledAt && !inSlot.has(at(p.scheduledAt)) && p.scheduledAt.getTime() < now.getTime() + QUEUE_DAYS * 86400000).map((p) => ({ at: p.scheduledAt!, slot: false, post: { id: p.id, title: p.title } })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime())
  const next = nextFree(slots, zone, new Date(now.getTime() + QUEUE_LEAD_MS), posts.map((p) => p.scheduledAt!).filter(Boolean))
  return { timezone: zone, timezoneLabel: tzLabel(zone), slots, queue, next, canEdit: ctx.manages && ctx.brand.isActive }
}

/** GET /api/social/projects/:slug/schedule: the posting times, and the next two weeks of them with what is in each. */
export async function getSchedule(req: AuthedRequest, res: Response): Promise<void> {
  res.json(await scheduleOut(await projectCtx(req)))
}

/** PUT /api/social/projects/:slug/schedule { slots: [{ weekday, minute }] }: the posting times, all of them at once. */
export async function saveSchedule(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectCtx(req)
  needManage(ctx)
  needWork(ctx)
  const d = parse(z.object({ slots: z.array(z.object({ weekday: z.number().int().min(1).max(7), minute: z.number().int().min(0).max(1439) })).max(SLOTS_MAX, `A project has ${SLOTS_MAX} posting times at most`) }), req.body)
  const want = new Map<string, Slot>(d.slots.map((s) => [`${s.weekday}:${s.minute}`, s]))
  await prisma.$transaction(async (tx) => {
    await tx.socialSlot.deleteMany({ where: { brandId: ctx.brand.id } })
    if (want.size) await tx.socialSlot.createMany({ data: [...want.values()].map((s) => ({ brandId: ctx.brand.id, weekday: s.weekday, minute: s.minute })) })
  })
  res.json(await scheduleOut(ctx))
}

/** POST /api/social/posts/:id/queue: schedule the post at the project's next free posting time. */
export async function queuePost(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await P.postCtx(req)
  // One at a time per project: two people pressing "Add to queue" in the same moment would both be given the
  // same free time. The second waits until the first post has its time, and then gets the one after it. The
  // turn is taken in this process first (so the ones waiting hold no database connection), then in the database
  // (so a second copy of the server would wait too).
  await inTurn(`social-queue:${ctx.brand.id}`, () => prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`social-queue:${ctx.brand.id}`}))`
    // Read on the connection that holds the turn (one after the other: a transaction is one connection), so a
    // press waits for no second connection before the step itself.
    const slots = await tx.socialSlot.findMany({ where: { brandId: ctx.brand.id }, select: { weekday: true, minute: true } })
    const taken = await tx.socialPost.findMany({ where: { brandId: ctx.brand.id, archivedAt: null, stage: 'SCHEDULED', scheduledAt: { gte: new Date() }, NOT: { id: post.id } }, select: { scheduledAt: true }, orderBy: { scheduledAt: 'asc' }, take: 1000 })
    if (!slots.length) throw new HttpError(422, 'This project has no posting times yet: add them under Posting Schedule')
    const at = nextFree(slots, companyTz(), new Date(Date.now() + QUEUE_LEAD_MS), taken.map((t) => t.scheduledAt!).filter(Boolean))
    if (!at) throw new HttpError(422, 'Every posting time of the next two months is taken: add posting times, or pick a time yourself')
    // The same step as picking the time by hand: the same checks, history and sending.
    req.body = { step: 'SCHEDULE', scheduledAt: at.toISOString() }
    await P.step(req, res)
  }, { maxWait: 15_000, timeout: 30_000 }))
}

const turns = new Map<string, Promise<unknown>>()
/** Run `work` after whatever was asked under the same key before it has ended (well or badly). */
async function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const mine = (turns.get(key) ?? Promise.resolve()).then(work, work)
  const tail = mine.catch(() => undefined)
  turns.set(key, tail)
  try { return await mine } finally { if (turns.get(key) === tail) turns.delete(key) }
}

// ------------------------------------------------------------------ hashtag groups and variables

const SNIPPETS_MAX = 200
const KINDS = ['HASHTAGS', 'VARIABLE'] as const
const snippetOut = (s: { id: string; kind: string; name: string; body: string; updatedAt: Date }) => ({ id: s.id, kind: s.kind, name: s.name, body: s.body, updatedAt: s.updatedAt })
const tidyTags = (body: string): string => [...new Set(body.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean).map((t) => (t.startsWith('#') ? t : `#${t}`)))].join(' ')

function checkSnippet(kind: string, name: string, body: string): { name: string; body: string } {
  if (kind === 'VARIABLE') {
    if (!VAR_NAME.test(name)) throw new HttpError(422, 'A variable\'s name is one word of letters, digits, - and _, starting with a letter (it is written {{name}} in a caption)')
    if (!body.trim()) throw new HttpError(422, 'Give the variable its text')
    return { name, body: body.trim() }
  }
  const tags = tidyTags(body)
  if (!tags) throw new HttpError(422, 'Add at least one hashtag')
  return { name, body: tags }
}
async function nameFree(brandId: string, kind: string, name: string, notId?: string): Promise<void> {
  const clash = await prisma.socialSnippet.findFirst({ where: { brandId, kind, name: { equals: name, mode: 'insensitive' }, ...(notId ? { NOT: { id: notId } } : {}) }, select: { id: true } })
  if (clash) throw new HttpError(409, kind === 'VARIABLE' ? 'This project already has a variable of that name' : 'This project already has a hashtag group of that name')
}

/** GET /api/social/projects/:slug/snippets */
export async function listSnippets(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectCtx(req)
  const rows = await prisma.socialSnippet.findMany({ where: { brandId: ctx.brand.id }, orderBy: { name: 'asc' } })
  res.json({ hashtags: rows.filter((r) => r.kind === 'HASHTAGS').map(snippetOut), variables: rows.filter((r) => r.kind === 'VARIABLE').map(snippetOut), canEdit: ctx.works && ctx.brand.isActive })
}

/** POST /api/social/projects/:slug/snippets { kind, name, body } */
export async function createSnippet(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectCtx(req)
  needWork(ctx)
  const d = parse(z.object({ kind: z.enum(KINDS), name: z.string().trim().min(1, 'Give it a name').max(60), body: z.string().max(4000) }), req.body)
  const clean = checkSnippet(d.kind, d.name, d.body)
  if ((await prisma.socialSnippet.count({ where: { brandId: ctx.brand.id } })) >= SNIPPETS_MAX) throw new HttpError(422, `A project keeps ${SNIPPETS_MAX} hashtag groups and variables`)
  await nameFree(ctx.brand.id, d.kind, clean.name)
  const s = await prisma.socialSnippet.create({ data: { brandId: ctx.brand.id, kind: d.kind, name: clean.name, body: clean.body, createdById: ctx.me.id } })
  // A {{name}} that went out as typed until now goes out as this text from now on.
  const held = d.kind === 'VARIABLE' ? await holdPostsUsing(ctx, [clean.name]) : 0
  res.status(201).json({ snippet: snippetOut(s), held })
}

/**
 * A variable was added, changed or taken away, so the posts that name it would go out with other words than the
 * ones that were approved. Every approved or scheduled post of the project that uses it is marked "changed after
 * approval" (Metriq does not send such a post until it is approved again) and its approver is told, exactly as
 * when someone changes the caption itself. Answers how many posts that was.
 */
async function holdPostsUsing(ctx: SocialCtx, names: string[]): Promise<number> {
  const wanted = new Set(names.map((n) => n.toLowerCase()))
  const posts = await prisma.socialPost.findMany({
    where: { brandId: ctx.brand.id, archivedAt: null, stage: { in: ['APPROVED', 'SCHEDULED'] }, changedAfterApproval: false },
    include: { targets: { select: { caption: true } } },
    take: 2000,
  })
  const uses = (text: string | null) => namesIn(text).some((n) => wanted.has(n))
  let held = 0
  for (const post of posts) {
    if (![post.caption, post.hashtags, post.firstComment, ...post.targets.map((t) => t.caption)].some(uses)) continue
    const what = `the variable ${names.map((n) => `{{${n}}}`).join(' / ')}`
    const flagged = await prisma.$transaction((tx) => P.flagChanged(tx, ctx, post, what))
    if (!flagged) continue
    held += 1
    await P.tellChanged(ctx, post, what).catch(() => undefined)
  }
  return held
}

async function snippetCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const snippet = await prisma.socialSnippet.findUnique({ where: { id: req.params.id } })
  if (!snippet) throw new HttpError(404, 'Not found')
  const ctx = await loadSocialById(me, snippet.brandId).catch(() => { throw new HttpError(404, 'Not found') })
  needWork(ctx)
  return { ctx, snippet }
}

/** PATCH /api/social/snippets/:id { name, body } */
export async function updateSnippet(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, snippet } = await snippetCtx(req)
  const d = parse(z.object({ name: z.string().trim().min(1).max(60).optional(), body: z.string().max(4000).optional() }), req.body)
  const clean = checkSnippet(snippet.kind, d.name ?? snippet.name, d.body ?? snippet.body)
  await nameFree(ctx.brand.id, snippet.kind, clean.name, snippet.id)
  const s = await prisma.socialSnippet.update({ where: { id: snippet.id }, data: clean })
  // Its text or its name changed: the approved posts that use the old name or the new one go out differently.
  const renamed = clean.name.toLowerCase() !== snippet.name.toLowerCase()
  const held = snippet.kind === 'VARIABLE' && (renamed || clean.body !== snippet.body) ? await holdPostsUsing(ctx, renamed ? [snippet.name, clean.name] : [clean.name]) : 0
  res.json({ snippet: snippetOut(s), held })
}

/** DELETE /api/social/snippets/:id (a variable taken away: the posts that use it would go out with {{name}} as typed, so they are held) */
export async function removeSnippet(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, snippet } = await snippetCtx(req)
  await prisma.socialSnippet.delete({ where: { id: snippet.id } })
  const held = snippet.kind === 'VARIABLE' ? await holdPostsUsing(ctx, [snippet.name]) : 0
  res.json({ held })
}

// ------------------------------------------------------------------ webhooks of a project

const HOOKS_MAX = 10
type HookRow = { id: string; name: string | null; url: string; events: string[]; active: boolean; failCount: number; lastStatus: number | null; lastAt: Date | null; createdAt: Date }
const hookOut = (w: HookRow) => ({ id: w.id, name: w.name ?? '', url: w.url, events: w.events, active: w.active, failCount: w.failCount, lastStatus: w.lastStatus, lastAt: w.lastAt, createdAt: w.createdAt })
const hookFields = {
  name: z.string().trim().min(1, 'Give the webhook a name').max(80),
  url: z.string().trim().min(1, 'Enter the address').max(500),
  events: z.array(z.enum(SOCIAL_EVENT_KEYS as [string, ...string[]])).min(1, 'Pick at least one event'),
}

async function hooksCtx(req: AuthedRequest): Promise<SocialCtx> {
  const ctx = await projectCtx(req)
  needManage(ctx)
  return ctx
}
async function hookCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const hook = await prisma.webhook.findUnique({ where: { id: req.params.id } })
  if (!hook || !hook.brandId) throw new HttpError(404, 'Webhook not found')
  const ctx = await loadSocialById(me, hook.brandId).catch(() => { throw new HttpError(404, 'Webhook not found') })
  needManage(ctx)
  return { ctx, hook }
}

/** GET /api/social/projects/:slug/webhooks (for whoever runs the project) */
export async function listHooks(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await hooksCtx(req)
  const hooks = await prisma.webhook.findMany({ where: { brandId: ctx.brand.id }, orderBy: { createdAt: 'desc' } })
  res.json({ webhooks: hooks.map(hookOut), events: SOCIAL_EVENT_KEYS.map((key) => ({ key, label: SOCIAL_EVENTS[key] })), max: HOOKS_MAX })
}

/** POST /api/social/projects/:slug/webhooks { name, url, events }: its secret is in this answer only. */
export async function createHook(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await hooksCtx(req)
  needWork(ctx)
  const d = parse(z.object(hookFields), req.body)
  const bad = badWebhookUrl(d.url)
  if (bad) throw new HttpError(400, bad)
  if ((await prisma.webhook.count({ where: { brandId: ctx.brand.id } })) >= HOOKS_MAX) throw new HttpError(409, `A project can have ${HOOKS_MAX} webhooks. Remove one that is no longer used.`)
  const secret = newWebhookSecret()
  const w = await prisma.webhook.create({ data: { brandId: ctx.brand.id, name: d.name, url: d.url, events: [...new Set(d.events)], secret, createdById: ctx.me.id } })
  forgetWebhooks(ctx.me.companyId)
  await recordActivity(ctx.me.id, 'CREATE', 'Webhook', w.id, { after: { summary: `Added the webhook "${d.name}" to ${new URL(w.url).host} for the social project ${ctx.brand.name}` } })
  res.status(201).json({ webhook: hookOut(w), secret })
}

/** PATCH /api/social/webhooks/:id { name, url, events, active }: change it, or switch it on again after failures. */
export async function updateHook(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, hook } = await hookCtx(req)
  const d = parse(z.object({ ...hookFields, active: z.boolean() }).partial(), req.body)
  if (d.url) { const bad = badWebhookUrl(d.url); if (bad) throw new HttpError(400, bad) }
  const w = await prisma.webhook.update({
    where: { id: hook.id },
    data: { ...(d.name ? { name: d.name } : {}), ...(d.url ? { url: d.url } : {}), ...(d.events ? { events: [...new Set(d.events)] } : {}), ...(d.active !== undefined ? { active: d.active, ...(d.active ? { failCount: 0 } : {}) } : {}) },
  })
  forgetWebhooks(ctx.me.companyId)
  res.json({ webhook: hookOut(w) })
}

/** POST /api/social/webhooks/:id/secret: a new secret (the old one stops working at once). Shown in this answer only. */
export async function newHookSecret(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, hook } = await hookCtx(req)
  const secret = newWebhookSecret()
  const w = await prisma.webhook.update({ where: { id: hook.id }, data: { secret } })
  forgetWebhooks(ctx.me.companyId)
  await recordActivity(ctx.me.id, 'UPDATE', 'Webhook', w.id, { after: { summary: `Changed the secret of the webhook "${w.name ?? new URL(w.url).host}" of ${ctx.brand.name}` } })
  res.json({ webhook: hookOut(w), secret })
}

/** DELETE /api/social/webhooks/:id */
export async function removeHook(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, hook } = await hookCtx(req)
  await prisma.webhook.delete({ where: { id: hook.id } })
  forgetWebhooks(ctx.me.companyId)
  await recordActivity(ctx.me.id, 'DELETE', 'Webhook', hook.id, { before: { summary: `Removed the webhook "${hook.name ?? new URL(hook.url).host}" of the social project ${ctx.brand.name}` } })
  res.status(204).end()
}

/** POST /api/social/webhooks/:id/test: send a test message now and say whether the address answered. */
export async function testHook(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, hook } = await hookCtx(req)
  const ok = await sendTest(ctx.me.companyId, hook)
  const last = await prisma.webhookDelivery.findFirst({ where: { webhookId: hook.id }, orderBy: { createdAt: 'desc' } })
  res.json({ ok, status: last?.status ?? null, error: last?.error ?? null })
}

/** GET /api/social/webhooks/:id/deliveries?state=ok|failed: the last 100 messages sent to it. */
export async function hookDeliveries(req: AuthedRequest, res: Response): Promise<void> {
  const { hook } = await hookCtx(req)
  const state = req.query.state
  const rows = await prisma.webhookDelivery.findMany({ where: { webhookId: hook.id, ...(state === 'ok' ? { ok: true } : state === 'failed' ? { ok: false } : {}) }, orderBy: { createdAt: 'desc' }, take: 100 })
  res.json({ deliveries: rows.map((d) => ({ id: d.id, event: d.event, ok: d.ok, status: d.status, error: d.error, durationMs: d.durationMs, createdAt: d.createdAt, body: d.body, canResend: !!d.body })) })
}

/** POST /api/social/webhook-deliveries/:id/resend: send a kept message once more, as it was. */
export async function resendDelivery(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const d = await prisma.webhookDelivery.findUnique({ where: { id: req.params.id }, include: { webhook: true } })
  if (!d || !d.webhook.brandId) throw new HttpError(404, 'Not found')
  const ctx = await loadSocialById(me, d.webhook.brandId).catch(() => { throw new HttpError(404, 'Not found') })
  needManage(ctx)
  if (!d.body) throw new HttpError(409, 'What was sent was not kept, so it cannot be sent again')
  const ok = await sendAgain(me.companyId, d.webhook, d.event, d.body)
  const last = await prisma.webhookDelivery.findFirst({ where: { webhookId: d.webhookId }, orderBy: { createdAt: 'desc' } })
  res.json({ ok, status: last?.status ?? null, error: last?.error ?? null })
}

// ------------------------------------------------------------------ several posts at once

/** POST /api/social/posts/bulk { ids, action: "archive" | "restore" }: says what was done and what was left, with why. */
export async function bulk(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const d = parse(z.object({ ids: z.array(z.string().min(1)).min(1, 'Pick a post').max(100), action: z.enum(['archive', 'restore']) }), req.body)
  const done: string[] = []
  const skipped: { id: string; title: string; why: string }[] = []
  for (const id of [...new Set(d.ids)]) {
    const post = await prisma.socialPost.findUnique({ where: { id } })
    const ctx = post ? await loadSocialByPost(me, id).catch(() => null) : null
    if (!post || !ctx) { skipped.push({ id, title: '', why: 'Not found' }); continue }
    try {
      needWork(ctx)
      if (d.action === 'archive') {
        const own = post.stage === 'DRAFT' && (post.ownerId === me.id || post.createdById === me.id)
        if (!ctx.manages && !own) throw new HttpError(403, 'Only someone who runs the project archives a post that is past draft')
        if (!post.archivedAt) {
          await P.needQuiet(post.id, 'archive it once it is out')
          await prisma.socialPost.update({ where: { id: post.id }, data: { archivedAt: new Date() } })
          await recordActivity(me.id, 'social.post.archive', 'SocialPost', post.id, { after: { summary: `Archived the post "${trunc(post.title, 60)}" of ${ctx.brand.name}` } })
        }
      } else {
        // The same rule as archiving: its owner while it is a draft, whoever runs the project after that.
        const own = post.stage === 'DRAFT' && (post.ownerId === me.id || post.createdById === me.id)
        if (!ctx.manages && !own) throw new HttpError(403, 'Only someone who runs the project brings back a post that is past draft')
        if (post.archivedAt) await prisma.socialPost.update({ where: { id: post.id }, data: { archivedAt: null } })
      }
      done.push(id)
    } catch (e) {
      skipped.push({ id, title: post.title, why: e instanceof HttpError ? e.message : 'It could not be done' })
      if (!(e instanceof HttpError)) console.error('[social-bulk]', e)
    }
  }
  res.json({ done, skipped })
}

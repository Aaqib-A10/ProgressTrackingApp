import type { Request, Response } from 'express'
import { randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { PmFile, PmFileLink, PmFolder } from '@prisma/client'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { parse, viewer } from '../lib/pm/http'
import { isOn } from '../lib/flags'
import { recordActivity } from '../lib/audit'
import { hashPassword, verifyPassword } from '../lib/auth'
import { runAsCompany } from '../lib/tenancy'
import { FILES_DIR, PREVIEW_TYPES, extOf, loadTree, pathOf, shareCovering, type ShareRow, type Tree } from '../lib/pm/files'
import { cleanDoc, docImageIds } from '../lib/pm/docSchema'
import { docPageHtml } from '../lib/pm/docHtml'
import { anyAccess, mayLink, memberSees, sendStored, type Access } from './pmFilesController'

/**
 * Links for people outside the company (switch `project-files-links`, off unless the owner turns it on).
 *
 * A link opens ONE file or folder of a project, read only, for anyone who has it: no Metriq account.
 * It ends on a chosen date (at most 90 days), can have a password, and can be stopped at any time.
 * A folder link shows what is in the folder, but not locked folders inside it. Switching the feature
 * off stops every link at once; deleting the file or folder (Trash) stops its links too.
 * Made by project admins, and by members for what they added (pmFilesController mayLink).
 *
 *   /api/projects/files/public-links   (signed in)  list, make, stop
 *   /api/shared-files/:token           (no sign-in) what the link opens, the password, the files
 */

const MAX_DAYS = 90
const PASS_HOURS = 12
const PERSON = { select: { id: true, name: true } } as const

const secret = (): string => {
  const s = process.env.JWT_SECRET
  if (s) return s
  if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is required')
  return 'dev-secret-change-me'
}

const isLive = (l: PmFileLink, now = new Date()) => !l.revokedAt && l.expiresAt > now

// ---------- Signed in: make, list, stop ----------

/** The file or folder a link is about, seen by a project member. */
async function linkable(req: AuthedRequest, fileId?: string | null, folderId?: string | null) {
  const file = fileId ? await prisma.pmFile.findUnique({ where: { id: fileId } }) : null
  const folder = !file && folderId ? await prisma.pmFolder.findUnique({ where: { id: folderId } }) : null
  const item = file ?? folder
  if (!item || item.deletedAt) throw new HttpError(404, 'Not found')
  const a = await anyAccess(req, item.projectId)
  const loc = file ? file.folderId : folder!.id
  if (!a.ctx || !memberSees(a, loc)) throw new HttpError(404, 'Not found')
  return { a, file, folder, loc, name: item.name, owner: file ?? folder! }
}

function linkOut(l: PmFileLink & { createdBy: { id: string; name: string } }, a: Access) {
  return {
    id: l.id, path: `/f/${l.token}`, expiresAt: l.expiresAt.toISOString(), hasPassword: !!l.passwordHash, live: isLive(l),
    revoked: !!l.revokedAt, views: l.views, downloads: l.downloads, lastUsedAt: l.lastUsedAt?.toISOString() ?? null,
    createdBy: l.createdBy, createdAt: l.createdAt.toISOString(), canStop: !!a.ctx && (a.ctx.canManage || l.createdById === a.me.id),
  }
}

/** GET /api/projects/files/public-links?file=|folder= */
export async function listLinks(req: AuthedRequest, res: Response): Promise<void> {
  const it = await linkable(req, req.query.file ? String(req.query.file) : null, req.query.folder ? String(req.query.folder) : null)
  const rows = await prisma.pmFileLink.findMany({ where: it.file ? { fileId: it.file.id } : { folderId: it.folder!.id }, orderBy: { createdAt: 'desc' }, take: 50, include: { createdBy: PERSON } })
  res.json({ on: it.a.linksOn, canCreate: mayLink(it.a, it.loc, it.owner), maxDays: MAX_DAYS, links: rows.map((l) => linkOut(l, it.a)) })
}

const createSchema = z.object({
  fileId: z.string().nullable().optional(),
  folderId: z.string().nullable().optional(),
  days: z.number().int().min(1).max(MAX_DAYS).default(7),
  password: z.string().max(100).optional(),
})

/** POST /api/projects/files/public-links { fileId | folderId, days, password? } */
export async function createLink(req: AuthedRequest, res: Response): Promise<void> {
  const body = parse(createSchema, req.body)
  const it = await linkable(req, body.fileId, body.folderId)
  if (!it.a.linksOn) throw new HttpError(403, 'Links for people outside the company are switched off')
  if (!mayLink(it.a, it.loc, it.owner)) throw new HttpError(403, 'Only a project admin or the person who added this can make a link for it')
  const password = body.password?.trim() || ''
  if (password && password.length < 6) throw new HttpError(422, 'A password needs at least 6 characters')
  const l = await prisma.pmFileLink.create({
    data: {
      projectId: it.a.project.id, fileId: it.file?.id ?? null, folderId: it.folder?.id ?? null,
      token: randomBytes(24).toString('base64url'), passwordHash: password ? await hashPassword(password) : null,
      expiresAt: new Date(Date.now() + body.days * 24 * 60 * 60 * 1000), createdById: it.a.me.id,
    },
    include: { createdBy: PERSON },
  })
  await recordActivity(it.a.me.id, 'CREATE', 'PmFileLink', l.id, { after: { summary: `Made a link for people outside the company to "${it.name}" of ${it.a.project.key} Files (${body.days} days${password ? ', with a password' : ''})` } })
  res.status(201).json({ link: linkOut(l, it.a) })
}

/** DELETE /api/projects/files/public-links/:id — stop it now (whoever made it, or a project admin). */
export async function stopLink(req: AuthedRequest, res: Response): Promise<void> {
  const l = await prisma.pmFileLink.findUnique({ where: { id: req.params.id }, include: { file: { select: { name: true } }, folder: { select: { name: true } } } })
  if (!l) throw new HttpError(404, 'Not found')
  const me = viewer(req)
  const a = await anyAccess(req, l.projectId)
  if (!a.ctx || !(a.ctx.canManage || l.createdById === me.id)) throw new HttpError(403, 'Only the person who made this link or a project admin can stop it')
  if (!l.revokedAt) {
    await prisma.pmFileLink.update({ where: { id: l.id }, data: { revokedAt: new Date() } })
    await recordActivity(me.id, 'UPDATE', 'PmFileLink', l.id, { after: { summary: `Stopped the outside link to "${l.file?.name ?? l.folder?.name ?? ''}" of ${a.project.key} Files` } })
  }
  res.status(204).end()
}

// ---------- No sign-in: what a link opens ----------

const TOKEN_RE = /^[A-Za-z0-9_-]{24,64}$/
const cookieName = (l: PmFileLink) => `pt_fl_${l.id}`

interface Opened { link: PmFileLink; file: PmFile | null; folder: PmFolder | null; tree: Tree }

/** The link, if it still works, with what it opens. */
async function opened(token: string): Promise<Opened> {
  const link = await prisma.pmFileLink.findUnique({ where: { token } })
  if (!link) throw new HttpError(404, 'This link does not work')
  if (link.revokedAt) throw new HttpError(410, 'This link was stopped. Ask for a new one.')
  if (link.expiresAt <= new Date()) throw new HttpError(410, 'This link has ended. Ask for a new one.')
  if (!(await isOn('project-files', link.companyId)) || !(await isOn('project-files-links', link.companyId))) throw new HttpError(404, 'This link does not work')
  const file = link.fileId ? await prisma.pmFile.findUnique({ where: { id: link.fileId } }) : null
  const folder = link.folderId ? await prisma.pmFolder.findUnique({ where: { id: link.folderId } }) : null
  if ((!file && !folder) || (file ?? folder)!.deletedAt) throw new HttpError(410, 'What this link opened was deleted.')
  return { link, file, folder, tree: await loadTree(link.projectId) }
}

/** Through a folder link: this folder (in the linked folder, not behind a lock inside it, not deleted). */
function opensFolder(o: Opened, folderId: string): boolean {
  if (!o.folder) return false
  const f = o.tree.byId.get(folderId)
  if (!f || f.deletedAt) return false
  const asShare: ShareRow = { id: o.link.id, projectId: o.link.projectId, fileId: null, folderId: o.folder.id, userId: '', sharedById: '', canEdit: false, createdAt: o.link.createdAt }
  return !!shareCovering(o.tree, [asShare], { folderId })
}

function unlocked(req: Request, o: Opened): boolean {
  if (!o.link.passwordHash) return true
  const raw = (req as Request & { cookies?: Record<string, string> }).cookies?.[cookieName(o.link)]
  if (!raw) return false
  try {
    const p = jwt.verify(raw, secret()) as { kind?: string; l?: string }
    return p.kind === 'flink' && p.l === o.link.id
  } catch { return false }
}

const publicFile = (token: string, f: PmFile) => {
  const ext = extOf(f.name)
  const url = `/api/shared-files/${token}/files/${f.id}`
  return {
    id: f.id, kind: f.kind as 'FILE' | 'LINK' | 'DOC', name: f.name, description: f.description, size: f.size, ext,
    url: f.kind === 'LINK' ? f.url : null, updatedAt: f.updatedAt.toISOString(),
    // A document written in Metriq opens as a read-only page, and downloads as that page.
    downloadUrl: f.kind === 'FILE' || f.kind === 'DOC' ? url : null, // A video is not opened here: every part its player asks for would count as a download of the link.
    previewUrl: f.kind === 'DOC' || (f.kind === 'FILE' && PREVIEW_TYPES[ext] && !PREVIEW_TYPES[ext].startsWith('video/')) ? `${url}?inline=1` : null,
  }
}

/** Runs a public handler as the link's company: there is no sign-in, and the database walls need one. */
async function asLinkCompany(token: string, fn: (o: Opened) => Promise<void>): Promise<void> {
  const l = TOKEN_RE.test(token) ? await prisma.pmFileLink.findUnique({ where: { token }, select: { companyId: true } }) : null
  if (!l) throw new HttpError(404, 'This link does not work')
  await runAsCompany(l.companyId, async () => fn(await opened(token)))
}

/** GET /api/shared-files/:token?folder= — what the link opens (after the password, when it has one). */
export async function publicInfo(req: Request, res: Response): Promise<void> {
  await asLinkCompany(req.params.token, async (o) => {
    const company = await prisma.company.findUnique({ where: { id: o.link.companyId }, select: { name: true } })
    const head = { kind: o.file ? 'FILE' : 'FOLDER', name: (o.file ?? o.folder)!.name, company: company?.name ?? null, expiresAt: o.link.expiresAt.toISOString(), needsPassword: !!o.link.passwordHash }
    if (!unlocked(req, o)) { res.json({ ...head, locked: true }); return }
    if (!req.query.folder) await prisma.pmFileLink.update({ where: { id: o.link.id }, data: { views: { increment: 1 }, lastUsedAt: new Date() } })
    if (o.file) { res.json({ ...head, locked: false, path: [], folders: [], files: [publicFile(req.params.token, o.file)] }); return }
    const folderId = String(req.query.folder || o.folder!.id)
    if (!opensFolder(o, folderId)) throw new HttpError(404, 'That folder is not part of this link')
    const [folders, files] = await Promise.all([
      prisma.pmFolder.findMany({ where: { projectId: o.link.projectId, parentId: folderId, deletedAt: null }, orderBy: { name: 'asc' } }),
      prisma.pmFile.findMany({ where: { projectId: o.link.projectId, folderId, deletedAt: null }, orderBy: { name: 'asc' } }),
    ])
    const full = pathOf(o.tree, folderId)
    res.json({
      ...head, locked: false,
      path: full.slice(full.findIndex((p) => p.id === o.folder!.id)),
      folders: folders.filter((f) => opensFolder(o, f.id)).map((f) => ({ id: f.id, name: f.name })),
      files: files.map((f) => publicFile(req.params.token, f)),
    })
  })
}

/** POST /api/shared-files/:token/unlock { password } — a pass for this link, kept by the browser for 12 hours. */
export async function publicUnlock(req: Request, res: Response): Promise<void> {
  await asLinkCompany(req.params.token, async (o) => {
    const { password } = parse(z.object({ password: z.string().min(1, 'Type the password').max(100) }), req.body)
    if (!o.link.passwordHash || !(await verifyPassword(password, o.link.passwordHash))) throw new HttpError(401, 'That password is not right')
    const pass = jwt.sign({ kind: 'flink', l: o.link.id }, secret(), { expiresIn: `${PASS_HOURS}h` })
    res.cookie(cookieName(o.link), pass, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: PASS_HOURS * 3600_000, path: '/api/shared-files' })
    res.status(204).end()
  })
}

/** GET /api/shared-files/:token/files/:fileId[?inline=1] */
export async function publicDownload(req: Request, res: Response): Promise<void> {
  await asLinkCompany(req.params.token, async (o) => {
    if (!unlocked(req, o)) throw new HttpError(401, 'This link needs its password')
    const f = await prisma.pmFile.findFirst({ where: { id: req.params.fileId, projectId: o.link.projectId, deletedAt: null } })
    const allowed = !!f && (o.file ? f.id === o.file.id : !!f.folderId && opensFolder(o, f.folderId))
    if (!f || !allowed) throw new HttpError(404, 'File not found')
    if (f.kind === 'DOC') { await sendDocPage(req, res, o, f); return }
    if (f.kind !== 'FILE' || !f.storedName) throw new HttpError(404, 'File not found')
    await prisma.pmFileLink.update({ where: { id: o.link.id }, data: { downloads: { increment: 1 }, lastUsedAt: new Date() } })
    await sendStored(req, res, f.storedName, f.name)
  })
}

/** Pictures placed inside the page of a shared document: up to this much in all; the rest show as "[Picture]". */
const MAX_PAGE_PICTURES = 20 * 1024 * 1024

/**
 * A document written in Metriq, as one read-only page (lib/pm/docHtml): its text as it stands now, with its pictures
 * inside the page. The page has no script and the answer forbids any, so a document can never run code for a visitor.
 */
async function sendDocPage(req: Request, res: Response, o: Opened, f: PmFile): Promise<void> {
  if (!(await isOn('project-docs', o.link.companyId))) throw new HttpError(404, 'File not found')
  const doc = await prisma.pmDoc.findUnique({ where: { fileId: f.id }, select: { content: true } })
  if (!doc) throw new HttpError(404, 'File not found')
  const content = cleanDoc(doc.content)
  const wanted = new Set(docImageIds(content))
  const rows = wanted.size ? await prisma.pmDocImage.findMany({ where: { fileId: f.id, id: { in: [...wanted] } }, select: { id: true, storedName: true, mimeType: true, size: true } }) : []
  const pictures = new Map<string, string>()
  let total = 0
  for (const r of rows) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(r.mimeType) || total + r.size > MAX_PAGE_PICTURES) continue
    try {
      const buf = await fs.readFile(path.join(FILES_DIR, path.basename(r.storedName)))
      total += buf.length
      pictures.set(r.id, `data:${r.mimeType};base64,${buf.toString('base64')}`)
    } catch { /* the picture's file is missing: the page says "[Picture]" in its place */ }
  }
  const company = await prisma.company.findUnique({ where: { id: o.link.companyId }, select: { name: true } })
  const html = docPageHtml(content, { title: f.name, from: company?.name ?? null, image: (id) => pictures.get(id) ?? null })
  const inline = req.query.inline === '1'
  if (!inline) await prisma.pmFileLink.update({ where: { id: o.link.id }, data: { downloads: { increment: 1 }, lastUsedAt: new Date() } })
  const name = `${f.name.replace(/[^\w .()-]+/g, '_').slice(0, 120) || 'document'}.html`
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-popups allow-popups-to-escape-sandbox")
  res.send(html)
}

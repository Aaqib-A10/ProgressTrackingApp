import type { Response } from 'express'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { PmFile, PmFolder } from '@prisma/client'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError, loadProjectCtx, type ProjectCtx } from '../lib/pm/access'
import { parse, viewer } from '../lib/pm/http'
import { isOn } from '../lib/flags'
import { recordActivity } from '../lib/audit'
import { contentDisposition } from '../lib/contentDisposition'
import { companyFileName, ensureFolderFor } from '../lib/companyFiles'
import {
  BLOCKED_EXT, FILES_DIR, MAX_FILE_BYTES, PREVIEW_TYPES, TRASH_DAYS,
  canAdd, canChange, canRestore, cleanName, extOf, folderNameTaken, folderPath, freeFileName, purgeItem, subtreeIds,
} from '../lib/pm/files'

/**
 * /api/projects/:key/files and /api/projects/files/* — the Files tab of a project (lib/pm/files.ts
 * has the rules). Every handler loads the project first, so someone outside the project gets
 * "not found" for its files as for its board.
 */

const DAY = 24 * 60 * 60 * 1000
const TASKS_FOLDER = 'tasks' // the read-only folder that shows the files attached to tasks

type Person = { id: string; name: string }
const PERSON = { select: { id: true, name: true } } as const

async function projectFor(req: AuthedRequest, keyOrId: string): Promise<ProjectCtx> {
  const ctx = await loadProjectCtx(keyOrId, viewer(req))
  if (!(await isOn('project-files', ctx.project.companyId))) throw new HttpError(404, 'Files are switched off for this company')
  return ctx
}

/** A file or folder by id, with its project, refusing anyone who cannot see the project. */
async function fileCtx(req: AuthedRequest) {
  const file = await prisma.pmFile.findUnique({ where: { id: req.params.id }, include: { uploadedBy: PERSON } })
  if (!file) throw new HttpError(404, 'File not found')
  return { file, ctx: await projectFor(req, file.projectId) }
}
async function folderCtx(req: AuthedRequest) {
  const folder = await prisma.pmFolder.findUnique({ where: { id: req.params.id }, include: { createdBy: PERSON } })
  if (!folder) throw new HttpError(404, 'Folder not found')
  return { folder, ctx: await projectFor(req, folder.projectId) }
}

/** The folder (in this project, not in the Trash) that something goes into; null = the top. */
async function targetFolder(ctx: ProjectCtx, id: unknown): Promise<string | null> {
  if (id == null || id === '' || id === 'root') return null
  const f = await prisma.pmFolder.findFirst({ where: { id: String(id), projectId: ctx.project.id, deletedAt: null }, select: { id: true } })
  if (!f) throw new HttpError(404, 'That folder does not exist any more')
  return f.id
}

const fileUrl = (id: string) => `/api/projects/files/${id}/download`

function fileOut(f: PmFile & { uploadedBy: Person }, ctx: ProjectCtx) {
  const ext = extOf(f.name)
  return {
    id: f.id, kind: f.kind as 'FILE' | 'LINK', name: f.name, description: f.description, tags: f.tags,
    url: f.kind === 'LINK' ? f.url : null, mimeType: f.mimeType, size: f.size, ext, folderId: f.folderId,
    uploadedBy: f.uploadedBy, createdAt: f.createdAt.toISOString(), updatedAt: f.updatedAt.toISOString(),
    downloadUrl: f.kind === 'FILE' ? fileUrl(f.id) : null,
    previewUrl: f.kind === 'FILE' && PREVIEW_TYPES[ext] ? `${fileUrl(f.id)}?inline=1` : null,
    canEdit: canChange(ctx, f),
  }
}

function folderOut(f: PmFolder & { createdBy: Person }, ctx: ProjectCtx, items: number) {
  return { id: f.id, name: f.name, parentId: f.parentId, createdBy: f.createdBy, createdAt: f.createdAt.toISOString(), updatedAt: f.updatedAt.toISOString(), items, canEdit: canChange(ctx, f) }
}

async function counts(projectId: string, folderIds: string[]): Promise<Map<string, number>> {
  if (!folderIds.length) return new Map()
  const [files, folders] = await Promise.all([
    prisma.pmFile.groupBy({ by: ['folderId'], where: { projectId, folderId: { in: folderIds }, deletedAt: null }, _count: { _all: true } }),
    prisma.pmFolder.groupBy({ by: ['parentId'], where: { projectId, parentId: { in: folderIds }, deletedAt: null }, _count: { _all: true } }),
  ])
  const m = new Map<string, number>()
  for (const r of files) if (r.folderId) m.set(r.folderId, (m.get(r.folderId) ?? 0) + r._count._all)
  for (const r of folders) if (r.parentId) m.set(r.parentId, (m.get(r.parentId) ?? 0) + r._count._all)
  return m
}

const taskFilesWhere = (projectId: string) => ({ task: { projectId, deletedAt: null } })

/** Items in the Trash: a deleted folder counts once, however much was in it. */
async function trashCount(projectId: string): Promise<number> {
  const [a, b] = await Promise.all([
    prisma.pmFolder.findMany({ where: { projectId, deletedAt: { not: null } }, select: { trashRoot: true } }),
    prisma.pmFile.findMany({ where: { projectId, deletedAt: { not: null } }, select: { trashRoot: true } }),
  ])
  return new Set([...a, ...b].map((x) => x.trashRoot)).size
}

// ---------- Listing ----------

/** GET /api/projects/:key/files?folder=<id|tasks>&q= — one folder, or what matches a search across the project. */
export async function listFiles(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectFor(req, req.params.key)
  const pid = ctx.project.id
  const q = String(req.query.q ?? '').trim().slice(0, 100)
  const folderParam = String(req.query.folder ?? '')
  const base = {
    project: { id: pid, key: ctx.project.key, name: ctx.project.name, status: ctx.project.status },
    perms: { canAdd: canAdd(ctx), canManage: ctx.canManage },
    trashCount: await trashCount(pid),
  }

  if (folderParam === TASKS_FOLDER) {
    const rows = await prisma.pmAttachment.findMany({ where: taskFilesWhere(pid), orderBy: { createdAt: 'desc' }, take: 500, include: { uploadedBy: PERSON, task: { select: { code: true, title: true } } } })
    res.json({
      ...base, folder: { id: TASKS_FOLDER, name: 'From tasks' }, path: [{ id: TASKS_FOLDER, name: 'From tasks' }], folders: [],
      files: rows.map((a) => ({
        id: a.id, kind: 'FILE', name: a.originalName, description: null, tags: [], url: null, mimeType: a.mimeType, size: a.size, ext: extOf(a.originalName), folderId: TASKS_FOLDER,
        uploadedBy: a.uploadedBy, createdAt: a.createdAt.toISOString(), updatedAt: a.createdAt.toISOString(),
        downloadUrl: `/api/projects/attachments/${a.id}/download`, previewUrl: null, canEdit: false, task: { code: a.task.code, title: a.task.title },
      })),
      taskFiles: rows.length,
    })
    return
  }

  if (q) {
    const words = q.split(/\s+/).filter(Boolean).slice(0, 6)
    const [files, folders, allFolders] = await Promise.all([
      prisma.pmFile.findMany({
        where: { projectId: pid, deletedAt: null, AND: words.map((w) => ({ OR: [{ name: { contains: w, mode: 'insensitive' as const } }, { description: { contains: w, mode: 'insensitive' as const } }, { tags: { has: w.toLowerCase() } }] })) },
        orderBy: { updatedAt: 'desc' }, take: 200, include: { uploadedBy: PERSON },
      }),
      prisma.pmFolder.findMany({ where: { projectId: pid, deletedAt: null, AND: words.map((w) => ({ name: { contains: w, mode: 'insensitive' as const } })) }, orderBy: { name: 'asc' }, take: 50, include: { createdBy: PERSON } }),
      prisma.pmFolder.findMany({ where: { projectId: pid }, select: { id: true, name: true, parentId: true } }),
    ])
    const n = await counts(pid, folders.map((f) => f.id))
    // Where each hit is, so the list can say "in Proposals / 2026".
    const byId = new Map(allFolders.map((f) => [f.id, f]))
    const where = (id: string | null) => {
      const parts: string[] = []
      let cur = id
      for (let i = 0; cur && i < 50; i++) { const f = byId.get(cur); if (!f) break; parts.unshift(f.name); cur = f.parentId }
      return parts.join(' / ')
    }
    res.json({
      ...base, folder: null, path: [], search: q,
      folders: folders.map((f) => ({ ...folderOut(f, ctx, n.get(f.id) ?? 0), location: where(f.parentId) })),
      files: files.map((f) => ({ ...fileOut(f, ctx), location: where(f.folderId) })),
      taskFiles: 0,
    })
    return
  }

  const folderId = await targetFolder(ctx, folderParam)
  const [folders, files, taskFiles] = await Promise.all([
    prisma.pmFolder.findMany({ where: { projectId: pid, parentId: folderId, deletedAt: null }, orderBy: { name: 'asc' }, include: { createdBy: PERSON } }),
    prisma.pmFile.findMany({ where: { projectId: pid, folderId, deletedAt: null }, orderBy: { name: 'asc' }, include: { uploadedBy: PERSON } }),
    folderId ? Promise.resolve(0) : prisma.pmAttachment.count({ where: taskFilesWhere(pid) }),
  ])
  const n = await counts(pid, folders.map((f) => f.id))
  const crumbs = await folderPath(pid, folderId)
  res.json({
    ...base, folder: crumbs.at(-1) ?? null, path: crumbs,
    folders: folders.map((f) => folderOut(f, ctx, n.get(f.id) ?? 0)),
    files: files.map((f) => fileOut(f, ctx)),
    taskFiles,
  })
}

/** GET /api/projects/:key/files/folders — every folder (for "Move to"). */
export async function listAllFolders(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectFor(req, req.params.key)
  const rows = await prisma.pmFolder.findMany({ where: { projectId: ctx.project.id, deletedAt: null }, select: { id: true, name: true, parentId: true }, orderBy: { name: 'asc' } })
  res.json({ folders: rows })
}

// ---------- Folders ----------

const folderSchema = z.object({ name: z.string().trim().min(1, 'Give the folder a name').max(120), parentId: z.string().nullable().optional() })

const addRefusal = (ctx: ProjectCtx, what: string) => (ctx.project.status === 'ACTIVE' ? `Viewers cannot add ${what}` : 'This project is archived')

export async function createFolder(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectFor(req, req.params.key)
  if (!canAdd(ctx)) throw new HttpError(403, addRefusal(ctx, 'folders'))
  const body = parse(folderSchema, req.body)
  const name = cleanName(body.name, 120)
  if (!name) throw new HttpError(422, 'Give the folder a name')
  const parentId = await targetFolder(ctx, body.parentId)
  if (await folderNameTaken(ctx.project.id, parentId, name)) throw new HttpError(409, `There is already a folder called "${name}" here`)
  const f = await prisma.pmFolder.create({ data: { projectId: ctx.project.id, parentId, name, createdById: ctx.me.id }, include: { createdBy: PERSON } })
  await recordActivity(ctx.me.id, 'CREATE', 'PmFolder', f.id, { after: { summary: `Made the folder "${name}" in ${ctx.project.key} Files` } })
  res.status(201).json({ folder: folderOut(f, ctx, 0) })
}

export async function updateFolder(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, ctx } = await folderCtx(req)
  if (folder.deletedAt) throw new HttpError(409, 'That folder is in the Trash')
  if (!canChange(ctx, folder)) throw new HttpError(403, 'Only the person who made this folder or a project admin can change it')
  const body = parse(folderSchema.partial(), req.body)
  const data: { name?: string; parentId?: string | null } = {}
  if (body.name !== undefined) {
    const name = cleanName(body.name, 120)
    if (!name) throw new HttpError(422, 'Give the folder a name')
    data.name = name
  }
  if (body.parentId !== undefined) {
    const parentId = await targetFolder(ctx, body.parentId)
    if (parentId && (await subtreeIds(ctx.project.id, folder.id)).includes(parentId)) throw new HttpError(422, 'A folder cannot go inside itself')
    data.parentId = parentId
  }
  const parent = data.parentId !== undefined ? data.parentId : folder.parentId
  if (await folderNameTaken(ctx.project.id, parent, data.name ?? folder.name, folder.id)) throw new HttpError(409, `There is already a folder called "${data.name ?? folder.name}" there`)
  const f = await prisma.pmFolder.update({ where: { id: folder.id }, data, include: { createdBy: PERSON } })
  const n = await counts(ctx.project.id, [f.id])
  res.json({ folder: folderOut(f, ctx, n.get(f.id) ?? 0) })
}

/** DELETE /api/projects/files/folders/:id — the folder and everything in it go to the Trash. */
export async function trashFolder(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, ctx } = await folderCtx(req)
  if (folder.deletedAt) { res.status(204).end(); return }
  if (!canChange(ctx, folder)) throw new HttpError(403, 'Only the person who made this folder or a project admin can delete it')
  const ids = await subtreeIds(ctx.project.id, folder.id)
  const mark = { deletedAt: new Date(), deletedById: ctx.me.id, trashRoot: folder.id }
  await prisma.$transaction([
    prisma.pmFolder.updateMany({ where: { projectId: ctx.project.id, id: { in: ids }, deletedAt: null }, data: mark }),
    prisma.pmFile.updateMany({ where: { projectId: ctx.project.id, folderId: { in: ids }, deletedAt: null }, data: mark }),
  ])
  await recordActivity(ctx.me.id, 'DELETE', 'PmFolder', folder.id, { before: { summary: `Moved the folder "${folder.name}" of ${ctx.project.key} Files to the Trash` } })
  res.status(204).end()
}

// ---------- Files and links ----------

/** POST /api/projects/:key/files/upload?folder=&name= — raw binary body, one file. */
export async function uploadFile(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectFor(req, req.params.key)
  if (!canAdd(ctx)) throw new HttpError(403, addRefusal(ctx, 'files'))
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, 'No file received')
  if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'File is larger than 25 MB')
  const asked = cleanName(String(req.query.name || ''), 200) || 'file'
  const ext = extOf(asked)
  if (BLOCKED_EXT.has(ext)) throw new HttpError(415, 'That file type is not allowed')
  const folderId = await targetFolder(ctx, req.query.folder)
  const name = await freeFileName(ctx.project.id, folderId, asked)
  const storedName = companyFileName(ext)
  await ensureFolderFor(FILES_DIR, storedName, buf.length)
  await fs.writeFile(path.join(FILES_DIR, storedName), buf)
  const f = await prisma.pmFile.create({
    data: { projectId: ctx.project.id, folderId, kind: 'FILE', name, storedName, mimeType: String(req.headers['content-type'] || 'application/octet-stream').slice(0, 120), size: buf.length, uploadedById: ctx.me.id },
    include: { uploadedBy: PERSON },
  })
  await recordActivity(ctx.me.id, 'CREATE', 'PmFile', f.id, { after: { summary: `Uploaded "${name}" to ${ctx.project.key} Files` } })
  res.status(201).json({ file: fileOut(f, ctx) })
}

const webUrl = z.string().trim().url('That is not a web address').max(2000).refine((u) => /^https?:\/\//i.test(u), 'Only http and https addresses')

const linkSchema = z.object({
  name: z.string().trim().max(200).optional(),
  url: webUrl,
  description: z.string().trim().max(2000).optional(),
  folderId: z.string().nullable().optional(),
})

export async function addLink(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectFor(req, req.params.key)
  if (!canAdd(ctx)) throw new HttpError(403, addRefusal(ctx, 'links'))
  const body = parse(linkSchema, req.body)
  const folderId = await targetFolder(ctx, body.folderId)
  const name = cleanName(body.name || new URL(body.url).hostname, 200) || 'Link'
  const f = await prisma.pmFile.create({
    data: { projectId: ctx.project.id, folderId, kind: 'LINK', name, url: body.url, description: body.description || null, uploadedById: ctx.me.id },
    include: { uploadedBy: PERSON },
  })
  await recordActivity(ctx.me.id, 'CREATE', 'PmFile', f.id, { after: { summary: `Added the link "${name}" to ${ctx.project.key} Files` } })
  res.status(201).json({ file: fileOut(f, ctx) })
}

const fileUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Give it a name').max(200).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  folderId: z.string().nullable().optional(),
  url: webUrl.optional(),
})

export async function updateFile(req: AuthedRequest, res: Response): Promise<void> {
  const { file, ctx } = await fileCtx(req)
  if (file.deletedAt) throw new HttpError(409, 'That file is in the Trash')
  if (!canChange(ctx, file)) throw new HttpError(403, 'Only the person who added this or a project admin can change it')
  const body = parse(fileUpdateSchema, req.body)
  const folderId = body.folderId !== undefined ? await targetFolder(ctx, body.folderId) : file.folderId
  let name = file.name
  if (body.name !== undefined) {
    name = cleanName(body.name, 200)
    if (!name) throw new HttpError(422, 'Give it a name')
    // Keep the type of an uploaded file: "proposal" stays "proposal.pdf".
    if (file.kind === 'FILE' && extOf(file.name) && !extOf(name)) name = `${name}.${extOf(file.name)}`
    if (file.kind === 'FILE' && BLOCKED_EXT.has(extOf(name))) throw new HttpError(415, 'That file type is not allowed')
  }
  if (name !== file.name || folderId !== file.folderId) name = await freeFileName(ctx.project.id, folderId, name, file.id)
  const f = await prisma.pmFile.update({
    where: { id: file.id },
    data: {
      name, folderId,
      ...(body.description !== undefined ? { description: body.description || null } : {}),
      ...(body.tags !== undefined ? { tags: [...new Set(body.tags.map((t) => t.toLowerCase()))] } : {}),
      ...(body.url !== undefined && file.kind === 'LINK' ? { url: body.url } : {}),
    },
    include: { uploadedBy: PERSON },
  })
  res.json({ file: fileOut(f, ctx) })
}

export async function trashFile(req: AuthedRequest, res: Response): Promise<void> {
  const { file, ctx } = await fileCtx(req)
  if (file.deletedAt) { res.status(204).end(); return }
  if (!canChange(ctx, file)) throw new HttpError(403, 'Only the person who added this or a project admin can delete it')
  await prisma.pmFile.update({ where: { id: file.id }, data: { deletedAt: new Date(), deletedById: ctx.me.id, trashRoot: file.id } })
  await recordActivity(ctx.me.id, 'DELETE', 'PmFile', file.id, { before: { summary: `Moved "${file.name}" of ${ctx.project.key} Files to the Trash` } })
  res.status(204).end()
}

/** GET /api/projects/files/:id/download[?inline=1] — PDFs and pictures can open in the browser; everything else downloads. */
export async function downloadFile(req: AuthedRequest, res: Response): Promise<void> {
  const { file } = await fileCtx(req)
  if (file.kind !== 'FILE' || !file.storedName) throw new HttpError(404, 'This is a link, not a file')
  if (file.deletedAt) throw new HttpError(404, 'That file is in the Trash')
  const filePath = path.join(FILES_DIR, file.storedName)
  try { await fs.access(filePath) } catch { throw new HttpError(404, 'File missing on server') }
  const preview = req.query.inline === '1' ? PREVIEW_TYPES[extOf(file.name)] : undefined
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'private, no-store')
  if (preview) {
    res.setHeader('Content-Type', preview)
    if (preview.startsWith('image/')) res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
    res.setHeader('Content-Disposition', contentDisposition('inline', file.name))
  } else {
    // Download (never render) so an uploaded file can't run as a page on our site.
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', contentDisposition('attachment', file.name))
  }
  res.sendFile(filePath)
}

// ---------- Trash ----------

export async function listTrash(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectFor(req, req.params.key)
  const pid = ctx.project.id
  const [folders, files] = await Promise.all([
    prisma.pmFolder.findMany({ where: { projectId: pid, deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' } }),
    prisma.pmFile.findMany({ where: { projectId: pid, deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' } }),
  ])
  const all = [...folders, ...files]
  const inside = new Map<string, number>()
  for (const x of all) if (x.trashRoot && x.trashRoot !== x.id) inside.set(x.trashRoot, (inside.get(x.trashRoot) ?? 0) + 1)
  const deleterIds = [...new Set(all.map((x) => x.deletedById).filter((x): x is string => !!x))]
  const deleters = new Map((await prisma.user.findMany({ where: { id: { in: deleterIds } }, select: { id: true, name: true } })).map((u) => [u.id, u]))
  const daysLeft = (d: Date) => Math.max(0, Math.ceil((d.getTime() + TRASH_DAYS * DAY - Date.now()) / DAY))
  const item = (x: { id: string; name: string; deletedAt: Date | null; deletedById: string | null }, kind: 'FOLDER' | 'FILE' | 'LINK') => ({
    id: x.id, kind, name: x.name, deletedAt: x.deletedAt!.toISOString(), deletedBy: x.deletedById ? deleters.get(x.deletedById) ?? null : null,
    daysLeft: daysLeft(x.deletedAt!), inside: inside.get(x.id) ?? 0,
    canRestore: canRestore(ctx, x), canPurge: ctx.canManage,
  })
  const items = [
    ...folders.filter((f) => f.trashRoot === f.id).map((f) => item(f, 'FOLDER')),
    ...files.filter((f) => f.trashRoot === f.id).map((f) => item(f, f.kind === 'LINK' ? 'LINK' : 'FILE')),
  ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
  res.json({ items, days: TRASH_DAYS, perms: { canManage: ctx.canManage } })
}

async function trashItem(req: AuthedRequest) {
  const id = req.params.id
  const folder = await prisma.pmFolder.findUnique({ where: { id } })
  const file = folder ? null : await prisma.pmFile.findUnique({ where: { id } })
  const x = folder ?? file
  if (!x || !x.deletedAt || x.trashRoot !== x.id) throw new HttpError(404, 'That is not in the Trash')
  const ctx = await projectFor(req, x.projectId)
  return { folder, file, x, ctx }
}

/** POST /api/projects/files/trash/:id/restore — back where it was (or to the top if that folder is gone). */
export async function restoreItem(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, file, x, ctx } = await trashItem(req)
  if (!canRestore(ctx, x)) throw new HttpError(403, 'Only the person who deleted this or a project admin can put it back')
  const back = { deletedAt: null, deletedById: null, trashRoot: null }
  if (folder) {
    const parentOk = !folder.parentId || !!(await prisma.pmFolder.findFirst({ where: { id: folder.parentId, deletedAt: null }, select: { id: true } }))
    const parentId = parentOk ? folder.parentId : null
    let name = folder.name
    for (let i = 2; await folderNameTaken(ctx.project.id, parentId, name, folder.id); i++) name = `${folder.name} (${i})`
    await prisma.$transaction([
      prisma.pmFolder.updateMany({ where: { projectId: ctx.project.id, trashRoot: folder.id }, data: back }),
      prisma.pmFile.updateMany({ where: { projectId: ctx.project.id, trashRoot: folder.id }, data: back }),
      prisma.pmFolder.update({ where: { id: folder.id }, data: { parentId, name } }),
    ])
  } else if (file) {
    const folderOk = !file.folderId || !!(await prisma.pmFolder.findFirst({ where: { id: file.folderId, deletedAt: null }, select: { id: true } }))
    const folderId = folderOk ? file.folderId : null
    const name = await freeFileName(ctx.project.id, folderId, file.name, file.id)
    await prisma.pmFile.update({ where: { id: file.id }, data: { ...back, folderId, name } })
  }
  await recordActivity(ctx.me.id, 'UPDATE', folder ? 'PmFolder' : 'PmFile', x.id, { after: { summary: `Put "${x.name}" back from the Trash of ${ctx.project.key} Files` } })
  res.status(204).end()
}

/** DELETE /api/projects/files/trash/:id — gone for good (project admins). */
export async function purgeTrashItem(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, x, ctx } = await trashItem(req)
  if (!ctx.canManage) throw new HttpError(403, 'Only a project admin can delete for good')
  await purgeItem(ctx.project.id, x.id)
  await recordActivity(ctx.me.id, 'DELETE', folder ? 'PmFolder' : 'PmFile', x.id, { before: { summary: `Deleted "${x.name}" of ${ctx.project.key} Files for good` } })
  res.status(204).end()
}

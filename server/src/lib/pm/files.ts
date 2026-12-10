import { promises as fs } from 'node:fs'
import path from 'node:path'
import { prisma } from '../prisma'
import type { ProjectCtx } from './access'

/**
 * The Files tab of a project (switch `project-files`): folders, files and links that belong to one
 * project and are seen only by its members. Rules:
 *  - members and project admins add files, folders and links while the project is active;
 *  - people change or delete what they added, project admins (and Super Admins) anything;
 *  - deleting puts the item in the project's Trash for 30 days; whoever deleted it, or an admin,
 *    can put it back; an admin can delete it for good; the nightly cleanup empties older items.
 * A deleted folder takes everything in it to the Trash with it (trashRoot = that folder's id), so
 * putting the folder back brings back exactly what went with it.
 */

export const FILES_DIR = path.resolve('uploads', 'project-files')
export const MAX_FILE_BYTES = 25 * 1024 * 1024
export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

/** Programs and pages that could run on our site are refused. */
export const BLOCKED_EXT = new Set(['exe', 'bat', 'cmd', 'com', 'msi', 'scr', 'sh', 'ps1', 'vbs', 'js', 'mjs', 'cjs', 'jar', 'apk', 'app', 'html', 'htm', 'svg', 'xhtml', 'php', 'dll'])

/** Shown in the browser instead of downloaded: the content type comes from the name, never from the uploader. */
export const PREVIEW_TYPES: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

export const extOf = (name: string) => path.extname(name).replace('.', '').toLowerCase()

export function canAdd(ctx: ProjectCtx): boolean {
  return ctx.canContribute && ctx.project.status === 'ACTIVE'
}

/** Rename, move, describe or delete one item. */
export function canChange(ctx: ProjectCtx, item: { createdById?: string; uploadedById?: string }): boolean {
  if (!canAdd(ctx)) return false
  return ctx.canManage || (item.createdById ?? item.uploadedById) === ctx.me.id
}

export function canRestore(ctx: ProjectCtx, item: { deletedById: string | null }): boolean {
  return ctx.canContribute && (ctx.canManage || item.deletedById === ctx.me.id)
}

export const cleanName = (s: string, max = 200) => s.replace(/[\r\n\t"/\\<>|?*:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

/** "Case study.pdf" → "Case study (2).pdf" while that name is taken in the folder. */
export async function freeFileName(projectId: string, folderId: string | null, name: string, exceptId?: string): Promise<string> {
  const taken = new Set((await prisma.pmFile.findMany({ where: { projectId, folderId, deletedAt: null, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { name: true } })).map((f) => f.name.toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  const ext = path.extname(name)
  const base = ext ? name.slice(0, -ext.length) : name
  for (let i = 2; i < 1000; i++) {
    const n = `${base} (${i})${ext}`
    if (!taken.has(n.toLowerCase())) return n
  }
  return `${base} (${Date.now()})${ext}`
}

export async function folderNameTaken(projectId: string, parentId: string | null, name: string, exceptId?: string): Promise<boolean> {
  const hit = await prisma.pmFolder.findFirst({ where: { projectId, parentId, deletedAt: null, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } })
  return !!hit
}

/** The folder and every folder inside it (any depth), deleted or not. */
export async function subtreeIds(projectId: string, rootId: string): Promise<string[]> {
  const all = await prisma.pmFolder.findMany({ where: { projectId }, select: { id: true, parentId: true } })
  const kids = new Map<string, string[]>()
  for (const f of all) if (f.parentId) kids.set(f.parentId, [...(kids.get(f.parentId) ?? []), f.id])
  const out: string[] = []
  const stack = [rootId]
  while (stack.length) {
    const id = stack.pop()!
    out.push(id)
    stack.push(...(kids.get(id) ?? []))
  }
  return out
}

/** Top → this folder, for the breadcrumb. Stops at a missing parent. */
export async function folderPath(projectId: string, folderId: string | null): Promise<{ id: string; name: string }[]> {
  const out: { id: string; name: string }[] = []
  let id = folderId
  for (let i = 0; id && i < 50; i++) {
    const f = await prisma.pmFolder.findFirst({ where: { id, projectId }, select: { id: true, name: true, parentId: true } })
    if (!f) break
    out.unshift({ id: f.id, name: f.name })
    id = f.parentId
  }
  return out
}

export async function removeStored(storedNames: (string | null)[]): Promise<void> {
  for (const n of storedNames) if (n) await fs.rm(path.join(FILES_DIR, n), { force: true }).catch(() => undefined)
}

/** Delete one Trash item for good: a file, or a folder with everything in it. Returns the files removed. */
export async function purgeItem(projectId: string, id: string): Promise<number> {
  const folder = await prisma.pmFolder.findFirst({ where: { id, projectId }, select: { id: true } })
  if (folder) {
    const ids = await subtreeIds(projectId, id)
    const files = await prisma.pmFile.findMany({ where: { projectId, folderId: { in: ids } }, select: { storedName: true } })
    await removeStored(files.map((f) => f.storedName))
    await prisma.pmFile.deleteMany({ where: { projectId, folderId: { in: ids } } })
    await prisma.pmFolder.deleteMany({ where: { projectId, id: { in: ids } } })
    return files.length
  }
  const file = await prisma.pmFile.findFirst({ where: { id, projectId }, select: { storedName: true } })
  if (!file) return 0
  await removeStored([file.storedName])
  await prisma.pmFile.deleteMany({ where: { id, projectId } })
  return 1
}

/** Nightly: empty Trash items older than 30 days, in every company. Returns how many items were removed. */
export async function purgeOldTrash(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - TRASH_DAYS * DAY)
  const [folders, files] = await Promise.all([
    prisma.pmFolder.findMany({ where: { deletedAt: { lt: before } }, select: { id: true, projectId: true, trashRoot: true } }),
    prisma.pmFile.findMany({ where: { deletedAt: { lt: before } }, select: { id: true, projectId: true, trashRoot: true } }),
  ])
  let n = 0
  // Only the items that were deleted themselves; what went with a folder goes when the folder goes.
  for (const f of folders) if (f.trashRoot === f.id) { await purgeItem(f.projectId, f.id); n++ }
  for (const f of files) if (f.trashRoot === f.id) n += await purgeItem(f.projectId, f.id)
  return n
}

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { removeThumbs } from '../thumbs'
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
 *
 * Stages 2 to 4 (11 Dec 2026):
 *  - a LOCKED folder opens only for project admins, whoever made it, and the people chosen for it
 *    (PmFolderAccess); a folder inside a locked folder needs both;
 *  - one file or folder can be SHARED with a colleague outside the project (PmFileShare): they see
 *    it under "Shared with me"; "can edit" also lets them add to a shared folder and rename, describe
 *    or give a new version of what is shared (they delete only what they added);
 *  - a file keeps its earlier VERSIONS (PmFileVersion) when a new one is uploaded;
 *  - the words inside PDFs and text files are read once (textContent) for search and for Metra;
 *  - big files (up to 250 MB) arrive in pieces; links for people outside the company are in
 *    controllers/pmFileLinksController.ts (switch project-files-links).
 */

export const FILES_DIR = path.resolve('uploads', 'project-files')
/** One request with the whole file (small files). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024
/** Sent in pieces (big files). */
export const MAX_BIG_FILE_BYTES = 250 * 1024 * 1024
export const PIECE_BYTES = 5 * 1024 * 1024
export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

/** Programs and pages that could run on our site are refused. */
export const BLOCKED_EXT = new Set(['exe', 'bat', 'cmd', 'com', 'msi', 'scr', 'sh', 'ps1', 'vbs', 'js', 'mjs', 'cjs', 'jar', 'apk', 'app', 'html', 'htm', 'svg', 'xhtml', 'php', 'dll'])

/** Shown in the browser instead of downloaded: the content type comes from the name, never from the uploader. */
// A video plays in the page as it arrives (the server answers the browser's requests for parts of it), so it is looked
// at without being downloaded first.
export const PREVIEW_TYPES: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }
/** How long the browser keeps what it showed when its address names the version (`&v=`): that address never shows anything else. */
export const KEEP_VERSIONED = 'private, max-age=2592000, immutable'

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

// ---------- The folder tree, locks and shares ----------

export interface TreeFolder { id: string; name: string; parentId: string | null; locked: boolean; createdById: string; deletedAt: Date | null }
export interface Tree { byId: Map<string, TreeFolder>; kids: Map<string, string[]>; access: Map<string, Set<string>> }

/** Every folder of a project (in the Trash too) and who may open each locked one. */
export async function loadTree(projectId: string): Promise<Tree> {
  const rows = await prisma.pmFolder.findMany({ where: { projectId }, select: { id: true, name: true, parentId: true, locked: true, createdById: true, deletedAt: true } })
  const byId = new Map(rows.map((f) => [f.id, f]))
  const kids = new Map<string, string[]>()
  for (const f of rows) if (f.parentId) kids.set(f.parentId, [...(kids.get(f.parentId) ?? []), f.id])
  const locked = rows.filter((f) => f.locked).map((f) => f.id)
  const access = new Map<string, Set<string>>()
  if (locked.length) {
    for (const a of await prisma.pmFolderAccess.findMany({ where: { folderId: { in: locked } }, select: { folderId: true, userId: true } })) {
      access.set(a.folderId, (access.get(a.folderId) ?? new Set()).add(a.userId))
    }
  }
  return { byId, kids, access }
}

/** This folder and the folders it sits in, innermost first. */
export function ancestorsOrSelf(tree: Tree, folderId: string | null): string[] {
  const out: string[] = []
  let id = folderId
  for (let i = 0; id && i < 100; i++) {
    const f = tree.byId.get(id)
    if (!f) break
    out.push(f.id)
    id = f.parentId
  }
  return out
}

/** The folder and every folder inside it (any depth), deleted or not. */
export function subtreeOf(tree: Tree, rootId: string): string[] {
  const out: string[] = []
  const stack = [rootId]
  while (stack.length) {
    const id = stack.pop()!
    out.push(id)
    stack.push(...(tree.kids.get(id) ?? []))
  }
  return out
}

export async function subtreeIds(projectId: string, rootId: string): Promise<string[]> {
  return subtreeOf(await loadTree(projectId), rootId)
}

/** May this person open this one locked folder (ignoring the folders around it)? */
export function mayOpenLock(tree: Tree, folderId: string, userId: string, canManage: boolean): boolean {
  const f = tree.byId.get(folderId)
  if (!f || !f.locked) return true
  return canManage || f.createdById === userId || !!tree.access.get(folderId)?.has(userId)
}

/** Folders this project member cannot open: a locked folder not for them, and everything inside it. */
export function hiddenFolders(tree: Tree, userId: string, canManage: boolean): Set<string> {
  const hidden = new Set<string>()
  if (canManage) return hidden
  for (const f of tree.byId.values()) if (f.locked && !mayOpenLock(tree, f.id, userId, false)) for (const id of subtreeOf(tree, f.id)) hidden.add(id)
  return hidden
}

/** The innermost locked folder this folder is in (or is), or null. */
export function innermostLock(tree: Tree, folderId: string | null): string | null {
  for (const id of ancestorsOrSelf(tree, folderId)) if (tree.byId.get(id)?.locked) return id
  return null
}

/** Top → this folder, for the breadcrumb. Stops at a missing parent. */
export function pathOf(tree: Tree, folderId: string | null): { id: string; name: string }[] {
  return ancestorsOrSelf(tree, folderId).reverse().map((id) => ({ id, name: tree.byId.get(id)!.name }))
}

export async function folderPath(projectId: string, folderId: string | null): Promise<{ id: string; name: string }[]> {
  return pathOf(await loadTree(projectId), folderId)
}

export interface ShareRow { id: string; projectId: string; fileId: string | null; folderId: string | null; userId: string; sharedById: string; canEdit: boolean; createdAt: Date }

/**
 * The share that lets someone see an item: the item itself, or a folder it is in. A locked folder
 * INSIDE a shared folder stays closed (sharing a folder is not a way round its locks); sharing the
 * locked folder itself opens it. "Can edit" wins over "can view". item.folderId: where a file is,
 * or a folder's own id.
 */
export function shareCovering(tree: Tree, shares: ShareRow[], item: { fileId?: string | null; folderId: string | null }): ShareRow | null {
  const chain = ancestorsOrSelf(tree, item.folderId)
  const hits = shares.filter((s) => {
    if (item.fileId && s.fileId === item.fileId) return true
    if (!s.folderId) return false
    const at = chain.indexOf(s.folderId)
    return at >= 0 && !chain.slice(0, at).some((id) => tree.byId.get(id)?.locked)
  })
  return hits.find((s) => s.canEdit) ?? hits[0] ?? null
}

// ---------- Files on disk ----------

export async function removeStored(storedNames: (string | null)[]): Promise<void> {
  for (const n of storedNames) if (n) { await fs.rm(path.join(FILES_DIR, n), { force: true }).catch(() => undefined); await removeThumbs(path.join(FILES_DIR, n)) }
}

/** Delete one Trash item for good: a file (with its earlier versions), or a folder with everything in it. Returns the files removed. */
export async function purgeItem(projectId: string, id: string): Promise<number> {
  const folder = await prisma.pmFolder.findFirst({ where: { id, projectId }, select: { id: true } })
  if (folder) {
    const ids = await subtreeIds(projectId, id)
    const files = await prisma.pmFile.findMany({ where: { projectId, folderId: { in: ids } }, select: { id: true, storedName: true } })
    const versions = await prisma.pmFileVersion.findMany({ where: { fileId: { in: files.map((f) => f.id) } }, select: { storedName: true } })
    const pictures = await prisma.pmDocImage.findMany({ where: { fileId: { in: files.map((f) => f.id) } }, select: { storedName: true } })
    await removeStored([...files.map((f) => f.storedName), ...versions.map((v) => v.storedName), ...pictures.map((v) => v.storedName)])
    await prisma.pmFile.deleteMany({ where: { projectId, folderId: { in: ids } } })
    await prisma.pmFolder.deleteMany({ where: { projectId, id: { in: ids } } })
    return files.length
  }
  const file = await prisma.pmFile.findFirst({ where: { id, projectId }, select: { storedName: true } })
  if (!file) return 0
  const versions = await prisma.pmFileVersion.findMany({ where: { fileId: id }, select: { storedName: true } })
  const pictures = await prisma.pmDocImage.findMany({ where: { fileId: id }, select: { storedName: true } })
  await removeStored([file.storedName, ...versions.map((v) => v.storedName), ...pictures.map((v) => v.storedName)])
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

// ---------- The words inside (search and Metra) ----------

/** Kept per file: enough for search and for Metra's answers, without a book-sized PDF filling the index. */
export const MAX_TEXT_CHARS = 60_000
const MAX_PDF_READ_BYTES = 40 * 1024 * 1024
const MAX_PLAIN_READ_BYTES = 5 * 1024 * 1024
const PLAIN_TEXT = new Set(['txt', 'md', 'csv'])

export const readableExt = (name: string) => extOf(name) === 'pdf' || PLAIN_TEXT.has(extOf(name))

// unpdf is an ES module; this keeps TypeScript (CommonJS output) from turning the import into a require.
const importModule = new Function('m', 'return import(m)') as (m: string) => Promise<unknown>
/** unpdf is an ES module; the built server is CommonJS, where a plain import() would become require(). The test runner has no such
 *  native import, so there the plain import() (which it handles itself) is used. */
async function loadUnpdf(): Promise<Unpdf> {
  const name = 'unpdf'
  try { return (await importModule(name)) as Unpdf } catch { return (await import(name)) as Unpdf }
}
type Unpdf = { getDocumentProxy: (d: Uint8Array) => Promise<unknown>; extractText: (pdf: unknown, o: { mergePages: true }) => Promise<{ text: string }> }

/**
 * Reading a big PDF takes seconds of work; on the server's own thread it held up every other request meanwhile (the
 * pieces of other uploads, downloads, pages). It is read on a thread of its own, one PDF at a time; when that thread
 * cannot start (tests, a missing module) it is read as before.
 */
const PDF_THREAD = `
const { parentPort, workerData } = require('node:worker_threads')
const fs = require('node:fs/promises')
;(async () => {
  let u
  try { u = await import('unpdf') } catch (e) { parentPort.postMessage({ noLib: true }); return }
  const pdf = await u.getDocumentProxy(new Uint8Array(await fs.readFile(workerData)))
  const r = await u.extractText(pdf, { mergePages: true })
  parentPort.postMessage({ text: String(r.text || '') })
})().catch((e) => parentPort.postMessage({ error: String((e && e.message) || e) }))
`
let pdfLine: Promise<unknown> = Promise.resolve()
function pdfOnThread(filePath: string): Promise<string> {
  const run = pdfLine.then(() => new Promise<string>((resolve, reject) => {
    let worker: import('node:worker_threads').Worker
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Worker } = require('node:worker_threads') as typeof import('node:worker_threads')
      worker = new Worker(PDF_THREAD, { eval: true, workerData: filePath, resourceLimits: { maxOldGenerationSizeMb: 512 } })
    } catch (e) { reject(Object.assign(e as Error, { noThread: true })); return }
    // Too long, or a PDF that cannot be read: it has no words (reading it again here would only hold the server up).
    const timer = setTimeout(() => { void worker.terminate(); resolve('') }, 120_000)
    worker.once('message', (m: { text?: string; error?: string; noLib?: boolean }) => {
      clearTimeout(timer)
      void worker.terminate()
      // The thread could not load the PDF reader (where it looks for it differs from here): read it here, as before.
      if (m.noLib) reject(Object.assign(new Error('The PDF reader did not load in the thread'), { noThread: true }))
      else resolve(m.error ? '' : m.text ?? '')
    })
    worker.once('error', (e) => { clearTimeout(timer); reject(Object.assign(e, { noThread: true })) })
  }))
  pdfLine = run.catch(() => undefined)
  return run
}

/** The words in a PDF or text file on disk ('' when there are none, the file is too big, or it cannot be read). */
export async function textOf(filePath: string, name: string, size: number): Promise<string> {
  const ext = extOf(name)
  let text = ''
  if (ext === 'pdf' && size <= MAX_PDF_READ_BYTES) {
    // Read here only when the thread could not start at all.
    text = await pdfOnThread(path.resolve(filePath)).catch(async () => {
      const { getDocumentProxy, extractText } = await loadUnpdf()
      const pdf = await getDocumentProxy(new Uint8Array(await fs.readFile(filePath)))
      return (await extractText(pdf, { mergePages: true })).text
    })
  } else if (PLAIN_TEXT.has(ext) && size <= MAX_PLAIN_READ_BYTES) {
    text = await fs.readFile(filePath, 'utf8')
  }
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT_CHARS)
}

/** Read and keep the words of one file (after an upload or a new version). Never throws: a PDF we cannot read just has no words. */
export async function readFileText(fileId: string): Promise<void> {
  const f = await prisma.pmFile.findUnique({ where: { id: fileId }, select: { id: true, kind: true, name: true, storedName: true, size: true } })
  if (!f || f.kind !== 'FILE' || !f.storedName) return
  let text = ''
  if (readableExt(f.name)) text = await textOf(path.join(FILES_DIR, f.storedName), f.name, f.size).catch(() => '')
  await prisma.pmFile.update({ where: { id: f.id }, data: { textContent: text || null, textAt: new Date() } }).catch(() => undefined)
}

/** In the background, so an upload is answered at once. */
export function readFileTextLater(fileId: string): void {
  setImmediate(() => { void readFileText(fileId) })
}

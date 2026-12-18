import type { Response } from 'express'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import mammoth from 'mammoth'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { parse } from '../lib/pm/http'
import { isOn } from '../lib/flags'
import { recordActivity } from '../lib/audit'
import { FILES_DIR, canAdd, cleanName, freeFileName } from '../lib/pm/files'
import { pmNotify, trunc } from '../lib/pm/pmNotify'
import { DocError, type DocNode } from '../lib/pm/docSchema'
import { diffDocs } from '../lib/pm/docDiff'
import { fetchGoogle, googleId, guessTab, readWorkbook } from '../lib/pm/docImport'
import { createDoc, docsFolderId, editingNow, etagOf, recordFileEvent, revisionContent, revisionStats, saveDoc } from '../lib/pm/docs'
import {
  FILE_INCLUDE, active, categoriesOf, fileAccess, fileLink, fileOut, mayEditFile, mayWriteDoc, memberAccess, memberFolder, storeBytes, type Access, type FileRow,
} from './pmFilesController'

/**
 * /api/projects/:key/docs, /api/projects/:key/content and /api/projects/files/:id/doc/* — documents
 * written in Metriq and the Content tab that lists them (lib/pm/docs.ts has the rules). A document
 * is a project file, so who may open it is decided exactly as for any other file.
 */

const PERSON = { select: { id: true, name: true } } as const
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_IMAGES = 400

async function docsOn(companyId: string): Promise<void> {
  if (!(await isOn('project-docs', companyId))) throw new HttpError(404, 'Documents are switched off for this company')
}

/** A DocError is the writer's to fix (422), not a crash. */
async function docErrors<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn() } catch (e) { if (e instanceof DocError) throw new HttpError(422, e.message); throw e }
}

async function docAccess(req: AuthedRequest) {
  const { file, a } = await fileAccess(req)
  if (file.kind !== 'DOC') throw new HttpError(404, 'This is not a document')
  await docsOn(a.project.companyId)
  const doc = await prisma.pmDoc.findUnique({ where: { fileId: file.id }, include: { editingBy: PERSON, updatedBy: PERSON } })
  if (!doc) throw new HttpError(404, 'This document has no text')
  return { file, a, doc }
}

const meName = async (a: Access): Promise<string> => (await prisma.user.findUnique({ where: { id: a.me.id }, select: { name: true } }))?.name ?? 'Someone'

// ---------- Create ----------

const createSchema = z.object({
  name: z.string().trim().min(1, 'Give the document a name').max(200),
  /** Left out: the project's "Documents" folder. null: the top of the project's files. */
  folderId: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  content: z.unknown().optional(),
  imported: z.boolean().optional(),
  metaTitle: z.string().trim().max(300).optional(),
  metaDescription: z.string().trim().max(1000).optional(),
  pageUrl: z.string().trim().max(500).optional(),
})

/** POST /api/projects/:key/docs — a new document (empty, or with the text it was imported with). */
export async function createDocument(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  await docsOn(a.project.companyId)
  if (!canAdd(a.ctx)) throw new HttpError(403, active(a) ? 'Viewers cannot add documents' : 'This project is archived')
  const body = parse(createSchema, req.body)
  let folderId: string | null
  if (body.folderId === undefined) {
    const home = await docsFolderId(a.project.id, a.me.id)
    // Someone locked "Documents" away from this member: theirs go to the top.
    folderId = a.hidden.has(home) ? null : home
  } else folderId = memberFolder(a, body.folderId)
  if (body.categoryId && !(await prisma.pmFileCategory.findFirst({ where: { id: body.categoryId, projectId: a.project.id }, select: { id: true } }))) throw new HttpError(422, 'That section does not exist any more')
  const name = await freeFileName(a.project.id, folderId, cleanName(body.name, 200) || 'Untitled document')
  const last = await prisma.pmFile.aggregate({ where: { projectId: a.project.id, categoryId: body.categoryId ?? null, deletedAt: null }, _max: { position: true } })
  const made = await docErrors(() => createDoc({
    projectId: a.project.id, folderId, name, authorId: a.me.id, content: body.content, categoryId: body.categoryId ?? null, imported: body.imported, position: (last._max.position ?? 0) + 1,
  }))
  if (body.metaTitle || body.metaDescription || body.pageUrl) await prisma.pmDoc.update({ where: { fileId: made.id }, data: { metaTitle: body.metaTitle || null, metaDescription: body.metaDescription || null, pageUrl: body.pageUrl || null } })
  const f = await prisma.pmFile.findUniqueOrThrow({ where: { id: made.id }, include: FILE_INCLUDE })
  await recordFileEvent(f, 'CREATED', a.me.id, body.imported ? { data: { imported: true } } : {})
  await recordActivity(a.me.id, 'CREATE', 'PmFile', f.id, { after: { summary: `${body.imported ? 'Imported' : 'Started'} the document "${name}" in ${a.project.key} Files` } })
  res.status(201).json({ file: fileOut(f, a) })
}

// ---------- Open and save ----------

function docOut(doc: { content: unknown; words: number; revision: number; updatedAt: Date; submittedRevision: number | null; approvedRevision: number | null; liveRevision: number | null; metaTitle: string | null; metaDescription: string | null; pageUrl: string | null; updatedBy?: { id: string; name: string } | null }) {
  return {
    content: doc.content, words: doc.words, revision: doc.revision, etag: etagOf(doc),
    submittedRevision: doc.submittedRevision, approvedRevision: doc.approvedRevision, liveRevision: doc.liveRevision,
    metaTitle: doc.metaTitle, metaDescription: doc.metaDescription, pageUrl: doc.pageUrl,
    updatedAt: doc.updatedAt.toISOString(), updatedBy: doc.updatedBy ?? null,
  }
}

/** GET /api/projects/files/:id/doc — the document with everything its page needs. */
export async function getDocument(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a, doc } = await docAccess(req)
  const writer = editingNow(doc)
  const [seen, openComments, members, categories] = await Promise.all([
    prisma.pmDocSeen.findUnique({ where: { fileId_userId: { fileId: file.id, userId: a.me.id } } }),
    prisma.pmDocComment.count({ where: { fileId: file.id, parentId: null, resolvedAt: null, deletedAt: null } }),
    a.ctx ? prisma.pmProjectMember.findMany({ where: { projectId: a.project.id, user: { isActive: true } }, include: { user: PERSON }, orderBy: { createdAt: 'asc' } }) : Promise.resolve([]),
    categoriesOf(a),
  ])
  res.json({
    project: { id: a.project.id, key: a.project.key, name: a.project.name, status: a.project.status },
    member: !!a.ctx,
    file: fileOut(file, a),
    doc: docOut(doc),
    editing: writer && writer !== a.me.id ? { by: doc.editingBy, at: doc.editingAt!.toISOString() } : null,
    seenRevision: seen?.revision ?? null,
    openComments,
    categories,
    members: members.map((m) => ({ id: m.user.id, name: m.user.name, role: m.role })),
  })
}

const saveSchema = z.object({ content: z.unknown(), base: z.string().max(60), force: z.boolean().optional(), imported: z.boolean().optional() })

/** PUT /api/projects/files/:id/doc {content, base, force?} — save what the writer has. */
export async function saveDocument(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a, doc } = await docAccess(req)
  if (!mayWriteDoc(a, file)) throw new HttpError(403, file.deletedAt ? 'This document is in the Trash' : 'You can read this document but not write in it')
  const body = parse(saveSchema, req.body)
  const other = editingNow(doc)
  if (other && other !== a.me.id && !body.force) {
    res.status(423).json({ error: `${doc.editingBy?.name ?? 'Someone else'} is writing in this document now`, by: doc.editingBy })
    return
  }
  if (body.base !== etagOf(doc) && !body.force) {
    res.status(409).json({ error: 'This document was changed somewhere else since you opened it', by: doc.updatedBy, at: doc.updatedAt.toISOString() })
    return
  }
  const r = await docErrors(() => saveDoc(file, doc, a.me.id, body.content, { fill: body.imported }))
  if (r.started) {
    await recordFileEvent(file, 'EDITED', a.me.id, { data: { revision: r.doc.revision } })
    // The first change after approval (or after it went live): whoever approved it and whoever builds it hear of it, once.
    const wasApproved = doc.approvedRevision != null && doc.revision === doc.approvedRevision
    const wasLive = doc.liveRevision != null && doc.revision === doc.liveRevision
    if (wasApproved || wasLive) {
      await pmNotify({
        userIds: [file.approvedById, file.assigneeId], actorId: a.me.id, type: 'FILE_CHANGED',
        title: `${await meName(a)} changed "${trunc(file.name, 60)}" after it ${wasLive ? 'went live' : 'was approved'}`,
        body: `See what changed. Project ${a.project.key} ${a.project.name}`,
        link: `${fileLink(a.project.key, file)}?changes=${wasLive ? 'live' : 'approved'}`,
      })
    }
  }
  res.json({ etag: etagOf(r.doc), revision: r.doc.revision, words: r.words, savedAt: r.doc.updatedAt.toISOString(), changed: r.changed })
}

const editingSchema = z.object({ take: z.boolean().optional(), stop: z.boolean().optional() })

/** POST /api/projects/files/:id/doc/editing {take?, stop?} — start writing (and every 30 seconds after), or stop. */
export async function setEditing(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a, doc } = await docAccess(req)
  const body = parse(editingSchema, req.body ?? {})
  if (body.stop) {
    if (doc.editingById === a.me.id) await prisma.pmDoc.update({ where: { fileId: file.id }, data: { editingById: null, editingAt: null } })
    res.status(204).end()
    return
  }
  if (!mayWriteDoc(a, file)) throw new HttpError(403, 'You can read this document but not write in it')
  const other = editingNow(doc)
  if (other && other !== a.me.id && !body.take) {
    res.status(423).json({ error: `${doc.editingBy?.name ?? 'Someone else'} is writing in this document now`, by: doc.editingBy, at: doc.editingAt?.toISOString() })
    return
  }
  await prisma.pmDoc.update({ where: { fileId: file.id }, data: { editingById: a.me.id, editingAt: new Date() } })
  res.json({ ok: true, etag: etagOf(doc), revision: doc.revision })
}

const metaSchema = z.object({
  metaTitle: z.string().trim().max(300).nullable().optional(),
  metaDescription: z.string().trim().max(1000).nullable().optional(),
  pageUrl: z.string().trim().max(500).nullable().optional(),
})

/** PATCH /api/projects/files/:id/doc/meta — the page's Meta Title, Meta Description and address. */
export async function updateMeta(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await docAccess(req)
  if (!mayWriteDoc(a, file)) throw new HttpError(403, 'You can read this document but not change it')
  const body = parse(metaSchema, req.body)
  const doc = await prisma.pmDoc.update({
    where: { fileId: file.id },
    data: {
      ...(body.metaTitle !== undefined ? { metaTitle: body.metaTitle || null } : {}),
      ...(body.metaDescription !== undefined ? { metaDescription: body.metaDescription || null } : {}),
      ...(body.pageUrl !== undefined ? { pageUrl: body.pageUrl || null } : {}),
    },
  })
  // The file itself is marked as changed, so search and Metra read its new meta title.
  await prisma.pmFile.update({ where: { id: file.id }, data: { updatedAt: new Date() } })
  res.json({ metaTitle: doc.metaTitle, metaDescription: doc.metaDescription, pageUrl: doc.pageUrl })
}

/** POST /api/projects/files/:id/doc/seen — this person has now seen the version shown. */
export async function markSeen(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a, doc } = await docAccess(req)
  await prisma.pmDocSeen.upsert({
    where: { fileId_userId: { fileId: file.id, userId: a.me.id } },
    create: { fileId: file.id, userId: a.me.id, revision: doc.revision },
    update: { revision: doc.revision, at: new Date() },
  })
  res.status(204).end()
}

// ---------- Versions and what changed ----------

/** GET /api/projects/files/:id/doc/revisions — every version, newest first. */
export async function listRevisions(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a, doc } = await docAccess(req)
  const rows = await prisma.pmDocRevision.findMany({
    where: { fileId: file.id }, orderBy: { number: 'desc' }, take: 300,
    select: { number: true, words: true, added: true, removed: true, changes: true, kind: true, label: true, createdAt: true, savedAt: true, author: PERSON },
  })
  // The numbers of versions nobody has asked about yet are worked out now (a few at a time) and kept.
  let budget = 40
  const out = []
  for (const r of rows) {
    let stats = r.added != null && r.removed != null && r.changes != null ? { added: r.added, removed: r.removed, changes: r.changes } : null
    if (!stats && budget-- > 0) stats = await revisionStats(file.id, r.number)
    out.push({
      number: r.number, author: r.author, startedAt: r.createdAt.toISOString(), savedAt: r.savedAt.toISOString(), words: r.words, kind: r.kind, label: r.label,
      ...(stats ?? { added: null, removed: null, changes: null }),
      current: r.number === doc.revision, approved: r.number === doc.approvedRevision, live: r.number === doc.liveRevision, submitted: r.number === doc.submittedRevision,
    })
  }
  res.json({ revisions: out, canRestore: mayWriteDoc(a, file) })
}

const revNumber = (v: unknown): number => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new HttpError(400, 'That is not a version number')
  return n
}

/** GET /api/projects/files/:id/doc/revisions/:number — the text of one version. */
export async function getRevision(req: AuthedRequest, res: Response): Promise<void> {
  const { file } = await docAccess(req)
  const r = await prisma.pmDocRevision.findUnique({ where: { fileId_number: { fileId: file.id, number: revNumber(req.params.number) } }, include: { author: PERSON } })
  if (!r) throw new HttpError(404, 'That version does not exist')
  res.json({ number: r.number, content: r.content, words: r.words, author: r.author, savedAt: r.savedAt.toISOString(), label: r.label, kind: r.kind })
}

/** GET /api/projects/files/:id/doc/diff?from=&to= — what changed from one version to another (from 0 = from nothing). */
export async function diffRevisions(req: AuthedRequest, res: Response): Promise<void> {
  const { file, doc } = await docAccess(req)
  const to = req.query.to === undefined || req.query.to === '' ? doc.revision : revNumber(req.query.to)
  const from = revNumber(req.query.from ?? Math.max(0, to - 1))
  const [before, after, meta] = await Promise.all([
    revisionContent(file.id, Math.min(from, to)),
    revisionContent(file.id, Math.max(from, to)),
    prisma.pmDocRevision.findMany({ where: { fileId: file.id, number: { in: [from, to] } }, select: { number: true, savedAt: true, label: true, author: PERSON } }),
  ])
  if (!before || !after) throw new HttpError(404, 'That version does not exist')
  // Who wrote in between (the versions after "from", up to "to").
  const between = await prisma.pmDocRevision.findMany({ where: { fileId: file.id, number: { gt: Math.min(from, to), lte: Math.max(from, to) } }, select: { author: PERSON }, distinct: ['authorId'] })
  const info = (n: number) => { const m = meta.find((x) => x.number === n); return m ? { number: n, savedAt: m.savedAt.toISOString(), author: m.author, label: m.label } : { number: n, savedAt: null, author: null, label: null } }
  res.json({ from: info(Math.min(from, to)), to: info(Math.max(from, to)), by: between.map((b) => b.author), ...diffDocs(before as DocNode, after as DocNode) })
}

const labelSchema = z.object({ label: z.string().trim().max(80).nullable() })

/** PATCH /api/projects/files/:id/doc/revisions/:number {label} — give a version a name. */
export async function labelRevision(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await docAccess(req)
  if (!mayWriteDoc(a, file)) throw new HttpError(403, 'You cannot name versions of this document')
  const body = parse(labelSchema, req.body)
  const n = await prisma.pmDocRevision.updateMany({ where: { fileId: file.id, number: revNumber(req.params.number) }, data: { label: body.label || null } })
  if (!n.count) throw new HttpError(404, 'That version does not exist')
  res.status(204).end()
}

/** POST /api/projects/files/:id/doc/revisions/:number/restore — an earlier version becomes the newest (nothing is lost). */
export async function restoreRevision(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a, doc } = await docAccess(req)
  if (!mayWriteDoc(a, file)) throw new HttpError(403, 'You cannot change this document')
  const other = editingNow(doc)
  if (other && other !== a.me.id) throw new HttpError(423, `${doc.editingBy?.name ?? 'Someone else'} is writing in this document now`)
  const number = revNumber(req.params.number)
  const old = await revisionContent(file.id, number)
  if (!old || number === 0) throw new HttpError(404, 'That version does not exist')
  if (number === doc.revision) throw new HttpError(409, 'That is the version shown now')
  const r = await docErrors(() => saveDoc(file, doc, a.me.id, old, { kind: 'RESTORE', label: `Version ${number} brought back` }))
  await recordFileEvent(file, 'RESTORED', a.me.id, { data: { revision: r.doc.revision, from: number } })
  await recordActivity(a.me.id, 'UPDATE', 'PmFile', file.id, { after: { summary: `Brought back version ${number} of the document "${file.name}" in ${a.project.key} Files` } })
  res.json({ doc: docOut(r.doc) })
}

// ---------- Pictures ----------

/** What kind of picture these bytes are (by their first bytes, never by what the browser says). */
function imageKind(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: 'png', mime: 'image/png' }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' }
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return { ext: 'gif', mime: 'image/gif' }
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', mime: 'image/webp' }
  return null
}

/** POST /api/projects/files/:id/doc/images — raw picture (PNG, JPG, GIF or WebP, up to 10 MB). */
export async function uploadImage(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await docAccess(req)
  if (!mayWriteDoc(a, file)) throw new HttpError(403, 'You cannot add pictures to this document')
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'No picture received')
  if (buf.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'A picture can be up to 10 MB')
  const kind = imageKind(buf)
  if (!kind) throw new HttpError(415, 'Only PNG, JPG, GIF and WebP pictures')
  if ((await prisma.pmDocImage.count({ where: { fileId: file.id } })) >= MAX_IMAGES) throw new HttpError(409, 'This document has too many pictures')
  const storedName = await storeBytes(buf, kind.ext)
  const img = await prisma.pmDocImage.create({ data: { fileId: file.id, storedName, mimeType: kind.mime, size: buf.length, uploadedById: a.me.id } })
  res.status(201).json({ id: img.id })
}

/** GET /api/projects/files/:id/doc/images/:imageId — one picture of a document, for whoever may open the document. */
export async function getImage(req: AuthedRequest, res: Response): Promise<void> {
  const { file } = await docAccess(req)
  const img = await prisma.pmDocImage.findFirst({ where: { id: req.params.imageId, fileId: file.id } })
  if (!img) throw new HttpError(404, 'Picture not found')
  const filePath = path.join(FILES_DIR, img.storedName)
  try { await fs.access(filePath) } catch { throw new HttpError(404, 'Picture missing on server') }
  res.setHeader('Content-Type', img.mimeType)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
  // A picture never changes (a new one gets a new id), so the browser may keep it.
  res.setHeader('Cache-Control', 'private, max-age=604800, immutable')
  res.sendFile(filePath)
}

// ---------- Word files ----------

const WORD_STYLES = [
  "p[style-name='Title'] => p.doc-title:fresh",
  "p[style-name='Subtitle'] => p.doc-subtitle:fresh",
  'u => u',
  'strike => s',
]

/** A Word file as the web page the editor reads in (pictures inside it as data). */
export async function wordToHtml(buf: Buffer): Promise<string> {
  let html: string
  try {
    const r = await mammoth.convertToHtml({ buffer: buf }, {
      styleMap: WORD_STYLES,
      convertImage: mammoth.images.imgElement(async (image) => ({ src: `data:${image.contentType};base64,${await image.read('base64')}` })),
    })
    html = r.value
  } catch { throw new HttpError(422, 'That file could not be read as a Word document (.docx)') }
  if (Buffer.byteLength(html) > 40 * 1024 * 1024) throw new HttpError(413, 'That document is too big to bring in')
  return html
}

/** POST /api/projects/:key/docs/convert?name= — raw .docx in, {name, html} out (nothing is saved; the editor turns it into a document). */
export async function convertWord(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  await docsOn(a.project.companyId)
  if (!canAdd(a.ctx)) throw new HttpError(403, 'Viewers cannot add documents')
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'No file received')
  // A .docx is a zip: it starts with "PK".
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new HttpError(415, 'Only Word files (.docx). Save an old .doc file as .docx first')
  const name = cleanName(String(req.query.name ?? 'Document').replace(/\.docx$/i, ''), 200) || 'Document'
  res.json({ name, html: await wordToHtml(buf) })
}

// ---------- Bringing old work in ----------

const linkSchema = z.object({ url: z.string().trim().min(10, 'Paste the address of the Google file').max(600) })

async function mayImport(req: AuthedRequest): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  await docsOn(a.project.companyId)
  if (!canAdd(a.ctx)) throw new HttpError(403, 'Viewers cannot add documents')
}

const sheetOut = (name: string | null, tabs: Awaited<ReturnType<typeof readWorkbook>>) => ({ name, tabs: tabs.map(guessTab) })

/** POST /api/projects/:key/docs/import/sheet {url} — a Google Sheet of pages, read (nothing is saved). */
export async function importSheet(req: AuthedRequest, res: Response): Promise<void> {
  await mayImport(req)
  const { url } = parse(linkSchema, req.body)
  const id = googleId(url, 'spreadsheets')
  if (!id) throw new HttpError(422, 'That is not the address of a Google Sheet (it looks like docs.google.com/spreadsheets/d/...)')
  const got = await fetchGoogle('spreadsheets', id)
  res.json(sheetOut(got.name, await readWorkbook(got.buf)))
}

/** POST /api/projects/:key/docs/import/sheet-file?name= — an Excel file (.xlsx) of pages, read (nothing is saved). */
export async function importSheetFile(req: AuthedRequest, res: Response): Promise<void> {
  await mayImport(req)
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'No file received')
  res.json(sheetOut(cleanName(String(req.query.name ?? '').replace(/\.xlsx$/i, ''), 200) || null, await readWorkbook(buf)))
}

/** POST /api/projects/:key/docs/import/google-doc {url} — one Google Doc as {name, html} (nothing is saved). */
export async function importGoogleDoc(req: AuthedRequest, res: Response): Promise<void> {
  await mayImport(req)
  const { url } = parse(linkSchema, req.body)
  const id = googleId(url, 'document')
  if (!id) throw new HttpError(422, 'That is not the address of a Google Doc (it looks like docs.google.com/document/d/...)')
  const got = await fetchGoogle('document', id)
  res.json({ name: got.name ? cleanName(got.name, 200) : null, html: await wordToHtml(got.buf) })
}

// ---------- Comments ----------

type CommentRow = { id: string; parentId: string | null; body: string; quote: string | null; createdAt: Date; editedAt: Date | null; resolvedAt: Date | null; resolvedById: string | null; deletedAt: Date | null; authorId: string; author: { id: string; name: string } }

const commentOut = (c: CommentRow, a: Access) => ({
  id: c.id, body: c.deletedAt ? '' : c.body, deleted: !!c.deletedAt, quote: c.quote, author: c.author, createdAt: c.createdAt.toISOString(), editedAt: c.editedAt?.toISOString() ?? null,
  resolvedAt: c.resolvedAt?.toISOString() ?? null, canEdit: !c.deletedAt && c.authorId === a.me.id && active(a), canDelete: !c.deletedAt && active(a) && (c.authorId === a.me.id || !!a.ctx?.canManage),
})

/** GET /api/projects/files/:id/doc/comments — comments with their replies, oldest first. */
export async function listComments(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await docAccess(req)
  const rows = await prisma.pmDocComment.findMany({ where: { fileId: file.id }, orderBy: { createdAt: 'asc' }, include: { author: PERSON }, take: 2000 })
  const tops = rows.filter((c) => !c.parentId && !(c.deletedAt && !rows.some((r) => r.parentId === c.id && !r.deletedAt)))
  res.json({
    canComment: active(a) && !file.deletedAt,
    comments: tops.map((c) => ({ ...commentOut(c, a), replies: rows.filter((r) => r.parentId === c.id && !r.deletedAt).map((r) => commentOut(r, a)) })),
  })
}

const commentSchema = z.object({ body: z.string().trim().min(1, 'Write something').max(5000), quote: z.string().trim().max(600).optional(), parentId: z.string().optional() })

/** POST /api/projects/files/:id/doc/comments {body, quote?, parentId?} — anyone who can open the document. */
export async function addComment(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await docAccess(req)
  if (!active(a) || file.deletedAt) throw new HttpError(403, 'This document cannot be commented on')
  const body = parse(commentSchema, req.body)
  let parent: { id: string; authorId: string } | null = null
  if (body.parentId) {
    parent = await prisma.pmDocComment.findFirst({ where: { id: body.parentId, fileId: file.id, parentId: null, deletedAt: null }, select: { id: true, authorId: true } })
    if (!parent) throw new HttpError(404, 'That comment does not exist any more')
  }
  const c = await prisma.pmDocComment.create({ data: { fileId: file.id, authorId: a.me.id, body: body.body, quote: parent ? null : body.quote || null, parentId: parent?.id ?? null }, include: { author: PERSON } })
  // A reply opens the thread again.
  if (parent) await prisma.pmDocComment.update({ where: { id: parent.id }, data: { resolvedAt: null, resolvedById: null } })
  await recordFileEvent(file, 'COMMENT', a.me.id, { note: trunc(body.body, 200) })
  const thread = parent ? await prisma.pmDocComment.findMany({ where: { OR: [{ id: parent.id }, { parentId: parent.id }] }, select: { authorId: true } }) : []
  await pmNotify({
    userIds: [file.uploadedById, file.assigneeId, file.doc?.updatedBy?.id, ...thread.map((t) => t.authorId)], actorId: a.me.id, type: 'FILE_COMMENT',
    title: `${c.author.name} ${parent ? 'replied on' : 'commented on'} "${trunc(file.name, 60)}"`,
    body: trunc(body.body, 1500), link: `${fileLink(a.project.key, file)}?panel=comments`,
  })
  res.status(201).json({ comment: { ...commentOut(c, a), replies: [] } })
}

const commentPatch = z.object({ body: z.string().trim().min(1).max(5000).optional(), resolved: z.boolean().optional() })

async function commentAccess(req: AuthedRequest) {
  const c = await prisma.pmDocComment.findUnique({ where: { id: req.params.commentId }, include: { author: PERSON } })
  if (!c) throw new HttpError(404, 'Comment not found')
  req.params.id = c.fileId
  const { file, a } = await docAccess(req)
  return { c, file, a }
}

/** PATCH /api/projects/files/doc-comments/:commentId {body?, resolved?} */
export async function updateComment(req: AuthedRequest, res: Response): Promise<void> {
  const { c, a } = await commentAccess(req)
  if (c.deletedAt || !active(a)) throw new HttpError(409, 'That comment cannot be changed')
  const body = parse(commentPatch, req.body)
  if (body.body !== undefined && c.authorId !== a.me.id) throw new HttpError(403, 'Only whoever wrote a comment can change it')
  if (body.resolved !== undefined && c.parentId) throw new HttpError(422, 'A reply is resolved with its comment')
  const u = await prisma.pmDocComment.update({
    where: { id: c.id },
    data: {
      ...(body.body !== undefined && body.body !== c.body ? { body: body.body, editedAt: new Date() } : {}),
      ...(body.resolved !== undefined ? { resolvedAt: body.resolved ? new Date() : null, resolvedById: body.resolved ? a.me.id : null } : {}),
    },
    include: { author: PERSON },
  })
  res.json({ comment: commentOut(u, a) })
}

/** DELETE /api/projects/files/doc-comments/:commentId — whoever wrote it, or a project admin. */
export async function deleteComment(req: AuthedRequest, res: Response): Promise<void> {
  const { c, a } = await commentAccess(req)
  if (!active(a) || (c.authorId !== a.me.id && !a.ctx?.canManage)) throw new HttpError(403, 'Only whoever wrote a comment, or a project admin, can delete it')
  if (!c.deletedAt) await prisma.pmDocComment.update({ where: { id: c.id }, data: { deletedAt: new Date() } })
  res.status(204).end()
}

// ---------- The Content tab ----------

/** GET /api/projects/:key/content — the project's documents by section, in the team's order. */
export async function contentMap(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  await docsOn(a.project.companyId)
  const hiddenIds = [...a.hidden]
  const [sections, docs, members, seen, comments] = await Promise.all([
    prisma.pmFileCategory.findMany({ where: { projectId: a.project.id }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }),
    prisma.pmFile.findMany({
      where: { projectId: a.project.id, kind: 'DOC', deletedAt: null, ...(hiddenIds.length ? { OR: [{ folderId: null }, { folderId: { notIn: hiddenIds } }] } : {}) },
      orderBy: [{ position: 'asc' }, { name: 'asc' }], include: FILE_INCLUDE, take: 2000,
    }),
    prisma.pmProjectMember.findMany({ where: { projectId: a.project.id, user: { isActive: true } }, include: { user: PERSON }, orderBy: { createdAt: 'asc' } }),
    prisma.pmDocSeen.findMany({ where: { userId: a.me.id, file: { projectId: a.project.id } }, select: { fileId: true, revision: true } }),
    prisma.pmDocComment.groupBy({ by: ['fileId'], where: { file: { projectId: a.project.id }, parentId: null, resolvedAt: null, deletedAt: null }, _count: { _all: true } }),
  ])
  const seenBy = new Map(seen.map((s) => [s.fileId, s.revision]))
  const open = new Map(comments.map((c) => [c.fileId, c._count._all]))
  const page = (f: FileRow) => ({
    ...fileOut(f, a),
    // Never opened by this person, or changed since they last opened it.
    unseen: f.doc ? (seenBy.has(f.id) ? f.doc.revision > seenBy.get(f.id)! : true) : false,
    openComments: open.get(f.id) ?? 0,
  })
  const mine = (c: { createdById: string }) => active(a) && (a.ctx.canManage || c.createdById === a.me.id)
  res.json({
    project: { id: a.project.id, key: a.project.key, name: a.project.name, status: a.project.status },
    perms: { canAdd: canAdd(a.ctx), canManage: a.ctx.canManage, canApprove: active(a) && a.ctx.canManage },
    sections: [
      ...sections.map((s) => ({ id: s.id as string | null, name: s.name, color: s.color, canEdit: mine(s), pages: docs.filter((d) => d.categoryId === s.id).map(page) })),
      { id: null, name: 'No section', color: 'slate', canEdit: false, pages: docs.filter((d) => !d.categoryId).map(page) },
    ],
    members: members.map((m) => ({ id: m.user.id, name: m.user.name, role: m.role })),
  })
}

const orderSchema = z.object({
  sections: z.array(z.string()).max(200).optional(),
  pages: z.object({ categoryId: z.string().nullable(), ids: z.array(z.string()).max(2000) }).optional(),
})

/** PATCH /api/projects/:key/content/order — the order of the sections, or of the pages of one section (a page dropped into it moves there). */
export async function contentOrder(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  await docsOn(a.project.companyId)
  if (!canAdd(a.ctx)) throw new HttpError(403, active(a) ? 'Viewers cannot change the order' : 'This project is archived')
  const body = parse(orderSchema, req.body)
  if (body.sections) {
    const own = new Set((await prisma.pmFileCategory.findMany({ where: { projectId: a.project.id }, select: { id: true } })).map((c) => c.id))
    await prisma.$transaction(body.sections.filter((id) => own.has(id)).map((id, i) => prisma.pmFileCategory.update({ where: { id }, data: { position: i + 1 } })))
  }
  if (body.pages) {
    const { categoryId, ids } = body.pages
    if (categoryId && !(await prisma.pmFileCategory.findFirst({ where: { id: categoryId, projectId: a.project.id }, select: { id: true } }))) throw new HttpError(422, 'That section does not exist any more')
    const files = await prisma.pmFile.findMany({ where: { id: { in: ids }, projectId: a.project.id, kind: 'DOC', deletedAt: null }, include: FILE_INCLUDE })
    const byId = new Map(files.map((f) => [f.id, f]))
    // Moving a page to another section is a change to that page: only for who may write in it.
    for (const f of files) if (f.categoryId !== categoryId && !mayEditFile(a, f) && !mayWriteDoc(a, f)) throw new HttpError(403, `You cannot move "${f.name}" to another section`)
    await prisma.$transaction(ids.filter((id) => byId.has(id)).map((id, i) => prisma.pmFile.update({ where: { id }, data: { position: i + 1, categoryId } })))
  }
  res.status(204).end()
}

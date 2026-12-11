import type { Prisma, PmDoc, PmFile } from '@prisma/client'
import { prisma } from '../prisma'
import { cleanDoc, countWords, docText, emptyDoc, type DocNode } from './docSchema'
import { diffStats } from './docDiff'

/**
 * Documents written in Metriq (switch `project-docs`). A document is a project file of kind DOC:
 * the file row gives it a folder, a category, a status, sharing and the Trash; PmDoc holds its text.
 *
 *  - VERSIONS: each sitting of one person is one PmDocRevision. Saves by the same person within
 *    half an hour of each other (and four hours in all) keep writing the same version; anything
 *    else starts a new one. A version that was sent for approval, approved or put live is closed
 *    (sealed), so what was approved can always be shown again exactly.
 *  - ONE WRITER AT A TIME: whoever is writing holds the document (PmDoc.editingBy) and shows a sign
 *    of life every 30 seconds; after 90 seconds without one, someone else can write.
 *  - EVENTS: what happened to a file (PmFileEvent) feeds its Activity list and the progress reports.
 */

export const SITTING_MS = 30 * 60_000
export const SITTING_MAX_MS = 4 * 60 * 60_000
export const EDITING_MS = 90_000

export const DOCS_FOLDER = 'Documents'

/** What the document shows now, as a token: a save names the token it started from. */
export const etagOf = (doc: { revision: number; updatedAt: Date }): string => `${doc.revision}.${doc.updatedAt.getTime()}`

/** Who is writing in it now (null when nobody, or their last sign of life is too old). */
export function editingNow(doc: { editingById: string | null; editingAt: Date | null }, now = Date.now()): string | null {
  return doc.editingById && doc.editingAt && now - doc.editingAt.getTime() < EDITING_MS ? doc.editingById : null
}

type EventFile = { id: string; projectId: string; name: string; kind: string; category?: { name: string } | null }

/** One line of a file's history. */
export async function recordFileEvent(file: EventFile, type: string, actorId: string, extra: { note?: string | null; data?: Prisma.InputJsonValue } = {}): Promise<void> {
  await prisma.pmFileEvent.create({
    data: {
      projectId: file.projectId, fileId: file.id, fileName: file.name, fileKind: file.kind, categoryName: file.category?.name ?? null,
      type, actorId, note: extra.note?.trim() || null, ...(extra.data !== undefined ? { data: extra.data } : {}),
    },
  })
}

/** A new document (its first version is what it starts with). */
export async function createDoc(input: { projectId: string; folderId: string | null; name: string; authorId: string; content?: unknown; categoryId?: string | null; imported?: boolean; position?: number }): Promise<PmFile> {
  const content = input.content === undefined ? emptyDoc() : cleanDoc(input.content)
  const text = docText(content)
  const words = countWords(text)
  const json = content as unknown as Prisma.InputJsonValue
  return prisma.$transaction(async (tx) => {
    const file = await tx.pmFile.create({
      data: {
        projectId: input.projectId, folderId: input.folderId, kind: 'DOC', name: input.name, uploadedById: input.authorId, categoryId: input.categoryId ?? null,
        size: Buffer.byteLength(JSON.stringify(content)), textContent: text.slice(0, 500_000), textAt: new Date(), position: input.position ?? 0,
      },
    })
    await tx.pmDoc.create({ data: { fileId: file.id, content: json, words, revision: 1, updatedById: input.authorId } })
    await tx.pmDocRevision.create({ data: { fileId: file.id, number: 1, content: json, words, authorId: input.authorId, kind: input.imported ? 'IMPORT' : 'EDIT', ...(input.imported ? { label: 'Imported' } : {}) } })
    return file
  })
}

/** The same document? (The database gives the keys back in its own order, so the texts are not compared as they are.) */
function sameJson(a: unknown, b: unknown): boolean {
  const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])]))
      : v
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b))
}

export interface SaveResult { doc: PmDoc; started: boolean; changed: boolean; words: number }

/**
 * Save what the writer has now. Returns `started` when this save opened a new version (the caller
 * tells the people who approved or build the page, once per sitting).
 */
export async function saveDoc(file: PmFile, doc: PmDoc, authorId: string, raw: unknown, opts: { kind?: 'EDIT' | 'IMPORT' | 'RESTORE'; label?: string; fill?: boolean } = {}): Promise<SaveResult> {
  const content = cleanDoc(raw)
  const json = content as unknown as Prisma.InputJsonValue
  const now = new Date()
  const kind = opts.kind ?? 'EDIT'
  if (kind === 'EDIT' && sameJson(content, doc.content)) {
    const kept = await prisma.pmDoc.update({ where: { fileId: file.id }, data: { editingById: authorId, editingAt: now } })
    return { doc: kept, started: false, changed: false, words: doc.words }
  }
  const text = docText(content)
  const words = countWords(text)
  const last = await prisma.pmDocRevision.findUnique({ where: { fileId_number: { fileId: file.id, number: doc.revision } } })
  // The text of a document that is being brought in arrives just after the document is made (its pictures need
  // the document to exist first): it becomes the first version itself, not a change to an empty one.
  const fill = !!opts.fill && kind === 'EDIT' && !!last && doc.revision === 1 && last.kind === 'IMPORT' && last.authorId === authorId && !last.sealed
    && now.getTime() - last.createdAt.getTime() < SITTING_MS
  const same = fill || (kind === 'EDIT' && !!last && last.kind === 'EDIT' && last.authorId === authorId && !last.sealed
    && now.getTime() - last.savedAt.getTime() < SITTING_MS && now.getTime() - last.createdAt.getTime() < SITTING_MAX_MS)
  const number = same ? doc.revision : doc.revision + 1
  const saved = await prisma.$transaction(async (tx) => {
    if (same) await tx.pmDocRevision.update({ where: { id: last!.id }, data: { content: json, words, savedAt: now, added: null, removed: null, changes: null } })
    else await tx.pmDocRevision.create({ data: { fileId: file.id, number, content: json, words, authorId, kind, label: opts.label ?? null, createdAt: now, savedAt: now } })
    await tx.pmFile.update({ where: { id: file.id }, data: { size: Buffer.byteLength(JSON.stringify(content)), textContent: text.slice(0, 500_000), textAt: now } })
    return tx.pmDoc.update({ where: { fileId: file.id }, data: { content: json, words, revision: number, updatedById: authorId, updatedAt: now, ...(fill ? { editingById: null, editingAt: null } : { editingById: authorId, editingAt: now }) } })
  })
  return { doc: saved, started: !same, changed: true, words }
}

/** Close the version shown, so the next save starts a new one; name it when it marks something. */
export async function sealRevision(fileId: string, number: number, label?: string): Promise<void> {
  await prisma.pmDocRevision.updateMany({ where: { fileId, number }, data: { sealed: true, ...(label ? { label } : {}) } })
}

/** Words added and removed by one version against the one before it (worked out once, then kept while no newer save changes it). */
export async function revisionStats(fileId: string, number: number): Promise<{ added: number; removed: number; changes: number }> {
  const rows = await prisma.pmDocRevision.findMany({ where: { fileId, number: { in: [number - 1, number] } }, select: { id: true, number: true, content: true, added: true, removed: true, changes: true } })
  const cur = rows.find((r) => r.number === number)
  if (!cur) return { added: 0, removed: 0, changes: 0 }
  if (cur.added != null && cur.removed != null && cur.changes != null) return { added: cur.added, removed: cur.removed, changes: cur.changes }
  const before = (rows.find((r) => r.number === number - 1)?.content as unknown as DocNode | undefined) ?? emptyDoc()
  const stats = diffStats(before, cur.content as unknown as DocNode)
  await prisma.pmDocRevision.update({ where: { id: cur.id }, data: stats })
  return stats
}

/** The text of one version (0 = before anything was written). */
export async function revisionContent(fileId: string, number: number): Promise<DocNode | null> {
  if (number === 0) return emptyDoc()
  const r = await prisma.pmDocRevision.findUnique({ where: { fileId_number: { fileId, number } }, select: { content: true } })
  return r ? (r.content as unknown as DocNode) : null
}

const STATUS_EVENT: Record<string, string> = { IN_REVIEW: 'SUBMITTED', APPROVED: 'APPROVED', CHANGES: 'CHANGES', LIVE: 'LIVE' }
const NEEDS_ADMIN = new Set(['APPROVED', 'LIVE'])
const KEEPS_APPROVAL = new Set(['APPROVED', 'LIVE', 'ARCHIVED'])

/**
 * Set where a file stands, and everything that goes with it: who set it, who approved it, for a
 * document which version was sent, approved or put live, and a line in its history. The caller has
 * already checked that this person may do it.
 */
export async function applyStatus(file: PmFile & { category?: { name: string } | null }, status: string | null, actorId: string, note?: string | null, reviewer?: { id: string; name: string } | null): Promise<void> {
  const now = new Date()
  const doc = file.kind === 'DOC' ? await prisma.pmDoc.findUnique({ where: { fileId: file.id } }) : null
  const approving = status === 'APPROVED' || (status === 'LIVE' && !file.approvedById)
  await prisma.pmFile.update({
    where: { id: file.id },
    data: {
      status, statusById: actorId, statusAt: now,
      // Who it waits on for approval: kept only while it is in review.
      reviewerId: status === 'IN_REVIEW' ? reviewer?.id ?? null : null,
      ...(status === 'APPROVED' ? { approvedById: actorId, approvedAt: now } : approving ? { approvedById: actorId, approvedAt: now } : NEEDS_ADMIN.has(status ?? '') || KEEPS_APPROVAL.has(status ?? '') ? {} : { approvedById: null, approvedAt: null }),
    },
  })
  if (doc) {
    const mark = status === 'IN_REVIEW' ? { submittedRevision: doc.revision }
      : status === 'APPROVED' ? { approvedRevision: doc.revision }
        : status === 'LIVE' ? { liveRevision: doc.approvedRevision ?? doc.revision, ...(doc.approvedRevision == null ? { approvedRevision: doc.revision } : {}) }
          : null
    if (mark) {
      await prisma.pmDoc.update({ where: { fileId: file.id }, data: mark })
      const labels: Record<string, string> = { IN_REVIEW: 'Sent for approval', APPROVED: 'Approved', LIVE: 'Live' }
      await sealRevision(file.id, status === 'LIVE' ? (doc.approvedRevision ?? doc.revision) : doc.revision, labels[status!])
    }
  }
  await recordFileEvent(file, STATUS_EVENT[status ?? ''] ?? 'STATUS', actorId, { note, data: { status, from: file.status, ...(doc ? { revision: doc.revision } : {}), ...(reviewer ? { to: reviewer.name, toId: reviewer.id } : {}) } })
}

/** The folder new documents go into when none is named ("Documents" at the top of the project's files). */
export async function docsFolderId(projectId: string, userId: string): Promise<string> {
  const have = await prisma.pmFolder.findFirst({ where: { projectId, parentId: null, deletedAt: null, name: { equals: DOCS_FOLDER, mode: 'insensitive' } }, select: { id: true } })
  if (have) return have.id
  return (await prisma.pmFolder.create({ data: { projectId, parentId: null, name: DOCS_FOLDER, createdById: userId }, select: { id: true } })).id
}

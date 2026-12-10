import { api, ApiError } from './api'
import { apiBase } from './session'
import type { FileCategory, PersonRef, PmFileItem, PmRole } from './projectsApi'

/**
 * Documents written in Metriq (switch `project-docs`): the text, its versions, what changed,
 * pictures, comments, and the Content tab of a project. A document is a project file
 * (PmFileItem with kind DOC); status, hand-over and history are in projectsApi.
 */

/** The editor's own form of a document: a tree of paragraphs, headings, lists, tables and pictures. */
export type DocJson = { type: string; attrs?: Record<string, unknown>; content?: DocJson[]; marks?: { type: string; attrs?: Record<string, unknown> }[]; text?: string }

export interface DocState {
  content: DocJson
  words: number
  revision: number
  /** Names what a save starts from: a save from an older page is refused instead of overwriting. */
  etag: string
  submittedRevision: number | null
  approvedRevision: number | null
  liveRevision: number | null
  metaTitle: string | null
  metaDescription: string | null
  pageUrl: string | null
  updatedAt: string
  updatedBy: PersonRef | null
}

export interface DocOpen {
  project: { id: string; key: string; name: string; status: string }
  /** A member of the project (not someone it was only shared with). */
  member: boolean
  file: PmFileItem
  doc: DocState
  /** Someone else is writing in it now. */
  editing: { by: PersonRef | null; at: string } | null
  /** The version this person saw when they last opened it (null = never). */
  seenRevision: number | null
  openComments: number
  categories: FileCategory[]
  members: { id: string; name: string; role: PmRole }[]
}

export interface DocRevision {
  number: number
  author: PersonRef
  startedAt: string
  savedAt: string
  words: number
  kind: 'EDIT' | 'IMPORT' | 'RESTORE'
  label: string | null
  added: number | null
  removed: number | null
  changes: number | null
  current: boolean
  approved: boolean
  live: boolean
  submitted: boolean
}

export type DiffPart = { t: 'same' | 'add' | 'del'; text: string }
export interface DiffLine {
  op: 'same' | 'added' | 'removed' | 'changed' | 'look'
  kind: 'title' | 'subtitle' | 'heading' | 'paragraph' | 'bullet' | 'number' | 'check' | 'quote' | 'code' | 'row' | 'picture' | 'rule'
  level?: number
  depth?: number
  text: string
  parts?: DiffPart[]
  /** The heading it sits under. */
  under: string | null
}
export interface DocDiff {
  from: { number: number; savedAt: string | null; author: PersonRef | null; label: string | null }
  to: { number: number; savedAt: string | null; author: PersonRef | null; label: string | null }
  /** Everyone who wrote between the two. */
  by: PersonRef[]
  lines: DiffLine[]
  added: number
  removed: number
  changes: number
}

export interface DocComment {
  id: string
  body: string
  deleted: boolean
  quote: string | null
  author: PersonRef
  createdAt: string
  editedAt: string | null
  resolvedAt: string | null
  canEdit: boolean
  canDelete: boolean
  replies?: DocComment[]
}

export interface ContentPage extends PmFileItem { unseen: boolean; openComments: number }
export interface ContentSection { id: string | null; name: string; color: string; canEdit: boolean; pages: ContentPage[] }
export interface ContentMap {
  project: { id: string; key: string; name: string; status: string }
  perms: { canAdd: boolean; canManage: boolean; canApprove: boolean }
  sections: ContentSection[]
  members: { id: string; name: string; role: PmRole }[]
}

const k = encodeURIComponent
export type ImportKind = 'SECTION' | 'PAGE' | 'SKIP'
export interface ImportedRow {
  id: string; n: number; kind: ImportKind; name: string; section: string | null; columnSection: string | null
  docUrl: string | null; googleDoc: boolean; metaTitle: string | null; metaDescription: string | null; pageUrl: string | null; reviewed: boolean; note: string | null
}
export interface ImportedTab { name: string; pages: number; sections: number; withDoc: number; reviewed: number; rows: ImportedRow[] }
export interface ImportedSheet { name: string | null; tabs: ImportedTab[] }

const f = (id: string) => `/projects/files/${k(id)}/doc`

export const docsApi = {
  create: (key: string, body: { name: string; folderId?: string | null; categoryId?: string | null; content?: DocJson; imported?: boolean; metaTitle?: string; metaDescription?: string; pageUrl?: string }) =>
    api.post<{ file: PmFileItem }>(`/projects/${k(key)}/docs`, body),
  /** The text of a document that was just made by an import: it becomes its first version. */
  fill: (id: string, content: DocJson) => api.put<{ etag: string; revision: number; words: number }>(f(id), { content, base: '', force: true, imported: true }),
  open: (id: string) => api.get<DocOpen>(f(id)),
  save: (id: string, content: DocJson, base: string, force = false) =>
    api.put<{ etag: string; revision: number; words: number; savedAt: string; changed: boolean }>(f(id), { content, base, ...(force ? { force: true } : {}) }),
  /** Start writing (and every 30 seconds while writing); `take` takes over from someone else. */
  editing: (id: string, take = false) => api.post<{ ok: true; etag: string; revision: number }>(`${f(id)}/editing`, take ? { take: true } : {}),
  stopEditing: (id: string) => api.post(`${f(id)}/editing`, { stop: true }),
  meta: (id: string, body: { metaTitle?: string | null; metaDescription?: string | null; pageUrl?: string | null }) =>
    api.patch<{ metaTitle: string | null; metaDescription: string | null; pageUrl: string | null }>(`${f(id)}/meta`, body),
  seen: (id: string) => api.post(`${f(id)}/seen`),
  revisions: (id: string) => api.get<{ revisions: DocRevision[]; canRestore: boolean }>(`${f(id)}/revisions`),
  revision: (id: string, n: number) => api.get<{ number: number; content: DocJson; words: number; author: PersonRef; savedAt: string; label: string | null; kind: string }>(`${f(id)}/revisions/${n}`),
  labelRevision: (id: string, n: number, label: string | null) => api.patch(`${f(id)}/revisions/${n}`, { label }),
  restore: (id: string, n: number) => api.post<{ doc: DocState }>(`${f(id)}/revisions/${n}/restore`),
  diff: (id: string, from: number, to?: number) => api.get<DocDiff>(`${f(id)}/diff?from=${from}${to === undefined ? '' : `&to=${to}`}`),
  uploadImage: (id: string, file: Blob) => api.postRaw<{ id: string }>(`${f(id)}/images`, file, file.type || 'application/octet-stream'),
  comments: (id: string) => api.get<{ canComment: boolean; comments: DocComment[] }>(`${f(id)}/comments`),
  addComment: (id: string, body: { body: string; quote?: string; parentId?: string }) => api.post<{ comment: DocComment }>(`${f(id)}/comments`, body),
  updateComment: (commentId: string, body: { body?: string; resolved?: boolean }) => api.patch<{ comment: DocComment }>(`/projects/files/doc-comments/${k(commentId)}`, body),
  deleteComment: (commentId: string) => api.del(`/projects/files/doc-comments/${k(commentId)}`),
  /** A Word file (.docx) as a web page the editor reads in. Nothing is saved by this call. */
  convertWord: (key: string, file: Blob, name: string) => api.postRaw<{ name: string; html: string }>(`/projects/${k(key)}/docs/convert?name=${k(name)}`, file),
  /** A Google Sheet of pages, read: what each row is (nothing is saved). */
  importSheet: (key: string, url: string) => api.post<ImportedSheet>(`/projects/${k(key)}/docs/import/sheet`, { url }),
  importSheetFile: (key: string, file: Blob, name: string) => api.postRaw<ImportedSheet>(`/projects/${k(key)}/docs/import/sheet-file?name=${k(name)}`, file),
  /** One Google Doc as a web page, for the editor to read in (nothing is saved). */
  importGoogleDoc: (key: string, url: string) => api.post<{ name: string | null; html: string }>(`/projects/${k(key)}/docs/import/google-doc`, { url }),
  content: (key: string) => api.get<ContentMap>(`/projects/${k(key)}/content`),
  order: (key: string, body: { sections?: string[]; pages?: { categoryId: string | null; ids: string[] } }) => api.patch(`/projects/${k(key)}/content/order`, body),
}

/** Where the browser loads one picture of a document from (the session cookie lets it in). */
export const docImageUrl = (fileId: string, imageId: string): string => `${apiBase()}/projects/files/${k(fileId)}/doc/images/${k(imageId)}`

/** What the server sent with a refusal (who is writing, who changed it), when it sent any. */
export function refusal(e: unknown): { status: number; error?: string; by?: PersonRef | null; at?: string } | null {
  if (!(e instanceof ApiError)) return null
  try { return { status: e.status, ...(JSON.parse(e.message) as object) } } catch { return { status: e.status, error: e.message } }
}

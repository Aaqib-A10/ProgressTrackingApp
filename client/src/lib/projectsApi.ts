import { PIECES_FROM, pieceSizeFor, sendInPieces } from './pieces'
import { api, ApiError } from './api'

// ---------- Types (mirror server/src/controllers/projectsController + pmTasksController) ----------

export type PmRole = 'ADMIN' | 'MEMBER' | 'VIEWER'
export type ColumnCategory = 'TODO' | 'IN_PROGRESS' | 'DONE'
export type PmPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'

export interface PersonRef { id: string; name: string }

export interface Project {
  id: string
  name: string
  key: string
  description: string | null
  color: string
  status: 'ACTIVE' | 'ARCHIVED'
  ownerId: string
  taskCounter: number
  overdueNotifyAdmins: boolean
  overdueRepeatHours: number
  reminderOffsetsMinutes: number[]
  /** Where the work lives (folder, repo, link); given to Claude with each ticket. */
  workFolder: string | null
  /** The project asked for task types, story points, subtasks and sprints. In use when BoardData.agile is true. */
  agile?: boolean
  createdAt: string
}

export interface ProjectListItem extends Project {
  myRole: PmRole | null
  memberCount: number
  members: PersonRef[]
  openCount: number
  overdueCount: number
  myOpenCount: number
  totalCount: number
  doneCount: number
  /** Open tasks due in the next 3 days. */
  dueSoonCount: number
  lastActivityAt: string | null
}

export interface ProjectPerms {
  projectRole: PmRole | null
  isSuperAdmin: boolean
  canManage: boolean
  canContribute: boolean
  canArchive: boolean
  /** Whoever made the project, and Super Admins: may delete it for good. */
  canDelete: boolean
  /** The roles this person may give when adding people to the project; empty when they may not add anyone. */
  addRoles: PmRole[]
}

export interface BoardColumn {
  id: string
  name: string
  category: ColumnCategory
  position: number
  color: string | null
  wipLimit: number | null
  isDefault: boolean
}

export interface Label { id: string; name: string; color: string }

/** How much a project holds (asked before it is deleted). */
export interface ProjectContents { tasks: number; pages: number; files: number; sheets: number; messages: number; members: number }

/**
 * On a task Metriq made for a file of the project: which file, and why (HOLDER = it was handed to the
 * assignee, REVIEW = it was sent to the assignee for approval).
 */
export interface TaskPage { id: string; kind: 'FILE' | 'LINK' | 'DOC'; folderId: string | null; role: 'HOLDER' | 'REVIEW' }
/** The task a hand-over or a request for approval made (or moved to that person); null when there is none. */
export interface PageTaskRef { code: string; made: boolean }

/** What a toast adds after "Handed over to X" or "Sent to X for approval". */
export const pageTaskWords = (r: { task?: PageTaskRef | null; taskLocked?: boolean }): string =>
  r.task ? `. It is their task ${r.task.code} now.` : r.taskLocked ? '. No task was made: it is in a locked folder, and the board is open to the whole project.' : ''

/** Where the file of such a task opens: the document itself, or its folder in the Files tab. */
export const taskPageLink = (projectKey: string, p: TaskPage): string =>
  p.kind === 'DOC' ? `/app/projects/${encodeURIComponent(projectKey)}/docs/${p.id}` : `/app/projects/${encodeURIComponent(projectKey)}?view=files${p.folderId ? `&folder=${p.folderId}` : ''}`

export interface TaskCard {
  id: string
  code: string
  title: string
  columnId: string
  status: string
  category: ColumnCategory
  position: number
  priority: PmPriority
  startAt: string | null
  dueAt: string | null
  completedAt: string | null
  isOverdue: boolean
  createdBy: PersonRef
  assignees: PersonRef[]
  labels: Label[]
  counts: { comments: number; attachments: number; checklistDone: number; checklistTotal: number; reviews: number }
  lastReviewVerdict: ReviewVerdict | null
  page?: TaskPage | null
  /** Shown only in projects that use types, points, subtasks and sprints (BoardData.agile). */
  type: TaskType
  points: number | null
  parent: { id: string; code: string; title: string; type: TaskType } | null
  sprintId: string | null
  subtasks: { total: number; done: number }
  updatedAt: string
  createdAt: string
}

export type TaskType = 'TASK' | 'STORY' | 'BUG' | 'EPIC'
export type SprintState = 'PLANNED' | 'ACTIVE' | 'DONE'
export interface SprintCounts { tasks: number; done: number; points: number; pointsDone: number }
export interface Sprint {
  id: string
  name: string
  goal: string | null
  state: SprintState
  startAt: string | null
  endAt: string | null
  /** The same two as days on the company's clock ("2026-12-14"): what a date field shows and sends back. */
  startDay?: string | null
  endDay?: string | null
  startedAt: string | null
  completedAt: string | null
  /** Kept when the sprint was completed. */
  summary: (SprintCounts & { carried: number; carriedTo: string | null }) | null
  /** Counted from the tasks as they are now. */
  counts: SprintCounts
}
export interface SubtaskRow { id: string; code: string; title: string; type: TaskType; points: number | null; priority: PmPriority; status: string; category: ColumnCategory; assignees: PersonRef[] }

export interface ProjectMember { id: string; name: string; email: string; isActive: boolean; role: PmRole; /** Name of whoever added them; null for the person who made the project. */ addedBy?: string | null }

export interface BoardData {
  project: Project
  perms: ProjectPerms
  me: { id: string }
  columns: BoardColumn[]
  tasks: TaskCard[]
  members: ProjectMember[]
  labels: Label[]
  hiddenDoneCount: number
  /** This project uses task types, story points, subtasks and sprints. */
  agile: boolean
  sprints: Sprint[]
  /** Open work that is in no sprint. */
  backlog: SprintCounts | null
  serverTime: string
}

export type ReviewVerdict = 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENT'
export interface TaskReview { id: string; verdict: ReviewVerdict; rating: number | null; body: string; reviewer: PersonRef; createdAt: string }
export interface ProjectReview extends TaskReview { task: { code: string; title: string; status: string; category: ColumnCategory; assignees: PersonRef[] } }
export interface TaskComment { id: string; body: string; mentions: string[]; author: PersonRef; createdAt: string; editedAt: string | null }
export interface TaskAttachment { id: string; originalName: string; mimeType: string; size: number; uploadedBy: PersonRef; createdAt: string; downloadUrl: string; /** Sent with this comment. */ commentId?: string | null }
export interface ChecklistItem { id: string; text: string; isDone: boolean; position: number }

// ---------- Files tab (folders, files and links of one project) ----------
/** Where the text of a document written in Metriq stands (the text itself comes with the document's page). */
export interface DocBrief {
  words: number
  /** The number of the newest version. */
  revision: number
  submittedRevision: number | null
  approvedRevision: number | null
  liveRevision: number | null
  metaTitle: string | null
  metaDescription: string | null
  pageUrl: string | null
  updatedAt: string
  updatedBy: PersonRef | null
  /** The text was changed after it was approved (or went live): the new text is not approved yet. */
  changedSinceApproval: boolean
  changedSinceLive: boolean
}
export interface PmFileItem {
  id: string
  /** FILE = uploaded, LINK = a web link, DOC = written in Metriq. */
  kind: 'FILE' | 'LINK' | 'DOC'
  name: string
  description: string | null
  tags: string[]
  url: string | null
  mimeType: string | null
  size: number
  ext: string
  folderId: string | null
  uploadedBy: PersonRef
  createdAt: string
  updatedAt: string
  downloadUrl: string | null
  previewUrl: string | null
  /** Its number: 1 until a new version is uploaded. */
  version: number
  /** The words inside (PDFs, text files) were read, so search finds them. */
  hasText: boolean
  canEdit: boolean
  canDelete: boolean
  canMove: boolean
  canVersion: boolean
  canShare: boolean
  canLink: boolean
  /** Colleagues it is shared with, and live outside links (project members only). */
  shares: number
  links: number
  /** Search results: the folders it sits in ("Proposals / 2026"). */
  location?: string
  /** Search results found by the words inside a PDF: the words around the hit. */
  match?: string | null
  /** "From tasks": the task the file is attached to. */
  task?: { code: string; title: string }
  /** Where it stands, who set it, who approved it (absent for task files). */
  status?: FileStatus | null
  statusBy?: PersonRef | null
  statusAt?: string | null
  approvedBy?: PersonRef | null
  approvedAt?: string | null
  /** Where it can be seen once it is live (asked for when it is put live). */
  liveUrl?: string | null
  /** This person may change the live link (whoever may put it live, or who did). */
  canSetLiveUrl?: boolean
  category?: { id: string; name: string; color: string } | null
  /** May approve it or put it live (project admins, and the person it was sent to while it waits for them). */
  canApprove?: boolean
  /** Who it was sent to for approval, while it waits for them (null = the project admins). */
  reviewer?: PersonRef | null
  /** Who it was handed over to (the person who builds the page, for example). */
  assignee?: PersonRef | null
  assignedAt?: string | null
  doc?: DocBrief | null
  /** May write in the document. */
  canWrite?: boolean
  /** The statuses this person may give it now (the server decides). */
  statusChoices?: FileStatus[]
  canAssign?: boolean
}
export interface FileEvent { id: string; type: 'CREATED' | 'EDITED' | 'SUBMITTED' | 'APPROVED' | 'CHANGES' | 'LIVE' | 'STATUS' | 'ASSIGNED' | 'RESTORED' | 'COMMENT'; actor: PersonRef; at: string; note: string | null; data: Record<string, unknown> | null }
export type FileStatus = 'DRAFT' | 'PENDING' | 'IN_REVIEW' | 'CHANGES' | 'APPROVED' | 'LIVE' | 'ARCHIVED'
export interface FileCategory { id: string; name: string; color: string; count: number; canEdit: boolean }
export interface PmFolderItem {
  id: string; name: string; parentId: string | null; locked: boolean; createdBy: PersonRef; createdAt: string; updatedAt: string; items: number
  canEdit: boolean; canDelete: boolean; canMove: boolean; canLock: boolean; canShare: boolean; canLink: boolean; shares: number; links: number
  location?: string
}
export interface FilesListing {
  project: { id: string; key: string; name: string; status: string }
  perms: { canAdd: boolean; canManage: boolean; linksOn: boolean; canApprove: boolean }
  trashCount: number
  categories: FileCategory[]
  /** The status and category the list is filtered by ('NONE' = without one), or null. */
  filter: { status: FileStatus | 'NONE' | null; category: string | null; range?: { startDate: string; endDate: string } | null }
  /** Across every folder: a search, or a filter by status or category. */
  filtered?: boolean
  folder: { id: string; name: string; locked?: boolean } | null
  path: { id: string; name: string }[]
  folders: PmFolderItem[]
  files: PmFileItem[]
  taskFiles: number
  search?: string | null
}
/** Something the project has more than once: the one to keep, and the others (server lib/pm/copies). */
export interface FileCopy { file: PmFileItem; reason: 'NAME' | 'SAME' | 'TEXT'; sameText: boolean; /** Offered for the Trash at once. */ tick: boolean }
export interface CopiesListing { groups: { keep: PmFileItem; copies: FileCopy[] }[]; folders: PmFolderItem[] }
/** A name asked about, and the document or file that has it already. */
export interface NameTaken { name: string; file: { id: string; name: string; size: number; folderId: string | null; status: FileStatus | null; location: string; category: string | null; uploadedBy: PersonRef; updatedAt: string } }
export interface FolderLock { locked: boolean; createdBy: PersonRef; canEdit: boolean; people: PersonRef[]; members: (PersonRef & { role: string })[] }
export interface SharePerson { id: string; name: string; department: string | null }
export interface FileShare { id: string; user: SharePerson; canEdit: boolean; sharedBy: PersonRef; sharedAt: string; canChange: boolean }
export interface SharedItem {
  id: string; canEdit: boolean; sharedAt: string; sharedBy: PersonRef
  project: { key: string; name: string; archived: boolean }
  kind: 'FILE' | 'LINK' | 'DOC' | 'FOLDER'; name: string
  file: { id: string; size: number; ext: string; url: string | null; downloadUrl: string | null; previewUrl: string | null } | null
}
export interface SharedListing {
  project: { id: string; key: string; name: string; status: string }
  share: { id: string; canEdit: boolean }
  folder: { id: string; name: string } | null
  path: { id: string; name: string }[]
  folders: PmFolderItem[]
  files: PmFileItem[]
  perms: { canAdd: boolean }
}
export interface FileVersion { number: number; name: string; size: number; uploadedBy: PersonRef | null; uploadedAt: string; current: boolean; downloadUrl: string }
export interface OutsideLink { id: string; path: string; expiresAt: string; hasPassword: boolean; live: boolean; revoked: boolean; views: number; downloads: number; lastUsedAt: string | null; createdBy: PersonRef; createdAt: string; canStop: boolean }
/** Where a new file goes: a project (by key) or a folder shared with me; or a new version of a file. */
export type FileTarget = { key: string; folderId: string | null } | { shareId: string; folderId: string | null } | { versionOf: string }
export interface TrashItem { id: string; kind: 'FOLDER' | 'FILE' | 'LINK'; name: string; deletedAt: string; deletedBy: PersonRef | null; daysLeft: number; inside: number; canRestore: boolean; canPurge: boolean }
export interface ExtensionRequest {
  id: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  reason: string
  currentDueAt: string | null
  requestedDueAt: string
  requestedBy: PersonRef
  decidedBy: PersonRef | null
  decidedAt: string | null
  decisionNote: string | null
  createdAt: string
}

export interface TaskDetail extends TaskCard {
  projectKey: string
  projectName: string
  description: string | null
  estimateHours: number | null
  acceptance: string | null
  sprint: { id: string; name: string; state: SprintState } | null
  subtaskList: SubtaskRow[]
  agile: boolean
  overdueSince: string | null
  watchers: PersonRef[]
  checklist: ChecklistItem[]
  comments: TaskComment[]
  reviews: TaskReview[]
  attachments: TaskAttachment[]
  extensionRequests: ExtensionRequest[]
}

/** Accepted only in projects that use types, points, subtasks and sprints; the server refuses them elsewhere. */
export interface AgileFields { type?: TaskType; points?: number | null; parentId?: string | null; sprintId?: string | null; acceptance?: string | null }

export interface TaskPerms {
  canEdit: boolean
  canChangeDue: boolean
  canDelete: boolean
  /** Project admin: may remove other people's comments, files and reviews. */
  canManage?: boolean
  canMove: boolean
  canComment: boolean
  canDecideExtension: boolean
  canRequestExtension: boolean
  isAssignee: boolean
}

export interface ActivityRow { id: string; action: string; meta: Record<string, unknown> | null; user: PersonRef | null; createdAt: string }

export interface NotifyPrefs { emailAssigned: boolean; emailMention: boolean; emailComment: boolean; emailDueSoon: boolean }

export interface PickUser { id: string; name: string; email: string; role: string; department: string | null }

// ---------- Calls ----------

const k = (key: string) => encodeURIComponent(key)

export const projectsApi = {
  list: (archived = false) => api.get<{ canCreate: boolean; projects: ProjectListItem[] }>(`/projects${archived ? '?archived=1' : ''}`),
  create: (body: { name: string; key: string; description?: string; color?: string; members?: { userId: string; role: PmRole }[] }) => api.post<{ project: Project }>('/projects', body),
  update: (key: string, body: Partial<Pick<Project, 'name' | 'key' | 'description' | 'color' | 'overdueNotifyAdmins' | 'overdueRepeatHours' | 'reminderOffsetsMinutes' | 'workFolder' | 'agile'>>) => api.patch<{ project: Project }>(`/projects/${k(key)}`, body),
  archive: (key: string, archived: boolean) => api.post<{ project: Project }>(`/projects/${k(key)}/archive`, { archived }),
  contents: (key: string) => api.get<{ contents: ProjectContents }>(`/projects/${k(key)}/contents`),
  /** For good, with everything in it. `confirm` is the project's name as the person typed it. */
  deleteProject: (key: string, confirm: string) => api.post<void>(`/projects/${k(key)}/delete`, { confirm }),
  board: (key: string, showOldDone = false) => api.get<BoardData>(`/projects/${k(key)}/board${showOldDone ? '?showOldDone=1' : ''}`),

  members: (key: string) => api.get<{ members: { userId: string; name: string; email: string; isActive: boolean; role: PmRole }[] }>(`/projects/${k(key)}/members`),
  addMembers: (key: string, userIds: string[], role: PmRole) => api.post<{ added: number }>(`/projects/${k(key)}/members`, { userIds, role }),
  setMemberRole: (key: string, userId: string, role: PmRole) => api.patch(`/projects/${k(key)}/members/${userId}`, { role }),
  removeMember: (key: string, userId: string) => api.del(`/projects/${k(key)}/members/${userId}`),
  pickableUsers: () => api.get<{ users: PickUser[] }>('/projects/users'),

  createColumn: (key: string, body: { name: string; category: ColumnCategory; color?: string | null; wipLimit?: number | null }) => api.post<{ column: BoardColumn }>(`/projects/${k(key)}/columns`, body),
  updateColumn: (id: string, body: Partial<Pick<BoardColumn, 'name' | 'category' | 'color' | 'wipLimit' | 'isDefault'>>) => api.patch<{ column: BoardColumn }>(`/projects/columns/${id}`, body),
  deleteColumn: (id: string, moveTo?: string) => api.del(`/projects/columns/${id}${moveTo ? `?moveTo=${moveTo}` : ''}`),
  reorderColumns: (key: string, orderedIds: string[]) => api.patch(`/projects/${k(key)}/columns/reorder`, { orderedIds }),

  createLabel: (key: string, body: { name: string; color?: string }) => api.post<{ label: Label }>(`/projects/${k(key)}/labels`, body),
  updateLabel: (id: string, body: Partial<{ name: string; color: string }>) => api.patch<{ label: Label }>(`/projects/labels/${id}`, body),
  deleteLabel: (id: string) => api.del(`/projects/labels/${id}`),

  createTask: (key: string, body: { title: string; description?: string | null; columnId?: string; assigneeIds?: string[]; priority?: PmPriority; dueAt?: string | null; startAt?: string | null; labelIds?: string[]; checklist?: string[]; estimateHours?: number | null } & AgileFields) =>
    api.post<{ task: TaskCard }>(`/projects/${k(key)}/tasks`, body),
  task: (code: string) => api.get<{ task: TaskDetail; perms: TaskPerms }>(`/projects/tasks/${k(code)}`),
  updateTask: (code: string, body: Partial<{ title: string; description: string | null; priority: PmPriority; startAt: string | null; dueAt: string | null; estimateHours: number | null; labelIds: string[]; assigneeIds: string[]; columnId: string }> & AgileFields) =>
    api.patch<{ task: TaskCard }>(`/projects/tasks/${k(code)}`, body),
  // Sprints (projects that use types, points, subtasks and sprints)
  sprints: (key: string) => api.get<{ sprints: Sprint[]; backlog: SprintCounts; canManage: boolean; canPlan: boolean }>(`/projects/${k(key)}/sprints`),
  createSprint: (key: string, body: { name?: string; goal?: string | null; startAt?: string | null; endAt?: string | null }) => api.post<{ sprint: Sprint }>(`/projects/${k(key)}/sprints`, body),
  updateSprint: (id: string, body: { name?: string; goal?: string | null; startAt?: string | null; endAt?: string | null }) => api.patch<{ sprint: Sprint }>(`/projects/sprints/${id}`, body),
  startSprint: (id: string, body: { startAt?: string | null; endAt?: string | null } = {}) => api.post<{ sprint: Sprint }>(`/projects/sprints/${id}/start`, body),
  completeSprint: (id: string, moveTo: string | null) => api.post<{ sprint: Sprint; summary: NonNullable<Sprint['summary']> }>(`/projects/sprints/${id}/complete`, { moveTo }),
  deleteSprint: (id: string) => api.del(`/projects/sprints/${id}`),
  planTasks: (key: string, codes: string[], sprintId: string | null) => api.post<{ moved: number; sprints: Sprint[]; backlog: SprintCounts }>(`/projects/${k(key)}/sprints/plan`, { codes, sprintId }),

  moveTask: (code: string, columnId: string, beforeTaskId: string | null, afterTaskId: string | null) => api.patch<{ task: TaskCard }>(`/projects/tasks/${k(code)}/move`, { columnId, beforeTaskId, afterTaskId }),
  deleteTask: (code: string) => api.del(`/projects/tasks/${k(code)}`),
  /** The ticket as text for Claude ("Copy for Claude"). */
  taskBrief: (code: string) => api.get<{ text: string }>(`/projects/tasks/${k(code)}/brief`),
  activity: (code: string) => api.get<{ activity: ActivityRow[] }>(`/projects/tasks/${k(code)}/activity`),
  watch: (code: string, on: boolean) => (on ? api.post(`/projects/tasks/${k(code)}/watch`) : api.del(`/projects/tasks/${k(code)}/watch`)),
  addComment: (code: string, body: string, mentions: string[], fileIds: string[] = []) => api.post<{ comment: TaskComment }>(`/projects/tasks/${k(code)}/comments`, { body, mentions, ...(fileIds.length ? { fileIds } : {}) }),
  editComment: (id: string, body: string) => api.patch<{ comment: TaskComment }>(`/projects/comments/${id}`, { body }),
  deleteComment: (id: string) => api.del(`/projects/comments/${id}`),
  addReview: (code: string, body: { verdict: ReviewVerdict; rating?: number | null; body: string }) => api.post<{ review: TaskReview }>(`/projects/tasks/${k(code)}/reviews`, body),
  deleteReview: (id: string) => api.del(`/projects/reviews/${id}`),
  projectReviews: (key: string) => api.get<{ reviews: ProjectReview[] }>(`/projects/${k(key)}/reviews`),
  addChecklist: (code: string, text: string) => api.post<{ item: ChecklistItem }>(`/projects/tasks/${k(code)}/checklist`, { text }),
  updateChecklist: (id: string, body: Partial<{ text: string; isDone: boolean }>) => api.patch<{ item: ChecklistItem }>(`/projects/checklist/${id}`, body),
  deleteChecklist: (id: string) => api.del(`/projects/checklist/${id}`),
  uploadAttachment: (code: string, file: File, name = file.name) => api.postRaw<{ attachment: TaskAttachment }>(`/projects/tasks/${k(code)}/attachments?name=${encodeURIComponent(name)}`, file, file.type || 'application/octet-stream'),
  deleteAttachment: (id: string) => api.del(`/projects/attachments/${id}`),
  files: (key: string, opts: { folder?: string | null; q?: string; status?: string | null; category?: string | null; range?: string | null; start?: string | null; end?: string | null } = {}) => {
    const p = new URLSearchParams()
    if (opts.range) { p.set('range', opts.range); if (opts.range === 'custom' && opts.start && opts.end) { p.set('start', opts.start); p.set('end', opts.end) } }
    if (opts.folder) p.set('folder', opts.folder)
    if (opts.q) p.set('q', opts.q)
    if (opts.status) p.set('status', opts.status)
    if (opts.category) p.set('category', opts.category)
    const qs = p.toString()
    return api.get<FilesListing>(`/projects/${k(key)}/files${qs ? `?${qs}` : ''}`)
  },
  copies: (key: string) => api.get<CopiesListing>(`/projects/${k(key)}/files/copies`),
  namesTaken: (key: string, kind: 'DOC' | 'FILE', names: string[]) => api.post<{ taken: NameTaken[] }>(`/projects/${k(key)}/files/names`, { kind, names }),
  allFolders: (key: string) => api.get<{ folders: { id: string; name: string; parentId: string | null }[] }>(`/projects/${k(key)}/files/folders`),
  createFolder: (key: string, name: string, parentId: string | null) => api.post<{ folder: PmFolderItem }>(`/projects/${k(key)}/files/folders`, { name, parentId }),
  updateFolder: (id: string, body: { name?: string; parentId?: string | null }) => api.patch<{ folder: PmFolderItem }>(`/projects/files/folders/${id}`, body),
  trashEmptyFolder: (id: string) => api.del(`/projects/files/folders/${id}?onlyEmpty=1`),
  trashFolder: (id: string) => api.del(`/projects/files/folders/${id}`),
  uploadFile: (key: string, file: File, folderId: string | null) => api.postRaw<{ file: PmFileItem }>(`/projects/${k(key)}/files/upload?name=${encodeURIComponent(file.name)}${folderId ? `&folder=${encodeURIComponent(folderId)}` : ''}`, file, file.type || 'application/octet-stream'),
  addLink: (key: string, body: { url: string; name?: string; description?: string; folderId: string | null }) => api.post<{ file: PmFileItem }>(`/projects/${k(key)}/files/links`, body),
  createCategory: (key: string, body: { name: string; color?: string }) => api.post<{ category: FileCategory }>(`/projects/${k(key)}/files/categories`, body),
  updateCategory: (id: string, body: { name?: string; color?: string }) => api.patch<{ category: FileCategory }>(`/projects/files/categories/${id}`, body),
  deleteCategory: (id: string) => api.del(`/projects/files/categories/${id}`),
  updateFile: (id: string, body: { name?: string; description?: string | null; tags?: string[]; folderId?: string | null; url?: string; status?: FileStatus | null; categoryId?: string | null }) => api.patch<{ file: PmFileItem }>(`/projects/files/${id}`, body),
  trashFile: (id: string) => api.del(`/projects/files/${id}`),
  /** Send for approval, approve, ask for changes, put live: with a word for the people who are told. */
  setFileStatus: (id: string, status: FileStatus | null, note?: string, reviewerId?: string, liveUrl?: string) => api.post<{ file: PmFileItem; task?: PageTaskRef | null; taskLocked?: boolean }>(`/projects/files/${id}/status`, { status, ...(note ? { note } : {}), ...(reviewerId ? { reviewerId } : {}), ...(liveUrl ? { liveUrl } : {}) }),
  setLiveUrl: (id: string, liveUrl: string | null) => api.post<{ file: PmFileItem }>(`/projects/files/${id}/live-url`, { liveUrl }),
  assignFile: (id: string, userId: string | null, note?: string) => api.post<{ file: PmFileItem; task?: PageTaskRef | null; taskLocked?: boolean }>(`/projects/files/${id}/assign`, { userId, ...(note ? { note } : {}) }),
  fileEvents: (id: string) => api.get<{ events: FileEvent[] }>(`/projects/files/${id}/events`),
  // Locked folders, sharing with colleagues, versions, outside links (stages 2 to 4)
  folderLock: (id: string) => api.get<FolderLock>(`/projects/files/folders/${id}/access`),
  setFolderLock: (id: string, locked: boolean, userIds: string[]) => api.put(`/projects/files/folders/${id}/access`, { locked, userIds }),
  sharePeople: () => api.get<{ users: SharePerson[] }>('/projects/files/people'),
  shares: (item: { fileId?: string; folderId?: string }) => api.get<{ canShare: boolean; canShareEdit: boolean; shares: FileShare[] }>(`/projects/files/shares?${item.fileId ? `file=${item.fileId}` : `folder=${item.folderId}`}`),
  addShares: (item: { fileId?: string; folderId?: string }, userIds: string[], canEdit: boolean) => api.post<{ added: number }>('/projects/files/shares', { ...item, userIds, canEdit }),
  updateShare: (id: string, canEdit: boolean) => api.patch(`/projects/files/shares/${id}`, { canEdit }),
  removeShare: (id: string) => api.del(`/projects/files/shares/${id}`),
  sharedWithMe: () => api.get<{ items: SharedItem[] }>('/projects/files/shared'),
  sharedFolder: (shareId: string, folder?: string | null) => api.get<SharedListing>(`/projects/files/shared/${shareId}${folder ? `?folder=${encodeURIComponent(folder)}` : ''}`),
  sharedCreateFolder: (shareId: string, name: string, parentId: string | null) => api.post<{ folder: PmFolderItem }>(`/projects/files/shared/${shareId}/folders`, { name, parentId }),
  sharedAddLink: (shareId: string, body: { url: string; name?: string; description?: string; folderId: string | null }) => api.post<{ file: PmFileItem }>(`/projects/files/shared/${shareId}/links`, body),
  versions: (id: string) => api.get<{ canAdd: boolean; versions: FileVersion[] }>(`/projects/files/${id}/versions`),
  restoreVersion: (id: string, n: number) => api.post<{ file: PmFileItem }>(`/projects/files/${id}/versions/${n}/restore`),
  outsideLinks: (item: { fileId?: string; folderId?: string }) => api.get<{ on: boolean; canCreate: boolean; maxDays: number; links: OutsideLink[] }>(`/projects/files/public-links?${item.fileId ? `file=${item.fileId}` : `folder=${item.folderId}`}`),
  createOutsideLink: (item: { fileId?: string; folderId?: string }, days: number, password?: string) => api.post<{ link: OutsideLink }>('/projects/files/public-links', { ...item, days, ...(password ? { password } : {}) }),
  stopOutsideLink: (id: string) => api.del(`/projects/files/public-links/${id}`),
  trash: (key: string) => api.get<{ items: TrashItem[]; days: number; perms: { canManage: boolean } }>(`/projects/${k(key)}/files/trash`),
  restoreTrash: (id: string) => api.post(`/projects/files/trash/${id}/restore`),
  purgeTrash: (id: string) => api.del(`/projects/files/trash/${id}`),
  requestExtension: (code: string, requestedDueAt: string, reason: string) => api.post(`/projects/tasks/${k(code)}/extension-requests`, { requestedDueAt, reason }),
  decideExtension: (id: string, decision: 'approve' | 'reject', note?: string) => api.post(`/projects/extension-requests/${id}/decide`, { decision, note }),
  bulk: (key: string, body: { taskIds: string[]; columnId?: string; priority?: PmPriority; assigneeId?: string | null; delete?: boolean }) => api.post<{ updated: number }>(`/projects/${k(key)}/tasks/bulk`, body),

  myTasks: (scope: 'assigned' | 'created', doneDays = 7) => api.get<{ scope: string; doneDays: number; tasks: (TaskCard & { project: { key: string; name: string; color: string } })[]; columns: Record<string, BoardColumn[]> }>(`/projects/me/tasks?scope=${scope}&doneDays=${doneDays}`),
  prefs: () => api.get<{ prefs: NotifyPrefs }>('/projects/notification-prefs'),
  savePrefs: (p: Partial<NotifyPrefs>) => api.put<{ prefs: NotifyPrefs }>('/projects/notification-prefs', p),

  report: (q: { from?: string; to?: string; project?: string }) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][])
    return api.get<ReportData>(`/projects/reports/overview?${p}`)
  },
  reportCsvUrl: (type: 'members' | 'overdue' | 'projects', q: { from?: string; to?: string; project?: string }) => {
    const p = new URLSearchParams({ type, ...Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) })
    return `${import.meta.env.VITE_API_URL ?? '/api'}/projects/reports/export.csv?${p}`
  },
  /** What got done in a period: by person, project and section (a member gets only their own). */
  progress: (q: ProgressQuery) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][])
    return api.get<ProgressData>(`/projects/reports/progress?${p}`)
  },
  progressCsvUrl: (type: 'people' | 'projects' | 'sections' | 'published' | 'approved' | 'tasks', q: ProgressQuery) => {
    const p = new URLSearchParams({ type, ...Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) })
    return `${import.meta.env.VITE_API_URL ?? '/api'}/projects/reports/progress.csv?${p}`
  },
}

export interface ProgressQuery { from?: string; to?: string; project?: string; person?: string }
export interface ProgressTotals { tasksDone: number; tasksCreated: number; minutes: number; docsStarted: number; docsSent: number; docsApproved: number; docsSentBack: number; docsLive: number; words: number }
export interface ProgressPerson { userId: string; name: string; open: number; overdue: number; tasksDone: number; onTimeRate: number | null; tasksCreated: number; minutes: number; docsStarted: number; docsSent: number; docsApproved: number; docsSentBack: number; docsLive: number; words: number; reviews: number }
export interface ProgressPage { fileId: string | null; name: string; kind: string; project: { key: string; name: string }; section: string | null; writer: { id: string; name: string } | null; by: { id: string; name: string }; at: string; /** Deleted since: counted, but there is nothing to open. */ gone: boolean; /** Who it was sent to. */ to: string | null; note: string | null }
export interface ProgressWords { fileId: string; name: string; project: { key: string; name: string }; section: string | null; words: number; by: { id: string; name: string }[]; at: string; gone: boolean }
export interface ProgressTask { code: string; title: string; project: { key: string; name: string }; assignees: { id: string; name: string }[]; completedAt: string; dueAt: string | null; onTime: boolean | null }
export interface ProgressData {
  from: string; to: string; prevFrom: string; prevTo: string
  /** True for someone who runs no project: they see only their own work. */
  own: boolean
  person: string | null
  projects: { key: string; name: string }[]
  people: { id: string; name: string }[]
  totals: ProgressTotals
  /** The same days just before, to say up or down (words are not compared). */
  prev: ProgressTotals
  onTimeRate: number | null
  bucket: 'day' | 'week' | 'month'
  series: { start: string; label: string; tasksDone: number; docsApproved: number; docsLive: number }[]
  byPerson: ProgressPerson[]
  byProject: { key: string; name: string; color: string; tasksDone: number; minutes: number; docsStarted: number; docsApproved: number; docsLive: number }[]
  bySection: { project: string; projectName: string; section: string; started: number; approved: number; live: number }[]
  published: ProgressPage[]
  approved: ProgressPage[]
  started: ProgressPage[]
  sent: ProgressPage[]
  sentBack: ProgressPage[]
  written: ProgressWords[]
  tasks: ProgressTask[]
  wordsPartial: boolean
}

export interface MetricsSummary { open: number; overdue: number; completed: number; completedWithDue: number; completedOnTime: number; onTimeRate: number | null; avgDaysLate: number | null }
export interface ReportData {
  from: string
  to: string
  projects: { key: string; name: string }[]
  overall: MetricsSummary
  byProject: { projectId: string; key: string; name: string; color: string; open: number; inProgress: number; overdue: number; done: number }[]
  byMember: (MetricsSummary & { userId: string; name: string })[]
  overdue: { code: string; title: string; project: { key: string; name: string; color: string }; status: string; priority: PmPriority; assignees: PersonRef[]; dueAt: string; daysOverdue: number }[]
}

/** Server error text → a friendly message (server sends { error }). */
export function errMsg(e: unknown, fallback = 'Something went wrong'): string {
  if (e instanceof ApiError) {
    try {
      const j = JSON.parse(e.message) as { error?: string }
      if (j.error) return j.error
    } catch { /* not JSON */ }
    return e.message || fallback
  }
  return fallback
}

/** Files up to this size go in one request; bigger ones (up to 250 MB) in pieces, several at once (lib/pieces.ts). */
export const ONE_GO_BYTES = PIECES_FROM
export const MAX_FILE_BYTES = 250 * 1024 * 1024

/**
 * Send one file to project Files: small files in one go, big ones in pieces (like chat: a piece that
 * fails is tried again a few times). Also a new version of a file (target.versionOf).
 */
export async function sendProjectFile(file: File, target: FileTarget, onProgress: (p: number) => void = () => undefined): Promise<PmFileItem> {
  const mime = file.type || 'application/octet-stream'
  const name = encodeURIComponent(file.name)
  if (file.size <= ONE_GO_BYTES) {
    const folder = 'folderId' in target && target.folderId ? `&folder=${encodeURIComponent(target.folderId)}` : ''
    const path = 'versionOf' in target ? `/projects/files/${target.versionOf}/versions?name=${name}`
      : 'shareId' in target ? `/projects/files/shared/${target.shareId}/upload?name=${name}${folder}`
      : `/projects/${encodeURIComponent(target.key)}/files/upload?name=${name}${folder}`
    const r = await api.postRaw<{ file: PmFileItem }>(path, file, mime, (b) => onProgress(Math.min(0.99, b / Math.max(1, file.size))))
    onProgress(1)
    return r.file
  }
  const start = await api.post<{ uploadId: string; pieceSize: number }>('/projects/files/uploads', { name: file.name, mime, size: file.size, ...target })
  try {
    await sendInPieces({
      file, pieceSize: pieceSizeFor(file.size, start.pieceSize), onProgress,
      send: (at, index, piece, onBytes) => api.postRaw(`/projects/files/uploads/${start.uploadId}/piece?index=${index}&at=${at}`, piece, undefined, onBytes),
    })
    return (await api.post<{ file: PmFileItem }>(`/projects/files/uploads/${start.uploadId}/finish`)).file
  } catch (e) {
    void api.del(`/projects/files/uploads/${start.uploadId}`).catch(() => undefined)
    throw e
  }
}

import type { Response } from 'express'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { sendThumb } from '../lib/thumbs'
import { sendLight, warmLight } from '../lib/videoLight'
import { z } from 'zod'
import type { PmFile, PmFolder, PmProject } from '@prisma/client'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError, loadProjectCtx, type PmViewer, type ProjectCtx } from '../lib/pm/access'
import { piecesComplete, takePiece } from '../lib/pieces'
import { parse, viewer } from '../lib/pm/http'
import { isOn } from '../lib/flags'
import { DateTime } from 'luxon'
import { companyTz, periodRange } from '../lib/time'
import { applyStatus, editingNow, recordFileEvent } from '../lib/pm/docs'
import { closePageTasks, givePageTask, hidePageTasks, renamePageTasks, reopenPageTasks, restorePageTasks, type PageRole, type PageTask } from '../lib/pm/pageTasks'
import { captureError } from '../lib/health/errors'
import { baseKey, findCopies, nameKey, textWanted, type CopyRow } from '../lib/pm/copies'
import { pmNotify, trunc } from '../lib/pm/pmNotify'
import { projectAdminIds, projectMemberIds } from '../lib/pm/access'
import { recordActivity } from '../lib/audit'
import { contentDisposition } from '../lib/contentDisposition'
import { companyFileName, ensureFolderFor } from '../lib/companyFiles'
import {
  BLOCKED_EXT, FILES_DIR, KEEP_VERSIONED, MAX_BIG_FILE_BYTES, MAX_FILE_BYTES, PIECE_BYTES, PREVIEW_TYPES, TRASH_DAYS,
  canAdd, canChange, canRestore, cleanName, extOf, folderNameTaken, freeFileName, hiddenFolders, innermostLock, loadTree, pathOf, purgeItem,
  readFileTextLater, shareCovering, subtreeOf, type ShareRow, type Tree,
} from '../lib/pm/files'

/**
 * /api/projects/:key/files and /api/projects/files/* — the Files tab of a project (lib/pm/files.ts
 * has the rules). Everyone is answered "not found" for what they may not see: someone outside the
 * project (unless something was shared with them), a member for a locked folder not opened to them.
 */

const DAY = 24 * 60 * 60 * 1000
const TASKS_FOLDER = 'tasks' // the read-only folder that shows the files attached to tasks

const RANGES = ['today', 'week', 'month', 'rolling3m', 'custom'] as const
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/
/** ?range=today|week|month|rolling3m|custom(&start&end): the days, on the company's calendar, and the moments they span. */
function rangeOfQuery(query: Record<string, unknown>): { startDate: string; endDate: string; from: Date; to: Date } | null {
  const range = String(query.range ?? '') as (typeof RANGES)[number]
  if (!RANGES.includes(range)) return null
  const start = String(query.start ?? ''), end = String(query.end ?? '')
  if (range === 'custom' && !(DAY_TEXT.test(start) && DAY_TEXT.test(end) && start <= end)) return null
  const zone = companyTz()
  const r = periodRange(range, { zone, start, end })
  const from = DateTime.fromISO(r.startDate, { zone }).startOf('day'), to = DateTime.fromISO(r.endDate, { zone }).endOf('day')
  if (!from.isValid || !to.isValid) return null
  return { startDate: r.startDate, endDate: r.endDate, from: from.toJSDate(), to: to.toJSDate() }
}

type Person = { id: string; name: string }
const PERSON = { select: { id: true, name: true } } as const
/** What a file comes with: who added it, who set its status and approved it, its category. */
const DOC_BRIEF = { select: { words: true, revision: true, submittedRevision: true, approvedRevision: true, liveRevision: true, metaTitle: true, metaDescription: true, pageUrl: true, updatedAt: true, updatedBy: PERSON } } as const
export const FILE_INCLUDE = { uploadedBy: PERSON, statusBy: PERSON, approvedBy: PERSON, assignee: PERSON, reviewer: PERSON, category: { select: { id: true, name: true, color: true } }, doc: DOC_BRIEF } as const
type DocBrief = { words: number; revision: number; submittedRevision: number | null; approvedRevision: number | null; liveRevision: number | null; metaTitle: string | null; metaDescription: string | null; pageUrl: string | null; updatedAt: Date; updatedBy: Person | null }
export type FileRow = PmFile & { uploadedBy: Person; statusBy?: Person | null; approvedBy?: Person | null; assignee?: Person | null; reviewer?: Person | null; category?: { id: string; name: string; color: string } | null; doc?: DocBrief | null }

/** Where a file stands. APPROVED and LIVE are set by project admins only, and record who approved it. */
export const FILE_STATUSES = ['DRAFT', 'PENDING', 'IN_REVIEW', 'CHANGES', 'APPROVED', 'LIVE', 'ARCHIVED'] as const
const NEEDS_ADMIN = new Set<string>(['APPROVED', 'LIVE'])
/** These keep the approval (who and when); any other status clears it. */
const KEEPS_APPROVAL = new Set<string>(['APPROVED', 'LIVE', 'ARCHIVED'])
const STATUS_WORD: Record<string, string> = { DRAFT: 'Draft', PENDING: 'Pending', IN_REVIEW: 'In review', CHANGES: 'Changes needed', APPROVED: 'Approved', LIVE: 'Live', ARCHIVED: 'Archived' }
export const CATEGORY_COLORS = ['slate', 'indigo', 'teal', 'green', 'amber', 'red', 'pink', 'violet'] as const

// ---------- Who is asking, and what they may do ----------

export interface Access {
  project: PmProject
  me: PmViewer
  /** Null: not in the project; here only through what was shared with them. */
  ctx: ProjectCtx | null
  tree: Tree
  /** Folders this member cannot open (locked, not for them). */
  hidden: Set<string>
  /** What is shared with this person in this project. */
  shares: ShareRow[]
  linksOn: boolean
}

async function filesOn(companyId: string): Promise<void> {
  if (!(await isOn('project-files', companyId))) throw new HttpError(404, 'Files are switched off for this company')
}

async function build(project: PmProject, me: PmViewer, ctx: ProjectCtx | null): Promise<Access> {
  await filesOn(project.companyId)
  const [tree, shares, linksOn] = await Promise.all([
    loadTree(project.id),
    prisma.pmFileShare.findMany({ where: { projectId: project.id, userId: me.id } }),
    isOn('project-files-links', project.companyId),
  ])
  return { project, me, ctx, tree, hidden: ctx ? hiddenFolders(tree, me.id, ctx.canManage) : new Set(), shares, linksOn }
}

/** As a member of the project (404 for anyone else). */
export async function memberAccess(req: AuthedRequest, keyOrId: string): Promise<Access & { ctx: ProjectCtx }> {
  const ctx = await loadProjectCtx(keyOrId, viewer(req))
  return (await build(ctx.project, ctx.me, ctx)) as Access & { ctx: ProjectCtx }
}

/** As a member, or else through what is shared with them there (404 when neither). */
export async function anyAccess(req: AuthedRequest, projectId: string): Promise<Access> {
  const me = viewer(req)
  let ctx: ProjectCtx | null = null
  try { ctx = await loadProjectCtx(projectId, me) } catch (e) { if (!(e instanceof HttpError) || e.status !== 404) throw e }
  const project = ctx?.project ?? (await prisma.pmProject.findUnique({ where: { id: projectId } }))
  if (!project) throw new HttpError(404, 'Not found')
  const a = await build(project, me, ctx)
  if (!ctx && !a.shares.length) throw new HttpError(404, 'Not found')
  return a
}

export const active = (a: Access) => a.project.status === 'ACTIVE'
/** A member who may open this place (null = the top of the project's files). */
export const memberSees = (a: Access, folderId: string | null) => !!a.ctx && !(folderId && a.hidden.has(folderId))
const shareOfFile = (a: Access, f: { id: string; folderId: string | null }) => shareCovering(a.tree, a.shares, { fileId: f.id, folderId: f.folderId })
const shareOfFolder = (a: Access, folderId: string) => shareCovering(a.tree, a.shares, { folderId })

export function seesFile(a: Access, f: { id: string; folderId: string | null; deletedAt: Date | null }): boolean {
  if (memberSees(a, f.folderId)) return true
  return !f.deletedAt && !!shareOfFile(a, f)
}
function seesFolder(a: Access, f: { id: string; deletedAt: Date | null }): boolean {
  if (memberSees(a, f.id)) return true
  return !f.deletedAt && !!shareOfFolder(a, f.id)
}

/** Rename, describe, give a new version. */
export function mayEditFile(a: Access, f: PmFile): boolean {
  if (memberSees(a, f.folderId) && canChange(a.ctx!, f)) return true
  return active(a) && !!shareOfFile(a, f)?.canEdit
}
/** Write in a document: every member who can add to the project (each sitting is kept as a version), or someone it was shared with to edit. */
export function mayWriteDoc(a: Access, f: { id: string; folderId: string | null; deletedAt: Date | null }): boolean {
  if (f.deletedAt || !active(a)) return false
  if (memberSees(a, f.folderId) && canAdd(a.ctx!)) return true
  return !!shareOfFile(a, f)?.canEdit
}
/** Hand a file over to someone: whoever may change it or write in it, and project admins. */
export function mayAssign(a: Access, f: PmFile): boolean {
  if (f.deletedAt || !active(a) || !a.ctx) return false
  return mayEditFile(a, f) || (f.kind === 'DOC' && mayWriteDoc(a, f))
}
/**
 * To the Trash. A page (a document written in Metriq) can be moved there by everyone who may write in the project:
 * the list of pages is the team's, so a duplicate or a page nobody needs is anyone's to clear away, and the Trash
 * keeps it for 30 days. An uploaded file or a link stays with whoever added it and the project admins. Someone a
 * file was shared with deletes only what they added themselves.
 */
function mayDeleteFile(a: Access, f: PmFile): boolean {
  if (memberSees(a, f.folderId) && (canChange(a.ctx!, f) || (f.kind === 'DOC' && canAdd(a.ctx!)))) return true
  return active(a) && !!shareOfFile(a, f)?.canEdit && f.uploadedById === a.me.id
}
/** Out of the Trash: whoever deleted it, a project admin, and for a page also whoever wrote it (someone else may have deleted it). */
function mayRestore(a: Access & { ctx: ProjectCtx }, x: { deletedById: string | null }, file: PmFile | null | undefined): boolean {
  return canRestore(a.ctx, x) || (file?.kind === 'DOC' && a.ctx.canContribute && file.uploadedById === a.me.id)
}
const mayMoveFile = (a: Access, f: PmFile) => memberSees(a, f.folderId) && canChange(a.ctx!, f)

function mayEditFolder(a: Access, f: PmFolder): boolean {
  if (memberSees(a, f.id) && canChange(a.ctx!, f)) return true
  const s = shareOfFolder(a, f.id)
  return active(a) && !!s?.canEdit && s.folderId !== f.id
}
function mayDeleteFolder(a: Access, f: PmFolder): boolean {
  if (memberSees(a, f.id) && canChange(a.ctx!, f)) return true
  const s = shareOfFolder(a, f.id)
  return active(a) && !!s?.canEdit && s.folderId !== f.id && f.createdById === a.me.id
}
/** Add files, folders and links here (null = the top). */
function mayAddIn(a: Access, folderId: string | null): boolean {
  if (memberSees(a, folderId) && canAdd(a.ctx!)) return true
  if (!folderId) return false
  return active(a) && !!shareOfFolder(a, folderId)?.canEdit
}
/** Lock a folder and choose who opens it: project admins, and whoever made the folder. */
const mayLock = (a: Access, f: PmFolder) => memberSees(a, f.id) && canAdd(a.ctx!) && (a.ctx!.canManage || f.createdById === a.me.id)
/** Share with colleagues: project members who can add, for what they can open. "Can edit" only for what they may change. */
const mayShare = (a: Access, loc: string | null) => memberSees(a, loc) && canAdd(a.ctx!)
/** Links for people outside the company: switch on; project admins, and members for what they added. */
const mayLink = (a: Access, loc: string | null, item: { createdById?: string; uploadedById?: string }) => a.linksOn && memberSees(a, loc) && canChange(a.ctx!, item)
/** Approve a file or put it live (and change the status of one that is): project admins. */
export const mayApprove = (a: Access, f: { folderId: string | null }) => active(a) && memberSees(a, f.folderId) && !!a.ctx?.canManage
/** The person a file was sent to for approval, while it waits for them: they approve it or ask for changes. */
export const isReviewer = (a: Access, f: { status: string | null; reviewerId: string | null; folderId: string | null }) =>
  active(a) && f.status === 'IN_REVIEW' && !!f.reviewerId && f.reviewerId === a.me.id && memberSees(a, f.folderId)

/**
 * The statuses this person may give this file now. Project admins: any. The person it was sent to for
 * approval, while it waits for them: also "Approved" and "Changes needed". Everyone else who may change
 * it (or write in it, for a document): the ones before approval; and once it is approved or live,
 * only "In review" for a document whose text changed since (it goes back for approval), and "Live"
 * for the person an approved file was handed over to.
 */
export function statusChoices(a: Access, f: FileRow): string[] {
  if (f.deletedAt || !active(a)) return []
  if (mayApprove(a, f)) return [...FILE_STATUSES]
  // Whoever an approved file was handed to puts it live, even someone who only views the project.
  const handed = f.status === 'APPROVED' && f.assigneeId === a.me.id && (!!a.ctx || !!shareOfFile(a, f)) ? ['LIVE'] : []
  if (isReviewer(a, f)) {
    const own = mayEditFile(a, f) || (f.kind === 'DOC' && mayWriteDoc(a, f)) ? FILE_STATUSES.filter((x) => !NEEDS_ADMIN.has(x)) : ['CHANGES']
    return [...new Set([...own, 'CHANGES', 'APPROVED'])]
  }
  if (!mayEditFile(a, f) && !(f.kind === 'DOC' && mayWriteDoc(a, f))) return handed
  if (NEEDS_ADMIN.has(f.status ?? '')) {
    const changed = f.kind === 'DOC' && !!f.doc && f.doc.approvedRevision != null && f.doc.revision > f.doc.approvedRevision
    return [...(changed ? ['IN_REVIEW'] : []), ...handed]
  }
  return FILE_STATUSES.filter((x) => !NEEDS_ADMIN.has(x))
}

/** Where a notification about a file leads: the document itself, or its folder in the Files tab. */
export function fileLink(projectKey: string, f: { id: string; kind: string; folderId: string | null }): string {
  const key = encodeURIComponent(projectKey)
  return f.kind === 'DOC' ? `/app/projects/${key}/docs/${f.id}` : `/app/projects/${key}?view=files${f.folderId ? `&folder=${f.folderId}` : ''}`
}

const nameOf = async (id: string): Promise<string> => (await prisma.user.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'Someone'

const whatIs = (f: { kind: string }) => (f.kind === 'DOC' ? 'document' : f.kind === 'LINK' ? 'link' : 'file')

/**
 * A file handed to someone, or sent to someone for approval, is also a task for them, on the board and in their
 * My Tasks (lib/pm/pageTasks.ts). Not for what is inside a locked folder: the board is open to the whole
 * project, and the name of such a file is not.
 */
async function pageTaskFor(a: Access, file: PmFile, role: PageRole, to: { id: string }, note?: string | null): Promise<PageTask | null> {
  if (innermostLock(a.tree, file.folderId)) return null
  const t = await givePageTask({ page: { id: file.id, name: file.name, projectId: a.project.id, what: whatIs(file), live: file.status === 'LIVE' }, role, toId: to.id, actorId: a.me.id, actorName: await nameOf(a.me.id), note })
  // Its folder was locked by someone else in the same moment: the task does not stay on the board.
  if (t && innermostLock(await loadTree(a.project.id), file.folderId)) { await hidePageTasks([file.id], a.me.id); return null }
  return t
}
/**
 * A step that keeps the tasks in line with a file after the change to the file is saved. When it fails the
 * change stands (asking again would do nothing, the file is as asked already) and the fault is in the error log.
 */
async function afterwards(what: string, step: () => Promise<unknown>): Promise<void> {
  try { await step() } catch (e) {
    captureError({ source: 'SERVER', message: `Page tasks (${what}): ${(e as Error).message}`, stack: (e as Error).stack, route: 'pm:page-tasks' })
  }
}
const taskWords = (t: PageTask | null): string | null => (t ? `It is your task ${t.code}, on the board and in My Tasks.` : null)
const taskOut = (t: PageTask | null) => (t ? { code: t.code, made: t.made } : null)
/** The files in this folder and in every folder under it (also the ones in the Trash). */
async function filesInside(a: Access, folderId: string): Promise<string[]> {
  const ids = subtreeOf(a.tree, folderId)
  return (await prisma.pmFile.findMany({ where: { projectId: a.project.id, folderId: { in: ids } }, select: { id: true } })).map((f) => f.id)
}
/** This folder (and what is inside it) is behind a lock now: every task of its files leaves the board, the finished ones too. */
async function tasksOffForFolders(a: Access, folderId: string): Promise<void> {
  await hidePageTasks(await filesInside(a, folderId), a.me.id)
}
/** This folder came out from behind a lock: its files get their tasks again (not the ones still inside a locked folder). */
async function tasksBackForFolders(a: Access, folderId: string): Promise<void> {
  await reopenPageTasks(await filesInside(a, folderId))
}
/** True when a task was due and none was made because the file is inside a locked folder (the screen says so). */
const noTaskLocked = (a: Access, file: PmFile, due: boolean, t: PageTask | null): boolean => due && !t && !!innermostLock(a.tree, file.folderId)

/**
 * The person picked to approve a file: an active member of the project who can open it, and not the
 * person sending it (nobody approves their own work by sending it to themselves).
 */
async function reviewerFor(a: Access, file: FileRow, userId: string): Promise<{ id: string; name: string }> {
  if (userId === a.me.id) throw new HttpError(422, 'Choose someone else to approve it')
  const [to, member] = await Promise.all([
    prisma.user.findFirst({ where: { id: userId, isActive: true, status: 'ACTIVE' }, select: { id: true, name: true } }),
    prisma.pmProjectMember.findFirst({ where: { projectId: a.project.id, userId }, select: { role: true } }),
  ])
  if (!to || !member) throw new HttpError(422, 'Choose a member of this project')
  if (file.folderId && hiddenFolders(a.tree, to.id, member.role === 'ADMIN').has(file.folderId)) throw new HttpError(422, `${to.name} cannot open the locked folder this is in`)
  return to
}

/**
 * Change where a file stands (after the checks), tell the people it concerns, and write it down.
 * `reviewerId`: with "In review", the person it is sent to for approval (only they are told, and they
 * may approve it or ask for changes); without one it goes to the project admins, as before.
 */
export async function setFileStatus(a: Access, file: FileRow, status: string | null, note?: string | null, reviewerId?: string | null, liveUrl?: string | null): Promise<PageTask | null> {
  // "Approve changes": an approved document whose text changed is approved again as it stands now.
  const again = status === 'APPROVED' && file.status === 'APPROVED' && file.kind === 'DOC' && !!file.doc && file.doc.approvedRevision !== file.doc.revision
  // Sending it to someone else while it already waits for approval.
  const resend = status === 'IN_REVIEW' && file.status === 'IN_REVIEW' && !!reviewerId && reviewerId !== file.reviewerId
  if ((status ?? null) === file.status && !again && !resend) return null
  const choices = statusChoices(a, file)
  // "No status": for whoever may set the ordinary statuses (not someone who was only asked to approve, or only handed the file).
  const allowed = status ? choices.includes(status) : choices.includes('DRAFT') && (!NEEDS_ADMIN.has(file.status ?? '') || mayApprove(a, file))
  if (!allowed) {
    throw new HttpError(403, NEEDS_ADMIN.has(status ?? '')
      ? (status === 'LIVE' ? 'Only a project admin, or the person an approved file was handed to, can put it live' : 'Only a project admin, or the person it was sent to for approval, can approve it')
      : NEEDS_ADMIN.has(file.status ?? '') ? 'This file is approved: only a project admin can change its status' : 'You cannot change the status of this file')
  }
  // Put live: where it can be seen is asked for (given now, kept from before, or a document's page address).
  const pageAddress = webUrl.safeParse(file.doc?.pageUrl ?? '').success && /^https?:\/\/[^/\s]+\.[^\s]+$/i.test(file.doc!.pageUrl!) ? file.doc!.pageUrl : null
  const live = status === 'LIVE' ? (liveUrl?.trim() || file.liveUrl || pageAddress) : null
  if (status === 'LIVE' && !live) throw new HttpError(422, 'Add the live link: the address where it can be seen now')
  const reviewer = status === 'IN_REVIEW' && reviewerId ? await reviewerFor(a, file, reviewerId) : null
  await applyStatus(file, status, a.me.id, note, reviewer)
  if (live) await saveLiveUrl(file, live)
  // The tasks that go with it. Sent to a person for approval: a task for them (the open one moves when it is sent
  // to someone else), done once it is approved or sent back, off the board if it leaves review another way. The
  // holder's task is done when it goes live, and leaves the board when it is archived.
  // The status is saved by now: a task that cannot be made or closed must not keep the people from being told
  // (asking again would do nothing, the status is the same), so it is written to the error log and the rest goes on.
  let task: PageTask | null = null
  try {
    if (reviewer) task = await pageTaskFor(a, file, 'REVIEW', reviewer, note)
    else await closePageTasks([file.id], 'REVIEW', status && ['APPROVED', 'CHANGES', 'LIVE'].includes(status) ? 'DONE' : 'OFF', a.me.id)
    if (status === 'LIVE') await closePageTasks([file.id], 'HOLDER', 'DONE', a.me.id)
    else if (status === 'ARCHIVED') await closePageTasks([file.id], 'HOLDER', 'OFF', a.me.id)
    // Out of the archive: whoever it is handed to has it as a task again.
    else if (file.status === 'ARCHIVED') await reopenPageTasks([file.id])
  } catch (e) {
    captureError({ source: 'SERVER', message: `Page task for ${file.id}: ${(e as Error).message}`, stack: (e as Error).stack, route: 'pm:page-tasks' })
  }
  const word = status ? STATUS_WORD[status] : 'no status'
  const what = file.kind === 'DOC' ? 'document' : file.kind === 'LINK' ? 'link' : 'file'
  const summary = status === 'APPROVED' ? `Approved "${file.name}" in ${a.project.key} Files` : reviewer ? `Sent "${file.name}" in ${a.project.key} Files to ${reviewer.name} for approval` : `Set "${file.name}" in ${a.project.key} Files to ${word}`
  await recordActivity(a.me.id, 'UPDATE', 'PmFile', file.id, { before: { summary: file.status ? STATUS_WORD[file.status] : 'no status' }, after: { summary } })
  if (!status || !['IN_REVIEW', 'APPROVED', 'CHANGES', 'LIVE'].includes(status)) return task
  const who = await nameOf(a.me.id)
  const where = `Project ${a.project.key} ${a.project.name}`
  // The whole note, read in full from the notifications list (on a phone it opens in a pop-up).
  const body = note?.trim() ? `${trunc(note.trim(), 1500)} (${where})` : where
  const link = fileLink(a.project.key, file)
  // The people who wrote it and sent it; for a decision, also who builds it.
  const authors = [file.uploadedById, file.doc?.updatedBy?.id, file.status === 'IN_REVIEW' ? file.statusById : null]
  if (status === 'IN_REVIEW') {
    await pmNotify({
      userIds: reviewer ? [reviewer.id] : await projectAdminIds(a.project.id), actorId: a.me.id, type: 'FILE_REVIEW_REQUESTED',
      title: reviewer ? `${who} sent the ${what} "${trunc(file.name, 60)}" to you for approval` : `${who} sent the ${what} "${trunc(file.name, 60)}" for approval`,
      body: [body, taskWords(task)].filter(Boolean).join('. '), link,
      // Sent to one person: they get it by email too (their "assigned to me" setting).
      ...(reviewer ? {
        email: {
          pref: 'emailAssigned' as const, subject: `For your approval: ${trunc(file.name, 60)}`, heading: `A ${what} to approve in ${a.project.name}`,
          lines: [`${who} sent the ${what} "${file.name}" to you for approval.`, ...(note?.trim() ? [note.trim()] : []), ...(task ? [taskWords(task)!] : [])],
          cta: `Open the ${what}`,
        },
      } : {}),
    })
  } else if (status === 'APPROVED') {
    await pmNotify({ userIds: [...authors, file.assigneeId], actorId: a.me.id, type: 'FILE_REVIEWED', title: `${who} approved "${trunc(file.name, 60)}"`, body, link })
  } else if (status === 'CHANGES') {
    await pmNotify({ userIds: authors, actorId: a.me.id, type: 'FILE_REVIEWED', title: `${who} asked for changes to "${trunc(file.name, 60)}"`, body, link })
  } else {
    await pmNotify({ userIds: [...authors, file.approvedById], actorId: a.me.id, type: 'FILE_REVIEWED', title: `${who} put "${trunc(file.name, 60)}" live`, body: live ? `Live at ${live}. ${body}` : body, link })
  }
  return task
}

/** Keep where a file can be seen live; a document with no page address yet takes it as its page address too. */
async function saveLiveUrl(file: FileRow, url: string): Promise<void> {
  if (url !== file.liveUrl) await prisma.pmFile.update({ where: { id: file.id }, data: { liveUrl: url } })
  if (file.kind === 'DOC' && file.doc && !file.doc.pageUrl) await prisma.pmDoc.update({ where: { fileId: file.id }, data: { pageUrl: url } })
}

/** Who may change the live link afterwards: whoever may put it live, or who did. */
function mayChangeLiveUrl(a: Access, f: FileRow): boolean {
  if (f.deletedAt || !active(a) || f.status !== 'LIVE') return false
  return mayApprove(a, f) || f.assigneeId === a.me.id || f.statusById === a.me.id
}

// ---------- Output ----------

const fileUrl = (id: string) => `/api/projects/files/${id}/download`

interface Counts { shares: Map<string, number>; links: Map<string, number> }

async function itemCounts(a: Access, fileIds: string[], folderIds: string[]): Promise<Counts> {
  const shares = new Map<string, number>()
  const links = new Map<string, number>()
  if (!a.ctx || (!fileIds.length && !folderIds.length)) return { shares, links }
  const ors = [...(fileIds.length ? [{ fileId: { in: fileIds } }] : []), ...(folderIds.length ? [{ folderId: { in: folderIds } }] : [])]
  const [s, l] = await Promise.all([
    prisma.pmFileShare.findMany({ where: { projectId: a.project.id, OR: ors }, select: { fileId: true, folderId: true } }),
    a.linksOn ? prisma.pmFileLink.findMany({ where: { projectId: a.project.id, revokedAt: null, expiresAt: { gt: new Date() }, OR: ors }, select: { fileId: true, folderId: true } }) : Promise.resolve([]),
  ])
  for (const x of s) { const k = (x.fileId ?? x.folderId)!; shares.set(k, (shares.get(k) ?? 0) + 1) }
  for (const x of l) { const k = (x.fileId ?? x.folderId)!; links.set(k, (links.get(k) ?? 0) + 1) }
  return { shares, links }
}

export function fileOut(f: FileRow, a: Access, n?: Counts) {
  const ext = extOf(f.name)
  const edit = mayEditFile(a, f)
  return {
    id: f.id, kind: f.kind as 'FILE' | 'LINK' | 'DOC', name: f.name, description: f.description, tags: f.tags,
    url: f.kind === 'LINK' ? f.url : null, mimeType: f.mimeType, size: f.size, ext, folderId: f.folderId, version: f.version,
    uploadedBy: f.uploadedBy, createdAt: f.createdAt.toISOString(), updatedAt: f.updatedAt.toISOString(),
    downloadUrl: f.kind === 'FILE' ? fileUrl(f.id) : null,
    // The address names the version, so the browser keeps what it showed and a second look needs no request.
    previewUrl: f.kind === 'FILE' && PREVIEW_TYPES[ext] ? `${fileUrl(f.id)}?inline=1&v=${f.version}-${f.size}` : null,
    hasText: !!f.textAt && !!f.textContent,
    canEdit: edit, canDelete: mayDeleteFile(a, f), canMove: mayMoveFile(a, f), canVersion: f.kind === 'FILE' && edit,
    canShare: mayShare(a, f.folderId), canLink: mayLink(a, f.folderId, f),
    shares: n?.shares.get(f.id) ?? 0, links: n?.links.get(f.id) ?? 0,
    status: f.status, statusBy: f.statusBy ?? null, statusAt: f.statusAt?.toISOString() ?? null,
    approvedBy: f.approvedBy ?? null, approvedAt: f.approvedAt?.toISOString() ?? null,
    liveUrl: f.liveUrl ?? null, canSetLiveUrl: mayChangeLiveUrl(a, f),
    category: f.category ?? null, canApprove: (edit && mayApprove(a, f)) || isReviewer(a, f),
    // Who it waits on for approval (picked by whoever sent it); null = the project admins.
    reviewer: f.status === 'IN_REVIEW' ? f.reviewer ?? null : null,
    assignee: f.assignee ?? null, assignedAt: f.assignedAt?.toISOString() ?? null,
    // A document written in Metriq: where its text stands (the text itself comes with the document's own page).
    doc: f.kind === 'DOC' && f.doc ? {
      words: f.doc.words, revision: f.doc.revision, submittedRevision: f.doc.submittedRevision, approvedRevision: f.doc.approvedRevision, liveRevision: f.doc.liveRevision,
      metaTitle: f.doc.metaTitle, metaDescription: f.doc.metaDescription, pageUrl: f.doc.pageUrl,
      updatedAt: f.doc.updatedAt.toISOString(), updatedBy: f.doc.updatedBy,
      // Changed after it was approved (or after it went live): the new text has not been approved yet.
      changedSinceApproval: f.doc.approvedRevision != null && f.doc.revision > f.doc.approvedRevision,
      changedSinceLive: f.doc.liveRevision != null && f.doc.revision > f.doc.liveRevision,
    } : null,
    canWrite: f.kind === 'DOC' && mayWriteDoc(a, f),
    statusChoices: statusChoices(a, f),
    canAssign: mayAssign(a, f),
  }
}

function folderOut(f: PmFolder & { createdBy: Person }, a: Access, items: number, n?: Counts) {
  return {
    id: f.id, name: f.name, parentId: f.parentId, locked: f.locked, createdBy: f.createdBy, createdAt: f.createdAt.toISOString(), updatedAt: f.updatedAt.toISOString(), items,
    canEdit: mayEditFolder(a, f), canDelete: mayDeleteFolder(a, f), canMove: memberSees(a, f.id) && !!a.ctx && canChange(a.ctx, f),
    canLock: mayLock(a, f), canShare: mayShare(a, f.id), canLink: mayLink(a, f.id, f),
    shares: n?.shares.get(f.id) ?? 0, links: n?.links.get(f.id) ?? 0,
  }
}

/** How many items are in each folder, leaving out folders this person cannot open. */
async function counts(a: Access, folderIds: string[], openable: (folderId: string) => boolean): Promise<Map<string, number>> {
  if (!folderIds.length) return new Map()
  const pid = a.project.id
  const [files, folders] = await Promise.all([
    prisma.pmFile.groupBy({ by: ['folderId'], where: { projectId: pid, folderId: { in: folderIds }, deletedAt: null }, _count: { _all: true } }),
    prisma.pmFolder.findMany({ where: { projectId: pid, parentId: { in: folderIds }, deletedAt: null }, select: { id: true, parentId: true } }),
  ])
  const m = new Map<string, number>()
  for (const r of files) if (r.folderId) m.set(r.folderId, (m.get(r.folderId) ?? 0) + r._count._all)
  for (const r of folders) if (r.parentId && openable(r.id)) m.set(r.parentId, (m.get(r.parentId) ?? 0) + 1)
  return m
}

const taskFilesWhere = (projectId: string) => ({ task: { projectId, deletedAt: null } })

/** A folder of this project that a member may open, not in the Trash; null = the top. */
export function memberFolder(a: Access, id: unknown): string | null {
  if (id == null || id === '' || id === 'root') return null
  const f = a.tree.byId.get(String(id))
  if (!f || f.deletedAt || a.hidden.has(f.id)) throw new HttpError(404, 'That folder does not exist any more')
  return f.id
}

/** Where a search hit is: "Proposals / 2026". */
function locationOf(a: Access, folderId: string | null): string {
  return pathOf(a.tree, folderId).map((p) => p.name).join(' / ')
}

const textMatch = (w: string) => ({ contains: w, mode: 'insensitive' as const })

// ---------- One document, one time (members) ----------

/** What this member may see of a project, without the Trash and the folders locked away from them. */
const seenWhere = (a: Access) => ({
  projectId: a.project.id, deletedAt: null,
  ...(a.hidden.size ? { OR: [{ folderId: null }, { folderId: { notIn: [...a.hidden] } }] } : {}),
})

/** GET /api/projects/:key/files/copies — what is in the project more than once (lib/pm/copies), and the empty folders named after a document. */
export async function listCopies(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  const pid = a.project.id
  const [rows, comments, shares, links] = await Promise.all([
    prisma.pmFile.findMany({
      where: { ...seenWhere(a), kind: { in: ['DOC', 'FILE'] } }, orderBy: { createdAt: 'desc' }, take: 5000,
      select: { id: true, kind: true, name: true, size: true, status: true, liveUrl: true, categoryId: true, assigneeId: true, createdAt: true, versionAt: true, folderId: true, doc: { select: { words: true, updatedAt: true, editingById: true, editingAt: true } } },
    }),
    prisma.pmDocComment.groupBy({ by: ['fileId'], where: { file: { projectId: pid }, resolvedAt: null, deletedAt: null }, _count: { _all: true } }),
    prisma.pmFileShare.findMany({ where: { projectId: pid }, select: { fileId: true, folderId: true } }),
    prisma.pmFileLink.findMany({ where: { projectId: pid, revokedAt: null, expiresAt: { gt: new Date() } }, select: { fileId: true, folderId: true } }),
  ])
  // Talked about, shared with someone or opened by a link from outside: this very one is needed.
  const needed = new Set([...comments, ...shares, ...links].map((x) => x.fileId))
  const neededFolders = new Set([...shares, ...links].map((x) => x.folderId))
  const list: CopyRow[] = rows.map((f) => ({
    id: f.id, kind: f.kind, name: f.name, size: f.size, words: f.doc?.words ?? 0, status: f.status, liveUrl: f.liveUrl, hasCategory: !!f.categoryId,
    busy: !!f.assigneeId || needed.has(f.id) || !!(f.doc && editingNow(f.doc)), lock: innermostLock(a.tree, f.folderId), changedAt: (f.doc?.updatedAt ?? f.versionAt ?? f.createdAt).getTime(), createdAt: f.createdAt.getTime(),
  }))
  // What is in the possible copies: the database makes a mark of the words and counts the pictures, so no text is read here.
  const wanted = textWanted(list)
  const marks = new Map((wanted.length ? await prisma.$queryRaw<{ id: string; mark: string }[]>`
    SELECT f.id, md5(btrim(regexp_replace(coalesce(f."textContent", ''), '\\s+', ' ', 'g'))) || '-' ||
      ((length(d.content::text) - length(replace(d.content::text, '"docImage"', ''))) / length('"docImage"'))::text AS mark
    FROM "PmFile" f JOIN "PmDoc" d ON d."fileId" = f.id
    WHERE f."projectId" = ${pid} AND f.id = ANY(${wanted})` : []).map((m) => [m.id, m.mark]))
  const groups = findCopies(list, marks)
  const ids = [...new Set(groups.flatMap((g) => [g.keep, ...g.copies.map((c) => c.id)]))]
  const full = new Map((ids.length ? await prisma.pmFile.findMany({ where: { id: { in: ids } }, include: FILE_INCLUDE }) : []).map((f) => [f.id, f]))
  const out = (id: string) => { const f = full.get(id); return f ? { ...fileOut(f, a), location: locationOf(a, f.folderId) } : null }

  // Folders with nothing at all in them (also nothing this person cannot see), named after a document.
  const names = new Set(list.filter((r) => r.kind === 'DOC').map((r) => nameKey(r.name)))
  const inFolders = await prisma.pmFile.groupBy({ by: ['folderId'], where: { projectId: a.project.id, deletedAt: null, folderId: { not: null } }, _count: { _all: true } })
  const filled = new Set(inFolders.map((x) => x.folderId))
  const isEmpty = (id: string) => subtreeOf(a.tree, id).every((x) => x === id ? !filled.has(x) : !!a.tree.byId.get(x)?.deletedAt)
  const hollow = [...a.tree.byId.values()].filter((f) => !f.deletedAt && !f.locked && !a.hidden.has(f.id) && !neededFolders.has(f.id) && names.has(nameKey(f.name)) && isEmpty(f.id)).map((f) => f.id)
  const folders = hollow.length ? await prisma.pmFolder.findMany({ where: { id: { in: hollow }, deletedAt: null }, orderBy: { name: 'asc' }, include: { createdBy: PERSON } }) : []

  res.json({
    groups: groups.flatMap((g) => {
      const keep = out(g.keep)
      const copies = g.copies.flatMap((c) => { const f = out(c.id); return f ? [{ file: f, reason: c.reason, sameText: c.sameText, tick: c.tick && f.canDelete }] : [] })
      return keep && copies.length ? [{ keep, copies }] : []
    }).sort((x, y) => x.keep.name.localeCompare(y.keep.name)),
    folders: folders.map((f) => ({ ...folderOut(f, a, 0), location: locationOf(a, f.parentId) })),
  })
}

const namesSchema = z.object({ kind: z.enum(['DOC', 'FILE']), names: z.array(z.string().max(300)).min(1).max(500) })

/** POST /api/projects/:key/files/names — which of these names the project already has, and where (asked before something is added). */
export async function namesTaken(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  const { kind, names } = parse(namesSchema, req.body)
  const rows = await prisma.pmFile.findMany({
    where: { ...seenWhere(a), kind }, orderBy: { updatedAt: 'desc' }, take: 5000,
    select: { id: true, name: true, size: true, folderId: true, status: true, updatedAt: true, uploadedBy: PERSON, category: { select: { name: true } } },
  })
  const at = new Map<string, typeof rows>()
  for (const r of rows) for (const k of new Set([nameKey(r.name), baseKey(r.name)])) at.set(k, [...(at.get(k) ?? []), r])
  res.json({
    taken: names.flatMap((name) => (at.get(nameKey(name)) ?? []).slice(0, 5).map((r) => ({
      name, file: { id: r.id, name: r.name, size: r.size, folderId: r.folderId, status: r.status, location: locationOf(a, r.folderId), category: r.category?.name ?? null, uploadedBy: r.uploadedBy, updatedAt: r.updatedAt.toISOString() },
    }))),
  })
}

// ---------- Listing (members) ----------

/** GET /api/projects/:key/files?folder=<id|tasks>&q= — one folder, or what matches a search across the project. */
export async function listFiles(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  const { ctx } = a
  const pid = a.project.id
  const q = String(req.query.q ?? '').trim().slice(0, 100)
  const folderParam = String(req.query.folder ?? '')
  const statusParam = String(req.query.status ?? '')
  const status = statusParam === 'NONE' ? null : (FILE_STATUSES as readonly string[]).includes(statusParam) ? statusParam : undefined
  const categoryParam = String(req.query.category ?? '')
  const when = rangeOfQuery(req.query)
  const [trash, categories] = await Promise.all([trashRoots(a), categoriesOf(a)])
  const categoryId = categoryParam === 'NONE' ? null : categories.some((c) => c.id === categoryParam) ? categoryParam : undefined
  const base = {
    project: { id: pid, key: a.project.key, name: a.project.name, status: a.project.status },
    perms: { canAdd: canAdd(ctx), canManage: ctx.canManage, linksOn: a.linksOn, canApprove: active(a) && ctx.canManage },
    trashCount: trash.size,
    categories,
    filter: { status: status === undefined ? null : status ?? 'NONE', category: categoryId === undefined ? null : categoryId ?? 'NONE', range: when ? { startDate: when.startDate, endDate: when.endDate } : null },
  }
  const openable = (id: string) => !a.hidden.has(id)

  if (folderParam === TASKS_FOLDER) {
    const rows = await prisma.pmAttachment.findMany({ where: taskFilesWhere(pid), orderBy: { createdAt: 'desc' }, take: 500, include: { uploadedBy: PERSON, task: { select: { code: true, title: true } } } })
    res.json({
      ...base, folder: { id: TASKS_FOLDER, name: 'From tasks' }, path: [{ id: TASKS_FOLDER, name: 'From tasks' }], folders: [],
      files: rows.map((x) => ({
        id: x.id, kind: 'FILE', name: x.originalName, description: null, tags: [], url: null, mimeType: x.mimeType, size: x.size, ext: extOf(x.originalName), folderId: TASKS_FOLDER, version: 1,
        uploadedBy: x.uploadedBy, createdAt: x.createdAt.toISOString(), updatedAt: x.createdAt.toISOString(),
        downloadUrl: `/api/projects/attachments/${x.id}/download`, previewUrl: null, hasText: false,
        canEdit: false, canDelete: false, canMove: false, canVersion: false, canShare: false, canLink: false, shares: 0, links: 0,
        task: { code: x.task.code, title: x.task.title },
      })),
      taskFiles: rows.length,
    })
    return
  }

  const hiddenIds = [...a.hidden]
  // A search, or a filter by status or category: across every folder this member may open.
  if (q || status !== undefined || categoryId !== undefined || when) {
    // In a period: what was added, changed, given a status or written in then.
    const inPeriod = when ? { gte: when.from, lte: when.to } : null
    const words = q.split(/\s+/).filter(Boolean).slice(0, 6)
    const [files, folders] = await Promise.all([
      prisma.pmFile.findMany({
        where: {
          projectId: pid, deletedAt: null,
          ...(status !== undefined ? { status } : {}),
          ...(categoryId !== undefined ? { categoryId } : {}),
          // (written with OR: "not in" would also drop the files at the top, whose folder is empty)
          ...(hiddenIds.length ? { OR: [{ folderId: null }, { folderId: { notIn: hiddenIds } }] } : {}),
          AND: [
            ...words.map((w) => ({ OR: [{ name: textMatch(w) }, { description: textMatch(w) }, { tags: { has: w.toLowerCase() } }, { textContent: textMatch(w) }] })),
            ...(inPeriod ? [{ OR: [{ createdAt: inPeriod }, { updatedAt: inPeriod }, { statusAt: inPeriod }, { doc: { updatedAt: inPeriod } }] }] : []),
          ],
        },
        orderBy: { updatedAt: 'desc' }, take: when ? 500 : 200, include: FILE_INCLUDE,
      }),
      words.length && status === undefined && categoryId === undefined && !when
        ? prisma.pmFolder.findMany({ where: { projectId: pid, deletedAt: null, id: { notIn: hiddenIds }, AND: words.map((w) => ({ name: textMatch(w) })) }, orderBy: { name: 'asc' }, take: 50, include: { createdBy: PERSON } })
        : Promise.resolve([]),
    ])
    const [n, ic] = await Promise.all([counts(a, folders.map((f) => f.id), openable), itemCounts(a, files.map((f) => f.id), folders.map((f) => f.id))])
    // Found by the words inside a PDF only: say so, with the words around the hit.
    const inside = (f: PmFile) => {
      if (!words.length) return null
      const own = words.every((w) => [f.name, f.description ?? '', f.tags.join(' ')].join(' ').toLowerCase().includes(w.toLowerCase()))
      if (own || !f.textContent) return null
      const at = f.textContent.toLowerCase().indexOf(words[0].toLowerCase())
      return at < 0 ? null : `…${f.textContent.slice(Math.max(0, at - 60), at + 100).replace(/\s+/g, ' ').trim()}…`
    }
    res.json({
      ...base, folder: null, path: [], search: q || null, filtered: true,
      folders: folders.map((f) => ({ ...folderOut(f, a, n.get(f.id) ?? 0, ic), location: locationOf(a, f.parentId) })),
      files: files.map((f) => ({ ...fileOut(f, a, ic), location: locationOf(a, f.folderId), match: inside(f) })),
      taskFiles: 0,
    })
    return
  }

  const folderId = memberFolder(a, folderParam)
  const [folders, files, taskFiles] = await Promise.all([
    prisma.pmFolder.findMany({ where: { projectId: pid, parentId: folderId, deletedAt: null, id: { notIn: hiddenIds } }, orderBy: { name: 'asc' }, include: { createdBy: PERSON } }),
    prisma.pmFile.findMany({ where: { projectId: pid, folderId, deletedAt: null }, orderBy: { name: 'asc' }, include: FILE_INCLUDE }),
    folderId ? Promise.resolve(0) : prisma.pmAttachment.count({ where: taskFilesWhere(pid) }),
  ])
  const [n, ic] = await Promise.all([counts(a, folders.map((f) => f.id), openable), itemCounts(a, files.map((f) => f.id), [...folders.map((f) => f.id), ...(folderId ? [folderId] : [])])])
  const crumbs = pathOf(a.tree, folderId)
  const here = folderId ? a.tree.byId.get(folderId)! : null
  res.json({
    ...base,
    folder: here ? { id: here.id, name: here.name, locked: here.locked } : null,
    path: crumbs,
    folders: folders.map((f) => folderOut(f, a, n.get(f.id) ?? 0, ic)),
    files: files.map((f) => fileOut(f, a, ic)),
    taskFiles,
  })
}

/** The project's categories, each with how many files (not in the Trash, not in folders this member cannot open). */
export async function categoriesOf(a: Access) {
  if (!a.ctx) return []
  const hiddenIds = [...a.hidden]
  const [rows, used] = await Promise.all([
    prisma.pmFileCategory.findMany({ where: { projectId: a.project.id }, orderBy: { name: 'asc' } }),
    prisma.pmFile.groupBy({
      by: ['categoryId'],
      where: { projectId: a.project.id, deletedAt: null, categoryId: { not: null }, ...(hiddenIds.length ? { OR: [{ folderId: null }, { folderId: { notIn: hiddenIds } }] } : {}) },
      _count: { _all: true },
    }),
  ])
  const n = new Map(used.map((u) => [u.categoryId, u._count._all]))
  const mine = (c: { createdById: string }) => active(a) && (a.ctx!.canManage || c.createdById === a.me.id)
  return rows.map((c) => ({ id: c.id, name: c.name, color: c.color, count: n.get(c.id) ?? 0, canEdit: mine(c) }))
}

const categorySchema = z.object({ name: z.string().trim().min(1, 'Give the category a name').max(60), color: z.enum(CATEGORY_COLORS).optional() })

/** POST /api/projects/:key/files/categories — a new category (members who can add files). */
export async function createCategory(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  if (!active(a) || !canAdd(a.ctx)) throw new HttpError(403, active(a) ? 'Viewers cannot add categories' : 'This project is archived')
  const body = parse(categorySchema, req.body)
  const name = cleanName(body.name, 60)
  if (!name) throw new HttpError(422, 'Give the category a name')
  const all = await prisma.pmFileCategory.findMany({ where: { projectId: a.project.id }, select: { name: true } })
  if (all.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `There is already a category called "${name}"`)
  if (all.length >= 50) throw new HttpError(422, 'A project can have up to 50 categories')
  const c = await prisma.pmFileCategory.create({ data: { projectId: a.project.id, name, color: body.color ?? CATEGORY_COLORS[all.length % CATEGORY_COLORS.length], createdById: a.me.id } })
  await recordActivity(a.me.id, 'CREATE', 'PmFileCategory', c.id, { after: { summary: `Made the category "${name}" in ${a.project.key} Files` } })
  res.status(201).json({ category: { id: c.id, name: c.name, color: c.color, count: 0, canEdit: true } })
}

async function categoryAccess(req: AuthedRequest) {
  const c = await prisma.pmFileCategory.findUnique({ where: { id: req.params.id } })
  if (!c) throw new HttpError(404, 'That category does not exist any more')
  const a = await memberAccess(req, c.projectId)
  if (!active(a) || !(a.ctx.canManage || c.createdById === a.me.id)) throw new HttpError(403, 'Only the person who made this category or a project admin can change it')
  return { c, a }
}

/** PATCH /api/projects/files/categories/:id — rename, or another colour. */
export async function updateCategory(req: AuthedRequest, res: Response): Promise<void> {
  const { c, a } = await categoryAccess(req)
  const body = parse(categorySchema.partial(), req.body)
  const name = body.name !== undefined ? cleanName(body.name, 60) : c.name
  if (!name) throw new HttpError(422, 'Give the category a name')
  if (name.toLowerCase() !== c.name.toLowerCase()) {
    const taken = await prisma.pmFileCategory.findFirst({ where: { projectId: c.projectId, id: { not: c.id }, name: { equals: name, mode: 'insensitive' } } })
    if (taken) throw new HttpError(409, `There is already a category called "${name}"`)
  }
  const u = await prisma.pmFileCategory.update({ where: { id: c.id }, data: { name, ...(body.color ? { color: body.color } : {}) } })
  if (name !== c.name) await recordActivity(a.me.id, 'UPDATE', 'PmFileCategory', c.id, { before: { summary: c.name }, after: { summary: `Renamed the category "${c.name}" to "${name}" in ${a.project.key} Files` } })
  res.json({ category: { id: u.id, name: u.name, color: u.color } })
}

/** DELETE /api/projects/files/categories/:id — the category goes; its files stay, with no category. */
export async function deleteCategory(req: AuthedRequest, res: Response): Promise<void> {
  const { c, a } = await categoryAccess(req)
  // Its files first (a change Metra sees, so they are read again without the category); then the category.
  await prisma.pmFile.updateMany({ where: { categoryId: c.id }, data: { categoryId: null } })
  await prisma.pmFileCategory.delete({ where: { id: c.id } })
  await recordActivity(a.me.id, 'DELETE', 'PmFileCategory', c.id, { before: { summary: `Removed the category "${c.name}" from ${a.project.key} Files (its files were kept)` } })
  res.status(204).end()
}

/** GET /api/projects/:key/files/folders — every folder this member may open (for "Move to"). */
export async function listAllFolders(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  const rows = [...a.tree.byId.values()].filter((f) => !f.deletedAt && !a.hidden.has(f.id)).sort((x, y) => x.name.localeCompare(y.name))
  res.json({ folders: rows.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, locked: f.locked })) })
}

// ---------- Shared with me ----------

/** GET /api/projects/files/shared — everything shared with me, newest first. */
export async function sharedWithMe(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const rows = await prisma.pmFileShare.findMany({
    where: { userId: me.id },
    orderBy: { createdAt: 'desc' },
    include: {
      project: { select: { id: true, key: true, name: true, status: true, companyId: true } },
      sharedBy: PERSON,
      file: { include: FILE_INCLUDE },
      folder: { select: { id: true, name: true, deletedAt: true } },
    },
  })
  const on = new Map<string, boolean>()
  const out = []
  for (const s of rows) {
    if (!on.has(s.project.companyId)) on.set(s.project.companyId, await isOn('project-files', s.project.companyId))
    if (!on.get(s.project.companyId)) continue
    const item = s.file ?? s.folder
    if (!item || item.deletedAt) continue
    out.push({
      id: s.id, canEdit: s.canEdit, sharedAt: s.createdAt.toISOString(), sharedBy: s.sharedBy,
      project: { key: s.project.key, name: s.project.name, archived: s.project.status !== 'ACTIVE' },
      kind: s.file ? (s.file.kind === 'LINK' ? 'LINK' : s.file.kind === 'DOC' ? 'DOC' : 'FILE') : 'FOLDER',
      name: item.name,
      file: s.file ? { id: s.file.id, size: s.file.size, ext: extOf(s.file.name), url: s.file.kind === 'LINK' ? s.file.url : null, downloadUrl: s.file.kind === 'FILE' ? fileUrl(s.file.id) : null, previewUrl: s.file.kind === 'FILE' && PREVIEW_TYPES[extOf(s.file.name)] ? `${fileUrl(s.file.id)}?inline=1&v=${s.file.version}-${s.file.size}` : null } : null,
    })
  }
  res.json({ items: out })
}

async function myShare(req: AuthedRequest, id: string) {
  const me = viewer(req)
  const share = await prisma.pmFileShare.findFirst({ where: { id, userId: me.id } })
  if (!share) throw new HttpError(404, 'This is no longer shared with you')
  const a = await anyAccess(req, share.projectId)
  return { share, a }
}

/** GET /api/projects/files/shared/:shareId?folder= — inside something shared with me. */
export async function browseShared(req: AuthedRequest, res: Response): Promise<void> {
  const { share, a } = await myShare(req, req.params.shareId)
  const project = { id: a.project.id, key: a.project.key, name: a.project.name, status: a.project.status }
  const shareInfo = { id: share.id, canEdit: share.canEdit }
  if (share.fileId) {
    const f = await prisma.pmFile.findFirst({ where: { id: share.fileId, deletedAt: null }, include: FILE_INCLUDE })
    if (!f) throw new HttpError(404, 'This file was deleted')
    res.json({ project, share: shareInfo, folder: null, path: [], folders: [], files: [fileOut(f, a)], perms: { canAdd: false } })
    return
  }
  const root = share.folderId!
  const folderId = String(req.query.folder || root)
  const here = a.tree.byId.get(folderId)
  if (!here || here.deletedAt || !shareOfFolder(a, folderId) || !subtreeOf(a.tree, root).includes(folderId)) throw new HttpError(404, 'That folder is not shared with you')
  const opens = (id: string) => !!shareOfFolder(a, id)
  const [folders, files] = await Promise.all([
    prisma.pmFolder.findMany({ where: { projectId: a.project.id, parentId: folderId, deletedAt: null }, orderBy: { name: 'asc' }, include: { createdBy: PERSON } }),
    prisma.pmFile.findMany({ where: { projectId: a.project.id, folderId, deletedAt: null }, orderBy: { name: 'asc' }, include: FILE_INCLUDE }),
  ])
  const visible = folders.filter((f) => opens(f.id))
  const n = await counts(a, visible.map((f) => f.id), opens)
  const full = pathOf(a.tree, folderId)
  res.json({
    project, share: shareInfo,
    folder: { id: here.id, name: here.name },
    path: full.slice(full.findIndex((p) => p.id === root)),
    folders: visible.map((f) => folderOut(f, a, n.get(f.id) ?? 0)),
    files: files.map((f) => fileOut(f, a)),
    perms: { canAdd: mayAddIn(a, folderId) },
  })
}

// ---------- Adding: as a member (/:key/files/...) or into a shared folder (/files/shared/:shareId/...) ----------

/** Where something new goes, after checking this person may add there. */
export async function addTarget(req: AuthedRequest, folderParam: unknown, what: string): Promise<{ a: Access; folderId: string | null }> {
  if (req.params.shareId) {
    const { share, a } = await myShare(req, req.params.shareId)
    if (!share.folderId) throw new HttpError(403, 'Only a shared folder can take new files')
    const folderId = String(folderParam || share.folderId)
    const f = a.tree.byId.get(folderId)
    if (!f || f.deletedAt || !subtreeOf(a.tree, share.folderId).includes(folderId)) throw new HttpError(404, 'That folder is not shared with you')
    if (!mayAddIn(a, folderId)) throw new HttpError(403, active(a) ? 'This was shared with you to view only' : 'This project is archived')
    return { a, folderId }
  }
  const a = await memberAccess(req, req.params.key)
  const folderId = memberFolder(a, folderParam)
  if (!mayAddIn(a, folderId)) throw new HttpError(403, active(a) ? `Viewers cannot add ${what}` : 'This project is archived')
  return { a, folderId }
}

const folderSchema = z.object({ name: z.string().trim().min(1, 'Give the folder a name').max(120), parentId: z.string().nullable().optional() })

export async function createFolder(req: AuthedRequest, res: Response): Promise<void> {
  const body = parse(folderSchema, req.body)
  const { a, folderId: parentId } = await addTarget(req, body.parentId, 'folders')
  const name = cleanName(body.name, 120)
  if (!name) throw new HttpError(422, 'Give the folder a name')
  if (await folderNameTaken(a.project.id, parentId, name)) throw new HttpError(409, `There is already a folder called "${name}" here`)
  const f = await prisma.pmFolder.create({ data: { projectId: a.project.id, parentId, name, createdById: a.me.id }, include: { createdBy: PERSON } })
  a.tree.byId.set(f.id, { id: f.id, name, parentId, locked: false, createdById: a.me.id, deletedAt: null })
  if (parentId) a.tree.kids.set(parentId, [...(a.tree.kids.get(parentId) ?? []), f.id])
  await recordActivity(a.me.id, 'CREATE', 'PmFolder', f.id, { after: { summary: `Made the folder "${name}" in ${a.project.key} Files` } })
  res.status(201).json({ folder: folderOut(f, a, 0) })
}

/** POST .../upload?folder=&name= — raw binary body, one file up to 25 MB (bigger files: /files/uploads in pieces). */
export async function uploadFile(req: AuthedRequest, res: Response): Promise<void> {
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, 'No file received')
  if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'File is larger than 25 MB: send it in pieces')
  const asked = cleanName(String(req.query.name || ''), 200) || 'file'
  if (BLOCKED_EXT.has(extOf(asked))) throw new HttpError(415, 'That file type is not allowed')
  const { a, folderId } = await addTarget(req, req.query.folder, 'files')
  const storedName = await storeBytes(buf, extOf(asked))
  const f = await createFileRow(a, folderId, asked, storedName, buf.length, String(req.headers['content-type'] || 'application/octet-stream'))
  res.status(201).json({ file: fileOut(f, a) })
}

export async function storeBytes(buf: Buffer, ext: string): Promise<string> {
  const storedName = companyFileName(ext || null)
  await ensureFolderFor(FILES_DIR, storedName, buf.length)
  await fs.writeFile(path.join(FILES_DIR, storedName), buf)
  return storedName
}

async function createFileRow(a: Access, folderId: string | null, asked: string, storedName: string, size: number, mime: string) {
  const name = await freeFileName(a.project.id, folderId, asked)
  const f = await prisma.pmFile.create({
    data: { projectId: a.project.id, folderId, kind: 'FILE', name, storedName, mimeType: mime.slice(0, 120), size, uploadedById: a.me.id },
    include: FILE_INCLUDE,
  })
  warmLight(path.join(FILES_DIR, storedName), name)
  readFileTextLater(f.id)
  await recordActivity(a.me.id, 'CREATE', 'PmFile', f.id, { after: { summary: `Uploaded "${name}" to ${a.project.key} Files` } })
  return f
}

const webUrl = z.string().trim().url('That is not a web address').max(2000).refine((u) => /^https?:\/\//i.test(u), 'Only http and https addresses')

const linkSchema = z.object({
  name: z.string().trim().max(200).optional(),
  url: webUrl,
  description: z.string().trim().max(2000).optional(),
  folderId: z.string().nullable().optional(),
})

export async function addLink(req: AuthedRequest, res: Response): Promise<void> {
  const body = parse(linkSchema, req.body)
  const { a, folderId } = await addTarget(req, body.folderId, 'links')
  const name = cleanName(body.name || new URL(body.url).hostname, 200) || 'Link'
  const f = await prisma.pmFile.create({
    data: { projectId: a.project.id, folderId, kind: 'LINK', name, url: body.url, description: body.description || null, uploadedById: a.me.id },
    include: FILE_INCLUDE,
  })
  await recordActivity(a.me.id, 'CREATE', 'PmFile', f.id, { after: { summary: `Added the link "${name}" to ${a.project.key} Files` } })
  res.status(201).json({ file: fileOut(f, a) })
}

// ---------- One folder ----------

async function folderAccess(req: AuthedRequest) {
  const folder = await prisma.pmFolder.findUnique({ where: { id: req.params.id }, include: { createdBy: PERSON } })
  if (!folder) throw new HttpError(404, 'Folder not found')
  const a = await anyAccess(req, folder.projectId)
  if (!seesFolder(a, folder)) throw new HttpError(404, 'Folder not found')
  return { folder, a }
}

export async function updateFolder(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, a } = await folderAccess(req)
  if (folder.deletedAt) throw new HttpError(409, 'That folder is in the Trash')
  if (!mayEditFolder(a, folder)) throw new HttpError(403, 'Only the person who made this folder or a project admin can change it')
  const body = parse(folderSchema.partial(), req.body)
  const data: { name?: string; parentId?: string | null } = {}
  if (body.name !== undefined) {
    const name = cleanName(body.name, 120)
    if (!name) throw new HttpError(422, 'Give the folder a name')
    data.name = name
  }
  if (body.parentId !== undefined && body.parentId !== folder.parentId) {
    if (!(memberSees(a, folder.id) && canChange(a.ctx!, folder))) throw new HttpError(403, 'Only project members can move folders')
    const parentId = memberFolder(a, body.parentId)
    if (parentId && subtreeOf(a.tree, folder.id).includes(parentId)) throw new HttpError(422, 'A folder cannot go inside itself')
    data.parentId = parentId
  }
  const parent = data.parentId !== undefined ? data.parentId : folder.parentId
  if (await folderNameTaken(a.project.id, parent, data.name ?? folder.name, folder.id)) throw new HttpError(409, `There is already a folder called "${data.name ?? folder.name}" there`)
  const f = await prisma.pmFolder.update({ where: { id: folder.id }, data, include: { createdBy: PERSON } })
  // Moved into a locked folder: the names of its files are not for the whole project any more.
  // (Looked at on every save, not only on the move, so saving again finishes what a fault left half done.)
  if (innermostLock(a.tree, data.parentId !== undefined ? data.parentId : folder.parentId)) await tasksOffForFolders(a, folder.id)
  // Moved out of one: they come back.
  else if (data.parentId !== undefined && innermostLock(a.tree, folder.parentId)) await afterwards('folder moved', () => tasksBackForFolders(a, folder.id))
  const n = await counts(a, [f.id], (id) => !a.hidden.has(id))
  res.json({ folder: folderOut(f, a, n.get(f.id) ?? 0) })
}

/** DELETE /api/projects/files/folders/:id — the folder and everything in it go to the Trash. */
export async function trashFolder(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, a } = await folderAccess(req)
  if (folder.deletedAt) { res.status(204).end(); return }
  if (!mayDeleteFolder(a, folder)) throw new HttpError(403, 'Only the person who made this folder or a project admin can delete it')
  const ids = subtreeOf(a.tree, folder.id)
  // "Only if it is empty" (the tidy-up window): something was put in it meanwhile, so it stays.
  if (req.query.onlyEmpty === '1') {
    const inside = ids.some((x) => x !== folder.id && !a.tree.byId.get(x)?.deletedAt) || !!(await prisma.pmFile.findFirst({ where: { projectId: a.project.id, folderId: { in: ids }, deletedAt: null }, select: { id: true } }))
    if (inside) throw new HttpError(409, `The folder "${trunc(folder.name, 60)}" is not empty any more`)
  }
  const mark = { deletedAt: new Date(), deletedById: a.me.id, trashRoot: folder.id }
  const inside = (await prisma.pmFile.findMany({ where: { projectId: a.project.id, folderId: { in: ids }, deletedAt: null }, select: { id: true } })).map((f) => f.id)
  await prisma.$transaction([
    prisma.pmFolder.updateMany({ where: { projectId: a.project.id, id: { in: ids }, deletedAt: null }, data: mark }),
    prisma.pmFile.updateMany({ where: { projectId: a.project.id, folderId: { in: ids }, deletedAt: null }, data: mark }),
  ])
  await afterwards('folder to the Trash', () => closePageTasks(inside, null, 'OFF', a.me.id))
  await recordActivity(a.me.id, 'DELETE', 'PmFolder', folder.id, { before: { summary: `Moved the folder "${folder.name}" of ${a.project.key} Files to the Trash` } })
  res.status(204).end()
}

/** GET /api/projects/files/folders/:id/access — is it locked, who opens it, and the project's members to choose from. */
export async function folderLock(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, a } = await folderAccess(req)
  if (!a.ctx) throw new HttpError(404, 'Folder not found')
  const [people, members] = await Promise.all([
    prisma.pmFolderAccess.findMany({ where: { folderId: folder.id }, include: { user: PERSON } }),
    prisma.pmProjectMember.findMany({ where: { projectId: a.project.id }, include: { user: PERSON }, orderBy: { user: { name: 'asc' } } }),
  ])
  res.json({
    locked: folder.locked, createdBy: folder.createdBy, canEdit: mayLock(a, folder),
    people: people.map((p) => p.user),
    members: members.map((m) => ({ ...m.user, role: m.role })),
  })
}

/** PUT /api/projects/files/folders/:id/access { locked, userIds } */
export async function setFolderLock(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, a } = await folderAccess(req)
  if (folder.deletedAt) throw new HttpError(409, 'That folder is in the Trash')
  if (!mayLock(a, folder)) throw new HttpError(403, 'Only a project admin or the person who made this folder can lock it')
  const body = parse(z.object({ locked: z.boolean(), userIds: z.array(z.string()).max(500).default([]) }), req.body)
  const members = new Set((await prisma.pmProjectMember.findMany({ where: { projectId: a.project.id }, select: { userId: true } })).map((m) => m.userId))
  const userIds = [...new Set(body.userIds)].filter((id) => members.has(id))
  await prisma.$transaction([
    prisma.pmFolder.update({ where: { id: folder.id }, data: { locked: body.locked } }),
    prisma.pmFolderAccess.deleteMany({ where: { folderId: folder.id, ...(body.locked ? { userId: { notIn: userIds } } : {}) } }),
    ...(body.locked ? [prisma.pmFolderAccess.createMany({ data: userIds.map((userId) => ({ folderId: folder.id, userId })), skipDuplicates: true })] : []),
  ])
  // Locked now: the board is open to the whole project, so the tasks made for its files leave it.
  // (On every save of the lock, not only when it is put on, so saving again finishes what a fault left half done.)
  if (body.locked) await tasksOffForFolders(a, folder.id)
  // Unlocked: the ones still to do come back, and a file handed over while it was locked gets its task.
  else if (folder.locked) await afterwards('folder unlocked', () => tasksBackForFolders(a, folder.id))
  if (body.locked !== folder.locked || body.locked) {
    await recordActivity(a.me.id, 'UPDATE', 'PmFolder', folder.id, { after: { summary: body.locked ? `Locked the folder "${folder.name}" of ${a.project.key} Files (open to ${userIds.length} chosen ${userIds.length === 1 ? 'person' : 'people'}, project admins and its maker)` : `Unlocked the folder "${folder.name}" of ${a.project.key} Files` } })
  }
  res.status(204).end()
}

// ---------- One file ----------

export async function fileAccess(req: AuthedRequest) {
  const file = await prisma.pmFile.findUnique({ where: { id: req.params.id }, include: FILE_INCLUDE })
  if (!file) throw new HttpError(404, 'File not found')
  const a = await anyAccess(req, file.projectId)
  if (!seesFile(a, file)) throw new HttpError(404, 'File not found')
  return { file, a }
}

const fileUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Give it a name').max(200).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  folderId: z.string().nullable().optional(),
  url: webUrl.optional(),
  status: z.enum(FILE_STATUSES).nullable().optional(),
  liveUrl: webUrl.optional(),
  categoryId: z.string().nullable().optional(),
})

export async function updateFile(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await fileAccess(req)
  if (file.deletedAt) throw new HttpError(409, 'That file is in the Trash')
  const body = parse(fileUpdateSchema, req.body)
  // A document's writers (not only whoever made it) can set its status and its section; the rest is for its owner or an admin.
  const writerOnly = !mayEditFile(a, file) && file.kind === 'DOC' && mayWriteDoc(a, file)
  if (!mayEditFile(a, file) && !(writerOnly && Object.keys(body).every((k) => k === 'status' || k === 'categoryId' || k === 'liveUrl'))) {
    throw new HttpError(403, 'Only the person who added this or a project admin can change it')
  }
  let folderId = file.folderId
  if (body.folderId !== undefined && body.folderId !== file.folderId) {
    if (!mayMoveFile(a, file)) throw new HttpError(403, 'Only project members can move files')
    folderId = memberFolder(a, body.folderId)
  }
  let name = file.name
  if (body.name !== undefined) {
    name = cleanName(body.name, 200)
    if (!name) throw new HttpError(422, 'Give it a name')
    // Keep the type of an uploaded file: "proposal" stays "proposal.pdf".
    if (file.kind === 'FILE' && extOf(file.name) && !extOf(name)) name = `${name}.${extOf(file.name)}`
    if (file.kind === 'FILE' && BLOCKED_EXT.has(extOf(name))) throw new HttpError(415, 'That file type is not allowed')
  }
  if (name !== file.name || folderId !== file.folderId) name = await freeFileName(a.project.id, folderId, name, file.id)
  // Category: one of this project's own.
  if (body.categoryId && !(await prisma.pmFileCategory.findFirst({ where: { id: body.categoryId, projectId: a.project.id }, select: { id: true } }))) {
    throw new HttpError(422, 'That category does not exist any more')
  }
  // Status: approving, putting live, or changing an approved file is for project admins (setFileStatus has the rules).
  const statusChange = body.status !== undefined && (body.status ?? null) !== file.status
  let f: FileRow = await prisma.pmFile.update({
    where: { id: file.id },
    data: {
      name, folderId,
      ...(body.categoryId !== undefined ? { categoryId: body.categoryId || null } : {}),
      ...(body.description !== undefined ? { description: body.description || null } : {}),
      ...(body.tags !== undefined ? { tags: [...new Set(body.tags.map((t) => t.toLowerCase()))] } : {}),
      ...(body.url !== undefined && file.kind === 'LINK' ? { url: body.url } : {}),
    },
    include: FILE_INCLUDE,
  })
  if (f.name !== file.name) await renamePageTasks(file.id, file.name, f.name)
  // Moved into a locked folder: its name is not for the whole project any more, so its tasks leave the board.
  if (innermostLock(a.tree, f.folderId)) await hidePageTasks([file.id], a.me.id)
  // Moved out of one: they come back.
  else if (f.folderId !== file.folderId && innermostLock(a.tree, file.folderId)) await afterwards('file moved', () => reopenPageTasks([file.id]))
  if (statusChange) {
    await setFileStatus(a, f, body.status ?? null, null, null, body.liveUrl)
    f = await prisma.pmFile.findUniqueOrThrow({ where: { id: file.id }, include: FILE_INCLUDE })
  }
  res.json({ file: fileOut(f, a) })
}

const statusSchema = z.object({ status: z.enum(FILE_STATUSES).nullable(), note: z.string().trim().max(2000).optional(), reviewerId: z.string().min(1).max(64).nullable().optional(), liveUrl: webUrl.optional() })

/** POST /api/projects/files/:id/status {status, note?, reviewerId?} — send for approval (to the person picked), approve, ask for changes, put live: with a word for the people told. */
export async function changeStatus(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await fileAccess(req)
  if (file.deletedAt) throw new HttpError(409, 'That file is in the Trash')
  const body = parse(statusSchema, req.body)
  const task = await setFileStatus(a, file, body.status, body.note, body.status === 'IN_REVIEW' ? body.reviewerId : null, body.liveUrl)
  const f = await prisma.pmFile.findUniqueOrThrow({ where: { id: file.id }, include: FILE_INCLUDE })
  res.json({ file: fileOut(f, a), task: taskOut(task), taskLocked: noTaskLocked(a, file, body.status === 'IN_REVIEW' && !!body.reviewerId, task) })
}

const liveUrlSchema = z.object({ liveUrl: webUrl.nullable() })

/** POST /api/projects/files/:id/live-url {liveUrl|null} — change (or take off) where a live file can be seen. */
export async function setLiveUrl(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await fileAccess(req)
  if (file.deletedAt) throw new HttpError(409, 'That file is in the Trash')
  if (!mayChangeLiveUrl(a, file)) throw new HttpError(403, 'Only a project admin, or whoever put it live, can change its live link')
  const body = parse(liveUrlSchema, req.body)
  if (!body.liveUrl) throw new HttpError(422, 'A live file keeps its live link: change it, or change the status first')
  if (body.liveUrl) await saveLiveUrl(file, body.liveUrl)
  else await prisma.pmFile.update({ where: { id: file.id }, data: { liveUrl: null } })
  await recordActivity(a.me.id, 'UPDATE', 'PmFile', file.id, { before: { summary: file.liveUrl ?? 'no live link' }, after: { summary: body.liveUrl ? `Live link of "${file.name}" in ${a.project.key} Files: ${body.liveUrl}` : `Took off the live link of "${file.name}"` } })
  const f = await prisma.pmFile.findUniqueOrThrow({ where: { id: file.id }, include: FILE_INCLUDE })
  res.json({ file: fileOut(f, a) })
}

const assignSchema = z.object({ userId: z.string().nullable(), note: z.string().trim().max(2000).optional() })

/** POST /api/projects/files/:id/assign {userId|null, note?} — hand the file over to a member of the project: they are told, and it becomes their task. */
export async function assignFile(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await fileAccess(req)
  if (!mayAssign(a, file)) throw new HttpError(403, 'You cannot hand this file over')
  const body = parse(assignSchema, req.body)
  let to: { id: string; name: string } | null = null
  if (body.userId) {
    const members = await projectMemberIds(a.project.id)
    to = await prisma.user.findFirst({ where: { id: body.userId, isActive: true, status: 'ACTIVE' }, select: { id: true, name: true } })
    if (!to || !members.has(to.id)) throw new HttpError(422, 'Choose a member of this project')
  }
  const changed = (to?.id ?? null) !== file.assigneeId
  if (changed) {
    await prisma.pmFile.update({ where: { id: file.id }, data: { assigneeId: to?.id ?? null, assignedById: to ? a.me.id : null, assignedAt: to ? new Date() : null } })
    await recordFileEvent(file, 'ASSIGNED', a.me.id, { note: body.note, data: { to: to?.name ?? null, toId: to?.id ?? null } })
    await recordActivity(a.me.id, 'UPDATE', 'PmFile', file.id, { after: { summary: to ? `Handed "${file.name}" in ${a.project.key} Files over to ${to.name}` : `"${file.name}" in ${a.project.key} Files is with nobody in particular now` } })
  }
  // Whoever holds it has it as a task too. Picking the same person again makes the task when there is none to do
  // (handed over before tasks were made for files, or the task was finished or deleted since). With nobody: the
  // task leaves the board. An archived file makes no task.
  let task: PageTask | null = null
  if (to && file.status !== 'ARCHIVED') task = await pageTaskFor(a, file, 'HOLDER', to, body.note)
  else if (changed) await closePageTasks([file.id], 'HOLDER', 'OFF', a.me.id)
  if (to && (changed || task?.made)) {
    const where = `Project ${a.project.key} ${a.project.name}`
    const who = await nameOf(a.me.id)
    const what = whatIs(file)
    const words = body.note?.trim() ? `${trunc(body.note.trim(), 1500)} (${where})` : `${file.status ? `${STATUS_WORD[file.status]}. ` : ''}${where}`
    await pmNotify({
      userIds: [to.id], actorId: a.me.id, type: 'FILE_ASSIGNED',
      title: `${who} handed "${trunc(file.name, 60)}" over to you`,
      body: [words, taskWords(task)].filter(Boolean).join('. '),
      link: fileLink(a.project.key, file),
      // By email too (their "assigned to me" setting), like any task they are given.
      email: {
        pref: 'emailAssigned', subject: `Handed over to you: ${trunc(file.name, 60)}`, heading: `A ${what} for you in ${a.project.name}`,
        lines: [`${who} handed the ${what} "${file.name}" over to you.`, ...(body.note?.trim() ? [body.note.trim()] : []), ...(task ? [taskWords(task)!] : [])],
        cta: `Open the ${what}`,
      },
    })
  }
  const f = await prisma.pmFile.findUniqueOrThrow({ where: { id: file.id }, include: FILE_INCLUDE })
  res.json({ file: fileOut(f, a), task: taskOut(task), taskLocked: noTaskLocked(a, file, !!to && file.status !== 'ARCHIVED', task) })
}

/** GET /api/projects/files/:id/events — what happened to this file, newest first. */
export async function listEvents(req: AuthedRequest, res: Response): Promise<void> {
  const { file } = await fileAccess(req)
  const rows = await prisma.pmFileEvent.findMany({ where: { fileId: file.id }, orderBy: { at: 'desc' }, take: 300, include: { actor: PERSON } })
  res.json({ events: rows.map((e) => ({ id: e.id, type: e.type, actor: e.actor, at: e.at.toISOString(), note: e.note, data: e.data })) })
}

export async function trashFile(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await fileAccess(req)
  if (file.deletedAt) { res.status(204).end(); return }
  if (!mayDeleteFile(a, file)) {
    // A page, for someone in the project: viewers and an archived project. A file or a link, and anything that
    // was only shared with this person: it stays with whoever added it.
    throw new HttpError(403, file.kind !== 'DOC' || !a.ctx ? 'Only the person who added this or a project admin can delete it'
      : a.project.status !== 'ACTIVE' ? 'This project is archived, so nothing in it can be deleted' : 'Viewers of a project cannot delete its pages')
  }
  await prisma.pmFile.update({ where: { id: file.id }, data: { deletedAt: new Date(), deletedById: a.me.id, trashRoot: file.id } })
  await afterwards('file to the Trash', () => closePageTasks([file.id], null, 'OFF', a.me.id))
  await recordActivity(a.me.id, 'DELETE', 'PmFile', file.id, { before: { summary: `Moved "${file.name}" of ${a.project.key} Files to the Trash` } })
  // A page somebody else wrote, is working on or was asked to approve: they hear of it, and where it can be put back.
  // Not for a page behind a lock: its name stays with the people the lock is open to, and they see the Trash.
  if (file.kind === 'DOC' && a.ctx && !innermostLock(a.tree, file.folderId)) {
    await pmNotify({
      userIds: [file.uploadedById, file.assigneeId, file.status === 'IN_REVIEW' ? file.reviewerId : null], actorId: a.me.id, type: 'FILE_CHANGED',
      title: `${await nameOf(a.me.id)} moved "${trunc(file.name, 60)}" to the Trash`,
      body: `It stays in the Trash of the project's Files tab for 30 days and can be put back from there. Project ${a.project.key} ${a.project.name}`,
      link: `/app/projects/${encodeURIComponent(a.project.key)}?view=files`,
    })
  }
  res.status(204).end()
}

/**
 * Send a stored file: PDFs and pictures may open in the browser; everything else downloads.
 * Something looked at in the page is kept by the browser and checked again each time (`keep`, the default asks the
 * server every time and gets "not changed" with no bytes when it is the same file); a picture asked for with `?w=`
 * comes as a small copy (lib/thumbs.ts) and a video asked for with `&light=1` as its light copy. A download is never kept.
 */
export async function sendStored(req: { query: Record<string, unknown> }, res: Response, storedName: string, name: string, keep = 'private, no-cache'): Promise<void> {
  const filePath = path.join(FILES_DIR, storedName)
  try { await fs.access(filePath) } catch { throw new HttpError(404, 'File missing on server') }
  const preview = req.query.inline === '1' ? PREVIEW_TYPES[extOf(name)] : undefined
  if (preview?.startsWith('image/') && await sendThumb(req.query, res, filePath, name, keep)) return
  // A video's light copy, for looking at it without the player running dry (&light=1, lib/videoLight.ts).
  if (preview?.startsWith('video/') && await sendLight(req.query, res, filePath, name, keep)) return
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', preview ? keep : 'private, no-store')
  if (preview) {
    res.setHeader('Content-Type', preview)
    if (preview.startsWith('image/')) res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
    res.setHeader('Content-Disposition', contentDisposition('inline', name))
  } else {
    // Download (never render) so an uploaded file can't run as a page on our site.
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', contentDisposition('attachment', name))
  }
  res.sendFile(filePath)
}

/** GET /api/projects/files/:id/download[?inline=1][&version=n] */
export async function downloadFile(req: AuthedRequest, res: Response): Promise<void> {
  const { file } = await fileAccess(req)
  if (file.kind !== 'FILE' || !file.storedName) throw new HttpError(404, 'This is a link, not a file')
  if (file.deletedAt) throw new HttpError(404, 'That file is in the Trash')
  const v = Number(req.query.version)
  if (Number.isInteger(v) && v > 0 && v !== file.version) {
    const old = await prisma.pmFileVersion.findFirst({ where: { fileId: file.id, number: v } })
    if (!old) throw new HttpError(404, 'That version does not exist')
    await sendStored(req, res, old.storedName, old.name)
    return
  }
  // Asked for by its version (`&v=`, as the lists give it): that address never shows anything else, so what was shown
  // is kept for a month with no asking and a second look is at once.
  const byVersion = req.query.inline === '1' && req.query.v === `${file.version}-${file.size}`
  await sendStored(req, res, file.storedName, file.name, byVersion ? KEEP_VERSIONED : undefined)
}

// ---------- Versions ----------

/** GET /api/projects/files/:id/versions — the version shown now, then the earlier ones. */
export async function listVersions(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await fileAccess(req)
  if (file.kind !== 'FILE') throw new HttpError(404, 'A link has no versions')
  const older = await prisma.pmFileVersion.findMany({ where: { fileId: file.id }, orderBy: { number: 'desc' }, include: { uploadedBy: PERSON } })
  const nowBy = file.versionById ? await prisma.user.findUnique({ where: { id: file.versionById }, select: { id: true, name: true } }) : file.uploadedBy
  const url = (n: number) => `${fileUrl(file.id)}?version=${n}`
  res.json({
    canAdd: !file.deletedAt && mayEditFile(a, file),
    versions: [
      { number: file.version, name: file.name, size: file.size, uploadedBy: nowBy, uploadedAt: (file.versionAt ?? file.createdAt).toISOString(), current: true, downloadUrl: url(file.version) },
      ...older.map((v) => ({ number: v.number, name: v.name, size: v.size, uploadedBy: v.uploadedBy, uploadedAt: v.uploadedAt.toISOString(), current: false, downloadUrl: url(v.number) })),
    ],
  })
}

/** The file now shows new content; what it showed is kept as an earlier version. */
async function addVersion(a: Access, file: PmFile, next: { storedName: string; size: number; mime: string | null; name: string }, note: string) {
  if (!file.storedName) throw new HttpError(409, 'This file has no content to keep')
  // The new upload keeps the file's name; only the type changes with it ("Proposal.docx" → "Proposal.pdf").
  const ext = extOf(next.name)
  let name = file.name
  if (ext && ext !== extOf(file.name)) {
    if (BLOCKED_EXT.has(ext)) throw new HttpError(415, 'That file type is not allowed')
    const base = extOf(file.name) ? file.name.slice(0, -(extOf(file.name).length + 1)) : file.name
    name = await freeFileName(a.project.id, file.folderId, `${base}.${ext}`, file.id)
  }
  const [, f] = await prisma.$transaction([
    prisma.pmFileVersion.create({
      data: { fileId: file.id, number: file.version, name: file.name, storedName: file.storedName, mimeType: file.mimeType, size: file.size, uploadedById: file.versionById ?? file.uploadedById, uploadedAt: file.versionAt ?? file.createdAt },
    }),
    prisma.pmFile.update({
      where: { id: file.id },
      data: { name, storedName: next.storedName, size: next.size, mimeType: (next.mime || 'application/octet-stream').slice(0, 120), version: file.version + 1, versionById: a.me.id, versionAt: new Date(), textContent: null, textAt: null },
      include: FILE_INCLUDE,
    }),
  ])
  if (f.name !== file.name) await renamePageTasks(file.id, file.name, f.name)
  warmLight(path.join(FILES_DIR, next.storedName), f.name)
  readFileTextLater(f.id)
  await recordActivity(a.me.id, 'UPDATE', 'PmFile', file.id, { after: { summary: `${note} "${f.name}" of ${a.project.key} Files (now version ${f.version})` } })
  return f
}

/** POST /api/projects/files/:id/versions?name= — raw body up to 25 MB (bigger: /files/uploads with versionOf). */
export async function uploadVersion(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await fileAccess(req)
  if (file.kind !== 'FILE' || file.deletedAt) throw new HttpError(409, 'Only a file (not in the Trash) can get a new version')
  if (!mayEditFile(a, file)) throw new HttpError(403, 'You cannot change this file')
  const buf = req.body as Buffer
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new HttpError(400, 'No file received')
  if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, 'File is larger than 25 MB: send it in pieces')
  const asked = cleanName(String(req.query.name || file.name), 200)
  if (BLOCKED_EXT.has(extOf(asked))) throw new HttpError(415, 'That file type is not allowed')
  const storedName = await storeBytes(buf, extOf(asked))
  const f = await addVersion(a, file, { storedName, size: buf.length, mime: String(req.headers['content-type'] || ''), name: asked }, 'Uploaded a new version of')
  res.status(201).json({ file: fileOut(f, a) })
}

/** POST /api/projects/files/:id/versions/:number/restore — an earlier version becomes the newest (nothing is lost). */
export async function restoreVersion(req: AuthedRequest, res: Response): Promise<void> {
  const { file, a } = await fileAccess(req)
  if (file.kind !== 'FILE' || file.deletedAt) throw new HttpError(409, 'Only a file (not in the Trash) has versions')
  if (!mayEditFile(a, file)) throw new HttpError(403, 'You cannot change this file')
  const old = await prisma.pmFileVersion.findFirst({ where: { fileId: file.id, number: Number(req.params.number) } })
  if (!old) throw new HttpError(404, 'That version does not exist')
  const storedName = companyFileName(extOf(old.name) || null)
  await ensureFolderFor(FILES_DIR, storedName, old.size)
  try { await fs.copyFile(path.join(FILES_DIR, old.storedName), path.join(FILES_DIR, storedName)) } catch { throw new HttpError(404, 'That version is missing on the server') }
  const f = await addVersion(a, file, { storedName, size: old.size, mime: old.mimeType, name: old.name }, `Brought back version ${old.number} of`)
  res.json({ file: fileOut(f, a) })
}

// ---------- Big files, in pieces ----------
// Like chat's videos: small pieces get past the size limit of the proxy in front of the site, and a dropped
// connection repeats one piece. The upload lives in memory; one with no new piece for an hour is thrown away.

interface PendingUpload {
  id: string; userId: string; name: string; mime: string; size: number; received: number; pieces: number; tmp: string; lastAt: number
  target: { key?: string; shareId?: string; folderId?: string | null; versionOf?: string }
}
const uploads = new Map<string, PendingUpload>()
const UPLOAD_TTL_MS = 60 * 60_000
setInterval(() => {
  const cutoff = Date.now() - UPLOAD_TTL_MS
  for (const u of uploads.values()) if (u.lastAt < cutoff) { uploads.delete(u.id); void fs.rm(u.tmp, { force: true }) }
}, 10 * 60_000).unref()

const startSchema = z.object({
  name: z.string().min(1).max(300),
  mime: z.string().max(120).default(''),
  size: z.number().int().positive(),
  key: z.string().max(40).optional(),
  shareId: z.string().max(40).optional(),
  folderId: z.string().nullable().optional(),
  versionOf: z.string().max(40).optional(),
})

/** Checks that this person may still put the file where it is meant to go (at the start and again at the end). */
async function pieceTarget(req: AuthedRequest, t: PendingUpload['target']): Promise<{ a: Access; folderId: string | null; version?: PmFile }> {
  if (t.versionOf) {
    req.params.id = t.versionOf
    const { file, a } = await fileAccess(req)
    if (file.kind !== 'FILE' || file.deletedAt) throw new HttpError(409, 'Only a file (not in the Trash) can get a new version')
    if (!mayEditFile(a, file)) throw new HttpError(403, 'You cannot change this file')
    return { a, folderId: file.folderId, version: file }
  }
  if (t.shareId) req.params.shareId = t.shareId
  else if (t.key) req.params.key = t.key
  else throw new HttpError(422, 'Say where the file goes')
  return addTarget(req, t.folderId, 'files')
}

/** POST /api/projects/files/uploads { name, mime, size, key | shareId, folderId?, versionOf? } */
export async function startUpload(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const b = parse(startSchema, req.body ?? {})
  if (b.size > MAX_BIG_FILE_BYTES) throw new HttpError(413, 'Files are limited to 250 MB')
  const name = cleanName(b.name, 200) || 'file'
  if (BLOCKED_EXT.has(extOf(name))) throw new HttpError(415, 'That file type is not allowed')
  const target = { key: b.key, shareId: b.shareId, folderId: b.folderId ?? null, versionOf: b.versionOf }
  await pieceTarget(req, target)
  if ([...uploads.values()].filter((u) => u.userId === me.id).length >= 10) throw new HttpError(429, 'Too many files being sent at once')
  await fs.mkdir(FILES_DIR, { recursive: true })
  const id = randomUUID()
  const tmp = path.join(FILES_DIR, `part-${id}`)
  await fs.writeFile(tmp, Buffer.alloc(0))
  uploads.set(id, { id, userId: me.id, name, mime: (b.mime || 'application/octet-stream').slice(0, 120), size: b.size, received: 0, pieces: 0, tmp, lastAt: Date.now(), target })
  res.status(201).json({ uploadId: id, pieceSize: PIECE_BYTES })
}

function ownUpload(req: AuthedRequest): PendingUpload {
  const me = viewer(req)
  const u = uploads.get(req.params.uploadId)
  if (!u || u.userId !== me.id) throw new HttpError(404, 'This upload has expired. Please send the file again.')
  return u
}

/** POST /api/projects/files/uploads/:uploadId/piece?index=n — raw bytes, in order. */
export async function uploadPiece(req: AuthedRequest, res: Response): Promise<void> {
  const u = ownUpload(req)
  // In order (?index=) or by place (?at=, several pieces at once): lib/pieces.ts.
  res.json({ ok: true, received: await takePiece(u, req.query, req.body) })
}

/** POST /api/projects/files/uploads/:uploadId/finish — the file is complete: save it. */
export async function finishUpload(req: AuthedRequest, res: Response): Promise<void> {
  const u = ownUpload(req)
  if (!piecesComplete(u)) throw new HttpError(409, 'The file did not arrive completely. Please send it again.')
  uploads.delete(u.id)
  try {
    const { a, folderId, version } = await pieceTarget(req, u.target)
    const storedName = companyFileName(extOf(u.name) || null)
    await ensureFolderFor(FILES_DIR, storedName, u.size)
    await fs.rename(u.tmp, path.join(FILES_DIR, storedName))
    const f = version
      ? await addVersion(a, version, { storedName, size: u.size, mime: u.mime, name: u.name }, 'Uploaded a new version of')
      : await createFileRow(a, folderId, u.name, storedName, u.size, u.mime)
    res.status(201).json({ file: fileOut(f, a) })
  } finally {
    await fs.rm(u.tmp, { force: true }).catch(() => undefined)
  }
}

/** DELETE /api/projects/files/uploads/:uploadId — stop sending. */
export async function cancelUpload(req: AuthedRequest, res: Response): Promise<void> {
  const u = ownUpload(req)
  uploads.delete(u.id)
  await fs.rm(u.tmp, { force: true })
  res.status(204).end()
}

// ---------- Sharing with colleagues ----------

/** GET /api/projects/files/people — colleagues to share with (active people of the company, not me). */
export async function sharePeople(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const users = await prisma.user.findMany({
    where: { isActive: true, status: 'ACTIVE', NOT: { id: me.id } },
    select: { id: true, name: true, department: { select: { name: true } } },
    orderBy: { name: 'asc' },
  })
  res.json({ users: users.map((u) => ({ id: u.id, name: u.name, department: u.department?.name ?? null })) })
}

/** The file or folder named by ?file= / ?folder= (or body fileId / folderId), seen by a member who may share it. */
async function shareable(req: AuthedRequest, fileId?: string | null, folderId?: string | null) {
  if (fileId) {
    req.params.id = fileId
    const { file, a } = await fileAccess(req)
    if (file.deletedAt) throw new HttpError(409, 'That file is in the Trash')
    return { a, file, folder: null as PmFolder | null, name: file.name, loc: file.folderId, mayEdit: !!a.ctx && memberSees(a, file.folderId) && canChange(a.ctx, file) }
  }
  if (folderId) {
    req.params.id = folderId
    const { folder, a } = await folderAccess(req)
    if (folder.deletedAt) throw new HttpError(409, 'That folder is in the Trash')
    return { a, file: null as PmFile | null, folder: folder as PmFolder, name: folder.name, loc: folder.id, mayEdit: !!a.ctx && memberSees(a, folder.id) && canChange(a.ctx, folder) }
  }
  throw new HttpError(422, 'Say which file or folder')
}

/** GET /api/projects/files/shares?file=|folder= — who it is shared with. */
export async function listShares(req: AuthedRequest, res: Response): Promise<void> {
  const it = await shareable(req, req.query.file ? String(req.query.file) : null, req.query.folder ? String(req.query.folder) : null)
  // Who else has it is for the project's members, not for the people it was shared with.
  if (!it.a.ctx || !memberSees(it.a, it.loc)) throw new HttpError(404, 'Not found')
  const rows = await prisma.pmFileShare.findMany({
    where: it.file ? { fileId: it.file.id } : { folderId: it.folder!.id },
    include: { user: { select: { id: true, name: true, department: { select: { name: true } } } }, sharedBy: PERSON },
    orderBy: { createdAt: 'asc' },
  })
  const manage = !!it.a.ctx?.canManage
  res.json({
    canShare: mayShare(it.a, it.loc), canShareEdit: mayShare(it.a, it.loc) && it.mayEdit,
    shares: rows.map((s) => ({
      id: s.id, user: { id: s.user.id, name: s.user.name, department: s.user.department?.name ?? null }, canEdit: s.canEdit, sharedBy: s.sharedBy, sharedAt: s.createdAt.toISOString(),
      canChange: manage || s.sharedById === it.a.me.id,
    })),
  })
}

const shareSchema = z.object({ fileId: z.string().nullable().optional(), folderId: z.string().nullable().optional(), userIds: z.array(z.string()).min(1, 'Choose someone').max(100), canEdit: z.boolean().default(false) })

/** POST /api/projects/files/shares { fileId | folderId, userIds, canEdit } — each person gets a notification. */
export async function addShares(req: AuthedRequest, res: Response): Promise<void> {
  const body = parse(shareSchema, req.body)
  const it = await shareable(req, body.fileId, body.folderId)
  if (!mayShare(it.a, it.loc)) throw new HttpError(403, it.a.ctx && active(it.a) ? 'Viewers cannot share' : 'You cannot share this')
  if (body.canEdit && !it.mayEdit) throw new HttpError(403, 'Only the person who added this or a project admin can let others edit it')
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(body.userIds)] }, isActive: true, status: 'ACTIVE', NOT: { id: it.a.me.id } }, select: { id: true, name: true } })
  if (!people.length) throw new HttpError(422, 'Choose someone to share with')
  const where = (userId: string) => (it.file ? { fileId_userId: { fileId: it.file.id, userId } } : { folderId_userId: { folderId: it.folder!.id, userId } })
  const meName = (await prisma.user.findUnique({ where: { id: it.a.me.id }, select: { name: true } }))?.name ?? 'Someone'
  let added = 0
  for (const p of people) {
    const had = await prisma.pmFileShare.findUnique({ where: where(p.id) })
    const s = await prisma.pmFileShare.upsert({
      where: where(p.id),
      create: { projectId: it.a.project.id, fileId: it.file?.id ?? null, folderId: it.folder?.id ?? null, userId: p.id, sharedById: it.a.me.id, canEdit: body.canEdit },
      update: { canEdit: body.canEdit },
    })
    if (had) continue
    added++
    await prisma.notification.create({
      data: {
        userId: p.id, type: 'FILE_SHARED', actorId: it.a.me.id,
        title: `${meName} shared ${it.file ? 'a file' : 'a folder'} with you`,
        body: `“${it.name}” from project ${it.a.project.key} ${it.a.project.name}${body.canEdit ? ' (you can edit)' : ''}`,
        link: `/app/projects/shared?share=${s.id}`, entityType: 'PmFileShare', entityId: s.id,
      },
    }).catch(() => undefined)
  }
  await recordActivity(it.a.me.id, 'CREATE', 'PmFileShare', (it.file ?? it.folder)!.id, { after: { summary: `Shared "${it.name}" of ${it.a.project.key} Files with ${people.map((p) => p.name).join(', ')}${body.canEdit ? ' (can edit)' : ' (can view)'}` } })
  res.status(201).json({ added })
}

async function oneShare(req: AuthedRequest) {
  const me = viewer(req)
  const s = await prisma.pmFileShare.findUnique({ where: { id: req.params.id }, include: { user: PERSON, file: { select: { name: true } }, folder: { select: { name: true } } } })
  if (!s) throw new HttpError(404, 'Not shared any more')
  if (s.userId === me.id) return { s, a: null as Access | null, mine: true }
  const a = await memberAccess(req, s.projectId)
  const loc = s.fileId ? (await prisma.pmFile.findUnique({ where: { id: s.fileId }, select: { folderId: true } }))?.folderId ?? null : s.folderId
  if (!memberSees(a, loc)) throw new HttpError(404, 'Not shared any more')
  if (!(a.ctx.canManage || s.sharedById === me.id)) throw new HttpError(403, 'Only the person who shared it or a project admin can change this')
  return { s, a, mine: false }
}

/** PATCH /api/projects/files/shares/:id { canEdit } */
export async function updateShare(req: AuthedRequest, res: Response): Promise<void> {
  const { s, a, mine } = await oneShare(req)
  if (mine || !a) throw new HttpError(403, 'Ask the person who shared it')
  const { canEdit } = parse(z.object({ canEdit: z.boolean() }), req.body)
  if (canEdit) {
    const it = await shareable(req, s.fileId, s.folderId)
    if (!it.mayEdit) throw new HttpError(403, 'Only the person who added this or a project admin can let others edit it')
  }
  await prisma.pmFileShare.update({ where: { id: s.id }, data: { canEdit } })
  res.status(204).end()
}

/** DELETE /api/projects/files/shares/:id — by whoever shared it, a project admin, or the person it was shared with ("remove from my list"). */
export async function removeShare(req: AuthedRequest, res: Response): Promise<void> {
  const { s, mine } = await oneShare(req)
  await prisma.pmFileShare.delete({ where: { id: s.id } })
  const name = s.file?.name ?? s.folder?.name ?? ''
  await recordActivity(viewer(req).id, 'DELETE', 'PmFileShare', s.id, { before: { summary: mine ? `Removed "${name}" from what is shared with them` : `Stopped sharing "${name}" with ${s.user.name}` } })
  res.status(204).end()
}

// ---------- Trash ----------

/** The Trash items this member may see (the deleted things themselves, not what went with a folder). */
async function trashRoots(a: Access): Promise<Map<string, { folder?: PmFolder; file?: PmFile }>> {
  const pid = a.project.id
  const [folders, files] = await Promise.all([
    prisma.pmFolder.findMany({ where: { projectId: pid, deletedAt: { not: null } } }),
    prisma.pmFile.findMany({ where: { projectId: pid, deletedAt: { not: null } } }),
  ])
  const out = new Map<string, { folder?: PmFolder; file?: PmFile }>()
  for (const f of folders) if (f.trashRoot === f.id && !a.hidden.has(f.id)) out.set(f.id, { folder: f })
  for (const f of files) if (f.trashRoot === f.id && !(f.folderId && a.hidden.has(f.folderId))) out.set(f.id, { file: f })
  return out
}

export async function listTrash(req: AuthedRequest, res: Response): Promise<void> {
  const a = await memberAccess(req, req.params.key)
  const pid = a.project.id
  const roots = await trashRoots(a)
  const [folders, files] = await Promise.all([
    prisma.pmFolder.findMany({ where: { projectId: pid, deletedAt: { not: null } }, select: { id: true, trashRoot: true } }),
    prisma.pmFile.findMany({ where: { projectId: pid, deletedAt: { not: null } }, select: { id: true, trashRoot: true } }),
  ])
  const inside = new Map<string, number>()
  for (const x of [...folders, ...files]) if (x.trashRoot && x.trashRoot !== x.id) inside.set(x.trashRoot, (inside.get(x.trashRoot) ?? 0) + 1)
  const all = [...roots.values()].map((r) => (r.folder ?? r.file)!)
  const deleterIds = [...new Set(all.map((x) => x.deletedById).filter((x): x is string => !!x))]
  const deleters = new Map((await prisma.user.findMany({ where: { id: { in: deleterIds } }, select: { id: true, name: true } })).map((u) => [u.id, u]))
  const daysLeft = (d: Date) => Math.max(0, Math.ceil((d.getTime() + TRASH_DAYS * DAY - Date.now()) / DAY))
  const items = [...roots.values()].map((r) => {
    const x = (r.folder ?? r.file)!
    const kind = r.folder ? 'FOLDER' : r.file!.kind === 'LINK' ? 'LINK' : r.file!.kind === 'DOC' ? 'DOC' : 'FILE'
    return {
      id: x.id, kind, name: x.name, deletedAt: x.deletedAt!.toISOString(), deletedBy: x.deletedById ? deleters.get(x.deletedById) ?? null : null,
      daysLeft: daysLeft(x.deletedAt!), inside: inside.get(x.id) ?? 0,
      canRestore: mayRestore(a, x, r.file), canPurge: a.ctx.canManage,
    }
  }).sort((x, y) => y.deletedAt.localeCompare(x.deletedAt))
  res.json({ items, days: TRASH_DAYS, perms: { canManage: a.ctx.canManage } })
}

async function trashItem(req: AuthedRequest) {
  const id = req.params.id
  const folder = await prisma.pmFolder.findUnique({ where: { id } })
  const file = folder ? null : await prisma.pmFile.findUnique({ where: { id } })
  const x = folder ?? file
  if (!x || !x.deletedAt || x.trashRoot !== x.id) throw new HttpError(404, 'That is not in the Trash')
  const a = await memberAccess(req, x.projectId)
  if ((folder && a.hidden.has(folder.id)) || (file?.folderId && a.hidden.has(file.folderId))) throw new HttpError(404, 'That is not in the Trash')
  return { folder, file, x, a }
}

/** POST /api/projects/files/trash/:id/restore — back where it was (or to the top if that folder is gone). */
export async function restoreItem(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, file, x, a } = await trashItem(req)
  if (!mayRestore(a, x, file)) throw new HttpError(403, file?.kind === 'DOC' ? 'Only the person who deleted this page, the person who wrote it or a project admin can put it back' : 'Only the person who deleted this or a project admin can put it back')
  const back = { deletedAt: null, deletedById: null, trashRoot: null }
  const pid = a.project.id
  if (folder) {
    const parentOk = !folder.parentId || !!(await prisma.pmFolder.findFirst({ where: { id: folder.parentId, deletedAt: null }, select: { id: true } }))
    const parentId = parentOk ? folder.parentId : null
    let name = folder.name
    for (let i = 2; await folderNameTaken(pid, parentId, name, folder.id); i++) name = `${folder.name} (${i})`
    const inside = await prisma.pmFile.findMany({ where: { projectId: pid, trashRoot: folder.id }, select: { id: true, deletedAt: true } })
    await prisma.$transaction([
      prisma.pmFolder.updateMany({ where: { projectId: pid, trashRoot: folder.id }, data: back }),
      prisma.pmFile.updateMany({ where: { projectId: pid, trashRoot: folder.id }, data: back }),
      prisma.pmFolder.update({ where: { id: folder.id }, data: { parentId, name } }),
    ])
    // What the Trash took comes back; what a lock had taken before it comes back too, if that lock is open now.
    await afterwards('folder out of the Trash', async () => { await restorePageTasks(inside, a.me.id); await reopenPageTasks(inside.map((f) => f.id)) })
  } else if (file) {
    const folderOk = !file.folderId || !!(await prisma.pmFolder.findFirst({ where: { id: file.folderId, deletedAt: null }, select: { id: true } }))
    const folderId = folderOk ? file.folderId : null
    const name = await freeFileName(pid, folderId, file.name, file.id)
    await prisma.pmFile.update({ where: { id: file.id }, data: { ...back, folderId, name } })
    await afterwards('file out of the Trash', async () => {
      await restorePageTasks([{ id: file.id, deletedAt: file.deletedAt }], a.me.id)
      await reopenPageTasks([file.id])
      if (name !== file.name) await renamePageTasks(file.id, file.name, name)
    })
  }
  await recordActivity(a.me.id, 'UPDATE', folder ? 'PmFolder' : 'PmFile', x.id, { after: { summary: `Put "${x.name}" back from the Trash of ${a.project.key} Files` } })
  res.status(204).end()
}

/** DELETE /api/projects/files/trash/:id — gone for good (project admins). */
export async function purgeTrashItem(req: AuthedRequest, res: Response): Promise<void> {
  const { folder, x, a } = await trashItem(req)
  if (!a.ctx.canManage) throw new HttpError(403, 'Only a project admin can delete for good')
  await purgeItem(a.project.id, x.id)
  await recordActivity(a.me.id, 'DELETE', folder ? 'PmFolder' : 'PmFile', x.id, { before: { summary: `Deleted "${x.name}" of ${a.project.key} Files for good` } })
  res.status(204).end()
}

// Shared with the outside-links controller.
export { mayLink, shareOfFile }

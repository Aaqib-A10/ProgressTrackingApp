import { prisma } from '../prisma'
import { forEachCompany } from '../company'
import { captureError } from '../health/errors'
import { innermostLock, loadTree, type Tree } from './files'
import { RANK_STEP } from './rank'
import { logActivity } from './tasks'

/**
 * A page of a project's Content (or a file of its Files) that waits on one person is also a task for that
 * person: on the project's board and in their My Tasks, like any task they were given.
 *
 *   HOLDER  the page was handed to them      made when it is handed over, done by itself when the page goes live
 *   REVIEW  it was sent to them for approval made when it is sent, done by itself when it is approved or sent back
 *
 * The task remembers its page (PmTask.fileId, fileRole), so the same page never has two open tasks for the
 * same reason: handing it to someone else moves the task to them. A page that stops waiting on anyone (handed
 * to nobody, taken back from review, archived, moved to the Trash) takes its open task off the board.
 *
 * Nobody is told from here: the callers already tell the person about the page, and name the task there.
 * Never made for a page inside a locked folder: the board is open to the whole project, and the name of such
 * a page is not. A page that goes behind a lock takes all its tasks off the board (hidePageTasks); the ones
 * still to do come back when the lock is opened (reopenPageTasks).
 */
export type PageRole = 'HOLDER' | 'REVIEW'

/** `what`: the word for it in a sentence (document, link, file). `live`: it is live already. */
export interface PageRef { id: string; name: string; projectId: string; what: string; live?: boolean }
export interface PageTask { id: string; code: string; made: boolean }

const TITLE_MAX = 255
const MADE_BY_METRIQ = 'Metriq made this task.'
// Written with a task the page itself took off the board, so it can be told from one a person deleted.
const BY_PAGE = { by: 'page' }

export const pageTaskTitle = (role: PageRole, name: string): string => (role === 'REVIEW' ? `Approve: ${name}` : name).slice(0, TITLE_MAX)
const whatOf = (kind: string) => (kind === 'DOC' ? 'document' : kind === 'LINK' ? 'link' : 'file')

function describe(role: PageRole, page: PageRef, actorName: string, note?: string | null): string {
  const first = role === 'REVIEW' ? `${actorName} sent the ${page.what} "${page.name}" to you for approval.` : `${actorName} handed the ${page.what} "${page.name}" over to you.`
  const last = role === 'REVIEW'
    ? `${MADE_BY_METRIQ} It is done by itself when the ${page.what} is approved or changes are asked for.`
    : page.live
      ? `${MADE_BY_METRIQ} The ${page.what} is live already, so move the task to Done yourself when the work is finished.`
      : `${MADE_BY_METRIQ} It is done by itself when the ${page.what} goes live.`
  return [first, note?.trim() || null, last].filter(Boolean).join('\n\n')
}

/** Still the words Metriq wrote (nobody added their own): they may be written again for the next person. */
function stillOurs(description: string | null): boolean {
  if (!description) return true
  const parts = description.split('\n\n')
  const first = parts[0] ?? ''
  return (parts[parts.length - 1] ?? '').startsWith(MADE_BY_METRIQ) && (first.endsWith('over to you.') || first.endsWith('to you for approval.'))
}

/** True when it was the page that took this task off the board (handed to nobody, archived, Trash, a lock), not a person. */
async function pageTookOff(taskId: string): Promise<boolean> {
  const a = await prisma.pmActivity.findFirst({ where: { taskId, action: 'deleted' }, orderBy: { createdAt: 'desc' }, select: { meta: true } })
  return !!a && typeof a.meta === 'object' && a.meta !== null && (a.meta as { by?: unknown }).by === BY_PAGE.by
}

/** The tasks of these pages that are still to do (not taken off the board, not in a Done column). */
const open = (fileIds: string[], role: PageRole | null) => ({
  fileId: { in: fileIds },
  ...(role ? { fileRole: role } : { fileRole: { not: null } }),
  deletedAt: null,
  column: { category: { not: 'DONE' as const } },
})

/**
 * Make the page's task for this person, or move the open one to them. Returns the task, with `made` true when
 * it is new; null when the project's board has no column a new task can start in.
 */
export async function givePageTask(input: { page: PageRef; role: PageRole; toId: string; actorId: string; actorName: string; note?: string | null }): Promise<PageTask | null> {
  const { page, role, toId, actorId } = input
  return prisma.$transaction(async (tx) => {
    // One at a time for a page and a reason: two people handing the same page over at the same moment make one task.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pm-page-task:${page.id}:${role}`}))`
    const has = await tx.pmTask.findFirst({ where: open([page.id], role), orderBy: { createdAt: 'desc' }, select: { id: true, code: true, description: true, assignees: { select: { userId: true } } } })
    if (has) {
      const had = has.assignees.map((a) => a.userId)
      const gone = had.filter((id) => id !== toId)
      const isNew = !had.includes(toId)
      if (!isNew && !gone.length) return { id: has.id, code: has.code, made: false }
      if (gone.length) await tx.pmTaskAssignee.deleteMany({ where: { taskId: has.id, userId: { in: gone } } })
      if (isNew) await tx.pmTaskAssignee.create({ data: { taskId: has.id, userId: toId, assignedById: actorId } })
      await tx.pmTaskWatcher.createMany({ data: [{ taskId: has.id, userId: toId }], skipDuplicates: true })
      // It says who gave it to whom, with their note: said again for the person it goes to now.
      if (isNew && stillOurs(has.description)) await tx.pmTask.update({ where: { id: has.id }, data: { description: describe(role, page, input.actorName, input.note) } })
      if (gone.length) await logActivity(has.id, actorId, 'unassigned', { userIds: gone }, tx)
      if (isNew) await logActivity(has.id, actorId, 'assigned', { userIds: [toId] }, tx)
      return { id: has.id, code: has.code, made: false }
    }
    const column = (await tx.pmColumn.findFirst({ where: { projectId: page.projectId, isDefault: true } }))
      ?? (await tx.pmColumn.findFirst({ where: { projectId: page.projectId, category: 'TODO' }, orderBy: { position: 'asc' } }))
    if (!column || column.category === 'DONE') return null
    // The same counter the board uses, so the code is the next one of the project.
    const p = await tx.pmProject.update({ where: { id: page.projectId }, data: { taskCounter: { increment: 1 } }, select: { taskCounter: true, key: true } })
    const max = await tx.pmTask.aggregate({ where: { columnId: column.id, deletedAt: null }, _max: { position: true } })
    const t = await tx.pmTask.create({
      data: {
        projectId: page.projectId,
        code: `${p.key}-${p.taskCounter}`,
        title: pageTaskTitle(role, page.name),
        description: describe(role, page, input.actorName, input.note),
        columnId: column.id,
        position: (max._max.position ?? 0) + RANK_STEP,
        createdById: actorId,
        fileId: page.id,
        fileRole: role,
        assignees: { create: [{ userId: toId, assignedById: actorId }] },
        watchers: { create: [...new Set([actorId, toId])].map((userId) => ({ userId })) },
      },
      select: { id: true, code: true },
    })
    await logActivity(t.id, actorId, 'created', { column: column.name, page: page.name }, tx)
    await logActivity(t.id, actorId, 'assigned', { userIds: [toId] }, tx)
    return { id: t.id, code: t.code, made: true }
  })
}

/**
 * The page no longer waits on that person. DONE: their work on it is over (it went live, it was approved or
 * sent back), so the task moves to the project's Done column. OFF: there is nothing to do any more (handed to
 * nobody, taken back, archived, in the Trash), so the task leaves the board, as a deleted task does.
 * `role` null: every task of the page. Returns how many tasks were closed.
 */
export async function closePageTasks(fileIds: string[], role: PageRole | null, how: 'DONE' | 'OFF', actorId: string): Promise<number> {
  if (!fileIds.length) return 0
  const tasks = await prisma.pmTask.findMany({ where: open(fileIds, role), select: { id: true, projectId: true, column: { select: { name: true } } } })
  for (const t of tasks) {
    const done = how === 'DONE' ? await prisma.pmColumn.findFirst({ where: { projectId: t.projectId, category: 'DONE' }, orderBy: { position: 'asc' } }) : null
    if (done) {
      // The top of the Done column, as any task whose status changes.
      const min = await prisma.pmTask.aggregate({ where: { columnId: done.id, deletedAt: null }, _min: { position: true } })
      await prisma.$transaction(async (tx) => {
        await tx.pmTask.update({ where: { id: t.id }, data: { columnId: done.id, position: min._min.position == null ? RANK_STEP : min._min.position - RANK_STEP, completedAt: new Date(), isOverdue: false, overdueSince: null, lastOverdueNotifiedAt: null } })
        await logActivity(t.id, actorId, 'status_changed', { from: t.column.name, to: done.name }, tx)
        await logActivity(t.id, actorId, 'completed', {}, tx)
      })
    } else {
      // No Done column on this board, or nothing left to do: off the board.
      await prisma.$transaction(async (tx) => {
        await tx.pmTask.update({ where: { id: t.id }, data: { deletedAt: new Date(), isOverdue: false } })
        await tx.pmTask.updateMany({ where: { parentId: t.id }, data: { parentId: null } })
        await logActivity(t.id, actorId, 'deleted', BY_PAGE, tx)
      })
    }
  }
  return tasks.length
}

/**
 * These pages went behind a lock (their folder was locked, or they were moved into a locked one): every task
 * of theirs leaves the board, the finished ones too, because a task carries the page's name and the board, the
 * Completed list and a task's own window are open to the whole project.
 */
export async function hidePageTasks(fileIds: string[], actorId: string): Promise<void> {
  if (!fileIds.length) return
  const tasks = await prisma.pmTask.findMany({ where: { fileId: { in: fileIds }, fileRole: { not: null }, deletedAt: null }, select: { id: true } })
  for (const t of tasks) {
    await prisma.$transaction(async (tx) => {
      await tx.pmTask.update({ where: { id: t.id }, data: { deletedAt: new Date(), isOverdue: false } })
      await tx.pmTask.updateMany({ where: { parentId: t.id }, data: { parentId: null } })
      await logActivity(t.id, actorId, 'deleted', BY_PAGE, tx)
    })
  }
}

/**
 * Pages came back from the Trash: the tasks that left the board with them come back too. `deletedAt` is when
 * each page went to the Trash (read before it was put back); only a task taken off at that moment or after it
 * is one the Trash took, and a task that was already done then was never taken off. Not for a page whose
 * folder was locked in the meantime.
 */
export async function restorePageTasks(pages: { id: string; deletedAt: Date | null }[], actorId: string): Promise<void> {
  const rows = await prisma.pmFile.findMany({ where: { id: { in: pages.map((p) => p.id) } }, select: { id: true, projectId: true, folderId: true } })
  const trees = new Map<string, Tree>()
  for (const p of pages) {
    const row = rows.find((r) => r.id === p.id)
    if (!p.deletedAt || !row) continue
    if (!trees.has(row.projectId)) trees.set(row.projectId, await loadTree(row.projectId))
    if (innermostLock(trees.get(row.projectId)!, row.folderId)) continue
    const tasks = await prisma.pmTask.findMany({ where: { fileId: p.id, fileRole: { not: null }, deletedAt: { gte: p.deletedAt }, column: { category: { not: 'DONE' } } }, select: { id: true } })
    for (const t of tasks) {
      await prisma.pmTask.update({ where: { id: t.id }, data: { deletedAt: null } })
      await logActivity(t.id, actorId, 'restored', {})
    }
  }
}

/**
 * Pages that are in the project's view again (their folder was unlocked, they were moved out of a locked
 * folder, they came out of the archive), or that never had a task (handed over before tasks were made for
 * them, or while they were behind a lock): each gets the task it should have, for whoever it waits on now.
 *
 * The newest task of the page for that reason says how it stands:
 *
 *   still to do, on the board               nothing
 *   taken off the board by the page itself  it comes back, for the person the page waits on now
 *   finished, or deleted by a person        nothing: that work was done, or someone did not want the task
 *   there never was one                     it is made, in the name of whoever handed the page over
 *
 * Left out: what is in the Trash or behind a lock, what is archived, and someone who is no longer in the
 * project. A page that is live already gets back the task it had, and no new one. Nobody is told from here.
 * Returns how many tasks were made. `only` NEVER_HAD: nothing is brought back, a task is only made where there never was one.
 */
export async function reopenPageTasks(fileIds: string[], only?: 'NEVER_HAD'): Promise<number> {
  if (!fileIds.length) return 0
  const files = await prisma.pmFile.findMany({
    where: { id: { in: fileIds }, deletedAt: null },
    select: {
      id: true, name: true, kind: true, projectId: true, folderId: true, status: true, assigneeId: true, assignedById: true, reviewerId: true, statusById: true, uploadedById: true,
      project: { select: { members: { select: { userId: true, user: { select: { isActive: true } } } } } },
    },
    orderBy: { createdAt: 'asc' },
  })
  if (!files.length) return 0
  const people = [...new Set(files.flatMap((f) => [f.assignedById, f.statusById, f.uploadedById]).filter((x): x is string => !!x))]
  const names = new Map((await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]))
  const trees = new Map<string, Tree>()
  let made = 0
  for (const f of files) {
    if (!trees.has(f.projectId)) trees.set(f.projectId, await loadTree(f.projectId))
    if (innermostLock(trees.get(f.projectId)!, f.folderId)) continue
    const inProject = (id: string) => f.project.members.some((m) => m.userId === id && m.user.isActive)
    const page: PageRef = { id: f.id, name: f.name, projectId: f.projectId, what: whatOf(f.kind) }
    const wants: { role: PageRole; toId: string; byId: string | null }[] = []
    if (f.assigneeId && f.status !== 'ARCHIVED') wants.push({ role: 'HOLDER', toId: f.assigneeId, byId: f.assignedById })
    if (f.status === 'IN_REVIEW' && f.reviewerId) wants.push({ role: 'REVIEW', toId: f.reviewerId, byId: f.statusById })
    for (const w of wants) {
      if (!inProject(w.toId)) continue
      // Whoever handed it over, when they are still a person here; otherwise whoever added the page.
      const byId = w.byId && names.has(w.byId) ? w.byId : f.uploadedById
      try {
        if (await prisma.pmTask.count({ where: open([f.id], w.role) })) continue
        const last = await prisma.pmTask.findFirst({ where: { fileId: f.id, fileRole: w.role }, orderBy: { createdAt: 'desc' }, select: { id: true, deletedAt: true, column: { select: { category: true } } } })
        const off = last && only !== 'NEVER_HAD' && last.deletedAt && last.column.category !== 'DONE' && (await pageTookOff(last.id)) ? last : null
        if (last && !off) continue
        // Live already: the task it had comes back, a new one is not made.
        if (f.status === 'LIVE' && !off) continue
        if (off) {
          await prisma.pmTask.update({ where: { id: off.id }, data: { deletedAt: null } })
          await logActivity(off.id, byId, 'restored', {})
        }
        const t = await givePageTask({ page, role: w.role, toId: w.toId, actorId: byId, actorName: names.get(byId) ?? 'Someone' })
        if (t?.made) made++
      } catch (e) {
        // One page that cannot have its task does not stop the others.
        captureError({ source: 'JOB', message: `Page task for ${f.id}: ${(e as Error).message}`, stack: (e as Error).stack, route: 'job:pm-page-tasks-fill' })
      }
    }
  }
  return made
}

/**
 * Files that were handed to someone, or sent to someone for approval, before tasks were made for them: each
 * gets its task now, and nobody is told a second time. Run in every company when the server starts. A file
 * that ever had such a task is left alone (also when that task was finished or deleted since), so a second
 * run finds nothing to do. Archived projects are left out, and what reopenPageTasks leaves out.
 */
export async function fillPageTasks(): Promise<number> {
  const files = await prisma.pmFile.findMany({
    where: {
      deletedAt: null, project: { status: 'ACTIVE' },
      OR: [
        { assigneeId: { not: null }, status: { notIn: ['LIVE', 'ARCHIVED'] }, tasks: { none: { fileRole: 'HOLDER' } } },
        { assigneeId: { not: null }, status: null, tasks: { none: { fileRole: 'HOLDER' } } },
        { status: 'IN_REVIEW', reviewerId: { not: null }, tasks: { none: { fileRole: 'REVIEW' } } },
      ],
    },
    select: { id: true },
  })
  return reopenPageTasks(files.map((f) => f.id), 'NEVER_HAD')
}

/** fillPageTasks in every company (the server calls this once when it starts). */
export async function fillPageTasksEverywhere(): Promise<number> {
  let made = 0
  await forEachCompany(async () => { made += await fillPageTasks() })
  return made
}

/**
 * The page was renamed: its unfinished tasks that still carry the old name take the new one, also the ones that
 * are off the board for now (they may come back, and would carry the old name for good).
 */
export async function renamePageTasks(fileId: string, from: string, to: string): Promise<void> {
  for (const role of ['HOLDER', 'REVIEW'] as const) {
    await prisma.pmTask.updateMany({ where: { fileId, fileRole: role, title: pageTaskTitle(role, from), column: { category: { not: 'DONE' } } }, data: { title: pageTaskTitle(role, to) } })
  }
}

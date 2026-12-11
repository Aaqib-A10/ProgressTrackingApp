import type { Prisma } from '@prisma/client'
import { DateTime } from 'luxon'
import { prisma } from '../prisma'
import { companyTz } from '../time'
import { isOn } from '../flags'
import { HttpError } from './access'

/**
 * Projects that work like Jira (PmProject.agile, switch project-agile): a task has a type, story points,
 * a parent (an epic's stories, a story's subtasks) and a sprint. A project that has it off keeps the
 * board as it always was: the fields are refused there, so nothing half-set can be saved.
 */

export { TASK_TYPES, TYPE_WORD, type TaskType } from './agileWords'
/** Sizes teams use (Fibonacci), plus halves; anything from 0 to 100 is accepted. */
export const MAX_POINTS = 100
export const SPRINT_STATES = ['PLANNED', 'ACTIVE', 'DONE'] as const

export const OFF_MESSAGE = 'This project does not use task types, story points, subtasks or sprints. A project admin can turn them on in the project settings.'

export async function agileOn(project: { agile: boolean; companyId: string }): Promise<boolean> {
  return project.agile && (await isOn('project-agile', project.companyId))
}

export async function assertAgile(project: { agile: boolean; companyId: string }): Promise<void> {
  if (!(await agileOn(project))) throw new HttpError(422, OFF_MESSAGE)
}

/**
 * May `parentId` be the parent of this task? Same project, not itself or one of its own children, an epic
 * is never a child, and the tree stays two levels deep (epic, its stories and tasks, their subtasks).
 */
export async function checkParent(input: { projectId: string; taskId: string | null; type: string; parentId: string }): Promise<{ id: string; code: string; title: string }> {
  if (input.type === 'EPIC') throw new HttpError(422, 'An epic is the top level: it cannot be part of another task')
  if (input.taskId && input.parentId === input.taskId) throw new HttpError(422, 'A task cannot be part of itself')
  const parent = await prisma.pmTask.findFirst({
    where: { id: input.parentId, projectId: input.projectId, deletedAt: null },
    select: { id: true, code: true, title: true, parentId: true, parent: { select: { id: true, parentId: true } } },
  })
  if (!parent) throw new HttpError(422, 'The parent task was not found in this project')
  const parentDepth = parent.parentId ? (parent.parent?.parentId ? 2 : 1) : 0
  if (parentDepth >= 2) throw new HttpError(422, `${parent.code} is already a subtask: a subtask cannot have subtasks of its own`)
  if (input.taskId) {
    if (parent.parentId === input.taskId || parent.parent?.parentId === input.taskId) throw new HttpError(422, `${parent.code} is part of this task, so it cannot also be its parent`)
    // What hangs under this task moves down with it.
    const kids = await prisma.pmTask.findMany({ where: { parentId: input.taskId, deletedAt: null }, select: { id: true, _count: { select: { children: { where: { deletedAt: null } } } } } })
    const below = kids.length ? (kids.some((k) => k._count.children > 0) ? 2 : 1) : 0
    if (parentDepth + 1 + below > 2) throw new HttpError(422, 'That would make more than three levels (epic, task, subtask). Move its own subtasks out first.')
  }
  return { id: parent.id, code: parent.code, title: parent.title }
}

/**
 * One change at a time to a project's plan (starting, completing or deleting a sprint, planning tasks, giving a task a
 * parent): the second waits for the first inside its own transaction, then looks again at what is true now. Without it
 * two admins could start two sprints at the same moment, or two people could make two tasks each other's parent.
 */
export async function lockPlan(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pm-plan:${projectId}`}))`
}

/** Inside lockPlan, after the parent was checked: is the new parent (or what it hangs under) this task itself by now? */
export async function assertNoParentLoop(tx: Prisma.TransactionClient, taskId: string, parentId: string): Promise<void> {
  let at: string | null = parentId
  for (let i = 0; i < 6 && at; i++) {
    if (at === taskId) throw new HttpError(409, 'Someone changed these tasks at the same moment. Open the task again and retry.')
    at = (await tx.pmTask.findUnique({ where: { id: at }, select: { parentId: true } }))?.parentId ?? null
  }
}

/** A sprint of this project that work can still be planned into. */
export async function checkSprint(projectId: string, sprintId: string): Promise<{ id: string; name: string; state: string }> {
  const s = await prisma.pmSprint.findFirst({ where: { id: sprintId, projectId }, select: { id: true, name: true, state: true } })
  if (!s) throw new HttpError(422, 'The sprint was not found in this project')
  if (s.state === 'DONE') throw new HttpError(422, `${s.name} is completed: pick a sprint that is planned or running`)
  return s
}

export interface SprintCounts { tasks: number; done: number; points: number; pointsDone: number }

/** Tasks and points of each sprint (and of the backlog, under the key ""), counted from the tasks as they are now. */
export async function sprintCounts(projectId: string): Promise<Map<string, SprintCounts>> {
  const rows = await prisma.pmTask.findMany({ where: { projectId, deletedAt: null }, select: { sprintId: true, points: true, column: { select: { category: true } } } })
  const out = new Map<string, SprintCounts>()
  for (const r of rows) {
    const k = r.sprintId ?? ''
    // The backlog is what is still to do: finished work with no sprint is not waiting for one.
    if (!r.sprintId && r.column.category === 'DONE') continue
    const c = out.get(k) ?? { tasks: 0, done: 0, points: 0, pointsDone: 0 }
    c.tasks += 1
    c.points += r.points ?? 0
    if (r.column.category === 'DONE') { c.done += 1; c.pointsDone += r.points ?? 0 }
    out.set(k, c)
  }
  return out
}

/** The day a moment falls on, on the company's clock ("2026-12-14"): what a date field shows, whoever looks at it and from where. */
const dayOf = (d: Date | null): string | null => (d ? DateTime.fromJSDate(d, { zone: companyTz() }).toISODate() : null)

export function serializeSprint(s: { id: string; name: string; goal: string | null; startAt: Date | null; endAt: Date | null; state: string; startedAt: Date | null; completedAt: Date | null; summary: unknown }, counts?: SprintCounts) {
  return {
    id: s.id, name: s.name, goal: s.goal, state: s.state,
    startAt: s.startAt?.toISOString() ?? null, endAt: s.endAt?.toISOString() ?? null,
    startDay: dayOf(s.startAt), endDay: dayOf(s.endAt),
    startedAt: s.startedAt?.toISOString() ?? null, completedAt: s.completedAt?.toISOString() ?? null,
    summary: (s.summary ?? null) as { tasks: number; done: number; points: number; pointsDone: number; carried: number; carriedTo: string | null } | null,
    counts: counts ?? { tasks: 0, done: 0, points: 0, pointsDone: 0 },
  }
}

/** The sprints a board shows: the running one, the planned ones, and the last few completed. */
export async function boardSprints(projectId: string) {
  const [open, done, counts] = await Promise.all([
    prisma.pmSprint.findMany({ where: { projectId, state: { in: ['ACTIVE', 'PLANNED'] } }, orderBy: [{ createdAt: 'asc' }] }),
    prisma.pmSprint.findMany({ where: { projectId, state: 'DONE' }, orderBy: { completedAt: 'desc' }, take: 12 }),
    sprintCounts(projectId),
  ])
  const list = [...open.filter((s) => s.state === 'ACTIVE'), ...open.filter((s) => s.state === 'PLANNED'), ...done]
  return { sprints: list.map((s) => serializeSprint(s, counts.get(s.id))), backlog: counts.get('') ?? { tasks: 0, done: 0, points: 0, pointsDone: 0 } }
}

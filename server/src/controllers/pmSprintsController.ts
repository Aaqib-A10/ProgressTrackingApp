import type { Response } from 'express'
import { z } from 'zod'
import { DateTime } from 'luxon'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError, loadProjectCtx, type ProjectCtx } from '../lib/pm/access'
import { parse, viewer } from '../lib/pm/http'
import { assertAgile, boardSprints, checkSprint, lockPlan, serializeSprint, sprintCounts } from '../lib/pm/agile'
import { logActivity } from '../lib/pm/tasks'
import { recordActivity } from '../lib/audit'
import { companyTz } from '../lib/time'

/**
 * Sprints of a project that works like Jira (lib/pm/agile.ts): plan a few weeks of work out of the
 * backlog, start it, and complete it (what is not finished goes back to the backlog or on to the next).
 * Project admins make, start and complete sprints; anyone who may move cards plans tasks into them.
 */

const isoDate = z.string().datetime({ offset: true }).or(z.string().datetime()).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
const optDate = isoDate.nullable().optional()
/** A day ("2026-12-14") is that day on the company's clock: its start for a start date, its end for an end date. */
const toDate = (v: string | null | undefined, end = false): Date | null | undefined => {
  if (v == null) return v as null | undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { const d = DateTime.fromISO(v, { zone: companyTz() }); return (end ? d.endOf('day') : d.startOf('day')).toJSDate() }
  return new Date(v)
}

async function sprintCtx(req: AuthedRequest): Promise<{ sprint: NonNullable<Awaited<ReturnType<typeof prisma.pmSprint.findUnique>>>; ctx: ProjectCtx }> {
  const sprint = await prisma.pmSprint.findUnique({ where: { id: String(req.params.id) } })
  if (!sprint) throw new HttpError(404, 'Sprint not found')
  const ctx = await loadProjectCtx(sprint.projectId, viewer(req)) // 404s when the project is hidden from the caller
  await assertAgile(ctx.project)
  return { sprint, ctx }
}
const manage = (ctx: ProjectCtx) => { if (!ctx.canManage) throw new HttpError(403, 'Only project admins can make, start or complete a sprint') }
const one = async (id: string) => {
  const s = await prisma.pmSprint.findUniqueOrThrow({ where: { id } })
  return serializeSprint(s, (await sprintCounts(s.projectId)).get(s.id))
}

/** GET /api/projects/:key/sprints — the running sprint, the planned ones, the last completed, and the size of the backlog. */
export async function listSprints(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  await assertAgile(ctx.project)
  res.json({ ...(await boardSprints(ctx.project.id)), canManage: ctx.canManage, canPlan: ctx.canContribute })
}

const createSchema = z.object({ name: z.string().trim().min(1).max(80).optional(), goal: z.string().trim().max(1000).nullable().optional(), startAt: optDate, endAt: optDate })

/** POST /api/projects/:key/sprints */
export async function createSprint(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  await assertAgile(ctx.project)
  manage(ctx)
  if (ctx.project.status !== 'ACTIVE') throw new HttpError(422, 'This project is archived')
  const body = parse(createSchema, req.body)
  const startAt = toDate(body.startAt) ?? null, endAt = toDate(body.endAt, true) ?? null
  if (startAt && endAt && endAt < startAt) throw new HttpError(422, 'The end date is before the start date')
  if ((await prisma.pmSprint.count({ where: { projectId: ctx.project.id, state: { not: 'DONE' } } })) >= 20) throw new HttpError(422, 'There are already 20 sprints that are not completed. Complete or delete one first.')
  const taken = new Set((await prisma.pmSprint.findMany({ where: { projectId: ctx.project.id }, select: { name: true } })).map((s) => s.name.toLowerCase()))
  // The next free number: a deleted sprint leaves a gap, and counting alone would give a name that is in use.
  let n = taken.size + 1
  while (taken.has(`${ctx.project.key} Sprint ${n}`.toLowerCase())) n++
  const name = body.name ?? `${ctx.project.key} Sprint ${n}`
  if (taken.has(name.toLowerCase())) throw new HttpError(409, `There is already a sprint called "${name}"`)
  const s = await prisma.pmSprint.create({ data: { projectId: ctx.project.id, name, goal: body.goal || null, startAt, endAt, createdById: ctx.me.id } })
  await recordActivity(ctx.me.id, 'CREATE', 'PmSprint', s.id, { after: { summary: `Made the sprint "${name}" in ${ctx.project.key}` } })
  res.status(201).json({ sprint: await one(s.id) })
}

const updateSchema = z.object({ name: z.string().trim().min(1).max(80).optional(), goal: z.string().trim().max(1000).nullable().optional(), startAt: optDate, endAt: optDate })

/** PATCH /api/projects/sprints/:id — name, goal, dates. */
export async function updateSprint(req: AuthedRequest, res: Response): Promise<void> {
  const { sprint, ctx } = await sprintCtx(req)
  manage(ctx)
  const body = parse(updateSchema, req.body)
  const startAt = body.startAt !== undefined ? toDate(body.startAt) ?? null : sprint.startAt
  const endAt = body.endAt !== undefined ? toDate(body.endAt, true) ?? null : sprint.endAt
  if (startAt && endAt && endAt < startAt) throw new HttpError(422, 'The end date is before the start date')
  if (body.name && body.name.toLowerCase() !== sprint.name.toLowerCase() && (await prisma.pmSprint.findFirst({ where: { projectId: sprint.projectId, id: { not: sprint.id }, name: { equals: body.name, mode: 'insensitive' } } }))) throw new HttpError(409, `There is already a sprint called "${body.name}"`)
  await prisma.pmSprint.update({ where: { id: sprint.id }, data: { ...(body.name ? { name: body.name } : {}), ...(body.goal !== undefined ? { goal: body.goal || null } : {}), startAt, endAt } })
  res.json({ sprint: await one(sprint.id) })
}

const startSchema = z.object({ startAt: optDate, endAt: optDate })

/** POST /api/projects/sprints/:id/start — one sprint runs at a time in a project. */
export async function startSprint(req: AuthedRequest, res: Response): Promise<void> {
  const { sprint, ctx } = await sprintCtx(req)
  manage(ctx)
  const body = parse(startSchema, req.body ?? {})
  const now = new Date()
  const startAt = toDate(body.startAt) ?? sprint.startAt ?? now
  const endAt = toDate(body.endAt, true) ?? sprint.endAt ?? DateTime.fromJSDate(startAt, { zone: companyTz() }).plus({ days: 13 }).endOf('day').toJSDate()
  if (endAt < startAt) throw new HttpError(422, 'The end date is before the start date')
  await prisma.$transaction(async (tx) => {
    await lockPlan(tx, sprint.projectId)
    const state = (await tx.pmSprint.findUnique({ where: { id: sprint.id }, select: { state: true } }))?.state
    if (state !== 'PLANNED') throw new HttpError(409, state === 'ACTIVE' ? 'This sprint is already running' : state === 'DONE' ? 'This sprint is completed' : 'This sprint was deleted')
    const running = await tx.pmSprint.findFirst({ where: { projectId: sprint.projectId, state: 'ACTIVE' }, select: { name: true } })
    if (running) throw new HttpError(409, `${running.name} is still running. Complete it first.`)
    if ((await tx.pmTask.count({ where: { sprintId: sprint.id, deletedAt: null } })) === 0) throw new HttpError(422, 'Put at least one task in the sprint before starting it')
    await tx.pmSprint.update({ where: { id: sprint.id }, data: { state: 'ACTIVE', startedAt: now, startAt, endAt } })
  })
  await recordActivity(ctx.me.id, 'UPDATE', 'PmSprint', sprint.id, { after: { summary: `Started the sprint "${sprint.name}" in ${ctx.project.key}` } })
  res.json({ sprint: await one(sprint.id) })
}

const completeSchema = z.object({ moveTo: z.string().nullable().optional() })

/** POST /api/projects/sprints/:id/complete {moveTo?: sprintId | null} — what is not finished goes to that sprint, or back to the backlog. */
export async function completeSprint(req: AuthedRequest, res: Response): Promise<void> {
  const { sprint, ctx } = await sprintCtx(req)
  manage(ctx)
  const body = parse(completeSchema, req.body ?? {})
  if (body.moveTo === sprint.id) throw new HttpError(422, 'Pick another sprint, or the backlog')
  const next = body.moveTo ? await checkSprint(sprint.projectId, body.moveTo) : null
  // Counted and moved in one step, behind the lock: a task planned in or finished at this very moment is either counted
  // here or waits, never left open inside a completed sprint.
  const { summary, done, tasks, open } = await prisma.$transaction(async (tx) => {
    await lockPlan(tx, sprint.projectId)
    const state = (await tx.pmSprint.findUnique({ where: { id: sprint.id }, select: { state: true } }))?.state
    if (state !== 'ACTIVE') throw new HttpError(409, state === 'DONE' ? 'This sprint is already completed' : 'This sprint has not started')
    if (next && !(await tx.pmSprint.findFirst({ where: { id: next.id, state: { not: 'DONE' } }, select: { id: true } }))) throw new HttpError(422, `${next.name} is no longer there: pick another sprint, or the backlog`)
    const tasks = await tx.pmTask.findMany({ where: { sprintId: sprint.id, deletedAt: null }, select: { id: true, points: true, column: { select: { category: true } } } })
    const open = tasks.filter((t) => t.column.category !== 'DONE')
    const done = tasks.filter((t) => t.column.category === 'DONE')
    const sum = (list: typeof tasks) => list.reduce((s, t) => s + (t.points ?? 0), 0)
    const summary = { tasks: tasks.length, done: done.length, points: sum(tasks), pointsDone: sum(done), carried: open.length, carriedTo: next?.name ?? null }
    await tx.pmSprint.update({ where: { id: sprint.id }, data: { state: 'DONE', completedAt: new Date(), summary } })
    // Every unfinished task of the sprint, the ones in the bin too (so none comes back still tied to it).
    await tx.pmTask.updateMany({ where: { sprintId: sprint.id, column: { category: { not: 'DONE' } } }, data: { sprintId: next?.id ?? null } })
    for (const t of open) await logActivity(t.id, ctx.me.id, 'sprint_changed', { from: sprint.name, to: next?.name ?? null, carried: true }, tx)
    return { summary, done, tasks, open }
  })
  await recordActivity(ctx.me.id, 'UPDATE', 'PmSprint', sprint.id, { after: { summary: `Completed the sprint "${sprint.name}" in ${ctx.project.key}: ${done.length} of ${tasks.length} tasks finished${open.length ? `, ${open.length} moved to ${next?.name ?? 'the backlog'}` : ''}` } })
  res.json({ sprint: await one(sprint.id), summary })
}

/** DELETE /api/projects/sprints/:id — a sprint that has not started; its tasks go back to the backlog. */
export async function deleteSprint(req: AuthedRequest, res: Response): Promise<void> {
  const { sprint, ctx } = await sprintCtx(req)
  manage(ctx)
  await prisma.$transaction(async (tx) => {
    await lockPlan(tx, sprint.projectId)
    const state = (await tx.pmSprint.findUnique({ where: { id: sprint.id }, select: { state: true } }))?.state
    if (!state) return // someone deleted it a moment ago
    if (state !== 'PLANNED') throw new HttpError(409, state === 'ACTIVE' ? 'This sprint is running: complete it instead' : 'A completed sprint is kept as a record')
    await tx.pmSprint.delete({ where: { id: sprint.id } })
  })
  await recordActivity(ctx.me.id, 'DELETE', 'PmSprint', sprint.id, { before: { summary: `The sprint "${sprint.name}" in ${ctx.project.key}` } })
  res.status(204).end()
}

const planSchema = z.object({ codes: z.array(z.string().trim().min(1).max(40)).min(1).max(200), sprintId: z.string().nullable() })

/** POST /api/projects/:key/sprints/plan {codes, sprintId | null} — put several tasks into a sprint, or back into the backlog. */
export async function planTasks(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  await assertAgile(ctx.project)
  if (!ctx.canContribute) throw new HttpError(403, 'Viewers cannot plan sprints')
  const body = parse(planSchema, req.body)
  const sprint = body.sprintId ? await checkSprint(ctx.project.id, body.sprintId) : null
  const moving = await prisma.$transaction(async (tx) => {
    await lockPlan(tx, ctx.project.id)
    // Looked at again behind the lock: the sprint may have been completed or deleted a moment ago.
    if (sprint && !(await tx.pmSprint.findFirst({ where: { id: sprint.id, state: { not: 'DONE' } }, select: { id: true } }))) throw new HttpError(422, `${sprint.name} is completed or was deleted: pick a sprint that is planned or running`)
    const tasks = await tx.pmTask.findMany({ where: { projectId: ctx.project.id, deletedAt: null, code: { in: body.codes.map((c) => c.toUpperCase()) } }, select: { id: true, sprintId: true, sprint: { select: { name: true } } } })
    const moving = tasks.filter((t) => (t.sprintId ?? null) !== (sprint?.id ?? null))
    if (moving.length) await tx.pmTask.updateMany({ where: { id: { in: moving.map((t) => t.id) } }, data: { sprintId: sprint?.id ?? null } })
    for (const t of moving) await logActivity(t.id, ctx.me.id, 'sprint_changed', { from: t.sprint?.name ?? null, to: sprint?.name ?? null }, tx)
    return moving
  })
  res.json({ moved: moving.length, ...(await boardSprints(ctx.project.id)) })
}

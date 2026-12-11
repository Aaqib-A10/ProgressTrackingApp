import type { Response } from 'express'
import { DateTime } from 'luxon'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { viewer } from '../lib/pm/http'
import { memberTaskMetrics, taskMetrics } from '../lib/pm/metrics'
import { progress, progressTotals, type Progress } from '../lib/pm/progress'
import { companyTz } from '../lib/time'
import { sendCsv } from '../lib/csv'

/**
 * Projects dashboard (admins). Super Admins see every project; project admins see
 * the projects they administer. Members get their own numbers via /me/metrics.
 */

async function scopeProjects(me: { id: string; role: string }, only?: string): Promise<string[]> {
  let ids: string[]
  if (me.role === 'SUPER_ADMIN') ids = (await prisma.pmProject.findMany({ where: { status: 'ACTIVE' }, select: { id: true } })).map((p) => p.id)
  else ids = (await prisma.pmProjectMember.findMany({ where: { userId: me.id, role: 'ADMIN', project: { status: 'ACTIVE' } }, select: { projectId: true } })).map((p) => p.projectId)
  if (only) {
    const p = await prisma.pmProject.findFirst({ where: { OR: [{ key: only.toUpperCase() }, { id: only }] }, select: { id: true } })
    ids = p && ids.includes(p.id) ? [p.id] : []
  }
  return ids
}

function range(req: AuthedRequest): { from: Date; to: Date; fromStr: string; toStr: string } {
  const today = DateTime.now().setZone(companyTz())
  const fromStr = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : today.minus({ days: 29 }).toISODate()!
  const toStr = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : today.toISODate()!
  const from = DateTime.fromISO(fromStr, { zone: companyTz() }).startOf('day').toJSDate()
  const to = DateTime.fromISO(toStr, { zone: companyTz() }).endOf('day').toJSDate()
  if (from > to) throw new HttpError(422, 'Start date is after end date')
  return { from, to, fromStr, toStr }
}

async function overdueList(projectIds: string[]) {
  const now = new Date()
  const rows = await prisma.pmTask.findMany({
    where: { projectId: { in: projectIds }, deletedAt: null, dueAt: { lt: now }, column: { category: { not: 'DONE' } } },
    include: { project: { select: { key: true, name: true, color: true } }, column: { select: { name: true } }, assignees: { include: { user: { select: { id: true, name: true } } } } },
    orderBy: { dueAt: 'asc' },
    take: 300,
  })
  return rows.map((t) => ({
    code: t.code,
    title: t.title,
    project: t.project,
    status: t.column.name,
    priority: t.priority,
    assignees: t.assignees.map((a) => a.user),
    dueAt: t.dueAt!.toISOString(),
    daysOverdue: Math.floor((now.getTime() - t.dueAt!.getTime()) / 86400000),
  }))
}

/** GET /api/projects/reports/overview?from=&to=&project= */
export async function reportOverview(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const ids = await scopeProjects(me, typeof req.query.project === 'string' && req.query.project ? req.query.project : undefined)
  const anyAdmin = me.role === 'SUPER_ADMIN' || (await prisma.pmProjectMember.count({ where: { userId: me.id, role: 'ADMIN' } })) > 0
  if (!anyAdmin) throw new HttpError(403, 'The projects dashboard is for project admins')
  const { from, to, fromStr, toStr } = range(req)
  const [metrics, overdue, projects] = await Promise.all([
    taskMetrics(ids, from, to),
    overdueList(ids),
    prisma.pmProject.findMany({ where: { id: { in: await scopeProjects(me) } }, select: { key: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  res.json({ from: fromStr, to: toStr, projects, ...metrics, overdue })
}

/** GET /api/projects/reports/export.csv?type=members|overdue|projects */
export async function reportCsv(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const anyAdmin = me.role === 'SUPER_ADMIN' || (await prisma.pmProjectMember.count({ where: { userId: me.id, role: 'ADMIN' } })) > 0
  if (!anyAdmin) throw new HttpError(403, 'Forbidden')
  const ids = await scopeProjects(me, typeof req.query.project === 'string' && req.query.project ? req.query.project : undefined)
  const { from, to, fromStr, toStr } = range(req)
  const type = String(req.query.type || 'members')
  let rows: (string | number)[][]
  if (type === 'overdue') {
    const list = await overdueList(ids)
    rows = [['Task', 'Title', 'Project', 'Status', 'Priority', 'Assignees', 'Due', 'Days overdue'], ...list.map((r) => [r.code, r.title, r.project.name, r.status, r.priority, r.assignees.map((a) => a.name).join('; '), r.dueAt, r.daysOverdue])]
  } else if (type === 'projects') {
    const m = await taskMetrics(ids, from, to)
    rows = [['Project', 'Key', 'Open', 'In progress', 'Overdue', 'Done in range'], ...m.byProject.map((p) => [p.name, p.key, p.open, p.inProgress, p.overdue, p.done])]
  } else {
    const m = await taskMetrics(ids, from, to)
    rows = [['Member', 'Open', 'Overdue', 'Completed', 'On time %', 'Avg days late'], ...m.byMember.map((u) => [u.name, u.open, u.overdue, u.completed, u.onTimeRate ?? '', u.avgDaysLate ?? ''])]
  }
  sendCsv(res, `projects-${type}-${fromStr}-to-${toStr}.csv`, rows)
}

/** GET /api/projects/me/metrics?from=&to= — my own task KPIs (any user). */
export async function myMetrics(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const { from, to, fromStr, toStr } = range(req)
  res.json({ from: fromStr, to: toStr, metrics: await memberTaskMetrics(me.id, from, to) })
}

// ---------- Progress: what got done in a period ----------

/**
 * Whose progress the asker may see: a Super Admin every project, a project admin the projects they
 * run (everyone in them, or one person), and anyone else only their own work in their own projects.
 */
async function progressScope(req: AuthedRequest) {
  const me = viewer(req)
  const only = typeof req.query.project === 'string' && req.query.project ? req.query.project : undefined
  const admin = me.role === 'SUPER_ADMIN' || (await prisma.pmProjectMember.count({ where: { userId: me.id, role: 'ADMIN', project: { status: 'ACTIVE' } } })) > 0
  let all: string[]
  if (admin) all = await scopeProjects(me)
  else all = (await prisma.pmProjectMember.findMany({ where: { userId: me.id, project: { status: 'ACTIVE' } }, select: { projectId: true } })).map((p) => p.projectId)
  let ids = all
  if (only) {
    const p = await prisma.pmProject.findFirst({ where: { OR: [{ key: only.toUpperCase() }, { id: only }] }, select: { id: true } })
    ids = p && all.includes(p.id) ? [p.id] : []
    // Someone who runs other projects but is only a member of this one sees their own work in it.
    if (p && admin && !ids.length && (await prisma.pmProjectMember.count({ where: { userId: me.id, projectId: p.id, project: { status: 'ACTIVE' } } })) > 0) {
      return { me, admin: false, all: [p.id], ids: [p.id], person: me.id }
    }
  }
  const asked = typeof req.query.person === 'string' && /^[a-z0-9]{10,40}$/i.test(req.query.person) ? req.query.person : null
  return { me, admin, all, ids, person: admin ? asked : me.id }
}

/** The same number of days, just before. */
function before(fromStr: string, toStr: string): { from: Date; to: Date; fromStr: string; toStr: string } {
  const tz = companyTz()
  const a = DateTime.fromISO(fromStr, { zone: tz }), b = DateTime.fromISO(toStr, { zone: tz })
  const days = Math.round(b.diff(a, 'days').days) + 1
  const pf = a.minus({ days }), pt = a.minus({ days: 1 })
  return { from: pf.startOf('day').toJSDate(), to: pt.endOf('day').toJSDate(), fromStr: pf.toISODate()!, toStr: pt.toISODate()! }
}

/** GET /api/projects/reports/progress?from=&to=&project=&person= */
export async function reportProgress(req: AuthedRequest, res: Response): Promise<void> {
  const s = await progressScope(req)
  const { from, to, fromStr, toStr } = range(req)
  if (to.getTime() - from.getTime() > 800 * 86400000) throw new HttpError(422, 'Pick a period of two years or less')
  const prev = before(fromStr, toStr)
  const [now, was, projects, people] = await Promise.all([
    progress(s.ids, from, to, companyTz(), s.person),
    progressTotals(s.ids, prev.from, prev.to, s.person),
    prisma.pmProject.findMany({ where: { id: { in: s.all } }, select: { key: true, name: true }, orderBy: { name: 'asc' } }),
    s.admin
      ? prisma.user.findMany({ where: { pmMemberships: { some: { projectId: { in: s.all } } } }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
      : Promise.resolve([{ id: s.me.id, name: (await prisma.user.findUnique({ where: { id: s.me.id }, select: { name: true } }))?.name ?? '' }]),
  ])
  res.json({ from: fromStr, to: toStr, prevFrom: prev.fromStr, prevTo: prev.toStr, own: !s.admin, person: s.person, projects, people, prev: was, ...now })
}

const hoursOf = (minutes: number) => Math.round((minutes / 60) * 10) / 10

/** GET /api/projects/reports/progress.csv?type=people|projects|sections|published|approved|tasks (same filters). */
export async function reportProgressCsv(req: AuthedRequest, res: Response): Promise<void> {
  const s = await progressScope(req)
  const { from, to, fromStr, toStr } = range(req)
  if (to.getTime() - from.getTime() > 800 * 86400000) throw new HttpError(422, 'Pick a period of two years or less')
  const p: Progress = await progress(s.ids, from, to, companyTz(), s.person)
  const type = String(req.query.type || 'people')
  const day = (iso: string) => DateTime.fromISO(iso, { zone: companyTz() }).toFormat('yyyy-LL-dd HH:mm')
  let rows: (string | number)[][]
  if (type === 'tasks') rows = [['Task', 'Title', 'Project', 'Assignees', 'Finished', 'Due', 'On time'], ...p.tasks.map((t) => [t.code, t.title, t.project.name, t.assignees.map((a) => a.name).join('; '), day(t.completedAt), t.dueAt ? day(t.dueAt) : '', t.onTime == null ? '' : t.onTime ? 'yes' : 'no'])]
  else if (type === 'published' || type === 'approved') rows = [['Page', 'Project', 'Section', 'Written by', type === 'published' ? 'Put live by' : 'Approved by', 'When'], ...p[type].map((x) => [x.name, x.project.name, x.section ?? '', x.writer?.name ?? '', x.by.name, day(x.at)])]
  else if (type === 'sections') rows = [['Project', 'Section', 'Pages started', 'Approved', 'Published'], ...p.bySection.map((x) => [x.projectName, x.section, x.started, x.approved, x.live])]
  else if (type === 'projects') rows = [['Project', 'Key', 'Tasks finished', 'Hours logged', 'Pages started', 'Approved', 'Published'], ...p.byProject.map((x) => [x.name, x.key, x.tasksDone, hoursOf(x.minutes), x.docsStarted, x.docsApproved, x.docsLive])]
  else rows = [['Person', 'Tasks finished', 'On time %', 'Tasks made', 'Open now', 'Overdue now', 'Hours logged', 'Pages started', 'Sent for approval', 'Approved', 'Sent back', 'Published', 'Words written', 'Reviews done'],
    ...p.byPerson.map((x) => [x.name, x.tasksDone, x.onTimeRate ?? '', x.tasksCreated, x.open, x.overdue, hoursOf(x.minutes), x.docsStarted, x.docsSent, x.docsApproved, x.docsSentBack, x.docsLive, x.words, x.reviews])]
  sendCsv(res, `progress-${type}-${fromStr}-to-${toStr}.csv`, rows)
}

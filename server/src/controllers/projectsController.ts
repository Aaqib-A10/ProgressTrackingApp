import type { Response } from 'express'
import { z } from 'zod'
import type { PmColumnCategory } from '@prisma/client'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { addableRoles, HttpError, loadProjectCtx, PROJECT_CREATOR_ROLES, PROJECT_KEY_RE, projectAdminIds, projectMemberIds, visibleProjectIds } from '../lib/pm/access'
import { deleteProjectForGood, projectContents } from '../lib/pm/deleteProject'
import { parse, viewer } from '../lib/pm/http'
import { CARD_INCLUDE, createProjectWithDefaults, serializeCard, syncProjectChannel } from '../lib/pm/tasks'
import { DEFAULT_PREFS, pmNotify } from '../lib/pm/pmNotify'
import { isOn } from '../lib/flags'
import { recordActivity } from '../lib/audit'
import { agileOn, boardSprints } from '../lib/pm/agile'

/**
 * Projects: list/create/settings, members, board columns, labels and the board
 * payload. Every read is scoped to projects the caller can see (membership or
 * Super Admin) and every write re-checks the caller's role inside the project.
 */

const HEX = /^#[0-9A-Fa-f]{6}$/
const DONE_HIDE_DAYS = 14

const roleEnum = z.enum(['ADMIN', 'MEMBER', 'VIEWER'])

function serializeProject(p: { id: string; name: string; key: string; description: string | null; color: string; status: string; ownerId: string; taskCounter: number; overdueNotifyAdmins: boolean; overdueRepeatHours: number; reminderOffsetsMinutes: number[]; workFolder?: string | null; agile?: boolean; createdAt: Date }) {
  return {
    id: p.id,
    name: p.name,
    key: p.key,
    description: p.description,
    color: p.color,
    status: p.status,
    ownerId: p.ownerId,
    taskCounter: p.taskCounter,
    overdueNotifyAdmins: p.overdueNotifyAdmins,
    overdueRepeatHours: p.overdueRepeatHours,
    reminderOffsetsMinutes: p.reminderOffsetsMinutes,
    workFolder: p.workFolder ?? null,
    // Asked for by the project; whether it is in use also needs the company switch (see getBoard's `agile`).
    agile: !!p.agile,
    createdAt: p.createdAt.toISOString(),
  }
}

// ---------- Projects ----------

/** GET /api/projects?archived=1 — projects I can see, with counts for the cards. */
export async function listProjects(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const archived = req.query.archived === '1'
  const ids = await visibleProjectIds(me, true)
  const projects = await prisma.pmProject.findMany({
    where: { id: { in: ids }, status: archived ? 'ARCHIVED' : 'ACTIVE' },
    orderBy: { name: 'asc' },
    include: {
      members: { include: { user: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' } },
    },
  })
  const pids = projects.map((p) => p.id)
  const now = new Date()
  const openWhere = { projectId: { in: pids }, deletedAt: null, column: { category: { not: 'DONE' as PmColumnCategory } } }
  const soon = new Date(now.getTime() + 3 * 86400000)
  const [open, overdue, mine, total, dueSoon, latest] = await Promise.all([
    prisma.pmTask.groupBy({ by: ['projectId'], where: openWhere, _count: { _all: true } }),
    prisma.pmTask.groupBy({ by: ['projectId'], where: { ...openWhere, dueAt: { lt: now } }, _count: { _all: true } }),
    prisma.pmTask.groupBy({ by: ['projectId'], where: { ...openWhere, assignees: { some: { userId: me.id } } }, _count: { _all: true } }),
    prisma.pmTask.groupBy({ by: ['projectId'], where: { projectId: { in: pids }, deletedAt: null }, _count: { _all: true } }),
    prisma.pmTask.groupBy({ by: ['projectId'], where: { ...openWhere, dueAt: { gte: now, lt: soon } }, _count: { _all: true } }),
    prisma.pmTask.groupBy({ by: ['projectId'], where: { projectId: { in: pids }, deletedAt: null }, _max: { updatedAt: true } }),
  ])
  const count = (rows: { projectId: string; _count: { _all: number } }[], id: string) => rows.find((r) => r.projectId === id)?._count._all ?? 0
  res.json({
    canCreate: PROJECT_CREATOR_ROLES.includes(me.role),
    projects: projects.map((p) => ({
      ...serializeProject(p),
      myRole: p.members.find((m) => m.userId === me.id)?.role ?? null,
      memberCount: p.members.length,
      members: p.members.slice(0, 6).map((m) => m.user),
      openCount: count(open, p.id),
      overdueCount: count(overdue, p.id),
      myOpenCount: count(mine, p.id),
      // For the progress bar and the card: all tasks, finished ones, due in the next 3 days, last change.
      totalCount: count(total, p.id),
      doneCount: count(total, p.id) - count(open, p.id),
      dueSoonCount: count(dueSoon, p.id),
      lastActivityAt: latest.find((r) => r.projectId === p.id)?._max.updatedAt?.toISOString() ?? null,
    })),
  })
}

const createSchema = z.object({
  name: z.string().trim().min(2, 'Name is too short').max(60),
  key: z.string().trim().toUpperCase().regex(PROJECT_KEY_RE, 'Key must be 2 to 6 letters or digits, starting with a letter'),
  description: z.string().trim().max(2000).optional().nullable(),
  color: z.string().regex(HEX).optional(),
  members: z.array(z.object({ userId: z.string(), role: roleEnum })).max(200).optional(),
})

/** POST /api/projects — a Super Admin or Team Lead creates a project (default columns + # channel); the creator becomes its project admin. */
export async function createProject(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  if (!PROJECT_CREATOR_ROLES.includes(me.role)) throw new HttpError(403, 'Only Super Admins and Team Leads can create projects')
  const body = parse(createSchema, req.body)
  const clash = await prisma.pmProject.findFirst({ where: { OR: [{ key: body.key }, { name: { equals: body.name, mode: 'insensitive' } }] } })
  if (clash) throw new HttpError(409, clash.key === body.key ? `Key ${body.key} is already used` : 'A project with that name already exists')
  const memberIds = (body.members ?? []).map((m) => m.userId)
  if (memberIds.length) {
    const ok = await prisma.user.count({ where: { id: { in: memberIds }, isActive: true } })
    if (ok !== new Set(memberIds).size) throw new HttpError(422, 'Some selected users are not active')
  }
  const project = await createProjectWithDefaults({ ...body, ownerId: me.id })
  await pmNotify({
    userIds: memberIds,
    actorId: me.id,
    type: 'PROJECT_MEMBER_ADDED',
    title: `You were added to ${project.name}`,
    body: `Project ${project.key}`,
    link: `/app/projects/${project.key}`,
  })
  res.status(201).json({ project: serializeProject(project) })
}

/** GET /api/projects/:key — project details + my permissions. */
export async function getProject(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  res.json({ project: serializeProject(ctx.project), perms: perms(ctx) })
}

/** Who deletes a project for good: whoever made it, and Super Admins. */
// Whoever made it, while they are still a project admin of it (Settings, where the button is, opens for project admins only).
const mayDeleteProject = (ctx: Awaited<ReturnType<typeof loadProjectCtx>>): boolean => ctx.isSuperAdmin || (ctx.project.ownerId === ctx.me.id && ctx.pmRole === 'ADMIN')
const ONLY_ITS_MAKER = 'Only the person who made this project or a Super Admin can delete it'

function perms(ctx: Awaited<ReturnType<typeof loadProjectCtx>>) {
  return {
    projectRole: ctx.pmRole,
    isSuperAdmin: ctx.isSuperAdmin,
    canManage: ctx.canManage,
    canContribute: ctx.canContribute,
    canArchive: ctx.isSuperAdmin,
    canDelete: mayDeleteProject(ctx),
    // The roles this person may give when adding people; empty when they may not add anyone.
    addRoles: addableRoles(ctx),
  }
}

const updateSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  key: z.string().trim().toUpperCase().regex(PROJECT_KEY_RE, 'Key must be 2 to 6 letters or digits, starting with a letter').optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  color: z.string().regex(HEX).optional(),
  overdueNotifyAdmins: z.boolean().optional(),
  overdueRepeatHours: z.number().int().min(1).max(168).optional(),
  reminderOffsetsMinutes: z.array(z.number().int().min(5).max(10080)).max(4).optional(),
  workFolder: z.string().trim().max(500).nullable().optional().transform((v) => (v === '' ? null : v)),
  /** Task types, story points, subtasks and sprints (lib/pm/agile.ts). */
  agile: z.boolean().optional(),
})

/** PATCH /api/projects/:key — settings (project admins). Key is locked once tasks exist. */
export async function updateProject(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!ctx.canManage) throw new HttpError(403, 'Only project admins can change settings')
  const body = parse(updateSchema, req.body)
  if (body.key && body.key !== ctx.project.key) {
    if (ctx.project.taskCounter > 0) throw new HttpError(422, 'The key cannot change after tasks have been created')
    if (await prisma.pmProject.findFirst({ where: { key: body.key } })) throw new HttpError(409, `Key ${body.key} is already used`)
  }
  if (body.name && body.name !== ctx.project.name) {
    const clash = await prisma.pmProject.findFirst({ where: { name: { equals: body.name, mode: 'insensitive' }, id: { not: ctx.project.id } } })
    if (clash) throw new HttpError(409, 'A project with that name already exists')
  }
  if (body.agile !== undefined && body.agile !== ctx.project.agile) {
    if (!(await isOn('project-agile', ctx.project.companyId))) throw new HttpError(422, 'Task types, story points, subtasks and sprints are switched off for this company')
    // Turning it off hides the fields; nothing is deleted, so turning it on again brings everything back.
    if (!body.agile && (await prisma.pmSprint.count({ where: { projectId: ctx.project.id, state: 'ACTIVE' } }))) throw new HttpError(422, 'A sprint is running. Complete it first, then turn this off.')
  }
  const data = { ...body, ...(body.reminderOffsetsMinutes ? { reminderOffsetsMinutes: [...new Set(body.reminderOffsetsMinutes)].sort((a, b) => b - a) } : {}) }
  const project = await prisma.pmProject.update({ where: { id: ctx.project.id }, data })
  if (body.name) await syncProjectChannel(project.id)
  res.json({ project: serializeProject(project) })
}

/** POST /api/projects/:key/archive  { archived: boolean } — Super Admin only. */
export async function archiveProject(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!ctx.isSuperAdmin) throw new HttpError(403, 'Only a Super Admin can archive projects')
  const archived = req.body?.archived !== false
  const project = await prisma.pmProject.update({ where: { id: ctx.project.id }, data: { status: archived ? 'ARCHIVED' : 'ACTIVE' } })
  res.json({ project: serializeProject(project) })
}

/** GET /api/projects/:key/contents — how much the project holds, for the window that asks before it is deleted. */
export async function getProjectContents(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!mayDeleteProject(ctx)) throw new HttpError(403, ONLY_ITS_MAKER)
  res.json({ contents: await projectContents(ctx.project.id) })
}

/**
 * POST /api/projects/:key/delete { confirm } — the project and everything in it, for good (lib/pm/deleteProject.ts
 * has what goes). `confirm` is the project's name, typed by the person: the server checks it too, so a stray
 * call deletes nothing. The people who were in it are told, and it is one line in the Activity Log.
 */
export async function deleteProject(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!mayDeleteProject(ctx)) throw new HttpError(403, ONLY_ITS_MAKER)
  const { confirm } = parse(z.object({ confirm: z.string().max(200) }), req.body ?? {})
  const { project, me } = ctx
  if (confirm.trim().toLowerCase() !== project.name.trim().toLowerCase()) throw new HttpError(422, "Type the project's name to delete it")
  const [memberIds, had, actor] = await Promise.all([
    projectMemberIds(project.id),
    projectContents(project.id),
    prisma.user.findUnique({ where: { id: me.id }, select: { name: true } }),
  ])
  const { conversationIds, shareIds } = await deleteProjectForGood(project.id)
  // Notifications that led into the project, its chat or a file shared from it lead nowhere now (and its key is
  // free for a new project).
  // The company is named here too: a key is one per company, not one in all of Metriq.
  const at = `/app/projects/${encodeURIComponent(project.key)}`
  await prisma.notification.deleteMany({
    where: {
      companyId: project.companyId,
      OR: [
        { link: at }, { link: { startsWith: `${at}?` } }, { link: { startsWith: `${at}/` } },
        ...conversationIds.map((id) => ({ link: `/app/chat?c=${id}` })),
        ...(shareIds.length ? [{ entityType: 'PmFileShare', entityId: { in: shareIds } }] : []),
      ],
    },
  })
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  await recordActivity(me.id, 'DELETE', 'PmProject', project.id, {
    before: { summary: `Deleted the project ${project.key} ${project.name} for good, with its ${count(had.tasks, 'task', 'tasks')}, ${count(had.pages, 'page', 'pages')}, ${count(had.files, 'file', 'files')}${had.sheets ? `, ${count(had.sheets, 'sheet', 'sheets')}` : ''} and its chat` },
  })
  await pmNotify({
    userIds: [...memberIds], actorId: me.id, type: 'PROJECT_DELETED',
    title: `${actor?.name ?? 'Someone'} deleted the project ${project.name}`,
    body: 'Its tasks, pages, files, sheets and chat are gone with it.',
    link: '/app/projects',
  })
  res.status(204).end()
}

// ---------- Members ----------

/**
 * Who added each member, by name: userId of the member -> name of the person who added them. Nothing for someone
 * who put themselves in (whoever made the project). Since anyone in a project can add people, Settings shows it.
 */
async function addedByNames(members: { userId: string; addedById: string | null; user: { id: string; name: string } }[]): Promise<Map<string, string>> {
  const names = new Map(members.map((m) => [m.user.id, m.user.name]))
  const missing = [...new Set(members.map((m) => m.addedById).filter((id): id is string => !!id && !names.has(id)))]
  if (missing.length) for (const u of await prisma.user.findMany({ where: { id: { in: missing } }, select: { id: true, name: true } })) names.set(u.id, u.name)
  const out = new Map<string, string>()
  for (const m of members) if (m.addedById && m.addedById !== m.userId && names.has(m.addedById)) out.set(m.userId, names.get(m.addedById)!)
  return out
}

export async function listMembers(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  const members = await prisma.pmProjectMember.findMany({
    where: { projectId: ctx.project.id },
    include: { user: { select: { id: true, name: true, email: true, isActive: true } } },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
  })
  const by = await addedByNames(members)
  res.json({ members: members.map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email, isActive: m.user.isActive, role: m.role, addedBy: by.get(m.userId) ?? null })) })
}

const addMembersSchema = z.object({ userIds: z.array(z.string()).min(1).max(200), role: roleEnum.default('MEMBER') })

/** POST /api/projects/:key/members { userIds, role } — anyone in the project, with a role no higher than their own. */
export async function addMembers(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const ctx = await loadProjectCtx(req.params.key, me)
  const may = addableRoles(ctx)
  if (!may.length) throw new HttpError(403, 'This project is archived: only a project admin adds people to it')
  const body = parse(addMembersSchema, req.body)
  if (!may.includes(body.role)) throw new HttpError(403, body.role === 'ADMIN' ? 'Only a project admin can add someone as a project admin' : 'A viewer adds people as viewers only')
  const ids = [...new Set(body.userIds)]
  const users = await prisma.user.findMany({ where: { id: { in: ids }, isActive: true, status: 'ACTIVE' }, select: { id: true, name: true } })
  if (users.length !== ids.length) throw new HttpError(422, 'Some selected users are not active')
  const existing = await prisma.pmProjectMember.findMany({ where: { projectId: ctx.project.id, userId: { in: ids } }, select: { userId: true } })
  const already = new Set(existing.map((e) => e.userId))
  const fresh = ids.filter((id) => !already.has(id))
  if (!fresh.length) { res.status(201).json({ added: 0 }); return }
  await prisma.pmProjectMember.createMany({ data: fresh.map((userId) => ({ projectId: ctx.project.id, userId, role: body.role, addedById: me.id })), skipDuplicates: true })
  await syncProjectChannel(ctx.project.id)
  // Anyone in the project can add people, so it is written down, and the project admins are told when it was
  // not one of them: they are the ones who change a role or take someone out again.
  const who = fresh.map((id) => users.find((u) => u.id === id)?.name ?? 'someone')
  const whoText = who.length <= 3 ? who.join(', ') : `${who.slice(0, 3).join(', ')} and ${who.length - 3} more`
  const roleText = body.role === 'ADMIN' ? 'project admin' : body.role.toLowerCase()
  await recordActivity(me.id, 'CREATE', 'PmProjectMember', ctx.project.id, { after: { summary: `Added ${who.join(', ')} to project ${ctx.project.key} as ${roleText}` } })
  if (!ctx.canManage) {
    const adder = (await prisma.user.findUnique({ where: { id: me.id }, select: { name: true } }))?.name ?? 'Someone'
    await pmNotify({
      userIds: await projectAdminIds(ctx.project.id),
      actorId: me.id,
      type: 'PROJECT_MEMBER_ADDED',
      title: `${adder} added ${whoText} to ${ctx.project.name}`,
      body: `As ${roleText}. You can change the role or take them out in the project's Settings, Members.`,
      link: `/app/projects/${ctx.project.key}/settings?tab=members`,
    }).catch(() => undefined)
  }
  await pmNotify({
    userIds: fresh,
    actorId: me.id,
    type: 'PROJECT_MEMBER_ADDED',
    title: `You were added to ${ctx.project.name}`,
    body: `Project ${ctx.project.key}, role ${roleText}`,
    link: `/app/projects/${ctx.project.key}`,
  })
  res.status(201).json({ added: fresh.length })
}

/** PATCH /api/projects/:key/members/:userId { role } */
export async function updateMember(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!ctx.canManage) throw new HttpError(403, 'Only project admins can change roles')
  const { role } = parse(z.object({ role: roleEnum }), req.body)
  const m = await prisma.pmProjectMember.findUnique({ where: { projectId_userId: { projectId: ctx.project.id, userId: req.params.userId } } })
  if (!m) throw new HttpError(404, 'Member not found')
  if (m.role === 'ADMIN' && role !== 'ADMIN') await assertAnotherAdmin(ctx.project.id, m.userId)
  await prisma.pmProjectMember.update({ where: { id: m.id }, data: { role } })
  await syncProjectChannel(ctx.project.id)
  res.json({ ok: true })
}

async function assertAnotherAdmin(projectId: string, leavingUserId: string): Promise<void> {
  const others = await prisma.pmProjectMember.count({ where: { projectId, role: 'ADMIN', userId: { not: leavingUserId } } })
  if (others === 0) throw new HttpError(422, 'A project needs at least one admin')
}

/** DELETE /api/projects/:key/members/:userId — also drops them from tasks + the # channel. */
export async function removeMember(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!ctx.canManage) throw new HttpError(403, 'Only project admins can remove members')
  const userId = req.params.userId
  const m = await prisma.pmProjectMember.findUnique({ where: { projectId_userId: { projectId: ctx.project.id, userId } } })
  if (!m) throw new HttpError(404, 'Member not found')
  if (m.role === 'ADMIN') await assertAnotherAdmin(ctx.project.id, userId)
  await prisma.$transaction([
    prisma.pmProjectMember.delete({ where: { id: m.id } }),
    prisma.pmTaskAssignee.deleteMany({ where: { userId, task: { projectId: ctx.project.id } } }),
    prisma.pmTaskWatcher.deleteMany({ where: { userId, task: { projectId: ctx.project.id } } }),
  ])
  await syncProjectChannel(ctx.project.id)
  res.status(204).end()
}

/** GET /api/projects/users — active users to pick from when adding members (anyone who is in a project or may start one). */
export async function listPickableUsers(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  // Anyone who may create a project (Team Leads too) needs the list for their first project, and anyone who is
  // in a project needs it to add people to it.
  const mayPick = me.role === 'SUPER_ADMIN' || PROJECT_CREATOR_ROLES.includes(me.role) || (await prisma.pmProjectMember.count({ where: { userId: me.id } })) > 0
  if (!mayPick) throw new HttpError(403, 'Forbidden')
  const users = await prisma.user.findMany({
    where: { isActive: true, status: 'ACTIVE' },
    select: { id: true, name: true, email: true, role: true, department: { select: { name: true } } },
    orderBy: { name: 'asc' },
  })
  res.json({ users: users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, department: u.department?.name ?? null })) })
}

// ---------- Columns ----------

const columnSchema = z.object({
  name: z.string().trim().min(1).max(40),
  category: z.enum(['TODO', 'IN_PROGRESS', 'DONE']),
  color: z.string().regex(HEX).nullable().optional(),
  wipLimit: z.number().int().min(1).max(999).nullable().optional(),
  isDefault: z.boolean().optional(),
})

export async function createColumn(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!ctx.canManage) throw new HttpError(403, 'Only project admins can manage columns')
  const body = parse(columnSchema, req.body)
  const max = await prisma.pmColumn.aggregate({ where: { projectId: ctx.project.id }, _max: { position: true } })
  const col = await prisma.$transaction(async (tx) => {
    if (body.isDefault) await tx.pmColumn.updateMany({ where: { projectId: ctx.project.id }, data: { isDefault: false } })
    return tx.pmColumn.create({ data: { projectId: ctx.project.id, name: body.name, category: body.category, color: body.color ?? null, wipLimit: body.wipLimit ?? null, isDefault: !!body.isDefault, position: (max._max.position ?? -1) + 1 } })
  })
  res.status(201).json({ column: col })
}

async function loadColumnCtx(req: AuthedRequest) {
  const col = await prisma.pmColumn.findUnique({ where: { id: req.params.id } })
  if (!col) throw new HttpError(404, 'Column not found')
  const ctx = await loadProjectCtx(col.projectId, viewer(req))
  if (!ctx.canManage) throw new HttpError(403, 'Only project admins can manage columns')
  return { col, ctx }
}

/** Every project keeps at least one TODO and one DONE column. */
async function assertCategoryCoverage(projectId: string, without: string, newCategory?: PmColumnCategory): Promise<void> {
  const cols = await prisma.pmColumn.findMany({ where: { projectId }, select: { id: true, category: true } })
  const cats = cols.map((c) => (c.id === without ? newCategory : c.category)).filter(Boolean)
  if (!cats.includes('TODO')) throw new HttpError(422, 'A board needs at least one To Do type column')
  if (!cats.includes('DONE')) throw new HttpError(422, 'A board needs at least one Done type column')
}

export async function updateColumn(req: AuthedRequest, res: Response): Promise<void> {
  const { col, ctx } = await loadColumnCtx(req)
  const body = parse(columnSchema.partial(), req.body)
  if (body.category && body.category !== col.category) {
    await assertCategoryCoverage(ctx.project.id, col.id, body.category)
  }
  const updated = await prisma.$transaction(async (tx) => {
    if (body.isDefault) await tx.pmColumn.updateMany({ where: { projectId: ctx.project.id }, data: { isDefault: false } })
    const c = await tx.pmColumn.update({ where: { id: col.id }, data: body })
    if (body.category && body.category !== col.category) {
      // Category drives completion: keep completedAt consistent for tasks already in the column.
      if (body.category === 'DONE') await tx.pmTask.updateMany({ where: { columnId: col.id, completedAt: null }, data: { completedAt: new Date(), isOverdue: false, overdueSince: null } })
      else {
        await tx.pmTask.updateMany({ where: { columnId: col.id }, data: { completedAt: null } })
        // Its tasks are open work again: those of a completed sprint go back to the backlog.
        await tx.pmTask.updateMany({ where: { columnId: col.id, sprint: { state: 'DONE' } }, data: { sprintId: null } })
      }
    }
    return c
  })
  res.json({ column: updated })
}

/** DELETE /api/projects/columns/:id?moveTo=<columnId> — tasks must be moved somewhere first. */
export async function deleteColumn(req: AuthedRequest, res: Response): Promise<void> {
  const { col, ctx } = await loadColumnCtx(req)
  await assertCategoryCoverage(ctx.project.id, col.id, undefined)
  const taskCount = await prisma.pmTask.count({ where: { columnId: col.id } })
  const moveTo = (req.query.moveTo as string) || (req.body?.moveTo as string) || ''
  if (taskCount > 0) {
    const target = moveTo ? await prisma.pmColumn.findFirst({ where: { id: moveTo, projectId: ctx.project.id } }) : null
    if (!target || target.id === col.id) throw new HttpError(422, 'Pick another column to move this column\'s tasks into')
    // Finished tasks (including ones finished long ago, which the board does not show) must
    // not quietly become open again and start sending overdue alerts.
    if (col.category === 'DONE' && target.category !== 'DONE') throw new HttpError(422, 'This column holds finished tasks. Move them into another Done type column.')
    await prisma.pmTask.updateMany({
      where: { columnId: col.id },
      data: { columnId: target.id, ...(target.category === col.category ? {} : target.category === 'DONE' ? { completedAt: new Date(), isOverdue: false, overdueSince: null } : { completedAt: null }) },
    })
  }
  await prisma.$transaction(async (tx) => {
    await tx.pmColumn.delete({ where: { id: col.id } })
    if (col.isDefault) {
      const first = await tx.pmColumn.findFirst({ where: { projectId: ctx.project.id, category: 'TODO' }, orderBy: { position: 'asc' } })
      if (first) await tx.pmColumn.update({ where: { id: first.id }, data: { isDefault: true } })
    }
  })
  res.status(204).end()
}

/** PATCH /api/projects/:key/columns/reorder { orderedIds } */
export async function reorderColumns(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!ctx.canManage) throw new HttpError(403, 'Only project admins can reorder columns')
  const { orderedIds } = parse(z.object({ orderedIds: z.array(z.string()).min(1) }), req.body)
  const cols = await prisma.pmColumn.findMany({ where: { projectId: ctx.project.id }, select: { id: true } })
  const valid = new Set(cols.map((c) => c.id))
  if (orderedIds.length !== cols.length || !orderedIds.every((id) => valid.has(id))) throw new HttpError(422, 'Column list does not match the board')
  await prisma.$transaction(orderedIds.map((id, i) => prisma.pmColumn.update({ where: { id }, data: { position: i } })))
  res.json({ ok: true })
}

// ---------- Labels ----------

const labelSchema = z.object({ name: z.string().trim().min(1).max(30), color: z.string().regex(HEX).optional() })

export async function createLabel(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  if (!ctx.canContribute) throw new HttpError(403, 'Viewers cannot add labels')
  const body = parse(labelSchema, req.body)
  const dup = await prisma.pmLabel.findUnique({ where: { projectId_name: { projectId: ctx.project.id, name: body.name } } })
  if (dup) throw new HttpError(409, 'That label already exists')
  const label = await prisma.pmLabel.create({ data: { projectId: ctx.project.id, name: body.name, color: body.color ?? '#64748B' } })
  res.status(201).json({ label })
}

export async function updateLabel(req: AuthedRequest, res: Response): Promise<void> {
  const label = await prisma.pmLabel.findUnique({ where: { id: req.params.id } })
  if (!label) throw new HttpError(404, 'Label not found')
  const ctx = await loadProjectCtx(label.projectId, viewer(req))
  if (!ctx.canManage) throw new HttpError(403, 'Only project admins can edit labels')
  const body = parse(labelSchema.partial(), req.body)
  res.json({ label: await prisma.pmLabel.update({ where: { id: label.id }, data: body }) })
}

export async function deleteLabel(req: AuthedRequest, res: Response): Promise<void> {
  const label = await prisma.pmLabel.findUnique({ where: { id: req.params.id } })
  if (!label) throw new HttpError(404, 'Label not found')
  const ctx = await loadProjectCtx(label.projectId, viewer(req))
  if (!ctx.canManage) throw new HttpError(403, 'Only project admins can delete labels')
  await prisma.pmLabel.delete({ where: { id: label.id } })
  res.status(204).end()
}

// ---------- Board ----------

/**
 * GET /api/projects/:key/board?showOldDone=1 — columns, every live task as a card,
 * members and labels. Done tasks completed more than 14 days ago are left out by
 * default to keep big boards fast. Filtering happens client side (instant).
 */
export async function getBoard(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  const showOld = req.query.showOldDone === '1'
  const cutoff = new Date(Date.now() - DONE_HIDE_DAYS * 86400000)
  const agile = await agileOn(ctx.project)
  // Finished long ago: tucked away. In a project that plans in sprints, what belongs to a sprint that is still open stays
  // (a sprint can run longer than the cut-off, and its board and its numbers must show the same tasks).
  const old = { column: { category: 'DONE' as PmColumnCategory }, completedAt: { lt: cutoff }, ...(agile ? { OR: [{ sprintId: null }, { sprint: { state: 'DONE' } }] } : {}) }
  const hideOld = { NOT: old }
  const [columns, tasks, members, labels, hiddenDone, sprintData] = await Promise.all([
    prisma.pmColumn.findMany({ where: { projectId: ctx.project.id }, orderBy: { position: 'asc' } }),
    prisma.pmTask.findMany({
      where: { projectId: ctx.project.id, deletedAt: null, ...(showOld ? {} : hideOld) },
      include: CARD_INCLUDE,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.pmProjectMember.findMany({
      where: { projectId: ctx.project.id },
      include: { user: { select: { id: true, name: true, email: true, isActive: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.pmLabel.findMany({ where: { projectId: ctx.project.id }, orderBy: { name: 'asc' } }),
    showOld ? Promise.resolve(0) : prisma.pmTask.count({ where: { projectId: ctx.project.id, deletedAt: null, ...old } }),
    agile ? boardSprints(ctx.project.id) : Promise.resolve(null),
  ])
  const addedBy = await addedByNames(members)
  res.json({
    project: serializeProject(ctx.project),
    perms: perms(ctx),
    me: { id: ctx.me.id },
    columns: columns.map((c) => ({ id: c.id, name: c.name, category: c.category, position: c.position, color: c.color, wipLimit: c.wipLimit, isDefault: c.isDefault })),
    tasks: tasks.map(serializeCard),
    members: members.map((m) => ({ id: m.user.id, name: m.user.name, email: m.user.email, isActive: m.user.isActive, role: m.role, addedBy: addedBy.get(m.userId) ?? null })),
    labels: labels.map((l) => ({ id: l.id, name: l.name, color: l.color })),
    hiddenDoneCount: hiddenDone,
    // Types, points, subtasks and sprints are in use here (the project asked and the company switch is on).
    agile,
    sprints: sprintData?.sprints ?? [],
    backlog: sprintData?.backlog ?? null,
    serverTime: new Date().toISOString(),
  })
}

// ---------- Notification preferences ----------

const prefsSchema = z.object({
  emailAssigned: z.boolean(),
  emailMention: z.boolean(),
  emailComment: z.boolean(),
  emailDueSoon: z.boolean(),
}).partial()

export async function getPrefs(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const row = await prisma.pmNotifyPref.findUnique({ where: { userId: me.id } })
  res.json({ prefs: row ? { emailAssigned: row.emailAssigned, emailMention: row.emailMention, emailComment: row.emailComment, emailDueSoon: row.emailDueSoon } : DEFAULT_PREFS })
}

export async function putPrefs(req: AuthedRequest, res: Response): Promise<void> {
  const me = viewer(req)
  const body = parse(prefsSchema, req.body)
  const row = await prisma.pmNotifyPref.upsert({ where: { userId: me.id }, create: { userId: me.id, ...DEFAULT_PREFS, ...body }, update: body })
  res.json({ prefs: { emailAssigned: row.emailAssigned, emailMention: row.emailMention, emailComment: row.emailComment, emailDueSoon: row.emailDueSoon } })
}

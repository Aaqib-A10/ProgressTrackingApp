import type { Response } from 'express'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { DepartmentType, TagType, Role, LeaveType, UserStatus } from '@prisma/client'
import { recordActivity } from '../lib/audit'
import { prisma } from '../lib/prisma'
import { attendanceEditCheck } from '../lib/attendanceEditors'
import type { AuthedRequest } from '../middleware/auth'
import { hashPassword, signInviteToken } from '../lib/auth'
import { sendInviteEmail } from '../lib/mail'
import { dbDateFromString, dateStringFromDb, periodRange, type RangeKey } from '../lib/time'
import { getClientIp, ipAllowed, isIpv6, isValidCidr, networkOf, suggestRange } from '../lib/ip'
import { parseUserAgent } from '../lib/userAgent'
import { hasPower } from '../lib/permissions'
import { checkPeopleRoom } from '../lib/plans'

function loadUser(id: string) {
  return prisma.user.findUniqueOrThrow({ where: { id }, include: { department: true } })
}

/** A department by its id (a company's own) or by its kind (the built-in ones, as before). */
async function resolveDepartment(v: { department?: DepartmentType | null; departmentId?: string | null }) {
  if (v.departmentId) return prisma.department.findUnique({ where: { id: v.departmentId } })
  if (v.department) return prisma.department.findFirst({ where: { type: v.department } })
  return null
}

// =================== Users (Super Admin) ===================

export async function listUsers(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const users = await prisma.user.findMany({
    include: {
      department: { select: { type: true, name: true } },
      subDepartment: { select: { slug: true, name: true } },
      memberships: {
        include: { department: { select: { type: true, name: true } }, subDepartment: { select: { slug: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: { name: 'asc' },
  })
  res.json({
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      // Two-step sign-in is on for this person (the admin can turn it off if they lose their phone).
      twoStep: !!u.twoStepOn,
      role: u.role,
      department: u.department?.type ?? null,
      departmentName: u.department?.name ?? null,
      subDepartment: u.subDepartment?.slug ?? null,
      activeDepartmentId: u.departmentId ?? null,
      memberships: u.memberships.map((m) => ({
        departmentId: m.departmentId,
        department: m.department.type,
        departmentName: m.department.name,
        subDepartment: m.subDepartment?.slug ?? null,
        role: m.role,
      })),
      status: u.status,
      isActive: u.isActive,
      attendanceRemote: u.attendanceRemote,
    })),
  })
}

const createUserSchema = z.object({
  name: z.string().min(1),
  email: z.string().email().transform((v) => v.trim().toLowerCase()),
  role: z.nativeEnum(Role),
  department: z.nativeEnum(DepartmentType).nullable().optional(),
  /** A company's own department, by id (step 4: a company can have several General ones). */
  departmentId: z.string().max(40).nullable().optional(),
  subDepartmentSlug: z.string().nullable().optional(),
  password: z.string().min(8).optional(),
})

export async function createUser(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  // The plan's number of people (Phase 1, step 6).
  await checkPeopleRoom()
  const parsed = createUserSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' })
    return
  }
  const v = parsed.data
  if (await prisma.user.findUnique({ where: { email: v.email } })) {
    res.status(409).json({ error: 'Email already in use' })
    return
  }
  const dept = await resolveDepartment(v)
  // Reject a department that has no row (e.g. a new dept whose row wasn't seeded) —
  // otherwise the user would be saved with no department at all, silently.
  if ((v.department || v.departmentId) && !dept) {
    res.status(400).json({ error: `Unknown department ${v.department ?? v.departmentId}` })
    return
  }
  let subDepartmentId: string | undefined
  if (dept && dept.type === 'MARKETING' && v.subDepartmentSlug) {
    const sub = await prisma.subDepartment.findUnique({ where: { departmentId_slug: { departmentId: dept.id, slug: v.subDepartmentSlug } } })
    subDepartmentId = sub?.id
  }
  const tempPassword = v.password ?? randomBytes(6).toString('base64url')
  const user = await prisma.user.create({
    data: {
      name: v.name,
      email: v.email,
      role: v.role,
      passwordHash: await hashPassword(tempPassword),
      departmentId: dept?.id ?? null,
      subDepartmentId,
      // Seed the active department as the user's first membership.
      ...(dept ? { memberships: { create: { departmentId: dept.id, subDepartmentId, role: v.role } } } : {}),
    },
  })
  // Email the invitee a "set password & join" link (best-effort: the account exists either way, and the temp password is shown on screen).
  try { await sendInviteEmail({ to: user.email, name: user.name, token: signInviteToken(user.id), inviterName: me.name, tempPassword: v.password ? undefined : tempPassword }) } catch (e) { console.warn('[admin] invite email failed:', e instanceof Error ? e.message : e) }
  await recordActivity(me.id, 'CREATE', 'User', user.id, { after: { summary: `Added ${user.name} (${user.email}) as ${user.role}${dept ? ` in ${dept.name}` : ''}` } })
  res.status(201).json({
    user: { id: user.id, name: user.name, email: user.email, role: user.role, department: dept?.type ?? null, subDepartment: v.subDepartmentSlug ?? null, status: user.status, isActive: user.isActive },
    tempPassword: v.password ? undefined : tempPassword,
  })
}

const updateUserSchema = z.object({
  role: z.nativeEnum(Role).optional(),
  department: z.nativeEnum(DepartmentType).nullable().optional(),
  departmentId: z.string().max(40).nullable().optional(),
  subDepartmentSlug: z.string().nullable().optional(),
  status: z.nativeEnum(UserStatus).optional(),
  isActive: z.boolean().optional(),
  attendanceRemote: z.boolean().optional(),
})

export async function updateUser(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const parsed = updateUserSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input' })
    return
  }
  const v = parsed.data
  const data: Record<string, unknown> = {}
  if (v.role !== undefined) data.role = v.role
  if (v.isActive !== undefined) data.isActive = v.isActive
  if (v.attendanceRemote !== undefined) data.attendanceRemote = v.attendanceRemote
  if (v.status !== undefined) data.status = v.status
  // Disabling/suspending an account revokes its existing sessions immediately.
  if (v.isActive === false || (v.status !== undefined && v.status !== 'ACTIVE')) data.sessionsValidFrom = new Date()
  if (v.department !== undefined || v.departmentId !== undefined) {
    const dept = await resolveDepartment(v)
    if ((v.department || v.departmentId) && !dept) {
      res.status(400).json({ error: `Unknown department ${v.department ?? v.departmentId}` })
      return
    }
    data.departmentId = dept?.id ?? null
    data.subDepartmentId = null
    if (dept && dept.type === 'MARKETING' && v.subDepartmentSlug) {
      const sub = await prisma.subDepartment.findUnique({ where: { departmentId_slug: { departmentId: dept.id, slug: v.subDepartmentSlug } } })
      data.subDepartmentId = sub?.id ?? null
    }
  }
  const u = await prisma.user.update({
    where: { id: req.params.id },
    data,
    include: { department: { select: { type: true } }, subDepartment: { select: { slug: true } } },
  })
  // Keep the active membership in sync with a role/department/sub-dept change so
  // switching away and back doesn't revert it. Other memberships are untouched.
  if ((v.role !== undefined || v.department !== undefined || v.departmentId !== undefined) && u.departmentId) {
    await prisma.userDepartment.upsert({
      where: { userId_departmentId: { userId: u.id, departmentId: u.departmentId } },
      update: { role: u.role, subDepartmentId: u.subDepartmentId },
      create: { userId: u.id, departmentId: u.departmentId, subDepartmentId: u.subDepartmentId, role: u.role },
    })
  }
  // What was asked to change: role, status, on or off, department, working from home (this form carries no password).
  const changed = (Object.keys(v) as (keyof typeof v)[]).filter((k) => v[k] !== undefined).map((k) => `${String(k)} ${String(v[k])}`)
  await recordActivity(me.id, 'UPDATE', 'User', u.id, { after: { summary: `${u.name}: ${changed.join(', ') || 'details changed'}` } })
  res.json({ user: { id: u.id, name: u.name, email: u.email, role: u.role, department: u.department?.type ?? null, subDepartment: u.subDepartment?.slug ?? null, status: u.status, isActive: u.isActive, attendanceRemote: u.attendanceRemote } })
}

const membershipsSchema = z.object({
  memberships: z
    .array(
      z.object({
        department: z.nativeEnum(DepartmentType).optional(),
        departmentId: z.string().max(40).optional(),
        role: z.nativeEnum(Role),
        subDepartmentSlug: z.string().nullable().optional(),
      }),
    )
    .max(10),
})

/**
 * PUT /api/admin/users/:id/departments — Super Admin sets a user's full list of
 * department memberships (replace-all), each with its own role + optional
 * Marketing sub-department. Reconciles the user's active context: keeps their
 * current active department if it's still in the list, else falls to the first.
 */
export async function setUserDepartments(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const parsed = membershipsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' })
    return
  }
  const target = await prisma.user.findUnique({ where: { id: req.params.id } })
  if (!target) {
    res.status(404).json({ error: 'User not found' })
    return
  }

  // Resolve departments (+ Marketing sub-departments), de-duplicating by department.
  const rows: { departmentId: string; subDepartmentId: string | null; role: Role }[] = []
  const seen = new Set<string>()
  for (const m of parsed.data.memberships) {
    const dept = await resolveDepartment(m)
    if (!dept) {
      res.status(400).json({ error: `Unknown department ${m.department ?? m.departmentId}` })
      return
    }
    if (seen.has(dept.id)) continue
    seen.add(dept.id)
    let subDepartmentId: string | null = null
    if (dept.type === 'MARKETING' && m.subDepartmentSlug) {
      const sub = await prisma.subDepartment.findUnique({ where: { departmentId_slug: { departmentId: dept.id, slug: m.subDepartmentSlug } } })
      subDepartmentId = sub?.id ?? null
    }
    rows.push({ departmentId: dept.id, subDepartmentId, role: m.role })
  }

  // Replace-all, then reconcile the active mirror.
  const active = rows.find((r) => r.departmentId === target.departmentId) ?? rows[0] ?? null
  await prisma.$transaction([
    prisma.userDepartment.deleteMany({ where: { userId: target.id } }),
    ...rows.map((r) => prisma.userDepartment.create({ data: { userId: target.id, ...r } })),
    prisma.user.update({
      where: { id: target.id },
      data: active
        ? {
            departmentId: active.departmentId,
            subDepartmentId: active.subDepartmentId,
            // Never demote a Super Admin via a membership assignment.
            role: target.role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : active.role,
          }
        : { departmentId: null, subDepartmentId: null },
    }),
  ])

  const u = await prisma.user.findUniqueOrThrow({
    where: { id: target.id },
    include: {
      department: { select: { type: true } },
      subDepartment: { select: { slug: true } },
      memberships: {
        include: { department: { select: { type: true } }, subDepartment: { select: { slug: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })
  res.json({
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      department: u.department?.type ?? null,
      subDepartment: u.subDepartment?.slug ?? null,
      activeDepartmentId: u.departmentId ?? null,
      memberships: u.memberships.map((m) => ({
        departmentId: m.departmentId,
        department: m.department.type,
        subDepartment: m.subDepartment?.slug ?? null,
        role: m.role,
      })),
      status: u.status,
      isActive: u.isActive,
    },
  })
}

/** DELETE /api/admin/users/:id — Super Admin permanently deletes a user.
 *  Their daily entries/leave/attachments/task-comments cascade away; if the user
 *  authored records that block deletion (feedback / QA evaluations), we tell the
 *  admin to disable them instead. */
export async function deleteUser(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const id = req.params.id
  if (id === me.id) {
    res.status(400).json({ error: 'You cannot delete your own account.' })
    return
  }
  const target = await prisma.user.findUnique({ where: { id } })
  if (!target) {
    res.status(404).json({ error: 'User not found' })
    return
  }
  if (target.role === 'SUPER_ADMIN') {
    const admins = await prisma.user.count({ where: { role: 'SUPER_ADMIN' } })
    if (admins <= 1) {
      res.status(400).json({ error: 'Cannot delete the last Super Admin.' })
      return
    }
  }
  try {
    await prisma.user.delete({ where: { id } })
    await recordActivity(me.id, 'DELETE', 'User', id, { before: { summary: `Deleted ${target.name} (${target.email}), ${target.role}` } })
    res.status(204).end()
  } catch (e) {
    // Prisma P2003 = FK constraint (user is referenced by feedback / QA / comments).
    if ((e as { code?: string }).code === 'P2003') {
      res.status(409).json({ error: 'This user has linked records (feedback or QA evaluations) and can’t be deleted. Disable them instead.' })
      return
    }
    throw e
  }
}

const adminResetPwSchema = z.object({ password: z.string().min(8).max(72).optional() })

/** POST /api/admin/users/:id/reset-password — Super Admin resets a user's password.
 *  Sets a new temporary password (random, or a supplied one) and returns it to relay. */
export async function resetUserPassword(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  if (req.params.id === me.id) {
    res.status(400).json({ error: 'Change your own password from Settings to avoid locking yourself out.' })
    return
  }
  const target = await prisma.user.findUnique({ where: { id: req.params.id } })
  if (!target) {
    res.status(404).json({ error: 'User not found' })
    return
  }
  const parsed = adminResetPwSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' })
    return
  }
  const tempPassword = parsed.data.password ?? randomBytes(6).toString('base64url')
  // Show-once: the temp password is returned in this response only, never persisted.
  await prisma.user.update({ where: { id: target.id }, data: { passwordHash: await hashPassword(tempPassword), sessionsValidFrom: new Date() } })
  await recordActivity(me.id, 'PASSWORD_RESET', 'User', target.id, { after: { summary: `Reset the password of ${target.name}` } })
  res.json({ tempPassword })
}

// =================== Team Members (Team Lead) ===================

/**
 * Whose team "My Team" shows. A lead (or a Super Admin) with a department: that department, as
 * always. A Super Admin with no department (a new company's founder): the whole company, and they
 * pick the department when they invite someone.
 */
type Me = Awaited<ReturnType<typeof loadUser>>
type TeamScope = { whole: false; departmentId: string } | { whole: true }
function teamScope(me: Me, res: Response): TeamScope | null {
  if (me.role !== 'TEAM_LEAD' && me.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden' })
    return null
  }
  if (me.departmentId) return { whole: false, departmentId: me.departmentId }
  if (me.role === 'SUPER_ADMIN') return { whole: true }
  res.status(400).json({ error: 'You are not assigned to a department' })
  return null
}
const TEAM_ROLES: Role[] = ['MEMBER', 'SUB_DEPT_LEAD']
/** Who a lead may manage: their own department's members. The whole-company view also takes Team Leads. */
function inTeam(scope: TeamScope, me: Me, target: { id: string; role: Role; departmentId: string | null }): boolean {
  if (target.id === me.id) return false
  if (scope.whole) return [...TEAM_ROLES, 'TEAM_LEAD'].includes(target.role)
  return target.departmentId === scope.departmentId && TEAM_ROLES.includes(target.role)
}

/** GET /api/admin/team-members — roster of the Team Lead's own department (or the whole company, above). */
export async function listTeamMembers(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  const scope = teamScope(me, res)
  if (!scope) return
  const members = await prisma.user.findMany({
    where: scope.whole
      ? { role: { in: [...TEAM_ROLES, 'TEAM_LEAD'] }, isActive: true, id: { not: me.id } }
      : { departmentId: scope.departmentId, role: { in: TEAM_ROLES }, isActive: true },
    include: { subDepartment: { select: { slug: true } }, department: { select: { name: true } } },
    orderBy: { name: 'asc' },
  })
  const departments = scope.whole
    ? (await prisma.department.findMany({ orderBy: { createdAt: 'asc' }, select: { id: true, name: true, type: true } }))
    : undefined
  res.json({
    scope: scope.whole ? 'company' : 'department',
    departments,
    members: members.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      subDepartment: u.subDepartment?.slug ?? null,
      department: scope.whole ? u.department?.name ?? null : undefined,
      status: u.status,
      isActive: u.isActive,
    })),
  })
}

const inviteMemberSchema = z.object({
  name: z.string().min(1),
  email: z.string().email().transform((v) => v.trim().toLowerCase()),
  subDepartmentSlug: z.string().nullable().optional(),
  /** Only for the whole-company view: which department they join. */
  departmentId: z.string().nullable().optional(),
})

/** POST /api/admin/team-members — Team Lead invites an employee into their own department. */
export async function inviteTeamMember(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  const scope = teamScope(me, res)
  if (!scope) return
  const parsed = inviteMemberSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' })
    return
  }
  const v = parsed.data
  let department = me.department
  if (scope.whole) {
    const all = await prisma.department.findMany({ orderBy: { createdAt: 'asc' } })
    // No department yet (setup skipped): one called "Team" is made, to rename in Company Settings.
    if (all.length === 0 && !v.departmentId) all.push(await prisma.department.create({ data: { name: 'Team', type: 'GENERAL' } }))
    department = v.departmentId ? all.find((d) => d.id === v.departmentId) ?? null : all.length === 1 ? all[0] : null
    if (!department) {
      res.status(400).json({ error: 'Choose the department they join.' })
      return
    }
  }
  if (!department) {
    res.status(400).json({ error: 'You are not assigned to a department' })
    return
  }
  const departmentId = department.id
  await checkPeopleRoom()
  const existing = await prisma.user.findUnique({ where: { email: v.email } })
  // Only a genuinely active account blocks re-use; a previously removed
  // (soft-deleted) account is reactivated below so the TL can re-add them.
  if (existing && existing.isActive) {
    res.status(409).json({ error: 'Email already in use' })
    return
  }

  // Marketing members can belong to a sub-department (SEO / Social / Content).
  let subDepartmentId: string | null = null
  if (department.type === 'MARKETING' && v.subDepartmentSlug) {
    const sub = await prisma.subDepartment.findUnique({
      where: { departmentId_slug: { departmentId, slug: v.subDepartmentSlug } },
    })
    subDepartmentId = sub?.id ?? null
  }

  const tempPassword = randomBytes(6).toString('base64url')
  const passwordHash = await hashPassword(tempPassword)
  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: { name: v.name, role: 'MEMBER', status: 'ACTIVE', isActive: true, passwordHash, departmentId, subDepartmentId },
        include: { subDepartment: { select: { slug: true } } },
      })
    : await prisma.user.create({
        data: { name: v.name, email: v.email, role: 'MEMBER', status: 'ACTIVE', passwordHash, departmentId, subDepartmentId },
        include: { subDepartment: { select: { slug: true } } },
      })
  // Record (or refresh) their membership of the lead's department.
  await prisma.userDepartment.upsert({
    where: { userId_departmentId: { userId: user.id, departmentId } },
    update: { role: 'MEMBER', subDepartmentId },
    create: { userId: user.id, departmentId, subDepartmentId, role: 'MEMBER' },
  })
  await prisma.teamMemberEvent.create({
    data: {
      departmentId,
      actorId: me.id,
      actorName: me.name,
      memberId: user.id,
      memberName: user.name,
      memberEmail: user.email,
      type: existing ? 'REACTIVATED' : 'INVITED',
    },
  })
  // Email the member a "set password & join" link (best-effort).
  await sendInviteEmail({ to: user.email, name: user.name, token: signInviteToken(user.id), inviterName: me.name, tempPassword })
  await recordActivity(me.id, 'CREATE', 'User', user.id, { after: { summary: `Invited ${user.name} (${user.email}) to the team` } })
  res.status(201).json({
    member: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      subDepartment: user.subDepartment?.slug ?? null,
      department: scope.whole ? department.name : undefined,
      status: user.status,
      isActive: user.isActive,
    },
    tempPassword,
  })
}

const resetPwSchema = z.object({ password: z.string().min(8, 'Password must be at least 8 characters').optional() })

/** POST /api/admin/team-members/:id/reset-password — TL sets/regenerates a member's password. */
export async function resetTeamMemberPassword(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  const scope = teamScope(me, res)
  if (!scope) return
  const parsed = resetPwSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' })
    return
  }
  const target = await prisma.user.findUnique({ where: { id: req.params.id } })
  if (!target) {
    res.status(404).json({ error: 'Member not found' })
    return
  }
  // A Team Lead may only reset members of their own department (not leads/self).
  if (!inTeam(scope, me, target)) {
    res.status(403).json({ error: 'You can only manage members of your own team' })
    return
  }

  const tempPassword = parsed.data.password ?? randomBytes(6).toString('base64url')
  await prisma.user.update({
    where: { id: target.id },
    data: { passwordHash: await hashPassword(tempPassword), sessionsValidFrom: new Date() },
  })
  await recordActivity(me.id, 'PASSWORD_RESET', 'User', target.id, { after: { summary: `Reset the password of ${target.name}` } })
  res.json({ tempPassword })
}

/**
 * DELETE /api/admin/team-members/:id — Team Lead removes a member.
 * Soft-delete: the account is disabled (login blocked), not destroyed, and the
 * removal is recorded in Team History.
 */
export async function removeTeamMember(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  const scope = teamScope(me, res)
  if (!scope) return
  const target = await prisma.user.findUnique({ where: { id: req.params.id } })
  if (!target) {
    res.status(404).json({ error: 'Member not found' })
    return
  }
  // A Team Lead may only remove members of their own department, and never
  // another lead or themselves.
  if (!inTeam(scope, me, target)) {
    res.status(403).json({ error: 'You can only remove members of your own team' })
    return
  }

  await prisma.user.update({ where: { id: target.id }, data: { isActive: false } })
  await recordActivity(me.id, 'UPDATE', 'User', target.id, { after: { summary: `Removed ${target.name} from the team (account switched off)` } })
  const departmentId = scope.whole ? target.departmentId : scope.departmentId
  if (departmentId) {
    await prisma.teamMemberEvent.create({
      data: {
        departmentId,
        actorId: me.id,
        actorName: me.name,
        memberId: target.id,
        memberName: target.name,
        memberEmail: target.email,
        type: 'REMOVED',
      },
    })
  }
  res.status(204).end()
}

/** GET /api/admin/team-history — full roster-change log for the lead's department (or the whole company). */
export async function listTeamHistory(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  const scope = teamScope(me, res)
  if (!scope) return
  const events = await prisma.teamMemberEvent.findMany({
    where: scope.whole ? {} : { departmentId: scope.departmentId },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })
  res.json({
    events: events.map((e) => ({
      id: e.id,
      memberName: e.memberName,
      memberEmail: e.memberEmail,
      actorName: e.actorName,
      type: e.type,
      createdAt: e.createdAt.toISOString(),
    })),
  })
}

// =================== Targets (TL / Admin) ===================

async function scopedDepartmentId(me: Awaited<ReturnType<typeof loadUser>>, requested?: DepartmentType | null): Promise<string | null | undefined> {
  if (me.role === 'SUPER_ADMIN') {
    if (!requested) return undefined // all
    const d = await prisma.department.findFirst({ where: { type: requested } })
    return d?.id ?? null
  }
  return me.departmentId // TL scoped to own department
}

export async function listTargets(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const deptId = await scopedDepartmentId(me, req.query.department as DepartmentType)
  const targets = await prisma.target.findMany({
    where: { scope: { in: ['DEPARTMENT', 'BRAND'] }, ...(deptId === undefined ? {} : { departmentId: deptId }) },
    include: { department: { select: { type: true } }, brand: { select: { id: true, name: true } } },
    orderBy: [{ departmentId: 'asc' }, { metricKey: 'asc' }],
  })
  res.json({
    targets: targets.map((t) => ({
      id: t.id,
      department: t.department?.type ?? null,
      brand: t.brand ? { id: t.brand.id, name: t.brand.name } : null,
      metricKey: t.metricKey,
      period: t.period,
      value: t.value,
      minValue: t.minValue,
      maxValue: t.maxValue,
    })),
  })
}

const targetSchema = z
  .object({
    department: z.nativeEnum(DepartmentType),
    metricKey: z.string().min(1),
    period: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']),
    minValue: z.number().min(0),
    maxValue: z.number().min(0),
    brandId: z.string().optional(),
  })
  .refine((d) => d.maxValue >= d.minValue, { message: 'Max value must be greater than or equal to min value' })

export async function upsertTarget(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const parsed = targetSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' })
    return
  }
  const dept = await prisma.department.findFirst({ where: { type: parsed.data.department } })
  if (!dept) {
    res.status(400).json({ error: 'Unknown department' })
    return
  }
  if (me.role === 'TEAM_LEAD' && me.departmentId !== dept.id) {
    res.status(403).json({ error: 'Can only set targets for your department' })
    return
  }
  // Brand-scoped target (Marketing): validate the brand belongs to this department.
  let brandId: string | null = null
  if (parsed.data.brandId) {
    const brand = await prisma.brand.findUnique({ where: { id: parsed.data.brandId } })
    if (!brand || brand.departmentId !== dept.id) {
      res.status(400).json({ error: 'Unknown brand for this department' })
      return
    }
    brandId = brand.id
  }
  const scope = brandId ? 'BRAND' : 'DEPARTMENT'
  const { minValue, maxValue } = parsed.data
  const fields = { minValue, maxValue, value: maxValue, setById: me.id } // value mirrors the goal (max) for existing references
  const existing = await prisma.target.findFirst({
    where: { scope, departmentId: dept.id, brandId, metricKey: parsed.data.metricKey, period: parsed.data.period },
  })
  const target = existing
    ? await prisma.target.update({ where: { id: existing.id }, data: fields })
    : await prisma.target.create({ data: { scope, departmentId: dept.id, brandId, metricKey: parsed.data.metricKey, period: parsed.data.period, ...fields } })
  res.json({
    target: { id: target.id, department: parsed.data.department, brandId, metricKey: target.metricKey, period: target.period, value: target.value, minValue: target.minValue, maxValue: target.maxValue },
  })
}

/** DELETE /api/admin/targets/:id — remove a target (TL: own department only). */
export async function deleteTarget(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const target = await prisma.target.findUnique({ where: { id: req.params.id } })
  if (!target) {
    res.status(404).json({ error: 'Target not found' })
    return
  }
  if (me.role === 'TEAM_LEAD' && (!me.departmentId || target.departmentId !== me.departmentId)) {
    res.status(403).json({ error: 'Can only delete targets for your department' })
    return
  }
  await prisma.target.delete({ where: { id: target.id } })
  res.status(204).end()
}

// =================== Tags (TL / Admin) ===================

export async function listTags(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const deptId = await scopedDepartmentId(me, req.query.department as DepartmentType)
  const tags = await prisma.tag.findMany({
    where: deptId === undefined ? {} : { departmentId: deptId },
    include: { department: { select: { type: true } } },
    orderBy: [{ type: 'asc' }, { name: 'asc' }],
  })
  res.json({ tags: tags.map((t) => ({ id: t.id, name: t.name, type: t.type, department: t.department?.type ?? null, isActive: t.isActive })) })
}

const tagSchema = z.object({ name: z.string().min(1), type: z.nativeEnum(TagType), department: z.nativeEnum(DepartmentType) })

export async function createTag(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const parsed = tagSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input' })
    return
  }
  const dept = await prisma.department.findFirst({ where: { type: parsed.data.department } })
  if (!dept) {
    res.status(400).json({ error: 'Unknown department' })
    return
  }
  if (me.role === 'TEAM_LEAD' && me.departmentId !== dept.id) {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const tag = await prisma.tag.upsert({
    where: { departmentId_type_name: { departmentId: dept.id, type: parsed.data.type, name: parsed.data.name } },
    update: { isActive: true },
    create: { departmentId: dept.id, type: parsed.data.type, name: parsed.data.name },
  })
  res.status(201).json({ tag: { id: tag.id, name: tag.name, type: tag.type, department: parsed.data.department, isActive: tag.isActive } })
}

export async function updateTag(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const schema = z.object({ name: z.string().min(1).optional(), isActive: z.boolean().optional() })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input' })
    return
  }
  // Scope to the caller's department: a Team Lead may only edit their own
  // department's tags (Super Admin may edit any). Mirrors createTag's guard.
  const existing = await prisma.tag.findUnique({ where: { id: req.params.id } })
  if (!existing) {
    res.status(404).json({ error: 'Tag not found' })
    return
  }
  if (me.role === 'TEAM_LEAD' && (!me.departmentId || existing.departmentId !== me.departmentId)) {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const tag = await prisma.tag.update({ where: { id: req.params.id }, data: parsed.data, include: { department: { select: { type: true } } } })
  res.json({ tag: { id: tag.id, name: tag.name, type: tag.type, department: tag.department?.type ?? null, isActive: tag.isActive } })
}

// =================== Holidays & Leave (TL / Admin) ===================

export async function listHolidays(_req: AuthedRequest, res: Response): Promise<void> {
  const holidays = await prisma.holiday.findMany({ orderBy: { date: 'asc' } })
  res.json({ holidays: holidays.map((h) => ({ id: h.id, date: dateStringFromDb(h.date), name: h.name })) })
}

export async function createHoliday(req: AuthedRequest, res: Response): Promise<void> {
  // Holidays are company wide (every department's attendance and averages): the Super Admin
  // sets them, or someone given the Holidays power (Company settings, step 4).
  if (!(await hasPower(req.user!.id, 'holidays.manage'))) {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const parsed = z.object({ date: z.string(), name: z.string().min(1) }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input' })
    return
  }
  const holiday = await prisma.holiday.upsert({
    where: { companyId_date: { companyId: req.user!.companyId, date: dbDateFromString(parsed.data.date) } },
    update: { name: parsed.data.name },
    create: { date: dbDateFromString(parsed.data.date), name: parsed.data.name },
  })
  res.status(201).json({ holiday: { id: holiday.id, date: dateStringFromDb(holiday.date), name: holiday.name } })
}

export async function deleteHoliday(req: AuthedRequest, res: Response): Promise<void> {
  if (!(await hasPower(req.user!.id, 'holidays.manage'))) {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  await prisma.holiday.delete({ where: { id: req.params.id } }).catch(() => undefined)
  res.status(204).end()
}

export async function listLeave(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  // A team lead sees only their own department (none at all when they have no department yet).
  const where = me.role === 'TEAM_LEAD' ? { user: { departmentId: me.departmentId ?? '__none__' } } : {}
  const leave = await prisma.leaveDay.findMany({ where, include: { user: { select: { name: true } } }, orderBy: { date: 'desc' }, take: 200 })
  res.json({ leave: leave.map((l) => ({ id: l.id, userId: l.userId, userName: l.user.name, date: dateStringFromDb(l.date), type: l.type, note: l.note ?? '' })) })
}

export async function listLeaveMembers(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const where = me.role === 'TEAM_LEAD' ? { departmentId: me.departmentId ?? '__none__' } : {}
  const members = await prisma.user.findMany({ where, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  res.json({ members })
}

export async function createLeave(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const parsed = z.object({ userId: z.string(), date: z.string(), type: z.nativeEnum(LeaveType).default('ON_LEAVE'), note: z.string().optional() }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input' })
    return
  }
  const target = await prisma.user.findUnique({ where: { id: parsed.data.userId } })
  if (!target) {
    res.status(404).json({ error: 'User not found' })
    return
  }
  // A department that names who changes its attendance and leave (lib/attendanceEditors): only they may.
  const lock = await attendanceEditCheck(me.id, target.id)
  if (typeof lock === 'object') {
    res.status(403).json({ error: lock.refused })
    return
  }
  if (lock !== 'editor' && me.role === 'TEAM_LEAD' && (!me.departmentId || target.departmentId !== me.departmentId)) {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  const leave = await prisma.leaveDay.upsert({
    where: { userId_date: { userId: parsed.data.userId, date: dbDateFromString(parsed.data.date) } },
    update: { type: parsed.data.type, note: parsed.data.note ?? null },
    create: { userId: parsed.data.userId, date: dbDateFromString(parsed.data.date), type: parsed.data.type, note: parsed.data.note ?? null },
    include: { user: { select: { name: true } } },
  })
  res.status(201).json({ leave: { id: leave.id, userId: leave.userId, userName: leave.user.name, date: dateStringFromDb(leave.date), type: leave.type, note: leave.note ?? '' } })
}

export async function deleteLeave(req: AuthedRequest, res: Response): Promise<void> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN' && me.role !== 'TEAM_LEAD') {
    res.status(403).json({ error: 'Forbidden' })
    return
  }
  // Object-level authz: a Team Lead may only delete leave for their own
  // department (mirrors createLeave). Silently no-op otherwise so the response
  // is idempotent and doesn't leak which ids exist in other departments.
  const leave = await prisma.leaveDay.findUnique({
    where: { id: req.params.id },
    include: { user: { select: { departmentId: true } } },
  })
  if (leave) {
    const lock = await attendanceEditCheck(me.id, leave.userId)
    if (typeof lock === 'object') {
      res.status(403).json({ error: lock.refused })
      return
    }
    if (lock === 'editor' || me.role === 'SUPER_ADMIN' || (!!me.departmentId && leave.user.departmentId === me.departmentId)) {
      await prisma.leaveDay.delete({ where: { id: leave.id } }).catch(() => undefined)
    }
  }
  res.status(204).end()
}

// ---- Office networks (IP allowlist for attendance) — Super Admin ----

async function requireSuperAdmin(req: AuthedRequest, res: Response): Promise<boolean> {
  const me = await loadUser(req.user!.id)
  if (me.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden' })
    return false
  }
  return true
}

/** Resolve a createdAt timestamp window [gte, lte] from range query params (Activity Log). */
function activityWindow(q: AuthedRequest['query']): { gte: Date; lte: Date } {
  let rangeKey = (typeof q.range === 'string' ? q.range : 'month') as RangeKey
  const start = q.start as string | undefined
  const end = q.end as string | undefined
  if (rangeKey === 'custom' && (!start || !end)) rangeKey = 'month'
  const r = periodRange(rangeKey, { start, end })
  return { gte: dbDateFromString(r.startDate), lte: new Date(dbDateFromString(r.endDate).getTime() + 86_400_000 - 1) }
}

/**
 * Activity-log access scope. Super Admin sees everyone; a Team Lead sees only
 * their own department's members; anyone else is forbidden (403 sent).
 * `userIds === null` means unrestricted (Super Admin); an array is the TL's dept.
 */
async function activityScope(req: AuthedRequest, res: Response): Promise<{ ok: false } | { ok: true; userIds: string[] | null }> {
  const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: { role: true, departmentId: true } })
  if (me.role === 'SUPER_ADMIN') return { ok: true, userIds: null }
  if (me.role === 'TEAM_LEAD') {
    const rows = me.departmentId
      ? await prisma.user.findMany({ where: { departmentId: me.departmentId }, select: { id: true } })
      : []
    return { ok: true, userIds: rows.map((r) => r.id) }
  }
  res.status(403).json({ error: 'Forbidden' })
  return { ok: false }
}

/** Combine the scope with an optional ?userId filter into a Prisma `userId` where clause. */
function scopedUserIdWhere(userIds: string[] | null, requested?: string): { userId?: string | { in: string[] } } {
  if (userIds === null) return requested ? { userId: requested } : {}
  // Team Lead: constrain to their department; honor a specific ?userId only if in-dept.
  if (requested) return { userId: userIds.includes(requested) ? requested : '__no_such_user__' }
  return { userId: { in: userIds } }
}

/** GET /api/admin/login-events — sign-in history (Super Admin: all; Team Lead: own department). */
export async function listLoginEvents(req: AuthedRequest, res: Response): Promise<void> {
  const scope = await activityScope(req, res)
  if (!scope.ok) return
  const { gte, lte } = activityWindow(req.query)
  const userId = typeof req.query.userId === 'string' && req.query.userId ? (req.query.userId as string) : undefined
  const events = await prisma.loginEvent.findMany({
    where: { createdAt: { gte, lte }, ...scopedUserIdWhere(scope.userIds, userId) },
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: { user: { select: { name: true } } },
  })
  res.json({
    events: events.map((e) => ({
      id: e.id,
      userName: e.user?.name ?? '—',
      kind: e.kind,
      ip: e.ip,
      browser: e.browser,
      os: e.os,
      device: e.device,
      createdAt: e.createdAt.toISOString(),
    })),
  })
}

/** GET /api/admin/audit-log — data-change activity (Super Admin: all; Team Lead: own department). */
/** The short line an Activity Log entry shows: its own summary, or the name or title of what was changed. */
function activitySummary(before: unknown, after: unknown): string | null {
  for (const v of [after, before]) {
    if (!v || typeof v !== 'object') continue
    const o = v as Record<string, unknown>
    for (const k of ['summary', 'name', 'title']) if (typeof o[k] === 'string' && o[k]) return (o[k] as string).slice(0, 240)
  }
  return null
}

export async function listAuditLog(req: AuthedRequest, res: Response): Promise<void> {
  const scope = await activityScope(req, res)
  if (!scope.ok) return
  const { gte, lte } = activityWindow(req.query)
  const userId = typeof req.query.userId === 'string' && req.query.userId ? (req.query.userId as string) : undefined
  const entityType = typeof req.query.entityType === 'string' && req.query.entityType ? (req.query.entityType as string) : undefined
  const entries = await prisma.auditLog.findMany({
    where: { createdAt: { gte, lte }, ...scopedUserIdWhere(scope.userIds, userId), ...(entityType ? { entityType } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: { user: { select: { name: true } } },
  })
  res.json({
    entries: entries.map((a) => ({
      id: a.id,
      userName: a.user?.name ?? 'system',
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      summary: activitySummary(a.before, a.after),
      createdAt: a.createdAt.toISOString(),
    })),
  })
}

/**
 * GET /api/admin/attendance-activity — check-in / break / check-out timeline (Super Admin).
 * Reconstructed from AttendanceDay + BreakEntry so it covers history, not just going-forward.
 */
export async function listAttendanceActivity(req: AuthedRequest, res: Response): Promise<void> {
  const scope = await activityScope(req, res)
  if (!scope.ok) return
  const { gte, lte } = activityWindow(req.query)
  const userId = typeof req.query.userId === 'string' && req.query.userId ? (req.query.userId as string) : undefined
  const days = await prisma.attendanceDay.findMany({
    // `date` is the shift day; the window bounds (midnight → end-of-day) select whole days.
    where: { date: { gte, lte }, ...scopedUserIdWhere(scope.userIds, userId) },
    include: { user: { select: { name: true } }, breaks: true },
  })
  type Ev = { userName: string; kind: 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END'; breakType?: string; at: Date; ua: string | null; mobile: boolean }
  const events: Ev[] = []
  for (const d of days) {
    const userName = d.user?.name ?? '—'
    if (d.checkInAt) events.push({ userName, kind: 'CHECK_IN', at: d.checkInAt, ua: d.checkInUa, mobile: !!d.checkInMobile })
    for (const b of d.breaks) {
      if (b.type === 'OFF') continue // off the clock (before overtime), not a break
      events.push({ userName, kind: 'BREAK_START', breakType: b.type, at: b.startAt, ua: b.startUa, mobile: !!b.startMobile })
      if (b.endAt) events.push({ userName, kind: 'BREAK_END', breakType: b.type, at: b.endAt, ua: b.endUa, mobile: !!b.endMobile })
    }
    if (d.checkOutAt) events.push({ userName, kind: 'CHECK_OUT', at: d.checkOutAt, ua: d.checkOutUa, mobile: !!d.checkOutMobile })
  }
  events.sort((a, b) => b.at.getTime() - a.at.getTime())
  res.json({
    events: events.slice(0, 500).map((e, i) => {
      const { browser, os, device } = parseUserAgent(e.ua)
      return {
        id: `${e.at.getTime()}-${e.kind}-${i}`,
        userName: e.userName,
        kind: e.kind,
        breakType: e.breakType ?? null,
        createdAt: e.at.toISOString(),
        browser,
        os,
        device,
        // Physical-input hint (survives desktop-mode UA spoofing) — a true value
        // with a Desktop UA is the "requested desktop site on a phone" case.
        clientMobile: e.mobile,
      }
    }),
  })
}

export async function listOfficeNetworks(req: AuthedRequest, res: Response): Promise<void> {
  if (!(await requireSuperAdmin(req, res))) return
  const networks = await prisma.officeNetwork.findMany({ orderBy: { createdAt: 'asc' } })
  const active = networks.filter((n) => n.isActive).map((n) => n.cidr)
  // Check-ins refused in the last 7 days, one row per address not allowed yet.
  const since = new Date(Date.now() - 7 * 86_400_000)
  const rows = await prisma.blockedCheckIn.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    select: { ip: true, createdAt: true, user: { select: { name: true } } },
    take: 2000,
  })
  // One row per network: an IPv4 address, or an IPv6 /64 (every laptop on an IPv6 office
  // line has its own address, so per-address rows would hide that it is one office).
  const byNet = new Map<string, { ip: string; network: string; ipv6: boolean; count: number; people: string[]; lastAt: Date }>()
  for (const r of rows) {
    if (active.length && ipAllowed(r.ip, active)) continue
    const key = networkOf(r.ip)
    const g = byNet.get(key) ?? { ip: r.ip, network: key, ipv6: isIpv6(r.ip), count: 0, people: [], lastAt: r.createdAt }
    g.count++
    if (!g.people.includes(r.user.name)) g.people.push(r.user.name)
    byNet.set(key, g)
  }
  const yourIp = getClientIp(req)
  res.json({
    networks: networks.map((n) => ({ id: n.id, label: n.label, cidr: n.cidr, isActive: n.isActive })),
    // When empty, enforcement is off (everyone can check in) — surfaced in the UI.
    enforced: networks.some((n) => n.isActive),
    blocked: [...byNet.values()].map((g) => ({ ...g, lastAt: g.lastAt.toISOString(), range: suggestRange(g.ip) })),
    you: { ip: yourIp, ipv6: isIpv6(yourIp), allowed: active.length === 0 || ipAllowed(yourIp, active), range: suggestRange(yourIp) },
  })
}

const officeNetworkSchema = z.object({
  label: z.string().trim().min(1, 'Label is required').max(100),
  cidr: z.string().trim().min(1, 'IP or CIDR is required').max(64),
})

export async function createOfficeNetwork(req: AuthedRequest, res: Response): Promise<void> {
  if (!(await requireSuperAdmin(req, res))) return
  const parsed = officeNetworkSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' })
    return
  }
  if (!isValidCidr(parsed.data.cidr)) {
    res.status(400).json({ error: 'Enter a valid IP address or range (e.g. 203.0.113.7, 203.0.113.0/24 or 2001:db8:1234:5678::/64)' })
    return
  }
  const n = await prisma.officeNetwork.create({ data: { label: parsed.data.label, cidr: parsed.data.cidr } })
  res.status(201).json({ network: { id: n.id, label: n.label, cidr: n.cidr, isActive: n.isActive } })
}

/**
 * POST /api/admin/office-networks/allow { ip, wholeRange?, label? } — allow an address
 * seen on a refused check-in (or the admin's own), or its whole range. Adding something
 * already covered is a no-op.
 */
export async function allowOfficeNetwork(req: AuthedRequest, res: Response): Promise<void> {
  if (!(await requireSuperAdmin(req, res))) return
  const parsed = z.object({ ip: z.string().trim().min(2).max(64), wholeRange: z.boolean().optional(), label: z.string().trim().max(80).optional() }).safeParse(req.body)
  if (!parsed.success || !isValidCidr(parsed.data.ip) || parsed.data.ip.includes('/')) {
    res.status(400).json({ error: 'Not a valid address.' })
    return
  }
  // IPv6 is always allowed as its /64: a single IPv6 address is one laptop for one day.
  const cidr = parsed.data.wholeRange || isIpv6(parsed.data.ip) ? suggestRange(parsed.data.ip)! : parsed.data.ip
  const existing = await prisma.officeNetwork.findFirst({ where: { cidr } })
  const n = existing
    ? await prisma.officeNetwork.update({ where: { id: existing.id }, data: { isActive: true } })
    : await prisma.officeNetwork.create({ data: { label: parsed.data.label || (cidr.includes('/') ? 'Office range' : 'Office line'), cidr } })
  res.status(201).json({ network: { id: n.id, label: n.label, cidr: n.cidr, isActive: n.isActive } })
}

export async function updateOfficeNetwork(req: AuthedRequest, res: Response): Promise<void> {
  if (!(await requireSuperAdmin(req, res))) return
  const isActive = req.body?.isActive
  if (typeof isActive !== 'boolean') {
    res.status(400).json({ error: 'isActive (boolean) required' })
    return
  }
  const existing = await prisma.officeNetwork.findUnique({ where: { id: req.params.id } })
  if (!existing) {
    res.status(404).json({ error: 'Network not found' })
    return
  }
  const n = await prisma.officeNetwork.update({ where: { id: existing.id }, data: { isActive } })
  res.json({ network: { id: n.id, label: n.label, cidr: n.cidr, isActive: n.isActive } })
}

export async function deleteOfficeNetwork(req: AuthedRequest, res: Response): Promise<void> {
  if (!(await requireSuperAdmin(req, res))) return
  await prisma.officeNetwork.deleteMany({ where: { id: req.params.id } })
  res.status(204).end()
}

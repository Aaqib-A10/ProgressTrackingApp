import type { Brand, Role } from '@prisma/client'
import { prisma } from '../prisma'
import { isOn } from '../flags'
import { actsAs } from '../acting'
import { HttpError } from '../pm/access'
import type { AuthedRequest } from '../../middleware/auth'
import type { SocialJob, SocialRole } from './flow'

/**
 * The Social workspace: who may open and change what (docs/PLAN-2026-12-social.md).
 *
 *   - a Super Admin and every Marketing team lead run every social project;
 *   - anyone else is in the projects they were added to, as MANAGER, MEMBER or VIEWER,
 *     whatever their department (a designer from another team is simply a member);
 *   - a new project is made by a Super Admin, a Marketing lead, or someone of the social team.
 *
 * A project the person may not see answers "not found", never "forbidden".
 */

export interface SocialMe {
  id: string
  role: Role
  companyId: string
  /** Super Admin, or a team lead of Marketing: runs every social project. */
  lead: boolean
  /** May start a new social project. */
  canCreate: boolean
  /** The Marketing department of the company (a brand belongs to it); null when the company has none. */
  marketingDeptId: string | null
}

export interface SocialCtx {
  me: SocialMe
  brand: Brand
  /** What this person is in this project (a lead counts as MANAGER). null: nothing, and they do not see it. */
  role: SocialRole
  job: SocialJob | null
  manages: boolean
  /** MANAGER or MEMBER: writes posts, briefs, uploads, schedules. */
  works: boolean
}

export async function socialOn(companyId: string): Promise<void> {
  if (!(await isOn('social-studio', companyId))) throw new HttpError(404, 'The Social workspace is switched off for this company')
}

/** The person behind the request, with what they are for the Social workspace. Throws when it is switched off. */
export async function socialMe(req: AuthedRequest): Promise<SocialMe> {
  if (!req.user) throw new HttpError(401, 'Not authenticated')
  return socialMeFor(req.user.id, req.user.companyId)
}

/** The same for a person by id (Metra reads through this). */
export async function socialMeFor(userId: string, companyId: string): Promise<SocialMe> {
  await socialOn(companyId)
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, role: true, department: { select: { id: true, type: true } }, subDepartment: { select: { slug: true } } },
  })
  const admin = u.role === 'SUPER_ADMIN'
  const marketing = actsAs(u, 'MARKETING')
  const lead = admin || (marketing && u.role === 'TEAM_LEAD')
  const dept = marketing ? u.department : await prisma.department.findFirst({ where: { type: 'MARKETING' }, select: { id: true, type: true } })
  return {
    id: u.id,
    role: u.role,
    companyId,
    lead,
    canCreate: lead || (marketing && u.subDepartment?.slug === 'social'),
    marketingDeptId: dept?.id ?? null,
  }
}

function ctxOf(me: SocialMe, brand: Brand, member: { role: string; job: string } | null): SocialCtx | null {
  const role: SocialRole | null = me.lead ? 'MANAGER' : ((member?.role as SocialRole | undefined) ?? null)
  if (!role) return null
  return { me, brand, role, job: (member?.job as SocialJob | undefined) ?? null, manages: role === 'MANAGER', works: role !== 'VIEWER' }
}

/** A project by its slug or id, for this person. 404 when it does not exist or is not theirs to see. */
export async function loadSocial(me: SocialMe, slugOrId: string): Promise<SocialCtx> {
  const key = String(slugOrId || '').trim()
  if (!key) throw new HttpError(404, 'Project not found')
  const brand = await prisma.brand.findFirst({ where: { OR: [{ slug: key.toLowerCase() }, { id: key }] } })
  if (!brand) throw new HttpError(404, 'Project not found')
  const member = me.lead ? null : await prisma.socialMember.findUnique({ where: { brandId_userId: { brandId: brand.id, userId: me.id } }, select: { role: true, job: true } })
  const ctx = ctxOf(me, brand, member)
  if (!ctx) throw new HttpError(404, 'Project not found')
  return ctx
}

/** The same, from a post's id. */
export async function loadSocialByPost(me: SocialMe, postId: string): Promise<SocialCtx> {
  const post = await prisma.socialPost.findUnique({ where: { id: String(postId || '') }, select: { brandId: true } })
  if (!post) throw new HttpError(404, 'Post not found')
  try { return await loadSocial(me, post.brandId) } catch { throw new HttpError(404, 'Post not found') }
}

/** Every project this person sees, with what they are in each. */
export async function visibleSocial(me: SocialMe, includeArchived = false): Promise<SocialCtx[]> {
  const active = includeArchived ? {} : { isActive: true }
  if (me.lead) {
    const brands = await prisma.brand.findMany({ where: active, orderBy: { name: 'asc' } })
    return brands.map((b) => ctxOf(me, b, null)!)
  }
  const rows = await prisma.socialMember.findMany({ where: { userId: me.id, brand: active }, include: { brand: true }, orderBy: { brand: { name: 'asc' } } })
  return rows.map((r) => ctxOf(me, r.brand, r)!)
}

export function needManage(ctx: SocialCtx): void {
  if (!ctx.manages) throw new HttpError(403, 'Only someone who runs this project can do that')
}
export function needWork(ctx: SocialCtx): void {
  if (!ctx.works) throw new HttpError(403, 'You can read this project, not change it')
  if (!ctx.brand.isActive) throw new HttpError(409, 'This project is archived')
}

/** Is this person in any social project? (For the menu: /auth/me.) Quiet when the workspace is off. */
export async function isSocialMember(userId: string, companyId: string): Promise<boolean> {
  if (!(await isOn('social-studio', companyId))) return false
  return (await prisma.socialMember.count({ where: { userId, brand: { isActive: true } } })) > 0
}

/** The members of a project by id, for pickers and checks. */
export async function membersOf(brandId: string): Promise<Map<string, { role: SocialRole; job: SocialJob }>> {
  const rows = await prisma.socialMember.findMany({ where: { brandId, user: { isActive: true } }, select: { userId: true, role: true, job: true } })
  return new Map(rows.map((r) => [r.userId, { role: r.role as SocialRole, job: r.job as SocialJob }]))
}

/** Who runs a project: its managers, plus the Marketing leads when it has none. */
export async function managerIds(brandId: string, departmentId: string): Promise<string[]> {
  const rows = await prisma.socialMember.findMany({ where: { brandId, role: 'MANAGER', user: { isActive: true } }, select: { userId: true } })
  if (rows.length) return rows.map((r) => r.userId)
  const leads = await prisma.user.findMany({ where: { departmentId, role: 'TEAM_LEAD', isActive: true }, select: { id: true } })
  return leads.map((l) => l.id)
}

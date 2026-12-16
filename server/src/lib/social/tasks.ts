import { DateTime } from 'luxon'
import { prisma } from '../prisma'
import { companyTz } from '../time'
import { socialMeFor, visibleSocial } from './access'
import { mineWhere } from './read'

/**
 * Social posts in My Tasks. When a post is sent to someone for approval, sent back to its writer for changes, or
 * handed to a designer, it waits on that person: it is in their My Tasks until they have done their part, with a
 * link that opens the post. Nothing is stored for it: the task is there exactly while the post waits on them, so
 * it can never be left behind or go missing.
 */

export interface SocialTask {
  id: string
  title: string
  projectName: string
  status: string
  /** The day it is wanted by (the designer's deadline, or the day the post goes out), in the company's time zone. */
  dueDate: string | null
  overdue: boolean
  link: string
}

const day = (d: Date | null): string | null => (d ? DateTime.fromJSDate(d).setZone(companyTz()).toISODate() : null)

/** What waits on this person in the social projects they are in, and what they finished there since `since`. */
export async function socialTasksFor(userId: string, companyId: string, since: Date): Promise<{ open: SocialTask[]; done: Date[] }> {
  // Switched off for the company: nothing, quietly.
  const me = await socialMeFor(userId, companyId).catch(() => null)
  if (!me) return { open: [], done: [] }
  const scope = await visibleSocial(me)
  if (!scope.length) return { open: [], done: [] }
  const ids = scope.map((c) => c.brand.id)
  const brandOf = new Map(scope.map((c) => [c.brand.id, c.brand]))
  // A post sent "to whoever runs the project" is a task of the people who are told about it: the project's own
  // managers, and the Marketing leads only when it has none (managerIds in ./access). A Super Admin and a lead
  // can open every project, but a project that has its own managers does not fill their list.
  let runs = scope.filter((c) => c.manages).map((c) => c.brand.id)
  if (me.lead && runs.length) {
    const managers = await prisma.socialMember.findMany({ where: { brandId: { in: runs }, role: 'MANAGER', user: { isActive: true } }, select: { brandId: true, userId: true } })
    const has = new Set(managers.map((m) => m.brandId))
    const mine = new Set(managers.filter((m) => m.userId === userId).map((m) => m.brandId))
    runs = runs.filter((id) => mine.has(id) || (!has.has(id) && me.role === 'TEAM_LEAD' && brandOf.get(id)?.departmentId === me.marketingDeptId))
  }
  const [posts, events] = await Promise.all([
    prisma.socialPost.findMany({
      where: { AND: [{ brandId: { in: ids }, archivedAt: null }, mineWhere(me, runs)] },
      select: { id: true, brandId: true, title: true, stage: true, designerId: true, designDueAt: true, designReadyAt: true, reviewerId: true, ownerId: true, scheduledAt: true, changesNote: true },
      orderBy: [{ designDueAt: 'asc' }, { sentAt: 'asc' }],
      take: 300,
    }),
    // What they finished: a design delivered, a post approved or sent back, a post sent on after changes were asked.
    prisma.socialPostEvent.findMany({ where: { brandId: { in: ids }, actorId: userId, at: { gte: since }, type: { in: ['DELIVERED', 'APPROVED', 'CHANGES'] } }, select: { at: true } }),
  ])
  const now = Date.now()
  const open = posts.map((p): SocialTask => {
    const brand = brandOf.get(p.brandId)!
    // One line a post, for the part that waits on them first: approve it, make its design, or put right what was asked.
    const approve = p.stage === 'REVIEW'
    const design = !approve && p.designerId === userId && !p.designReadyAt
    const due = design ? p.designDueAt : p.scheduledAt
    return {
      id: p.id,
      title: approve ? `Approve: ${p.title}` : design ? `Design: ${p.title}` : `Make the changes: ${p.title}`,
      projectName: brand.name,
      status: approve ? 'Waiting for your approval' : design ? (p.stage === 'CHANGES' ? 'Design sent back' : 'Design asked') : 'Changes asked',
      dueDate: day(due),
      overdue: !!due && due.getTime() < now,
      link: `/app/social/p/${encodeURIComponent(brand.slug)}?post=${encodeURIComponent(p.id)}`,
    }
  })
  return { open, done: events.map((e) => e.at) }
}

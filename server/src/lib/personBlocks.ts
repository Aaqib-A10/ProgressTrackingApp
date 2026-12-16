import type { DepartmentType, Role } from '@prisma/client'
import { isOn } from './flags'
import { menuOf, readLayout } from './blocks'
import { readDashboard, type DashCard } from './cards'

type Person = { role: Role; companyId: string; department: { type: DepartmentType; layout: unknown; dashboard?: unknown } | null }

/**
 * The blocks in a person's menu (Department Studio), or null when their menu is the one that
 * comes with their department's kind: the Super Admin, a department with no layout of its own,
 * or a company with the Studio switched off (99 Technologies).
 */
export async function personBlocks(u: Person): Promise<string[] | null> {
  if (u.role === 'SUPER_ADMIN' || !u.department?.layout) return null
  const layout = readLayout(u.department.layout)
  if (!layout) return null
  if (!(await isOn('department-studio', u.companyId))) return null
  const blocks = layout[menuOf(u.role)]
  // A department menu made before the Social workspace: where it had the old social screens, it has the new ones.
  if (blocks.some((k) => OLD_SOCIAL.includes(k)) && (await isOn('social-studio', u.companyId))) {
    return [...blocks, ...[...NEW_SOCIAL, ...SUITE].filter((k) => !blocks.includes(k))]
  }
  // A menu made before the workspace got its other screens (posts, engagement, media, templates, accounts,
  // posting times, webhooks): it has the social screens and none of these, so it gets them. Once a lead has
  // kept even one of them in the Studio, the menu is theirs and stays as they made it.
  if (blocks.some((k) => NEW_SOCIAL.includes(k)) && !blocks.some((k) => SUITE.includes(k)) && (await isOn('social-studio', u.companyId))) {
    return [...blocks, ...SUITE]
  }
  return blocks
}

const OLD_SOCIAL = ['mkt-planner', 'mkt-social-monthly', 'mkt-social-analytics']
const NEW_SOCIAL = ['social-projects', 'social-calendar', 'social-growth', 'social-work']
const SUITE = ['social-engagement', 'social-posts', 'social-media', 'social-templates', 'social-accounts', 'social-schedule', 'social-webhooks']

/** The cards on a person's dashboard (part B), or null for the dashboard of their department's kind. */
export async function personDashboard(u: Person): Promise<DashCard[] | null> {
  if (u.role === 'SUPER_ADMIN' || !u.department?.dashboard) return null
  const d = readDashboard(u.department.dashboard)
  if (!d) return null
  if (!(await isOn('department-studio', u.companyId))) return null
  return d[menuOf(u.role)]
}

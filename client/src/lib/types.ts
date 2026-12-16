// Shared client-side domain types. Mirrors the server Prisma enums.

export type Role = 'MEMBER' | 'TEAM_LEAD' | 'SUB_DEPT_LEAD' | 'QA' | 'QA_LEAD' | 'SUPER_ADMIN'
export type Department = 'ITAD' | 'LEAD_GEN' | 'MARKETING' | 'CSR' | 'ECOMMERCE' | 'TALKLOOP' | 'INVENTORY' | 'CMR' | 'GENERAL'
export type UserStatus = 'PENDING' | 'ACTIVE' | 'REJECTED'

/** Canonical role labels (normalization checklist — no "Agent"/"TL" drift). */
export const ROLE_LABEL: Record<Role, string> = {
  MEMBER: 'Member',
  TEAM_LEAD: 'Team Lead',
  SUB_DEPT_LEAD: 'Sub-Dept Lead',
  QA: 'QA',
  QA_LEAD: 'QA Team Lead',
  SUPER_ADMIN: 'Super Admin',
}

/** One department a user belongs to, with the role they hold there. */
export interface Membership {
  departmentId: string
  department: Department
  /** The department's own name (a company can have several General ones). */
  departmentName?: string
  subDepartment?: string | null
  role: Role
}

export interface CurrentUser {
  id: string
  name: string
  email: string
  role: Role
  /** Sees System Health (error log, self checks) and gets its alerts. */
  isDeveloper?: boolean
  department?: Department | null
  subDepartment?: string | null
  /** Id of the department currently being acted as (matches one membership). */
  activeDepartmentId?: string | null
  /** All departments the user belongs to (empty for admins/QA with no dept). */
  memberships?: Membership[]
  avatarUrl?: string | null
  /** When their account was made: a new person is shown where the guides are for their first two weeks. */
  joinedAt?: string
  /** The company (or personal workspace) they are in (Phase 1). */
  company?: { id: string; name: string; slug?: string; kind: 'TEAM' | 'PERSONAL'; plan: string; status: string; timeZone: string; trialEndsAt?: string | null; setupDone?: boolean; paymentsOpen?: boolean; sectionsOff?: string[]; departmentKinds?: string[]; /** Its own name for the department of each kind ("ITAD" kind → "Sales"). */ departmentNames?: Record<string, string>; theme?: string | null; brandColor?: string | null } | null
  /** Signed up on their own and has not confirmed the email yet (step 7). */
  emailCheckPending?: boolean
  /** The colour theme this person picked (src/theme/themes); null: the company's (company.theme). */
  uiTheme?: string | null
  /** "My menu": sidebar items this person hid for themselves (a path, "g:<section>" or "s:<section> › <sub>"). */
  navHidden?: string[]
  /** WhatsApp notifications: the person's number, whether they turned it on, and whether this Metriq can send at all. */
  whatsapp?: { number: string; on: boolean; ready: boolean }
  /** Two-step sign-in: is this person's on, and does their company require it. */
  twoStep?: { on: boolean; required: boolean }
  /** A role the company made itself, on top of `role`. */
  customRole?: { id: string; name: string } | null
  /** Extra powers: 'finance', 'company.settings', 'holidays.manage'. */
  permissions?: string[]
  /** Parts of Metriq switched off for their company (plan) or company role (lib/areas.ts). */
  areasOff?: string[]
  /** Lead Management: MANAGER or REP when the person works the leads of at least one business. */
  leadsRole?: 'MANAGER' | 'REP' | null
  /** Works a CMR-kind business: sees the Daily Report and the five facts. */
  leadsCmr?: boolean
  /** The head of a business who works no leads (Jesse): home is the Lead Dashboard; a lead opens with the Decide button. */
  leadsHead?: boolean
  /** In at least one social project (the Social workspace): opens its screens whatever the department. */
  socialMember?: boolean
  /** Department Studio: the blocks in this person's menu, in order (null: the menu of their department's kind). */
  blocks?: string[] | null
  /** Department Studio, part B: the cards on their dashboard (null: the dashboard of their department's kind). */
  dashboard?: { key: string; size: 1 | 2 | 3 }[] | null
  /** How they arranged their own dashboard. */
  dashboardPrefs?: { order: string[]; hidden: string[] } | null
  /** Part C: the blocks the company made itself. */
  customBlocks?: { id: string; name: string; icon: string; color: string }[]
  /** Help sign-in: Metriq support is using Metriq as this person (a banner shows). */
  supportSession?: boolean
}

/** 99 Technologies, the company Metriq was built with. */
export const HOME_COMPANY_ID = 'company-1'
/** Is this person in 99 Technologies? (Older sign-ins without a company are.) */
export const inHomeCompany = (u: { company?: { id: string } | null } | null | undefined): boolean => !u?.company || u.company.id === HOME_COMPANY_ID

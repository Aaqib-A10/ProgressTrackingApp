import { prisma } from './prisma'
import { refreshWalls } from './tenancy'

/**
 * On/off switches (Phase 1, step 1: safety net). Every new part that could disturb 99
 * Technologies gets a switch here; the owner flips it in the owner console (Switches) and it
 * takes effect within seconds, everywhere, with no deploy. Off = the part behaves as if it
 * did not exist.
 *
 * Company-wise: each switch has a setting for all companies, and the owner can set it
 * differently for one company (on for some, off for others). A company with no setting of
 * its own follows the all-companies one. `scope: 'platform'` switches are one setting for the
 * whole of Metriq and cannot be set per company.
 */
export const FLAGS = {
  'silent-updates': {
    label: 'Silent updates',
    description: 'Open tabs pick up a new version by themselves after a deploy. Off: tabs keep the version they opened with until someone reloads.',
    default: true,
    client: true,
    scope: 'company',
  },
  'help-button': {
    label: 'Help button',
    description: 'People can send complaints and questions to support. Off: hidden for every company, whatever its own setting.',
    default: true,
    client: true,
    scope: 'company',
  },
  'break-cutoff': {
    label: 'Break cut-off',
    description: 'A break left running past its limit is ended by itself, with an alert. Off: breaks run until someone ends them.',
    default: true,
    client: false,
    scope: 'company',
  },
  'dialer-sync': {
    label: 'Predictive dialer sync',
    description: 'Call results from the predictive dialer update the matching lead. Off: the dialer link refuses messages (the dialer can resend later).',
    default: true,
    client: false,
    scope: 'company',
  },
  'company-settings': {
    label: 'Company settings page',
    description: "The Super Admin's own page for the company name, time zone, departments and roles (Admin, Company Settings). Off for 99 Technologies until you want them to have it.",
    default: true,
    client: true,
    scope: 'company',
  },
  'daily-report': {
    label: 'Daily Report builder',
    description: "Build your own daily form (numbers, text, choices, ratings…) with targets, a team view, charts and a monthly report. Off for 99 Technologies until it has run a week next to their six daily logs.",
    default: true,
    client: true,
    scope: 'company',
  },
  metra: {
    label: 'Metra (AI assistant)',
    description: "Ask Metra anything about your own Metriq data: answers come only from what each person can already see, with sources. Off until a company is set up for it (the Groq key, and the first index runs in the background).",
    default: false,
    client: true,
    scope: 'company',
  },
  'department-studio': {
    label: 'Department Studio',
    description: "The Super Admin shapes each department's menu for its members and team leads by drag and drop (Company Settings, Departments, Open studio). Off for 99 Technologies: their menus stay as they are.",
    default: true,
    client: true,
    scope: 'company',
  },
  'lead-management': {
    label: 'Lead Management',
    description: 'Leads from website forms, phone calls, CSV files and an email inbox go to the right business, then a manager gives each one to a rep (menu: Leads). Off for 99 Technologies until you set up their businesses.',
    default: true,
    client: true,
    scope: 'company',
  },
  cmr: {
    label: 'CMR flow',
    description: "The CMR kind of lead business (99 Technologies): the five facts, Jesse's review and decisions, the meeting handoff, the daily report and the sheet import, inside Lead Management. Off until the owner turns it on for 99 Technologies.",
    default: true,
    client: true,
    scope: 'company',
  },
  notes: {
    label: 'Notes',
    description: 'Sticky notes for the day (menu: Notes): text or checklists, colours, tags, reminders, shared with people and @mentions. Off: the Notes menu item is hidden.',
    default: true,
    client: true,
    scope: 'company',
  },
  'deal-board': {
    label: 'Deal board and contacts',
    description: 'The CRM views inside Lead Management: the deal board with deal values, the contacts list, more people on one lead, deal value and currency. Off for 99 Technologies until you want them to have it: their Leads menu and lead page stay as they are.',
    default: true,
    client: true,
    scope: 'company',
  },
  requests: {
    label: 'Requests and approvals',
    description: 'People ask for an expense, a purchase or leave and the right people approve it (menu: Requests). Off: the menu item is hidden. Off for 99 Technologies until you want them to have it.',
    default: true,
    client: true,
    scope: 'company',
  },
  'people-records': {
    label: 'People records',
    description: "The directory with each person's job, manager, contacts and leave days (menu: People). Off: the menu item is hidden. Off for 99 Technologies until you want them to have it.",
    default: true,
    client: true,
    scope: 'company',
  },
  'sales-docs': {
    label: 'Quotes and invoices',
    description: 'Write quotes and invoices, email them and mark them paid (menu: Quotes and invoices). Off: the menu item is hidden. Off for 99 Technologies until you want them to have it.',
    default: true,
    client: true,
    scope: 'company',
  },
  'report-builder': {
    label: 'Report builder',
    description: 'Team leads and admins build their own reports and charts (menu: Report builder). Off: the menu item is hidden. Off for 99 Technologies until you want them to have it.',
    default: true,
    client: true,
    scope: 'company',
  },
  'data-import': {
    label: 'Import from a file',
    description: 'Bring people and tasks in from a CSV file (menu: Import). Off: the menu item is hidden. Off for 99 Technologies until you want them to have it.',
    default: true,
    client: true,
    scope: 'company',
  },
  'project-extras': {
    label: 'Projects: waits on, time and repeating tasks',
    description: 'In a task: what it waits on and the time spent on it (a timer or minutes typed in). In project settings: tasks that repeat every day, week or month. Off: those parts are hidden and no repeating task is made. Off for 99 Technologies until you want them to have it.',
    default: true,
    client: true,
    scope: 'company',
  },
  'project-files': {
    label: 'Projects: Files tab',
    description: "Each project has its own Files tab: folders, files and links (case studies, proposals, contracts), seen only by the project's members, with a 30-day Trash. Off: the tab is hidden and its files cannot be opened (they stay saved).",
    default: true,
    client: true,
    scope: 'company',
  },
  'project-docs': {
    label: 'Projects: documents and the Content tab',
    description: "Documents are written inside Metriq, in its own editor (headings, tables, pictures, links), with every version kept and what changed shown word by word. Each project gets a Content tab: its pages by section, who is writing, sent for approval, approved by whom, handed to whom, live. Old Google Sheets, Google Docs and Word files can be brought in. Off: the Content tab and the editor are hidden and documents cannot be opened (they stay saved).",
    default: true,
    client: true,
    scope: 'company',
  },
  'project-sheets': {
    label: 'Projects: Sheets tab',
    description: "Each project has a Sheets tab: spreadsheets worked on inside Metriq (backlink lists, keyword and content plans, budgets) in a full spreadsheet editor with formulas, formats, filters, frozen rows and several tabs, brought in from Excel, CSV or a Google Sheet and downloaded as Excel. One person writes in a sheet at a time, earlier versions are kept, and a deleted sheet stays 30 days in the Trash. Off: the tab is hidden and the sheets cannot be opened (they stay saved).",
    default: true,
    client: true,
    scope: 'company',
  },
  'project-agile': {
    label: 'Projects: task types, story points, subtasks and sprints',
    description: 'A project admin can turn on, in a project\'s own settings, the way of working Jira has: each task has a type (task, story, bug, epic), story points and a parent (subtasks), and the work is planned in sprints with a backlog. Projects that do not turn it on look as they always did. Off: the setting is hidden and every project works the plain way.',
    default: true,
    client: true,
    scope: 'company',
  },
  'social-studio': {
    label: 'Marketing: the Social workspace',
    description: 'Social projects (a brand with its accounts and its team), posts that go from the writer to the designer to the approver and out, a calendar, how much each account grew in any period, and how much each person did. The Marketing menu shows these four screens in place of Team, Analytics, Brands, Profiles and the old Social Planner, Reports and Analytics. Off: the Marketing menu is as it was before (the old screens), and the new screens answer "not found". Nothing is lost either way.',
    default: true,
    client: true,
    scope: 'company',
  },
  'social-connect': {
    label: 'Social workspace: accounts connected to their network',
    description: 'Someone who runs a social project signs in at Facebook (which brings Instagram), LinkedIn or YouTube once, and Metriq reads the followers and the numbers of every post of the connected accounts by itself, several times a day; Growth shows them by network, by account and for all of them. It needs the keys of that network in the server settings. Off: the Connect buttons are gone and nothing is read; the counts read so far are kept, and people type the counts as before.',
    default: true,
    client: true,
    scope: 'company',
  },
  'social-publish': {
    label: 'Social workspace: Metriq posts by itself',
    description: 'A scheduled post goes out from Metriq at its time to the connected accounts (Facebook, Instagram, LinkedIn, YouTube), with the kind of post, the cover and the options chosen per account; what fails is shown on the post with the network\'s own words and can be sent again. Off: nothing is sent by Metriq; a person posts and marks the post published, as before.',
    default: true,
    client: true,
    scope: 'company',
  },
  'marketing-ads': {
    label: 'Marketing: Ads Campaign in the menu',
    description: 'Shows "ADS Campaign" in the Marketing menu. Off: it is not in the menu; the campaigns and their numbers are kept and the page still opens by its address.',
    default: false,
    client: true,
    scope: 'company',
  },
  'marketing-email': {
    label: 'Marketing: Email Marketing in the menu',
    description: 'Shows "Email Marketing" in the Marketing menu. Off: it is not in the menu.',
    default: false,
    client: true,
    scope: 'company',
  },
  'marketing-content': {
    label: 'Marketing: Content in the menu',
    description: 'Shows the Content part of the Marketing menu (Master Plan, Daily Log, Blogs, Content) and reminds the content team about the daily log. Off: it is not in the menu and nobody is reminded; everything written there is kept and the pages still open by their address.',
    default: false,
    client: true,
    scope: 'company',
  },
  'marketing-seo': {
    label: 'Marketing: SEO in the menu',
    description: 'Shows the SEO part of the Marketing menu (Daily Log) and reminds the SEO team about it. Off: it is not in the menu and nobody is reminded; everything logged there is kept and the page still opens by its address.',
    default: false,
    client: true,
    scope: 'company',
  },
  'project-files-links': {
    label: 'Projects: links for people outside the company',
    description: 'Project admins (and members, for what they added) can make a link that opens one file or folder of a project, read only, for someone with no Metriq account: it ends on a chosen date, can have a password and can be stopped at any time. Off: no new links, and every link made before stops working.',
    default: false,
    client: true,
    scope: 'company',
  },
  'metra-proactive': {
    label: 'Metra speaks first',
    description: "Metra tells people what needs them without being asked (a deal nobody touched, a lead gone quiet, a person with too much overdue work, a number that fell), sends team leads and admins their week every Monday (in Metriq and by email), and shows what it noticed on the dashboard. Off: Metra only answers when asked, as before. Off for 99 Technologies until you want them to have it.",
    default: true,
    client: true,
    scope: 'company',
  },
  'live-updates': {
    label: 'Live updates',
    description: 'An open tab hears at once that a notification or a chat message arrived, instead of at its next check (the bell checked every 30 seconds, the chat list every 8, the unread badge every 60). The timers stay as a safety net. Off: tabs only check on their timers, as before. Off for 99 Technologies until you want them to have it.',
    default: true,
    client: true,
    scope: 'company',
  },
  'social-sign-in': {
    label: 'Sign in with Google and Microsoft',
    description: 'The Google and Microsoft buttons on the sign-in and sign-up pages work (when their keys are on the server). Off: the buttons show "coming soon" and nobody can sign in or sign up with them.',
    default: false,
    client: false,
    scope: 'platform',
  },
  'new-companies': {
    label: 'New companies can sign up',
    description: 'Anyone can start a free trial for a company or for themselves (the Start a free trial page, and Google or Microsoft sign up). Off: the page says Metriq is not open yet, and the sign-in page shows the old Sign up link as before.',
    default: false,
    client: false,
    scope: 'platform',
  },
  'company-walls': {
    label: 'Company walls',
    description: 'Each company sees only its own records. Off is an emergency brake for while 99 Technologies is the only company: every company would then see every other company\'s records. Never turn it off once other companies use Metriq.',
    default: true,
    client: false,
    scope: 'platform',
  },
} as const

export type FlagKey = keyof typeof FLAGS
export const FLAG_KEYS = Object.keys(FLAGS) as FlagKey[]
type FlagDef = { label: string; description: string; default: boolean; client: boolean; scope: 'company' | 'platform' }
const def = (key: FlagKey): FlagDef => FLAGS[key] as FlagDef

const CACHE_MS = 15_000
type Values = { all: Map<string, boolean>; byCompany: Map<string, boolean> }
let cache: { at: number; values: Values } | null = null
const ck = (key: string, companyId: string) => `${key}\u0000${companyId}`

async function load(): Promise<Values> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.values
  const [rows, overrides] = await Promise.all([
    prisma.featureFlag.findMany({ select: { key: true, enabled: true } }),
    prisma.featureFlagCompany.findMany({ select: { key: true, companyId: true, enabled: true } }),
  ])
  const values = { all: new Map(rows.map((r) => [r.key, r.enabled])), byCompany: new Map(overrides.map((o) => [ck(o.key, o.companyId), o.enabled])) }
  cache = { at: Date.now(), values }
  return values
}

/**
 * Is this part switched on (for this company, when given)? The company's own setting wins;
 * otherwise the all-companies setting; otherwise the default. Fails open to the default if
 * the database cannot be read.
 */
export async function isOn(key: FlagKey, companyId?: string | null): Promise<boolean> {
  try {
    const v = await load()
    if (companyId && def(key).scope === 'company') {
      const own = v.byCompany.get(ck(key, companyId))
      if (own !== undefined) return own
    }
    return v.all.get(key) ?? def(key).default
  } catch {
    return def(key).default
  }
}

export type FlagOverride = { companyId: string; companyName: string; enabled: boolean; updatedAt: string; updatedBy: string | null }
export type FlagView = {
  key: FlagKey; label: string; description: string; scope: 'company' | 'platform'
  enabled: boolean; isDefault: boolean; defaultValue: boolean; updatedAt: string | null; updatedBy: string | null
  overrides: FlagOverride[]
}

export async function allFlags(): Promise<FlagView[]> {
  const [rows, overrides] = await Promise.all([
    prisma.featureFlag.findMany(),
    prisma.featureFlagCompany.findMany({ include: { company: { select: { name: true } } }, orderBy: { updatedAt: 'desc' } }),
  ])
  const byKey = new Map(rows.map((r) => [r.key, r]))
  return FLAG_KEYS.map((key) => {
    const r = byKey.get(key)
    return {
      key, label: def(key).label, description: def(key).description, scope: def(key).scope,
      enabled: r?.enabled ?? def(key).default, isDefault: !r, defaultValue: def(key).default,
      updatedAt: r?.updatedAt.toISOString() ?? null, updatedBy: r?.updatedBy ?? null,
      overrides: overrides.filter((o) => o.key === key).map((o) => ({ companyId: o.companyId, companyName: o.company.name, enabled: o.enabled, updatedAt: o.updatedAt.toISOString(), updatedBy: o.updatedBy })),
    }
  })
}

/** The all-companies setting. */
export async function setFlag(key: FlagKey, enabled: boolean, by: string): Promise<void> {
  await prisma.featureFlag.upsert({ where: { key }, update: { enabled, updatedBy: by }, create: { key, enabled, updatedBy: by } })
  cache = null
  if (key === 'company-walls') await refreshWalls(prisma)
}

export type CompanyFlagView = { key: FlagKey; label: string; description: string; enabled: boolean; own: boolean | null; allCompanies: boolean; updatedAt: string | null; updatedBy: string | null }

/** Every company-wise switch as this company sees it: its own setting (if any) and the result. */
export async function companyFlags(companyId: string): Promise<CompanyFlagView[]> {
  const [rows, own] = await Promise.all([
    prisma.featureFlag.findMany({ select: { key: true, enabled: true } }),
    prisma.featureFlagCompany.findMany({ where: { companyId } }),
  ])
  const all = new Map(rows.map((r) => [r.key, r.enabled]))
  const mine = new Map(own.map((o) => [o.key, o]))
  return FLAG_KEYS.filter((k) => def(k).scope === 'company').map((key) => {
    const allCompanies = all.get(key) ?? def(key).default
    const o = mine.get(key)
    return { key, label: def(key).label, description: def(key).description, enabled: o ? o.enabled : allCompanies, own: o ? o.enabled : null, allCompanies, updatedAt: o?.updatedAt.toISOString() ?? null, updatedBy: o?.updatedBy ?? null }
  })
}

/** One company's own setting. null = take it away (the company follows the all-companies setting again). */
export async function setCompanyFlag(key: FlagKey, companyId: string, enabled: boolean | null, by: string): Promise<void> {
  if (def(key).scope !== 'company') throw new Error('This switch is for the whole of Metriq and cannot be set per company')
  if (enabled === null) await prisma.featureFlagCompany.deleteMany({ where: { key, companyId } })
  else await prisma.featureFlagCompany.upsert({ where: { key_companyId: { key, companyId } }, update: { enabled, updatedBy: by }, create: { key, companyId, enabled, updatedBy: by } })
  cache = null
}

/** The switches the web app reads (GET /api/flags), as the signed-in person's company has them. */
export async function clientFlags(companyId?: string | null): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {}
  for (const key of FLAG_KEYS) if (def(key).client) out[key] = await isOn(key, companyId)
  return out
}

/** Tests only. */
export function resetFlagCache(): void { cache = null }

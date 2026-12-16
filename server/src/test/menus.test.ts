import { describe, it, expect, beforeAll } from 'vitest'
import path from 'node:path'
import fs from 'node:fs'

// Phase 1, step 4 (roles and departments become data): 99 Technologies' people must see exactly
// the menus they saw before. The menus everyone had before step 4 are kept in
// fixtures/menus-before-step4.json (made once, from the code as it was); every combination of
// role, department, Marketing discipline, finance access and developer is checked against it.
// Loaded by path (the server build must not pull in client files).

type U = { role: string; department: string | null; subDepartment: string | null; email: string; isDeveloper: boolean; permissions?: string[]; areasOff?: string[] }
type Group = { title?: string; items: { to: string }[]; subgroups?: { title: string; items: { to: string }[] }[] }
let filterNav: (u: U) => Group[]
let setFlags: (f: Record<string, boolean>) => void

const FINANCE = 'aqibalishehzad3@gmail.com'
const ROLES = ['MEMBER', 'TEAM_LEAD', 'SUB_DEPT_LEAD', 'QA', 'QA_LEAD', 'SUPER_ADMIN']
const DEPTS = [null, 'ITAD', 'LEAD_GEN', 'MARKETING', 'CSR', 'ECOMMERCE', 'INVENTORY']
const SUBS = [null, 'seo', 'social', 'content', 'ads', 'email']

export function people(): U[] {
  const out: U[] = []
  for (const role of ROLES) for (const department of DEPTS) for (const subDepartment of department === 'MARKETING' ? SUBS : [null])
    for (const email of ['someone@99tech.example', FINANCE]) for (const isDeveloper of [false, true])
      out.push({ role, department, subDepartment, email, isDeveloper })
  return out
}
const key = (u: U) => `${u.role}|${u.department}|${u.subDepartment}|${u.email === FINANCE ? 'finance' : '-'}|${u.isDeveloper ? 'dev' : '-'}`
const menu = (g: Group[]) => g.flatMap((x) => [...x.items.map((i) => i.to), ...(x.subgroups ?? []).flatMap((s) => s.items.map((i) => `${s.title}:${i.to}`))])

beforeAll(async () => {
  filterNav = (await import(path.resolve(__dirname, '../../../client/src/components/layout/navConfig.ts'))).filterNav
  setFlags = (await import(path.resolve(__dirname, '../../../client/src/lib/flags.ts'))).setFlagsForTest
})

// The powers 99 Technologies' people have (server lib/permissions powersOf).
const powers = (u: U) => [...(u.email === FINANCE ? ['finance'] : []), ...(u.role === 'SUPER_ADMIN' ? ['company.settings', 'holidays.manage'] : [])]

describe("99 Technologies' menus", () => {
  it('are exactly what everyone had before step 4', () => {
    const file = path.resolve(__dirname, 'fixtures/menus-before-step4.json')
    const now: Record<string, string[]> = {}
    // As 99 Technologies has its switches: the Company settings page starts off for them.
    // Notes (Nov 2026) is new for everyone: the frozen menus are the ones from before it.
    // The Social workspace (Dec 2026) took the place of the Marketing menu: with its switch off, and the Content, SEO,
    // Ads and Email parts on (not listed: on), the Marketing menu is the frozen one.
    // Requests, People, Quotes and invoices, Report builder and Import (plan 2026-11) start switched off for
    // 99 Technologies (migration 20261122130000_business_switches), so their menus stay as they were.
    setFlags({ 'company-settings': false, 'daily-report': false, 'lead-management': false, cmr: false, notes: false, requests: false, 'people-records': false, 'sales-docs': false, 'report-builder': false, 'data-import': false, 'project-extras': false, 'metra-proactive': false, 'live-updates': false, 'social-studio': false })
    for (const u of people()) now[key(u)] = menu(filterNav({ ...u, permissions: powers(u) }))
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(now, null, 1))
    const before = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string[]>
    expect(Object.keys(now).length).toBe(Object.keys(before).length)
    for (const k of Object.keys(before)) expect(now[k], k).toEqual(before[k])
  })
})

describe('the Company settings page', () => {
  it('shows for a Super Admin once the owner switches it on for the company, and for nobody else', () => {
    setFlags({ 'company-settings': true })
    const admin: U = { role: 'SUPER_ADMIN', department: null, subDepartment: null, email: 'a@x.example', isDeveloper: false }
    expect(menu(filterNav({ ...admin, permissions: powers(admin) }))).toContain('/app/admin/company')
    const lead: U = { role: 'TEAM_LEAD', department: 'ITAD', subDepartment: null, email: 'b@x.example', isDeveloper: false }
    expect(menu(filterNav({ ...lead, permissions: [] }))).not.toContain('/app/admin/company')
    expect(menu(filterNav({ ...lead, permissions: ['company.settings'] }))).toContain('/app/admin/company')
    setFlags({ 'company-settings': false })
    expect(menu(filterNav({ ...admin, permissions: powers(admin) }))).not.toContain('/app/admin/company')
  })

  it("a company role's switched-off parts disappear from the menu, even for a Super Admin based role", () => {
    const m: U = { role: 'MEMBER', department: 'ITAD', subDepartment: null, email: 'c@x.example', isDeveloper: false }
    const before = menu(filterNav({ ...m, permissions: [] }))
    expect(before).toContain('/app/itad/dialer')
    const after = menu(filterNav({ ...m, permissions: [], areasOff: ['dialer'] } as U))
    expect(after).not.toContain('/app/itad/dialer')
    expect(after).toContain('/app/itad/log')
    const sa: U = { role: 'SUPER_ADMIN', department: null, subDepartment: null, email: 'd@x.example', isDeveloper: false }
    expect(menu(filterNav({ ...sa, permissions: [], areasOff: ['marketing'] } as U)).some((p) => p.includes('/app/marketing'))).toBe(false)
  })

  it("another company's Super Admin does not see System Health", () => {
    const sa = { role: 'SUPER_ADMIN', department: null, subDepartment: null, email: 'e@x.example', isDeveloper: true, permissions: [], company: { id: 'other-co' } }
    expect(menu(filterNav(sa as unknown as U))).not.toContain('/app/admin/health')
  })
})

describe('the Marketing menu with the Social workspace (Dec 2026)', () => {
  const OFF = { 'marketing-ads': false, 'marketing-email': false, 'marketing-content': false, 'marketing-seo': false }
  const SOCIAL = ['/app/social/growth', '/app/social', '/app/social/engagement', '/app/social/posts', '/app/social/calendar', '/app/social/media', '/app/social/templates', '/app/social/accounts', '/app/social/schedule', '/app/social/webhooks', '/app/social/work']
  const mk = (role: U['role'], subDepartment: string | null, department: U['department'] = 'MARKETING'): U => ({ role, department, subDepartment, email: 's@x.example', isDeveloper: false })
  const marketing = (u: U, more: Record<string, unknown> = {}) => menu(filterNav({ ...u, permissions: [], ...more } as U)).map((p) => p.slice(p.indexOf('/app'))).filter((p) => p.startsWith('/app/social') || p.startsWith('/app/marketing'))

  it('is the social screens and nothing else, for the social team, Marketing leads and the Super Admin', () => {
    setFlags({ 'social-studio': true, ...OFF })
    expect(marketing(mk('MEMBER', 'social'))).toEqual(SOCIAL)
    expect(marketing(mk('TEAM_LEAD', 'content'))).toEqual(SOCIAL)
    expect(marketing(mk('SUPER_ADMIN', null, null))).toEqual(SOCIAL)
    // Someone of Content or SEO who is in no social project has no Marketing screens left in the menu.
    expect(marketing(mk('MEMBER', 'content'))).toEqual([])
    expect(marketing(mk('MEMBER', 'seo'))).toEqual([])
    expect(filterNav({ ...mk('MEMBER', 'content'), permissions: [] }).some((g) => (g as { title?: string }).title === 'Marketing')).toBe(false)
  })

  it('opens for anyone who is in a social project, whatever their department or its own menu', () => {
    setFlags({ 'social-studio': true, ...OFF })
    const designer = mk('MEMBER', null, 'ITAD')
    expect(marketing(designer)).toEqual([])
    expect(marketing(designer, { socialMember: true })).toEqual(SOCIAL)
    expect(marketing(mk('MEMBER', 'content'), { socialMember: true })).toEqual(SOCIAL)
    // A department with its own menu (Department Studio) that has no social block in it.
    expect(marketing(designer, { socialMember: true, blocks: ['dashboard', 'itad-dialer'] })).toEqual(SOCIAL)
    expect(marketing(designer, { blocks: ['dashboard', 'itad-dialer'] })).toEqual([])
    // Not when Marketing is switched off for their company role.
    expect(marketing(designer, { socialMember: true, areasOff: ['marketing'] })).toEqual([])
  })

  it('each part that left the menu comes back with its own switch, and the old menu with the workspace off', () => {
    setFlags({ 'social-studio': true, ...OFF, 'marketing-ads': true })
    expect(marketing(mk('TEAM_LEAD', null))).toEqual([...SOCIAL, '/app/marketing/ads'])
    setFlags({ 'social-studio': true, ...OFF, 'marketing-content': true, 'marketing-seo': true, 'marketing-email': true })
    expect(marketing(mk('TEAM_LEAD', null))).toEqual([...SOCIAL, '/app/marketing/plan', '/app/marketing/content/log', '/app/marketing/blogs', '/app/marketing/content', '/app/marketing/seo', '/app/marketing/email'])
    setFlags({ 'social-studio': false, ...OFF })
    expect(marketing(mk('TEAM_LEAD', null))).toEqual(['/app/marketing/team', '/app/marketing/analytics', '/app/marketing/brands', '/app/marketing/profiles', '/app/marketing/planner', '/app/marketing/social/monthly', '/app/marketing/social/analytics'])
    setFlags({})
  })
})

describe('parts of Metriq a role can switch off', () => {
  it('the app and the server have the same list', async () => {
    const { AREAS } = await import('../lib/permissions')
    const { AREA_APP } = await import(path.resolve(__dirname, '../../../client/src/lib/areas.ts'))
    expect(Object.keys(AREA_APP).sort()).toEqual(AREAS.map((a) => a.key).sort())
    for (const a of AREAS) expect(AREA_APP[a.key], a.key).toEqual([...a.app])
  })
})

describe('department sections (Phase 2)', () => {
  it('the app and the server have the same sections and screens', async () => {
    const { SECTIONS, KIND_INFO } = await import('../lib/sections')
    const client = await import(path.resolve(__dirname, '../../../client/src/lib/sections.ts'))
    expect(client.SECTIONS.map((x: { key: string; kind: string; label: string; app: string[] }) => [x.key, x.kind, x.label, x.app])).toEqual(SECTIONS.map((x) => [x.key, x.kind, x.label, x.app]))
    expect(client.KIND_INFO).toEqual(KIND_INFO)
    for (const name of ['Lead generation', 'Digital marketing', 'Amazon store', 'Warehouse', 'Outbound calling', 'Customer support', 'Finance', 'Sales']) expect(client.kindFromName(name), name).toBe((await import('../lib/sections')).kindFromName(name))
  })

  it('every section screen is a real menu item, and a section that is off leaves the menu', async () => {
    const { NAV_GROUPS } = await import(path.resolve(__dirname, '../../../client/src/components/layout/navConfig.ts')) as { NAV_GROUPS: Group[] }
    const { SECTIONS } = await import('../lib/sections')
    const items = NAV_GROUPS.flatMap((g) => [...g.items, ...(g.subgroups ?? []).flatMap((sg) => sg.items)]).map((i) => i.to)
    for (const sec of SECTIONS) for (const p of sec.app) expect(items.some((i) => i === p.replace(/\$$/, '') || i.startsWith(p + '/')), `${sec.key} ${p}`).toBe(true)
    const sa = { role: 'SUPER_ADMIN', department: null, subDepartment: null, email: 'h@x.example', isDeveloper: false, permissions: [], company: { id: 'other-co', departmentKinds: ['LEAD_GEN', 'INVENTORY'], sectionsOff: [] as string[] } }
    const all = menu(filterNav(sa as unknown as U))
    expect(all).toContain('/app/leadgen/breakdown')
    expect(all).toContain('/app/inventory')
    const off = menu(filterNav({ ...sa, company: { ...sa.company, sectionsOff: ['leadgen-breakdown', 'inv-items'] } } as unknown as U))
    expect(off).not.toContain('/app/leadgen/breakdown')
    expect(off).not.toContain('/app/inventory')
    // Always there: team views and analytics (and Inventory's team screen is not inside the stock list).
    expect(off).toContain('/app/leadgen/team')
    expect(off).toContain('/app/leadgen/analytics')
    expect(off).toContain('/app/inventory/team')
    expect(items.length).toBeGreaterThan(10)
  })
})

describe('the Daily Report', () => {
  it('is in the menu once the owner switches it on: My report for everyone, team and forms for team leads', () => {
    setFlags({ 'daily-report': true })
    const m: U = { role: 'MEMBER', department: 'ITAD', subDepartment: null, email: 'f@x.example', isDeveloper: false }
    const l: U = { role: 'TEAM_LEAD', department: 'ITAD', subDepartment: null, email: 'g@x.example', isDeveloper: false }
    expect(menu(filterNav({ ...m, permissions: [] })).filter((p) => p.startsWith('/app/daily-report'))).toEqual(['/app/daily-report'])
    expect(menu(filterNav({ ...l, permissions: [] })).filter((p) => p.startsWith('/app/daily-report'))).toEqual(['/app/daily-report', '/app/daily-report/team', '/app/daily-report/forms'])
    setFlags({ 'daily-report': false })
    expect(menu(filterNav({ ...l, permissions: [] })).some((p) => p.startsWith('/app/daily-report'))).toBe(false)
  })
})

describe("another company's menu", () => {
  it('leaves out sections for kinds of department the company does not have, and team screens for a personal workspace', () => {
    setFlags({ 'daily-report': true, 'company-settings': true })
    const sa = { role: 'SUPER_ADMIN', department: null, subDepartment: null, email: 'h@x.example', isDeveloper: false, permissions: ['company.settings'], company: { id: 'co-x', kind: 'TEAM', departmentKinds: ['GENERAL'] } }
    const titles = filterNav(sa as unknown as U).map((g) => (g as { title?: string }).title)
    expect(titles).not.toContain('ITAD')
    expect(titles).not.toContain('Marketing')
    expect(titles).toContain('Daily Report')
    const withSales = filterNav({ ...sa, company: { ...sa.company, departmentKinds: ['GENERAL', 'ITAD'] } } as unknown as U).map((g) => (g as { title?: string }).title)
    // The section is there under a name of its own, not 99 Technologies' "ITAD".
    expect(withSales).toEqual(expect.arrayContaining(['Sales calling', 'Quality Assurance']))
    expect(withSales).not.toContain('ITAD')
    const named = filterNav({ ...sa, company: { ...sa.company, departmentKinds: ['GENERAL', 'ITAD'], departmentNames: { ITAD: 'Outbound' } } } as unknown as U).map((g) => (g as { title?: string }).title)
    expect(named).toContain('Outbound')
    const solo = menu(filterNav({ ...sa, company: { id: 'co-y', kind: 'PERSONAL', departmentKinds: [] } } as unknown as U))
    expect(solo).not.toContain('/app/admin/users')
    expect(solo).not.toContain('/app/daily-report/team')
    expect(solo).toContain('/app/daily-report')
    expect(solo).toContain('/app/billing')
  })
})

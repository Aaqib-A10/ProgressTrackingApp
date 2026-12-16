import type { CurrentUser } from '../lib/types'
import { filterNav } from '../components/layout/navConfig'
import type { Guide } from './types'
import { GUIDES_BASICS } from './basics'
import { GUIDES_WORK } from './work'
import { GUIDES_COMPANY } from './company'
import { GUIDES_SALES } from './sales'
import { GUIDES_GROWTH } from './growth'
import { GUIDES_CUSTOM } from './custom'

/**
 * The guides, one for each part of Metriq (guides/types.ts says how one is written). This file is fetched the first
 * time something asks for a guide (guides/lookup.ts), so their text is not part of the app's first download.
 *
 * A new screen in the menu needs a guide that names its address in `paths`: server/src/test/guides.test.ts fails
 * until one does, and it also looks up every name a guide puts in double quotes in the screens' own code.
 */

/** The order of the list: the first day, the company's setup, then the parts in the order of the menu. */
const ORDER = [
  'first-day', 'company-setup', 'dashboard', 'reports', 'my-tasks', 'my-todo', 'notes', 'requests',
  'projects', 'project-content', 'chat', 'calendar', 'daily-report', 'attendance', 'quality', 'feedback', 'people',
  'itad', 'lead-generation', 'leads', 'quotes-invoices', 'ecommerce', 'inventory',
  'social', 'social-tools', 'marketing', 'custom-departments',
  'report-builder', 'import', 'metra', 'connectors', 'admin', 'settings',
]
const place = (g: Guide) => { const i = ORDER.indexOf(g.id); return i < 0 ? ORDER.length : i }

export const GUIDES: Guide[] = [...GUIDES_BASICS, ...GUIDES_WORK, ...GUIDES_COMPANY, ...GUIDES_SALES, ...GUIDES_GROWTH, ...GUIDES_CUSTOM]
  .map((g, i) => ({ g, i })).sort((a, b) => place(a.g) - place(b.g) || a.i - b.i).map((x) => x.g)

export const guideById = (id: string | undefined | null): Guide | null => GUIDES.find((g) => g.id === id) ?? null

/** The guides a person reads first: their first day, and the company's setup for whoever runs the company. */
export const START_HERE = ['first-day', 'company-setup']

const under = (path: string, pathname: string) => pathname === path || pathname.startsWith(`${path}/`)

/** Screens that are opened from inside a part, not from the menu, and have a guide of their own. */
const INSIDE: [RegExp, string][] = [
  [/^\/app\/projects\/[^/]+\/(docs|sheets)(\/|$)/, 'project-content'],
  [/^\/app\/admin\/company\/(departments|blocks)\//, 'custom-departments'],
  [/^\/app\/custom\//, 'custom-departments'],
]

/** Screens that are not in the menu under an address of their own: the guide of the part they belong to. */
const BELONGS: [string, string][] = [
  ['/app/setup', 'company-setup'],
  ['/app/meetings', 'chat'],
  ['/app/members', 'reports'],
  ['/app/team', 'reports'],
  ['/app/profile', 'settings'],
  ['/app/marketing', 'marketing'],
  ['/app/qa', 'quality'],
]

/** The guide of the screen at this address: the one whose menu address is the longest start of it. */
export function guideForPath(pathname: string): Guide | null {
  if (under('/app/guide', pathname)) return null
  for (const [re, id] of INSIDE) if (re.test(pathname)) return guideById(id)
  let best: Guide | null = null
  let len = 0
  for (const g of GUIDES) for (const p of g.paths) if (p.length > len && under(p, pathname)) { best = g; len = p.length }
  if (best) return best
  for (const [start, id] of BELONGS) if (under(start, pathname)) return guideById(id)
  return null
}

/** Screens everyone has that are not in the menu's list. */
const EVERYONE: Record<string, string> = { '/app/settings': 'Settings', '/app/notifications': 'Notifications' }
/** The address that stands for the tools a company made itself (each has an address of its own, made when it is built). */
export const OWN_TOOLS = '/app/custom'

/** This person's menu: the name of every screen in it by address, and the name of the section each one is in. */
export function menuOf(user: CurrentUser): { label: Map<string, string>; section: Map<string, string> } {
  const label = new Map<string, string>(Object.entries(EVERYONE))
  const section = new Map<string, string>()
  for (const g of filterNav(user)) {
    for (const i of g.items) { label.set(i.to, i.label); if (g.title) section.set(i.to, g.title) }
    for (const sg of g.subgroups ?? []) for (const i of sg.items) { label.set(i.to, i.label); section.set(i.to, g.title ? `${g.title} · ${sg.title}` : sg.title) }
  }
  if (user.customBlocks?.length) label.set(OWN_TOOLS, 'Our tools')
  return { label, section }
}

/** Is this guide about a part this person has? */
export function offered(g: Guide, menu: { label: Map<string, string> }): boolean {
  return !!g.always || [...g.paths, ...(g.seenWith ?? [])].some((p) => menu.label.has(p))
}

/** What this person's menu calls the part (a company names its own departments); nothing for the main list. */
export function sectionOf(g: Guide, menu: { section: Map<string, string> }): string | null {
  for (const p of g.paths) { const s = menu.section.get(p); if (s) return s.split(' · ')[0] }
  return null
}

/** Everything a guide says, in small letters, for the search box. */
export function wordsOf(g: Guide): string {
  const parts = [g.title, g.summary, g.what, g.who, ...(g.tips ?? []), ...(g.faq ?? []).flatMap((f) => [f.q, f.a])]
  for (const s of [...(g.setup ? [g.setup] : []), ...g.sections]) parts.push(s.title, s.text ?? '', s.who ?? '', ...(s.steps ?? []))
  return parts.join(' \n ').toLowerCase()
}

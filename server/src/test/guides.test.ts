import { describe, it, expect, beforeAll } from 'vitest'
import path from 'node:path'
import fs from 'node:fs'

// The guides (client/src/guides): one for each part of Metriq. A guide is only worth reading while it is true, so
// this holds every guide to the screens themselves:
//   - every screen of the menu has a guide (a new screen fails here until a guide names its address);
//   - every address a guide names is a screen of the menu;
//   - every name a guide writes in double quotes (a button, a tab, a field) is in the screens' own code, word for
//     word, so a guide cannot name a button that is not there, and a button that is renamed fails here;
//   - the text is plain: no markdown, no dashes as punctuation.
// Loaded by path (the server build must not pull in client files).

type Section = { title: string; text?: string; steps?: string[]; to?: string; who?: string }
type Guide = { id: string; title: string; tone: string; paths: string[]; seenWith?: string[]; always?: boolean; summary: string; what: string; who: string; setup?: Section; sections: Section[]; tips?: string[]; faq?: { q: string; a: string }[] }
type Item = { to: string }
type Group = { items: Item[]; subgroups?: { items: Item[] }[] }

const CLIENT = path.resolve(__dirname, '../../../client/src')
let GUIDES: Guide[]
let guideForPath: (p: string) => Guide | null
let MENU: Set<string>
let SCREENS = ''
/** The name stands on its own in the code: no letter or digit right before or after it. */
const onScreen = (name: string) => new RegExp(`(?<![A-Za-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`).test(SCREENS)

/** Every piece of text of a guide, with where it is. */
function texts(g: Guide): { at: string; text: string }[] {
  const out = [{ at: 'title', text: g.title }, { at: 'summary', text: g.summary }, { at: 'what', text: g.what }, { at: 'who', text: g.who }]
  const sec = (s: Section, at: string) => { out.push({ at: `${at} title`, text: s.title }); if (s.text) out.push({ at: `${at} text`, text: s.text }); if (s.who) out.push({ at: `${at} who`, text: s.who }); (s.steps ?? []).forEach((t, i) => out.push({ at: `${at} step ${i + 1}`, text: t })) }
  if (g.setup) sec(g.setup, 'setup')
  g.sections.forEach((s, i) => sec(s, `section ${i + 1}`))
  ;(g.tips ?? []).forEach((t, i) => out.push({ at: `tip ${i + 1}`, text: t }))
  ;(g.faq ?? []).forEach((f, i) => { out.push({ at: `question ${i + 1}`, text: f.q }); out.push({ at: `answer ${i + 1}`, text: f.a }) })
  return out
}

function readScreens(dir: string): string {
  let out = ''
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (p !== path.join(CLIENT, 'guides')) out += readScreens(p) }
    else if (/\.(tsx|ts)$/.test(e.name)) out += fs.readFileSync(p, 'utf8') + '\n'
  }
  return out
}

beforeAll(async () => {
  const guides = await import(path.join(CLIENT, 'guides/index.ts'))
  GUIDES = guides.GUIDES
  guideForPath = guides.guideForPath
  const nav = await import(path.join(CLIENT, 'components/layout/navConfig.ts'))
  MENU = new Set((nav.NAV_GROUPS as Group[]).flatMap((g) => [...g.items, ...(g.subgroups ?? []).flatMap((s) => s.items)]).map((i) => i.to))
  // The screens' code, with the ways JSX writes an apostrophe, an ampersand and a quote read as the sign itself.
  const raw = readScreens(CLIENT)
  SCREENS = raw + raw.replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\\'/g, "'")
}, 60_000)

describe('the guides', () => {
  it('each have their own name, a tone of the theme and enough to read', () => {
    const ids = GUIDES.map((g) => g.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const g of GUIDES) {
      expect(g.id, g.id).toMatch(/^[a-z][a-z0-9-]*$/)
      expect(['indigo', 'sky', 'emerald', 'amber', 'rose', 'violet'], g.id).toContain(g.tone)
      expect(g.summary.length, `${g.id}: the summary is one short sentence`).toBeLessThanOrEqual(140)
      expect(g.sections.length, `${g.id}: at least three things it shows how to do`).toBeGreaterThanOrEqual(3)
      expect(g.always || g.paths.length > 0 || (g.seenWith ?? []).length > 0, `${g.id}: says which screens it is about`).toBe(true)
      for (const s of g.sections) expect((s.steps ?? []).length > 0 || !!s.text, `${g.id}: "${s.title}" says something`).toBe(true)
    }
  })

  it('name only screens that are in the menu', () => {
    // Settings and notifications are for everyone; /app/custom stands for the tools a company made itself.
    const ok = (p: string) => MENU.has(p) || p === '/app/settings' || p === '/app/notifications' || p === '/app/custom'
    const wrong: string[] = []
    for (const g of GUIDES) {
      for (const p of [...g.paths, ...(g.seenWith ?? [])]) if (!ok(p)) wrong.push(`${g.id}: ${p}`)
      for (const s of [...(g.setup ? [g.setup] : []), ...g.sections]) if (s.to && !ok(s.to)) wrong.push(`${g.id}, "${s.title}": ${s.to}`)
    }
    expect(wrong).toEqual([])
  })

  it('cover every screen of the menu', () => {
    const without = [...MENU].filter((p) => !guideForPath(p))
    expect(without, 'a screen of the menu without a guide: name its address in the `paths` of a guide in client/src/guides').toEqual([])
  })

  it('quote only names that are on the screens, word for word', () => {
    const missing: string[] = []
    for (const g of GUIDES) for (const { at, text } of texts(g)) {
      const quotes = (text.match(/"/g) ?? []).length
      if (quotes % 2) { missing.push(`${g.id}, ${at}: an odd number of double quotes`); continue }
      for (const m of text.matchAll(/"([^"]+)"/g)) if (!onScreen(m[1])) missing.push(`${g.id}, ${at}: "${m[1]}"`)
    }
    expect(missing, 'a name in double quotes that no screen has: copy it from the screen, or write it without quotes').toEqual([])
  })

  it('are written plainly: no markdown, no dashes as punctuation', () => {
    const bad: string[] = []
    for (const g of GUIDES) for (const { at, text } of texts(g)) {
      if (/\*\*|`|\]\(|^#|^\s*[-*] /m.test(text)) bad.push(`${g.id}, ${at}: markdown`)
      if (/—|–| - /.test(text)) bad.push(`${g.id}, ${at}: a dash as punctuation`)
      if (/\$\{/.test(text)) bad.push(`${g.id}, ${at}: a placeholder that was never filled`)
      if (!text.trim()) bad.push(`${g.id}, ${at}: empty`)
    }
    expect(bad).toEqual([])
  })
})

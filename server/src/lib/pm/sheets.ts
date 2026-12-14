import type { Prisma } from '@prisma/client'
import { prisma } from '../prisma'

/**
 * Sheets of a project (switch `project-sheets`): spreadsheets worked on inside Metriq, on the project's
 * Sheets tab (backlink lists, content plans, budgets). A sheet belongs to one project and is open to
 * everyone in it; members and project admins write, viewers read.
 *
 *  - THE WORKBOOK is kept whole, as the editor has it (every tab, cell, formula, format, filter, rule).
 *    The server does not understand formulas: it checks the shape and the size, empties links that would
 *    run code, counts the tabs and filled cells, and reads the words out for search and for Metra.
 *  - ONE WRITER AT A TIME, like the documents: whoever is working holds the sheet (editingBy) and shows a
 *    sign of life every 30 seconds; after 90 seconds without one, someone else can write. Everyone else
 *    reads what was saved last, and a save names the version it started from, so nothing is written over
 *    without the writer being told.
 *  - EARLIER VERSIONS: before a save writes over what is there, that state is kept (PmSheetVersion) when
 *    the last kept one is older than ten minutes or the work was someone else's; the newest 40 are kept.
 *  - TRASH: a deleted sheet stays 30 days (with its versions) and is then removed for good by the nightly
 *    clean-up (lib/cleanup.ts).
 */

export const SHEET_MAX_BYTES = 10 * 1024 * 1024
export const SHEET_MAX_TABS = 200
export const SHEET_TEXT_MAX = 40_000
export const SHEETS_PER_PROJECT = 500
export const SHEET_EDITING_MS = 90_000
export const VERSION_GAP_MS = 10 * 60_000
export const VERSION_KEEP = 40
export const VERSION_KEEP_MIN = 3
export const VERSION_KEEP_BYTES = 60 * 1024 * 1024
export const SHEET_TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

/** Something the person can put right (422), not a crash. */
export class SheetError extends Error {}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
/** The object's own entry under that name (never something every object has, like "__proto__" or "constructor"). */
const own = (o: Obj, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined)

/** Who is working in it now (null when nobody, or their last sign of life is too old). */
export function sheetEditingNow(sheet: { editingById: string | null; editingAt: Date | null }, now = Date.now()): string | null {
  return sheet.editingById && sheet.editingAt && now - sheet.editingAt.getTime() < SHEET_EDITING_MS ? sheet.editingById : null
}

const BAD_LINK = /^\s*(javascript|vbscript|data)\s*:/i
const LINK_KEYS = new Set(['url', 'payload', 'link', 'href'])
/** The same, inside the text a part of the editor keeps as one string (its own JSON). */
const BAD_LINK_IN_TEXT = /("(?:url|payload|link|href)"\s*:\s*")\s*(?:javascript|vbscript|data)\s*:[^"]*/gi

// What the database does not take inside text: a NUL character, and half of a two-part character (an emoji cut in two).
const NOT_TEXT = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g
const NOT_TEXT_ONCE = new RegExp(NOT_TEXT.source)
export const wellFormed = (s: string): string => s.replace(NOT_TEXT, '')
// A browser reads "java<tab>script:" as "javascript:", so the check is made without spaces and control characters.
const badLink = (s: string): boolean => BAD_LINK.test(s.replace(/[\u0000-\u0020]+/g, ''))
const MAX_DEPTH = 60

/**
 * Make every piece of text in the workbook safe to keep, wherever it sits: a link that would run code when it
 * is clicked is emptied, and characters the database refuses are taken out (one of them would otherwise make
 * every save of the sheet fail).
 */
function scrub(v: unknown, depth = 0): void {
  if (!v || typeof v !== 'object') return
  if (depth > MAX_DEPTH) throw new SheetError('This is not a spreadsheet Metriq can keep')
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const x: unknown = v[i]
      if (typeof x === 'string') v[i] = wellFormed(x)
      else scrub(x, depth + 1)
    }
    return
  }
  const o = v as Obj
  for (const k of Object.keys(o)) {
    if (k === '__proto__' || NOT_TEXT_ONCE.test(k)) { delete o[k]; continue }
    const x = o[k]
    if (typeof x === 'string') o[k] = LINK_KEYS.has(k) && badLink(x) ? '' : wellFormed(x)
    else scrub(x, depth + 1)
  }
}

const numericKeys = (o: Obj): number[] => Object.keys(o).filter((k) => /^\d+$/.test(k)).map(Number).filter((n) => Number.isSafeInteger(n)).sort((a, b) => a - b)

/** What a cell says, as plain words. */
function cellText(c: unknown): string {
  if (!isObj(c)) return ''
  const p = c.p
  if (isObj(p) && isObj(p.body) && typeof p.body.dataStream === 'string') return p.body.dataStream.replace(/[\r\n]+/g, ' ').trim()
  const v = c.v
  if (typeof v === 'string') return v.replace(/\s+/g, ' ').trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return ''
}
const filled = (c: unknown): boolean => isObj(c) && (!!cellText(c) || (typeof c.f === 'string' && !!c.f) || (typeof c.si === 'string' && !!c.si))

/** A, B ... Z, AA: the letter of a column. */
export function columnLetter(n: number): string {
  let s = ''
  for (let i = n; i >= 0; i = Math.floor(i / 26) - 1) s = String.fromCharCode(65 + (i % 26)) + s
  return s
}

export interface SheetStats { tabs: number; cells: number; text: string }

/**
 * The tabs, the filled cells, and the words for search and Metra: tab by tab, row by row, each value
 * under the heading of its column (the first filled row of the tab), so a row still says what it is
 * when it is read on its own.
 */
export function statsOf(data: Obj): SheetStats {
  const sheets = isObj(data.sheets) ? data.sheets : {}
  const order = Array.isArray(data.sheetOrder) ? (data.sheetOrder as unknown[]).filter((x): x is string => typeof x === 'string') : Object.keys(sheets)
  let cells = 0
  let text = ''
  let full = false
  const add = (line: string) => {
    if (full) return
    if (text.length + line.length + 1 > SHEET_TEXT_MAX) { full = true; text += '\n(The rest of the sheet is left out here.)'; return }
    text += (text ? '\n' : '') + line
  }
  for (const id of order) {
    const tab = own(sheets, id)
    if (!isObj(tab)) continue
    const rows = isObj(tab.cellData) ? tab.cellData : {}
    let head: Map<number, string> | null = null
    let said = false
    for (const r of numericKeys(rows)) {
      const row = rows[String(r)]
      if (!isObj(row)) continue
      const parts: [number, string][] = []
      for (const c of numericKeys(row)) {
        const cell = row[String(c)]
        if (filled(cell)) cells++
        const t = cellText(cell)
        if (t) parts.push([c, t.length > 400 ? `${wellFormed(t.slice(0, 400))}...` : t])
      }
      if (!parts.length) continue
      if (!said) { add(`Tab "${typeof tab.name === 'string' ? tab.name : id}":`); said = true }
      if (!head) {
        head = new Map(parts)
        add(`Columns (row ${r + 1}): ${parts.map(([, t]) => t).join(' | ')}`)
        continue
      }
      const h = head
      add(`Row ${r + 1}: ${parts.map(([c, t]) => `${h.get(c) ?? columnLetter(c)}: ${t}`).join(' | ')}`)
    }
  }
  return { tabs: order.filter((id) => isObj(own(sheets, id))).length, cells, text }
}

export interface CleanSheet { data: Obj; bytes: number; stats: SheetStats }

/** Check what the editor sent and make it safe to keep. Throws SheetError with words for the person. */
export function cleanWorkbook(raw: unknown): CleanSheet {
  if (!isObj(raw) || !isObj(raw.sheets)) throw new SheetError('This is not a spreadsheet Metriq can keep')
  // First of all, so that everything below (the tabs, their order, the size) is said of what is kept.
  scrub(raw)
  const sheets = raw.sheets
  const ids = Object.keys(sheets)
  if (!ids.length) throw new SheetError('A spreadsheet needs at least one tab')
  if (ids.length > SHEET_MAX_TABS) throw new SheetError(`A spreadsheet takes ${SHEET_MAX_TABS} tabs at most`)
  for (const id of ids) if (!isObj(sheets[id])) throw new SheetError('This is not a spreadsheet Metriq can keep')
  const order: string[] = []
  for (const x of Array.isArray(raw.sheetOrder) ? raw.sheetOrder : []) if (typeof x === 'string' && isObj(own(sheets, x)) && !order.includes(x)) order.push(x)
  for (const id of ids) if (!order.includes(id)) order.push(id)
  const data: Obj = { ...raw, sheets, sheetOrder: order, styles: isObj(raw.styles) ? raw.styles : {} }
  if (Array.isArray(data.resources)) {
    // What an add-on of the editor keeps (links, filters, notes) is JSON written as text: it is read, cleaned like
    // everything else, and written back, so a link cannot hide behind an escape ("\u006aavascript:").
    for (const r of data.resources) {
      if (!isObj(r) || typeof r.data !== 'string' || !r.data) continue
      let inner: unknown
      try { inner = JSON.parse(r.data) } catch { r.data = r.data.replace(BAD_LINK_IN_TEXT, '$1'); continue }
      if (inner && typeof inner === 'object') { scrub(inner); r.data = JSON.stringify(inner) }
    }
  }
  const bytes = Buffer.byteLength(JSON.stringify(data))
  if (bytes > SHEET_MAX_BYTES) {
    throw new SheetError(`This sheet is too big to save: ${(bytes / 1024 / 1024).toFixed(1)} MB, and the most is ${SHEET_MAX_BYTES / 1024 / 1024} MB. Take out a tab or some rows, or split it into two sheets.`)
  }
  return { data, bytes, stats: statsOf(data) }
}

/** A new, empty workbook: one tab. The editor fills in everything else by itself. */
export function blankWorkbook(name: string): Obj {
  return { id: '', name, appVersion: '', locale: 'enUS', styles: {}, sheetOrder: ['sheet-1'], sheets: { 'sheet-1': { id: 'sheet-1', name: 'Sheet1', rowCount: 1000, columnCount: 26 } } }
}

export const cleanSheetName = (raw: string): string => wellFormed(raw.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)).trim()

type Stored = { id: string; revision: number; cells: number; updatedById: string | null; updatedAt: Date }

/**
 * Keep what the sheet holds now as an earlier version, if it is worth keeping: it has something in it, it is
 * not kept already, and either the last kept version is older than ten minutes, or it is someone else's work
 * that is about to be written over, or `always` (before a version is put back, before a forced save).
 */
export async function keepVersion(sheet: Stored, nextAuthorId: string, opts: { always?: boolean; label?: string } = {}): Promise<boolean> {
  if (!sheet.cells && !opts.always) return false
  const last = await prisma.pmSheetVersion.findFirst({ where: { sheetId: sheet.id }, orderBy: { createdAt: 'desc' }, select: { revision: true, createdAt: true } })
  if (last?.revision === sheet.revision) return false
  const due = !last || Date.now() - last.createdAt.getTime() > VERSION_GAP_MS
  const others = !!sheet.updatedById && sheet.updatedById !== nextAuthorId
  if (!opts.always && !due && !others) return false
  const now = await prisma.pmSheet.findUnique({ where: { id: sheet.id }, select: { data: true, revision: true, bytes: true, tabs: true, cells: true, updatedById: true, updatedAt: true } })
  if (!now || now.revision !== sheet.revision) return false
  await prisma.pmSheetVersion.create({
    select: { id: true },
    data: { sheetId: sheet.id, revision: now.revision, data: now.data as Prisma.InputJsonValue, bytes: now.bytes, tabs: now.tabs, cells: now.cells, savedById: now.updatedById, savedAt: now.updatedAt, label: opts.label ?? null },
  })
  await pruneVersions(sheet.id)
  return true
}

/** The newest 40 stay (and no more than 60 MB of them, but always the newest three). */
export async function pruneVersions(sheetId: string): Promise<void> {
  const rows = await prisma.pmSheetVersion.findMany({ where: { sheetId }, orderBy: { createdAt: 'desc' }, select: { id: true, bytes: true } })
  const drop: string[] = []
  let sum = 0
  rows.forEach((v, i) => {
    sum += v.bytes
    if (i >= VERSION_KEEP || (i >= VERSION_KEEP_MIN && sum > VERSION_KEEP_BYTES)) drop.push(v.id)
  })
  if (drop.length) await prisma.pmSheetVersion.deleteMany({ where: { id: { in: drop } } })
}

export type SaveOutcome =
  | { ok: true; revision: number; savedAt: Date; bytes: number; tabs: number; cells: number }
  | { ok: false; revision: number; updatedById: string | null; updatedAt: Date; taken?: boolean }

/**
 * Write the workbook. `base` is the version the writer started from: if the sheet moved on since (someone
 * else saved, or a version was put back) nothing is written and the caller is told, unless `force`.
 * One save at a time per sheet (a lock inside the database), so two saves never cross.
 */
export async function saveSheet(sheetId: string, authorId: string, clean: CleanSheet, opts: { base: number; force?: boolean }): Promise<SaveOutcome> {
  const before = await prisma.pmSheet.findUnique({ where: { id: sheetId }, select: { id: true, revision: true, cells: true, updatedById: true, updatedAt: true } })
  if (!before) throw new SheetError('This sheet is gone')
  if (before.revision !== opts.base && !opts.force) return { ok: false, revision: before.revision, updatedById: before.updatedById, updatedAt: before.updatedAt }
  await keepVersion(before, authorId, { always: !!opts.force && before.revision !== opts.base })
  const now = new Date()
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pm-sheet:${sheetId}`}))`
    // The row is held until this save is written: a take-over that arrives now waits for it and then stands,
    // so this save cannot put the first person's name back over it.
    await tx.$queryRaw`SELECT 1 FROM "PmSheet" WHERE "id" = ${sheetId} FOR UPDATE`
    const cur = await tx.pmSheet.findUnique({ where: { id: sheetId }, select: { revision: true, updatedById: true, updatedAt: true, editingById: true, editingAt: true } })
    if (!cur) throw new SheetError('This sheet is gone')
    // Someone took the sheet over while this save was on its way: it is theirs now, and this save does not take it back.
    const holder = sheetEditingNow(cur, now.getTime())
    if (holder && holder !== authorId) return { ok: false as const, taken: true, revision: cur.revision, updatedById: cur.updatedById, updatedAt: cur.updatedAt }
    if (cur.revision !== opts.base && !opts.force) return { ok: false as const, revision: cur.revision, updatedById: cur.updatedById, updatedAt: cur.updatedAt }
    const saved = await tx.pmSheet.update({
      where: { id: sheetId },
      data: {
        data: clean.data as Prisma.InputJsonValue, revision: cur.revision + 1, bytes: clean.bytes, tabs: clean.stats.tabs, cells: clean.stats.cells,
        textContent: clean.stats.text || null, updatedById: authorId, updatedAt: now, editingById: authorId, editingAt: now,
      },
      select: { revision: true },
    })
    return { ok: true as const, revision: saved.revision, savedAt: now, bytes: clean.bytes, tabs: clean.stats.tabs, cells: clean.stats.cells }
  }, { timeout: 30_000, maxWait: 10_000 })
}

/** Sheets that have been in the Trash for 30 days go for good (their versions with them). */
export async function purgeOldSheetTrash(now = new Date()): Promise<number> {
  // One by one by its id (there are never many). Metra dropped what it had read of a sheet when it went to the Trash.
  const old = await prisma.pmSheet.findMany({ where: { deletedAt: { lt: new Date(now.getTime() - SHEET_TRASH_DAYS * DAY) } }, select: { id: true } })
  let n = 0
  for (const s of old) if (await prisma.pmSheet.delete({ where: { id: s.id }, select: { id: true } }).catch(() => null)) n++
  return n
}

export const trashDaysLeft = (deletedAt: Date, now = Date.now()): number => Math.max(0, Math.ceil((deletedAt.getTime() + SHEET_TRASH_DAYS * DAY - now) / DAY))

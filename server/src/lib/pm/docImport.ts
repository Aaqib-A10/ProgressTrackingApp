/**
 * Bringing old work in: a Google Sheet or Excel file that lists a website's pages (with a link to
 * each page's Google Doc), and the Google Docs themselves.
 *
 * Nothing here saves anything. A sheet is read into rows and a guess of what each row is (a
 * section, a page, or neither) which the person checks on screen before anything is made.
 *
 * Google files are fetched only from Google's own hosts, by the file's id (never by the address
 * the person pasted), and only when the file is shared with "Anyone with the link".
 */
import JSZip from 'jszip'
import { HttpError } from './access'

const MAX_BYTES = 26 * 1024 * 1024
const MAX_ROWS = 3000
const MAX_COLS = 16
const MAX_TABS = 40

// ---------- Google ----------

export type GoogleKind = 'spreadsheets' | 'document'

/** The id inside a Google Sheets or Docs address (null when it is not one). */
export function googleId(url: string, kind: GoogleKind): string | null {
  const m = new RegExp(`docs\\.google\\.com/${kind}/(?:u/\\d+/)?d/([A-Za-z0-9_-]{20,120})`).exec(String(url ?? ''))
  return m ? m[1] : null
}

const googleHost = (h: string): boolean => h === 'docs.google.com' || h.endsWith('.google.com') || h.endsWith('.googleusercontent.com')

const NOT_SHARED = 'Google did not give that file. Share it with "Anyone with the link" (Viewer), or download it and add the file here'

/** The file's name as Google sends it with the download. */
function nameFromHeader(h: string | null): string | null {
  if (!h) return null
  const star = /filename\*=UTF-8''([^;]+)/i.exec(h)
  if (star) { try { return decodeURIComponent(star[1]) } catch { /* the plain one below */ } }
  const plain = /filename="?([^";]+)"?/i.exec(h)
  return plain ? plain[1] : null
}

/** A Google Sheet as .xlsx, or a Google Doc as .docx. */
export async function fetchGoogle(kind: GoogleKind, id: string, fetcher: typeof fetch = fetch): Promise<{ buf: Buffer; name: string | null }> {
  if (!/^[A-Za-z0-9_-]{20,120}$/.test(id)) throw new HttpError(422, 'That is not a Google file address')
  let url = `https://docs.google.com/${kind}/d/${id}/export?format=${kind === 'spreadsheets' ? 'xlsx' : 'docx'}`
  const stop = AbortSignal.timeout(25_000)
  try {
    for (let hop = 0; hop < 6; hop++) {
      const u = new URL(url)
      if (u.protocol !== 'https:' || !googleHost(u.hostname)) throw new HttpError(422, NOT_SHARED)
      const res = await fetcher(url, { redirect: 'manual', signal: stop, headers: { accept: '*/*' } })
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get('location')
        if (!next) throw new HttpError(422, NOT_SHARED)
        url = new URL(next, url).toString()
        // Sent to the sign-in page: the file is private.
        if (new URL(url).hostname === 'accounts.google.com') throw new HttpError(422, NOT_SHARED)
        continue
      }
      if (!res.ok) throw new HttpError(422, res.status === 404 ? 'Google has no file at that address' : NOT_SHARED)
      const declared = Number(res.headers.get('content-length') ?? 0)
      if (declared > MAX_BYTES) throw new HttpError(413, 'That file is too big to bring in (over 26 MB)')
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > MAX_BYTES) throw new HttpError(413, 'That file is too big to bring in (over 26 MB)')
      // A real export is a zip ("PK"); anything else is a page asking to sign in.
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new HttpError(422, NOT_SHARED)
      const name = nameFromHeader(res.headers.get('content-disposition'))
      return { buf, name: name ? name.replace(/\.(xlsx|docx)$/i, '') : null }
    }
    throw new HttpError(422, NOT_SHARED)
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(502, 'Google could not be reached just now. Try again, or download the file and add it here')
  }
}

// ---------- Reading an .xlsx ----------

export interface SheetRow { n: number; cells: string[]; links: (string | null)[] }
export interface SheetTab { name: string; rows: SheetRow[]; cols: number }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unxml = (s: string): string => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '' }
  return ENT[e] ?? m
})
const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)
  return m ? unxml(m[1]) : null
}
/** All the text inside the <t> tags of a piece of XML (phonetic hints left out). */
const tText = (xml: string): string => {
  let out = ''
  const body = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '')
  for (const m of body.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)) out += unxml(m[1])
  return out
}
/** "B12" → column 1 (A = 0). */
const colOf = (ref: string): number => {
  let n = 0
  for (const ch of ref.toUpperCase()) { if (ch < 'A' || ch > 'Z') break; n = n * 26 + (ch.charCodeAt(0) - 64) }
  return n - 1
}
const rowOf = (ref: string): number => Number(/\d+/.exec(ref)?.[0] ?? 0)
const clean = (s: string): string => s.replace(/\r/g, '').replace(/[ \t ]+/g, ' ').trim().slice(0, 2000)
const safeLink = (u: string | null | undefined): string | null => {
  if (!u) return null
  const t = u.trim()
  return /^https?:\/\//i.test(t) && t.length <= 2000 ? t : null
}

async function text(zip: JSZip, path: string): Promise<string | null> {
  const f = zip.file(path.replace(/^\//, ''))
  if (!f) return null
  // A zip can claim to be small and unpack huge: nothing over 60 MB of XML is read.
  const s = await f.async('string')
  if (s.length > 60 * 1024 * 1024) throw new HttpError(413, 'That spreadsheet is too big to bring in')
  return s
}

/** `xl/worksheets/sheet1.xml` + `../drawings/x.xml` → `xl/drawings/x.xml`. */
function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const p of target.split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p) }
  return parts.join('/')
}

async function relsOf(zip: JSZip, path: string): Promise<Map<string, { target: string; external: boolean }>> {
  const dir = path.split('/').slice(0, -1).join('/')
  const file = path.split('/').pop()!
  const xml = await text(zip, `${dir}/_rels/${file}.rels`)
  const out = new Map<string, { target: string; external: boolean }>()
  if (!xml) return out
  for (const m of xml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = attr(m[1], 'Id'); const target = attr(m[1], 'Target')
    if (id && target) out.set(id, { target, external: attr(m[1], 'TargetMode') === 'External' })
  }
  return out
}

/** The tabs of an .xlsx: every row's words, and the web address behind a cell that has one. */
export async function readWorkbook(buf: Buffer): Promise<SheetTab[]> {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new HttpError(415, 'Only Excel files (.xlsx). Save an old .xls or a .csv file as .xlsx first')
  if (buf.length > MAX_BYTES) throw new HttpError(413, 'That file is too big to bring in (over 26 MB)')
  let zip: JSZip
  try { zip = await JSZip.loadAsync(buf) } catch { throw new HttpError(422, 'That file could not be read as an Excel file (.xlsx)') }
  const book = await text(zip, 'xl/workbook.xml')
  if (!book) throw new HttpError(422, 'That file could not be read as an Excel file (.xlsx)')
  const bookRels = await relsOf(zip, 'xl/workbook.xml')

  const shared: string[] = []
  const sst = await text(zip, 'xl/sharedStrings.xml')
  if (sst) for (const m of sst.matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>|<(?:\w+:)?si\b[^>]*\/>/g)) shared.push(m[1] ? tText(m[1]) : '')

  const tabs: SheetTab[] = []
  for (const m of book.matchAll(/<(?:\w+:)?sheet\b([^>]*)\/?>/g)) {
    if (tabs.length >= MAX_TABS) break
    const name = clean(attr(m[1], 'name') ?? '') || `Sheet ${tabs.length + 1}`
    if (attr(m[1], 'state') === 'veryHidden') continue
    const rid = attr(m[1], 'r:id') ?? attr(m[1], 'id')
    const rel = rid ? bookRels.get(rid) : undefined
    if (!rel || rel.external) continue
    const path = resolvePath('xl/workbook.xml', rel.target)
    const xml = await text(zip, path)
    if (!xml) continue
    const rels = await relsOf(zip, path)

    // The address behind each cell that has one (a link, or a Google "chip" of a document).
    const linkAt = new Map<string, string>()
    for (const h of xml.matchAll(/<(?:\w+:)?hyperlink\b([^>]*)\/?>/g)) {
      const ref = attr(h[1], 'ref'); const id = attr(h[1], 'r:id')
      const target = safeLink(id ? rels.get(id)?.target : null)
      if (!ref || !target) continue
      const [from, to] = ref.split(':')
      if (!to) { linkAt.set(from.toUpperCase(), target); continue }
      // A link over a block of cells: every cell of it (blocks are small in practice; capped).
      const r0 = rowOf(from), r1 = rowOf(to), c0 = colOf(from), c1 = colOf(to)
      for (let r = r0; r <= r1 && r - r0 < 200; r++) for (let c = c0; c <= c1 && c - c0 < MAX_COLS; c++) linkAt.set(`${colName(c)}${r}`, target)
    }

    const rows: SheetRow[] = []
    let cols = 0
    for (const r of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      if (rows.length >= MAX_ROWS) break
      const cells: string[] = []
      const links: (string | null)[] = []
      let n = Number(attr(r[1], 'r') ?? 0)
      let next = 0
      for (const c of r[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = attr(c[1], 'r')
        const col = ref ? colOf(ref) : next
        next = col + 1
        if (ref && !n) n = rowOf(ref)
        if (col < 0 || col >= MAX_COLS) continue
        const inner = c[2] ?? ''
        const type = attr(c[1], 't')
        const v = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner)?.[1]
        let value = ''
        if (type === 's') value = shared[Number(v)] ?? ''
        else if (type === 'inlineStr') value = tText(inner)
        else if (type === 'b') value = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : ''
        else if (v !== undefined) value = unxml(v)
        let link = ref ? linkAt.get(ref.toUpperCase()) ?? null : null
        // =HYPERLINK("address", "words")
        const f = /<(?:\w+:)?f\b[^>]*>([\s\S]*?)<\/(?:\w+:)?f>/.exec(inner)?.[1]
        if (!link && f) link = safeLink(/HYPERLINK\(\s*"([^"]+)"/i.exec(unxml(f))?.[1])
        // An address typed as the cell's own words.
        if (!link) link = safeLink(/^https?:\/\/\S+$/i.test(value.trim()) ? value.trim() : null)
        while (cells.length <= col) { cells.push(''); links.push(null) }
        cells[col] = clean(value); links[col] = link
      }
      if (!cells.some((x) => x) && !links.some((x) => x)) continue
      cols = Math.max(cols, cells.length)
      rows.push({ n: n || rows.length + 1, cells, links })
    }
    for (const row of rows) while (row.cells.length < cols) { row.cells.push(''); row.links.push(null) }
    tabs.push({ name, rows, cols })
  }
  if (!tabs.length) throw new HttpError(422, 'That spreadsheet has no tabs that could be read')
  return tabs
}

function colName(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

// ---------- Guessing what each row is ----------

export type RowKind = 'SECTION' | 'PAGE' | 'SKIP'
export interface GuessedRow {
  /** Where it sits in the sheet: "row:column" (one row can hold several documents side by side). */
  id: string
  n: number
  kind: RowKind
  name: string
  /** The section a page falls under (the last section row above it, or its column's heading). */
  section: string | null
  /** Set when the section comes from the heading over the page's column (it stays, whatever the rows above become). */
  columnSection: string | null
  docUrl: string | null
  /** A Google Doc we can fetch (the other links are kept as the page's address only). */
  googleDoc: boolean
  metaTitle: string | null
  metaDescription: string | null
  pageUrl: string | null
  reviewed: boolean
  note: string | null
}
export interface GuessedTab { name: string; pages: number; sections: number; withDoc: number; reviewed: number; rows: GuessedRow[] }

const isDocLink = (u: string | null | undefined): boolean => !!u && /docs\.google\.com\/document\//.test(u)
const YES = /^(yes|y|done|true|✓|✔|☑|approved|reviewed|rev(ie|ei)w(ed)?\s*done|ok|complete|completed|live|published)$/i
const HEAD = {
  metaTitle: /^(meta|seo)\s*title|^title\s*tag/i,
  metaDescription: /^(meta|seo)\s*desc/i,
  review: /review|approved|sign.?off|checked/i,
  pageUrl: /^(page\s*)?(url|link|address)$|^live\s*(url|link)|^slug$/i,
  name: /^(page|pages|page\s*name|name|title|topic|blog|blog\s*title|content|document|file|services?)s?$/i,
}
const shouts = (s: string): boolean => s.length <= 60 && s === s.toUpperCase() && /[A-Z]/.test(s)

/**
 * A sheet of pages, read: what each row is. The person corrects it on screen before anything is made.
 *
 * What the sheets we have seen look like: the page's name in one column and a link to its Google
 * Doc in the next (or the link on the name itself); a row with only a name is a heading ("SERVICES",
 * "Blog"); some sheets write "Review Done" beside a page, some have "Meta Title" and "Meta
 * Description" columns, and some lay documents out side by side under a row of headings.
 */
export function guessTab(tab: SheetTab): GuessedTab {
  const cols = tab.cols
  const linkCount = Array.from({ length: cols }, () => 0)
  const textOnly = Array.from({ length: cols }, () => 0)
  const yesCount = Array.from({ length: cols }, () => 0)
  for (const r of tab.rows) for (let c = 0; c < cols; c++) {
    if (isDocLink(r.links[c])) linkCount[c]++
    else if (r.cells[c]) { textOnly[c]++; if (YES.test(r.cells[c])) yesCount[c]++ }
  }
  const hasDocs = linkCount.some((x) => x > 0)

  // The column names, when one of the first rows gives them.
  const col: { name: number; metaTitle: number | null; metaDescription: number | null; review: number | null; pageUrl: number | null } = { name: -1, metaTitle: null, metaDescription: null, review: null, pageUrl: null }
  let headerAt = -1
  for (let i = 0; i < Math.min(tab.rows.length, 8) && headerAt < 0; i++) {
    const r = tab.rows[i]
    const found: Partial<Record<keyof typeof HEAD, number>> = {}
    for (let c = 0; c < cols; c++) {
      const v = r.cells[c]
      if (!v || r.links[c]) continue
      for (const k of Object.keys(HEAD) as (keyof typeof HEAD)[]) if (found[k] === undefined && HEAD[k].test(v)) { found[k] = c; break }
    }
    if (found.metaTitle !== undefined || found.metaDescription !== undefined || Object.keys(found).length >= 2) {
      headerAt = i
      col.metaTitle = found.metaTitle ?? null; col.metaDescription = found.metaDescription ?? null
      col.review = found.review ?? null; col.pageUrl = found.pageUrl ?? null
      if (found.name !== undefined) col.name = found.name
    }
  }
  // "Review Done" written beside the pages, with no column name.
  if (col.review === null) { const best = yesCount.indexOf(Math.max(...yesCount, 0)); if (yesCount[best] >= 2) col.review = best }
  // The names: the first column that mostly holds plain words (not a marks or meta column).
  if (col.name < 0) {
    const taken = new Set([col.metaTitle, col.metaDescription, col.review, col.pageUrl].filter((x): x is number => x !== null))
    let pick = -1
    for (let c = 0; c < cols && pick < 0; c++) if (!taken.has(c) && (textOnly[c] > 0 || linkCount[c] > 0)) pick = c
    col.name = Math.max(0, pick)
  }
  const meta = new Set([col.metaTitle, col.metaDescription, col.review, col.pageUrl].filter((x): x is number => x !== null))

  // Rows with only a name and no link. Where a sheet writes its headings in capitals, the others are pages still to be written.
  const lone = (r: SheetRow): string | null => {
    const filled = r.cells.map((x, c) => (x && !meta.has(c) ? c : -1)).filter((c) => c >= 0)
    return filled.length === 1 && !r.links.some((x) => x) ? r.cells[filled[0]] : null
  }
  const capsHeadings = tab.rows.filter((r) => { const v = lone(r); return !!v && shouts(v) }).length >= 2

  const rows: GuessedRow[] = []
  let section: string | null = null
  let colHead: (string | null)[] = []
  tab.rows.forEach((r, i) => {
    const at = (c: number | null): string => (c === null || c < 0 ? '' : r.cells[c] ?? '')
    const joined = r.cells.filter((x) => x).join(' · ').slice(0, 200)
    const blank: Omit<GuessedRow, 'id' | 'kind' | 'name'> = { n: r.n, section, columnSection: null, docUrl: null, googleDoc: false, metaTitle: null, metaDescription: null, pageUrl: null, reviewed: false, note: null }
    if (i === headerAt) { rows.push({ ...blank, id: `${r.n}`, kind: 'SKIP', name: joined, section: null, note: 'The column names' }); return }
    const reviewed = YES.test(at(col.review).trim())
    const docCols = r.links.map((x, c) => (isDocLink(x) ? c : -1)).filter((c) => c >= 0)
    const nameCell = at(col.name)
    const nameIsPlain = !!nameCell && !r.links[col.name] && !/^https?:\/\//i.test(nameCell)

    // One document on the row, named in the names column.
    if (docCols.length === 1 && (nameIsPlain || docCols[0] === col.name)) {
      const c = docCols[0]
      const name = (nameIsPlain ? nameCell : at(c)) || 'Untitled page'
      rows.push({ ...blank, id: `${r.n}`, kind: 'PAGE', name: name.slice(0, 200), section: colHead[c] && !nameIsPlain ? colHead[c] : section, columnSection: colHead[c] && !nameIsPlain ? colHead[c] : null, docUrl: r.links[c], googleDoc: true, metaTitle: at(col.metaTitle) || null, metaDescription: at(col.metaDescription) || null, pageUrl: safeLink(col.pageUrl !== null ? r.links[col.pageUrl] ?? at(col.pageUrl) : null), reviewed })
      return
    }
    // Several documents side by side (or one that is not beside a name): each is its own page, named by its own words.
    if (docCols.length) {
      for (const c of docCols) {
        const own = at(c)
        const name = (own && !/^https?:\/\//i.test(own) ? own : nameIsPlain ? nameCell : 'Untitled page').slice(0, 200)
        rows.push({ ...blank, id: `${r.n}:${c}`, kind: 'PAGE', name, section: colHead[c] ?? section, columnSection: colHead[c] ?? null, docUrl: r.links[c], googleDoc: true, reviewed })
      }
      return
    }
    // A row of short headings over documents laid out side by side ("Wisconsin", "Georgia", "Texas"...).
    const plain = r.cells.map((x, c) => (x && !r.links[c] && !meta.has(c) ? c : -1)).filter((c) => c >= 0)
    const next = tab.rows[i + 1]
    if (plain.length >= 3 && plain.every((c) => r.cells[c].length <= 40) && next && next.links.filter((x) => isDocLink(x)).length >= 2) {
      colHead = r.cells.map((x, c) => (plain.includes(c) ? x : null))
      rows.push({ ...blank, id: `${r.n}`, kind: 'SKIP', name: joined, note: 'Headings of the columns below (used as sections)' })
      return
    }
    const alone = lone(r)
    if (alone && hasDocs && (capsHeadings ? shouts(alone) : alone.length <= 60)) {
      section = alone.replace(/\s*:\s*$/, '').slice(0, 60)
      colHead = []
      rows.push({ ...blank, id: `${r.n}`, kind: 'SECTION', name: section, section: null })
      return
    }
    const name = (nameIsPlain ? nameCell : alone ?? '').slice(0, 200)
    if (!name) { rows.push({ ...blank, id: `${r.n}`, kind: 'SKIP', name: joined, note: 'No page name' }); return }
    // A page that is listed but has no document yet: made empty, if the person keeps it.
    const other = r.links.find((x) => x) ?? null
    rows.push({ ...blank, id: `${r.n}`, kind: 'PAGE', name, docUrl: other, metaTitle: at(col.metaTitle) || null, metaDescription: at(col.metaDescription) || null, pageUrl: safeLink(col.pageUrl !== null ? r.links[col.pageUrl] ?? at(col.pageUrl) : null), reviewed, note: other ? 'The link is not a Google Doc: the page is made empty' : 'No document linked: the page is made empty' })
  })
  const pages = rows.filter((x) => x.kind === 'PAGE')
  return { name: tab.name, pages: pages.length, sections: rows.filter((x) => x.kind === 'SECTION').length, withDoc: pages.filter((x) => x.googleDoc).length, reviewed: pages.filter((x) => x.reviewed).length, rows }
}

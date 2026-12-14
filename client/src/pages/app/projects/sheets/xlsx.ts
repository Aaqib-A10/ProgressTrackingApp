import ExcelJS from 'exceljs'
import Papa from 'papaparse'

/**
 * Excel and CSV files in and out of a sheet. All of it runs in the browser: a file that is brought in is read
 * here and only the finished workbook goes to the server; a download is written here from what is on screen.
 *
 * Kept both ways: every tab with its name, colour and order, values, formulas, number and date formats, fonts,
 * fills, borders, alignment and wrapping, merged cells, column widths and row heights, hidden rows, columns
 * and tabs, frozen rows and columns, links, and the filter row. Left out: charts, pictures, pivot tables,
 * macros and comments of an Excel file (the editor has none of them), and colour rules.
 */

type Obj = Record<string, unknown>
export interface CellJson { v?: string | number | boolean; t?: number; f?: string; si?: string; s?: string | Obj; p?: Obj }
export interface TabJson {
  id: string; name: string; tabColor?: string; hidden?: number; rowCount: number; columnCount: number
  defaultColumnWidth?: number; defaultRowHeight?: number; showGridlines?: number; rightToLeft?: number
  freeze?: { xSplit: number; ySplit: number; startRow: number; startColumn: number }
  mergeData?: { startRow: number; endRow: number; startColumn: number; endColumn: number }[]
  cellData: Record<number, Record<number, CellJson>>
  rowData?: Record<number, { h?: number; hd?: number }>
  columnData?: Record<number, { w?: number; hd?: number }>
}
export interface WorkbookJson {
  id: string; name: string; appVersion: string; locale: string
  styles: Record<string, Obj>; sheetOrder: string[]; sheets: Record<string, TabJson>
  resources?: { name: string; data: string }[]
}

export const MAX_IMPORT_BYTES = 15 * 1024 * 1024
/** The most one sheet may weigh once it is read (the server holds the same line). */
export const SHEET_MAX_BYTES = 10 * 1024 * 1024
export const tooBig = (wb: WorkbookJson): boolean => new Blob([JSON.stringify(wb)]).size > SHEET_MAX_BYTES
const MAX_ROWS = 200_000
const MAX_COLS = 2_000
const FILTER_PLUGIN = 'SHEET_FILTER_PLUGIN'

// ----- Colours -----

// The colours of the standard Office palette ("theme colours" of an Excel file), and its older numbered palette.
const OFFICE_THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72']
const OFFICE_INDEXED = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF',
  '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99',
  '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333',
]

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase()
function tinted(rgb: string, tint: number): string {
  const ch = [0, 2, 4].map((i) => parseInt(rgb.slice(i, i + 2), 16))
  return ch.map((c) => hex2(tint < 0 ? c * (1 + tint) : c + (255 - c) * tint)).join('')
}
/** An Excel colour as "#RRGGBB" (undefined: automatic, the default of whatever it colours). */
function colourIn(c: Partial<ExcelJS.Color> & { indexed?: number; tint?: number } | undefined): string | undefined {
  if (!c) return undefined
  if (typeof c.argb === 'string' && /^[0-9a-f]{6,8}$/i.test(c.argb)) return `#${c.argb.slice(-6).toUpperCase()}`
  if (typeof c.theme === 'number' && OFFICE_THEME[c.theme]) return `#${c.tint ? tinted(OFFICE_THEME[c.theme], c.tint) : OFFICE_THEME[c.theme]}`
  if (typeof c.indexed === 'number' && OFFICE_INDEXED[c.indexed]) return `#${OFFICE_INDEXED[c.indexed]}`
  return undefined
}
/** A colour of the editor ("#abc", "#aabbcc", "rgb(1, 2, 3)") as Excel's "FFRRGGBB". */
function colourOut(v: unknown): string | undefined {
  const s = typeof v === 'string' ? v.trim() : ''
  let m = /^#([0-9a-f]{3})$/i.exec(s)
  if (m) return `FF${m[1].split('').map((x) => x + x).join('').toUpperCase()}`
  m = /^#([0-9a-f]{6})/i.exec(s)
  if (m) return `FF${m[1].toUpperCase()}`
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s)
  if (m) return `FF${hex2(+m[1])}${hex2(+m[2])}${hex2(+m[3])}`
  return undefined
}
const rgbOf = (c: unknown): unknown => (c && typeof c === 'object' ? (c as Obj).rgb : undefined)

// ----- Sizes -----

const colPx = (chars: number) => Math.max(8, Math.round(chars * 7 + 5))
const colChars = (px: number) => Math.max(1, Math.round(((px - 5) / 7) * 100) / 100)
const rowPx = (pt: number) => Math.max(4, Math.round((pt * 96) / 72))
const rowPt = (px: number) => Math.round(((px * 72) / 96) * 100) / 100

// ----- Styles -----

const BORDER_IN: Record<string, number> = { thin: 1, hair: 2, dotted: 3, dashed: 4, dashDot: 5, dashDotDot: 6, double: 7, medium: 8, mediumDashed: 9, mediumDashDot: 10, mediumDashDotDot: 11, slantDashDot: 12, thick: 13 }
const BORDER_OUT = Object.fromEntries(Object.entries(BORDER_IN).map(([k, v]) => [v, k])) as Record<number, ExcelJS.BorderStyle>
const H_IN: Record<string, number> = { left: 1, center: 2, centerContinuous: 2, right: 3, justify: 4, fill: 1, distributed: 6 }
const H_OUT: Record<number, ExcelJS.Alignment['horizontal']> = { 1: 'left', 2: 'center', 3: 'right', 4: 'justify', 5: 'justify', 6: 'distributed' }
const V_IN: Record<string, number> = { top: 1, middle: 2, bottom: 3, distributed: 2, justify: 2 }
const V_OUT: Record<number, ExcelJS.Alignment['vertical']> = { 1: 'top', 2: 'middle', 3: 'bottom' }

function styleIn(st: Partial<ExcelJS.Style>, numFmt?: string): Obj | null {
  const s: Obj = {}
  const f = st.font
  if (f) {
    if (f.name) s.ff = f.name
    if (f.size) s.fs = f.size
    if (f.bold) s.bl = 1
    if (f.italic) s.it = 1
    if (f.underline && f.underline !== 'none') s.ul = { s: 1 }
    if (f.strike) s.st = { s: 1 }
    // "Automatic" text (the file's own text colour, untinted) is left to the editor: it reads in light and in dark.
    const auto = (f.color as { theme?: number; tint?: number } | undefined)?.theme === 1 && !(f.color as { tint?: number }).tint
    const cl = auto ? undefined : colourIn(f.color)
    if (cl) s.cl = { rgb: cl }
    if (f.vertAlign === 'superscript') s.va = 3
    else if (f.vertAlign === 'subscript') s.va = 2
  }
  const fill = st.fill
  if (fill && fill.type === 'pattern' && fill.pattern !== 'none') {
    const bg = colourIn(fill.pattern === 'solid' ? fill.fgColor : fill.fgColor ?? fill.bgColor)
    if (bg) s.bg = { rgb: bg }
  } else if (fill && fill.type === 'gradient') {
    const bg = colourIn(fill.stops?.[0]?.color)
    if (bg) s.bg = { rgb: bg }
  }
  const b = st.border
  if (b) {
    const bd: Obj = {}
    for (const [from, to] of [['top', 't'], ['bottom', 'b'], ['left', 'l'], ['right', 'r']] as const) {
      const side = b[from]
      const kind = side?.style ? BORDER_IN[side.style] : undefined
      if (kind) bd[to] = { s: kind, cl: { rgb: colourIn(side?.color) ?? '#000000' } }
    }
    if (Object.keys(bd).length) s.bd = bd
  }
  const a = st.alignment
  if (a) {
    if (a.horizontal && H_IN[a.horizontal]) s.ht = H_IN[a.horizontal]
    if (a.vertical && V_IN[a.vertical]) s.vt = V_IN[a.vertical]
    if (a.wrapText) s.tb = 3
    if (a.textRotation === 'vertical') s.tr = { a: 0, v: 1 }
    else if (typeof a.textRotation === 'number' && a.textRotation) s.tr = { a: -a.textRotation }
  }
  const fmt = numFmt ?? st.numFmt
  if (fmt && fmt !== 'General') s.n = { pattern: fmt }
  return Object.keys(s).length ? s : null
}

function styleOut(s: Obj): { style: Partial<ExcelJS.Style>; numFmt?: string } {
  const style: Partial<ExcelJS.Style> = {}
  const font: Partial<ExcelJS.Font> = {}
  if (typeof s.ff === 'string' && s.ff) font.name = s.ff
  if (typeof s.fs === 'number') font.size = s.fs
  if (s.bl === 1) font.bold = true
  if (s.it === 1) font.italic = true
  if ((s.ul as Obj | undefined)?.s === 1) font.underline = true
  if ((s.st as Obj | undefined)?.s === 1) font.strike = true
  const cl = colourOut(rgbOf(s.cl))
  if (cl) font.color = { argb: cl }
  if (s.va === 3) font.vertAlign = 'superscript'
  else if (s.va === 2) font.vertAlign = 'subscript'
  if (Object.keys(font).length) style.font = font
  const bg = colourOut(rgbOf(s.bg))
  if (bg) style.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } }
  const bd = s.bd as Obj | undefined
  if (bd) {
    const border: Partial<ExcelJS.Borders> = {}
    for (const [from, to] of [['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right']] as const) {
      const side = bd[from] as Obj | undefined
      const kind = side && typeof side.s === 'number' ? BORDER_OUT[side.s] : undefined
      if (kind) border[to] = { style: kind, color: { argb: colourOut(rgbOf(side!.cl)) ?? 'FF000000' } }
    }
    if (Object.keys(border).length) style.border = border
  }
  const al: Partial<ExcelJS.Alignment> = {}
  if (typeof s.ht === 'number' && H_OUT[s.ht]) al.horizontal = H_OUT[s.ht]
  if (typeof s.vt === 'number' && V_OUT[s.vt]) al.vertical = V_OUT[s.vt]
  if (s.tb === 3) al.wrapText = true
  const tr = s.tr as Obj | undefined
  if (tr?.v === 1) al.textRotation = 'vertical'
  else if (typeof tr?.a === 'number' && tr.a) al.textRotation = Math.max(-90, Math.min(90, -tr.a))
  if (Object.keys(al).length) style.alignment = al
  const pattern = (s.n as Obj | undefined)?.pattern
  return { style, numFmt: typeof pattern === 'string' && pattern ? pattern : undefined }
}

// ----- Cells -----

const WEB_LINK = /^(https?:\/\/|mailto:)\S+$/i
let linkCount = 0
const linkId = () => `lnk-${Date.now().toString(36)}-${(linkCount++).toString(36)}`

/** A cell that is a link: the words shown, and where they lead. */
export function linkCell(text: string, url: string): CellJson {
  const shown = text.replace(/[\r\n]+/g, ' ') || url
  return {
    t: 1,
    p: {
      id: 'd', documentStyle: {},
      body: { dataStream: `${shown}\r\n`, customRanges: [{ startIndex: 0, endIndex: shown.length - 1, rangeType: 0, rangeId: linkId(), properties: { url } }] },
    },
  }
}
const safeUrl = (u: unknown): string | null => (typeof u === 'string' && /^(https?:\/\/|mailto:|tel:|#)/i.test(u.trim()) ? u.trim() : null)

/** The link in a cell of the editor, if the whole cell is one. */
function linkOf(cell: CellJson): { text: string; url: string } | null {
  const body = (cell.p as Obj | undefined)?.body as Obj | undefined
  const ranges = body?.customRanges as Obj[] | undefined
  const r = ranges?.find((x) => x.rangeType === 0 && typeof (x.properties as Obj | undefined)?.url === 'string')
  if (!r || typeof body?.dataStream !== 'string') return null
  const url = safeUrl((r.properties as Obj).url)
  return url ? { text: body.dataStream.replace(/[\r\n]+$/, ''), url } : null
}
export function textOf(cell: CellJson | undefined): string {
  if (!cell) return ''
  const body = (cell.p as Obj | undefined)?.body as Obj | undefined
  if (typeof body?.dataStream === 'string') return body.dataStream.replace(/\r\n$/, '').replace(/\r/g, '\n')
  if (cell.t === 3) return cell.v === 1 || cell.v === true || cell.v === '1' ? 'TRUE' : 'FALSE'
  return cell.v === undefined || cell.v === null ? '' : String(cell.v)
}

/**
 * A web address typed as plain text comes in as a link. In a long list of addresses (a backlink export) that
 * makes the sheet several times heavier, so past 2,000 of them they all stay plain text.
 */
const AUTO_LINKS_MAX = 2000
type AutoLink = { row: Record<number, CellJson>; c: number; text: string }
function unlinkIfMany(auto: AutoLink[]): void {
  if (auto.length <= AUTO_LINKS_MAX) return
  for (const a of auto) { const s = a.row[a.c]?.s; a.row[a.c] = { v: a.text, t: 1, ...(s ? { s } : {}) } }
}

// Functions newer than Excel 2007. Inside a file Excel writes them with a prefix, and shows #NAME? without it;
// the editor knows them by their plain names.
const NEWER = 'ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ENCODEURL ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FILTERXML FLOOR.MATH FLOOR.PRECISE FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS HSTACK HYPGEOM.DIST IFNA IFS IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORTBY STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEBSERVICE WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST'.split(' ')
const NEWER_WS = ['FILTER', 'SORT']
const NEWER_RX = new RegExp(`(^|[^A-Za-z0-9_.])(${[...NEWER, ...NEWER_WS].sort((a, b) => b.length - a.length).map((n) => n.replace(/\./g, '\\.')).join('|')})(?=\\()`, 'gi')
/** A formula as it stands in an Excel file, in the editor's words. */
export const formulaIn = (f: string): string => f.replace(/_xl(fn|ws|pm)\./gi, '')
/** A formula of the editor as Excel wants it inside a file (text in quotes and the name of a tab are left alone). */
export const formulaOut = (f: string): string => f.split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/).map((part, i) => (i % 2 ? part : part.replace(NEWER_RX, (_m, pre: string, name: string) => `${pre}${NEWER_WS.includes(name.toUpperCase()) ? '_xlfn._xlws.' : '_xlfn.'}${name.toUpperCase()}`))).join('')

const EXCEL_EPOCH = 25569
const serialOf = (d: Date) => d.getTime() / 86_400_000 + EXCEL_EPOCH

function plain(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') {
    const o = v as Obj
    if (Array.isArray(o.richText)) return (o.richText as Obj[]).map((r) => String(r.text ?? '')).join('')
    if (typeof o.text === 'string') return o.text
    if (o.text && typeof o.text === 'object') return plain(o.text)
    if (typeof o.error === 'string') return o.error
    if (v instanceof Date) return v.toISOString()
    return ''
  }
  return String(v)
}

/** A value read from a file, as a cell (and the date format it needs, if it is a date). */
function valueIn(v: unknown): { cell: CellJson; dateFormat?: boolean } | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? { cell: { v, t: 2 } } : null
  if (typeof v === 'boolean') return { cell: { v: v ? 1 : 0, t: 3 } }
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : { cell: { v: Math.round(serialOf(v) * 1e6) / 1e6, t: 2 }, dateFormat: true }
  if (typeof v === 'string') return { cell: { v, t: 1 } }
  const s = plain(v)
  return s ? { cell: { v: s, t: 1 } } : null
}

const A1 = /^\$?([A-Z]+)\$?(\d+)$/
function cellRef(ref: string): { row: number; col: number } | null {
  const m = A1.exec(ref.trim().toUpperCase())
  if (!m) return null
  let col = 0
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64)
  return { row: +m[2] - 1, col: col - 1 }
}
function rangeRef(ref: string): { startRow: number; endRow: number; startColumn: number; endColumn: number } | null {
  const [a, b] = ref.split(':')
  const from = cellRef(a)
  const to = cellRef(b ?? a)
  if (!from || !to) return null
  return { startRow: Math.min(from.row, to.row), endRow: Math.max(from.row, to.row), startColumn: Math.min(from.col, to.col), endColumn: Math.max(from.col, to.col) }
}

// ----- In -----

const emptyWorkbook = (name: string): WorkbookJson => ({ id: '', name, appVersion: '', locale: 'enUS', styles: {}, sheetOrder: [], sheets: {} })

/** Every different look once: cells name the one they have. */
function styleBook(out: Record<string, Obj>): (s: Obj | null) => string | undefined {
  const ids = new Map<string, string>()
  return (s) => {
    if (!s) return undefined
    const key = JSON.stringify(s)
    let id = ids.get(key)
    if (!id) { id = `s${ids.size + 1}`; ids.set(key, id); out[id] = s }
    return id
  }
}

/** A name no other tab has (Excel and the editor both want that). */
function tabName(wanted: string, taken: Set<string>): string {
  const base = (wanted.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Sheet').slice(0, 31)
  let name = base
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`
  taken.add(name.toLowerCase())
  return name
}

/** An Excel file (.xlsx) as a workbook of the editor. */
export async function readExcel(buf: ArrayBuffer, name: string): Promise<WorkbookJson> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf)
  const out = emptyWorkbook(name)
  const styleId = styleBook(out.styles)
  const filters: Record<string, { ref: { startRow: number; endRow: number; startColumn: number; endColumn: number } }> = {}
  const taken = new Set<string>()
  const auto: AutoLink[] = []
  wb.worksheets.forEach((ws, i) => {
    const id = `sheet-${i + 1}`
    const cellData: TabJson['cellData'] = {}
    const rowData: NonNullable<TabJson['rowData']> = {}
    const columnData: NonNullable<TabJson['columnData']> = {}
    let lastRow = 0
    let lastCol = 0
    const merges = ((ws.model as unknown as { merges?: string[] }).merges ?? []).map(rangeRef).filter((r): r is NonNullable<ReturnType<typeof rangeRef>> => !!r)
    const clones: { r: number; c: number; from: string }[] = []
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const r = n - 1
      if (r >= MAX_ROWS) return
      if (row.height) rowData[r] = { ...rowData[r], h: rowPx(row.height) }
      if (row.hidden) rowData[r] = { ...rowData[r], hd: 1 }
      row.eachCell({ includeEmpty: true }, (cell, cn) => {
        const c = cn - 1
        if (c >= MAX_COLS) return
        // Only the first cell of a merged block holds the value.
        const covered = cell.isMerged && cell.master !== cell
        let made: CellJson | null = null
        let isDate = false
        let autoText = ''
        if (!covered) {
          const link = safeUrl(cell.hyperlink)
          if (cell.type === ExcelJS.ValueType.Formula) {
            const res = valueIn(cell.result as unknown)
            // A formula filled over a run of cells is written once in the file, on the first of them; the others
            // only name that cell. They are kept the same way here, and the editor works out each one's own
            // formula (the Excel library's own way of doing that changes quoted text such as "Q1").
            const from = (cell.value as { sharedFormula?: unknown } | null)?.sharedFormula
            const own = typeof from === 'string' && from ? '' : formulaIn(cell.formula ?? '')
            made = { ...(res?.cell ?? {}), ...(own ? { f: `=${own}` } : {}) }
            if (typeof from === 'string' && from) clones.push({ r, c, from })
            isDate = !!res?.dateFormat
          } else if (link) {
            made = linkCell(plain(cell.value) || link, link)
          } else {
            const got = valueIn(cell.value as unknown)
            if (got) {
              isDate = !!got.dateFormat
              if (typeof got.cell.v === 'string' && WEB_LINK.test(got.cell.v.trim())) { autoText = got.cell.v.trim(); made = linkCell(autoText, autoText) } else made = got.cell
            }
          }
        }
        // Excel's own "short date" comes out of the file as mm-dd-yy; on screen Excel shows it as m/d/yyyy.
        const given = cell.numFmt === 'mm-dd-yy' ? 'm/d/yyyy' : cell.numFmt
        const fmt = given && given !== 'General' ? given : isDate ? 'yyyy-mm-dd' : undefined
        const s = styleId(styleIn(cell.style ?? {}, fmt))
        if (!made && !s) return
        const cellOut: CellJson = { ...(made ?? {}), ...(s ? { s } : {}) }
        ;(cellData[r] ??= {})[c] = cellOut
        if (autoText) auto.push({ row: cellData[r], c, text: autoText })
        if (made) { lastRow = Math.max(lastRow, r); lastCol = Math.max(lastCol, c) }
      })
    })
    // Each cell that only names a filled formula is tied to the cell that holds it. When that cell is not in
    // the file (or holds no formula), the value stays and there is no formula to keep.
    for (const x of clones) {
      const at = rangeRef(`${x.from}:${x.from}`)
      const first = at ? cellData[at.startRow]?.[at.startColumn] : undefined
      const cell = cellData[x.r]?.[x.c]
      if (!cell || !first || typeof first.f !== 'string' || first.f.length < 2) continue
      first.si ??= `x${i + 1}_${x.from.replace(/[^A-Za-z0-9]/g, '')}`
      cell.si = first.si
    }
    for (let c = 1; c <= Math.min(ws.columnCount, MAX_COLS); c++) {
      const col = ws.getColumn(c)
      if (col.width) columnData[c - 1] = { ...columnData[c - 1], w: colPx(col.width) }
      if (col.hidden) columnData[c - 1] = { ...columnData[c - 1], hd: 1 }
    }
    for (const m of merges) { lastRow = Math.max(lastRow, m.endRow); lastCol = Math.max(lastCol, m.endColumn) }
    const view = (ws.views?.[0] ?? {}) as Partial<ExcelJS.WorksheetViewFrozen> & { showGridLines?: boolean; rightToLeft?: boolean }
    const xSplit = view.state === 'frozen' ? Math.max(0, Math.floor(view.xSplit ?? 0)) : 0
    const ySplit = view.state === 'frozen' ? Math.max(0, Math.floor(view.ySplit ?? 0)) : 0
    const tab: TabJson = {
      id, name: tabName(ws.name, taken), cellData,
      rowCount: Math.max(1000, lastRow + 101), columnCount: Math.max(26, lastCol + 6),
    }
    const tc = colourIn(ws.properties?.tabColor)
    if (tc) tab.tabColor = tc
    if (ws.state === 'hidden' || ws.state === 'veryHidden') tab.hidden = 1
    if (Object.keys(rowData).length) tab.rowData = rowData
    if (Object.keys(columnData).length) tab.columnData = columnData
    if (merges.length) tab.mergeData = merges
    if (xSplit || ySplit) tab.freeze = { xSplit, ySplit, startRow: ySplit || -1, startColumn: xSplit || -1 }
    if (view.showGridLines === false) tab.showGridlines = 0
    if (view.rightToLeft) tab.rightToLeft = 1
    const af = ws.autoFilter as unknown
    const ref = typeof af === 'string' ? rangeRef(af) : af && typeof af === 'object' ? rangeRef(`${refText((af as Obj).from)}:${refText((af as Obj).to)}`) : null
    // The file's own range, so a "Total" row under the list stays out of the sorting. A filter given as the heading
    // row alone covers the rows under it.
    if (ref) filters[id] = { ref: ref.endRow > ref.startRow ? ref : { ...ref, endRow: Math.max(ref.endRow, lastRow) } }
    out.sheets[id] = tab
    out.sheetOrder.push(id)
  })
  if (!out.sheetOrder.length) throw new Error('This file has no sheets in it')
  unlinkIfMany(auto)
  // At least one tab has to show.
  if (out.sheetOrder.every((id) => out.sheets[id].hidden)) delete out.sheets[out.sheetOrder[0]].hidden
  if (Object.keys(filters).length) out.resources = [{ name: FILTER_PLUGIN, data: JSON.stringify(filters) }]
  return out
}
const colLetters = (n: number): string => { let s = ''; for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s }
function refText(v: unknown): string {
  if (typeof v === 'string') return v
  if (v && typeof v === 'object') { const o = v as Obj; if (typeof o.row === 'number' && typeof o.column === 'number') return `${colLetters(o.column)}${o.row}` }
  return ''
}

/** A value typed as text that is really a number ("42", "3.5", "-7") becomes one; "007", "1e5" and phone numbers stay text. */
function typed(raw: string): CellJson | null {
  const s = raw.trim()
  if (!s) return null
  // Text a CSV download guarded with an apostrophe ("'=cmd") comes back as the text it was.
  if (/^'[=+\-@]/.test(s)) return { v: s.slice(1), t: 1 }
  if (WEB_LINK.test(s)) return linkCell(s, s)
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(s)) return { v: Number(s), t: 2 }
  if (/^(true|false)$/i.test(s)) return { v: /^true$/i.test(s) ? 1 : 0, t: 3 }
  return { v: raw, t: 1 }
}

/** A CSV (or tab separated) file as a workbook with one tab. */
export function readCsv(text: string, name: string): WorkbookJson {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: false })
  const rows = (parsed.data as unknown[]).filter((r): r is string[] => Array.isArray(r)).slice(0, MAX_ROWS)
  while (rows.length && rows[rows.length - 1].every((x) => !String(x ?? '').trim())) rows.pop()
  if (!rows.length) throw new Error('This file is empty')
  const out = emptyWorkbook(name)
  const cellData: TabJson['cellData'] = {}
  let cols = 0
  const auto: AutoLink[] = []
  rows.forEach((row, r) => {
    row.slice(0, MAX_COLS).forEach((raw, c) => {
      const cell = typed(String(raw ?? ''))
      if (!cell) return
      ;(cellData[r] ??= {})[c] = cell
      if (cell.p) auto.push({ row: cellData[r], c, text: String(raw).trim() })
      cols = Math.max(cols, c + 1)
    })
  })
  out.styles.head = { bl: 1 }
  for (const c of Object.keys(cellData[0] ?? {})) cellData[0][+c].s = 'head'
  unlinkIfMany(auto)
  out.sheets['sheet-1'] = {
    id: 'sheet-1', name: tabName(name, new Set()), cellData, rowCount: Math.max(1000, rows.length + 100), columnCount: Math.max(26, cols + 5),
    freeze: { xSplit: 0, ySplit: 1, startRow: 1, startColumn: -1 },
  }
  out.sheetOrder = ['sheet-1']
  return out
}

/** The text of a CSV file: UTF-8 when it is, UTF-16 when the file says so, otherwise what Excel on Windows writes ("CSV (Comma delimited)"). */
function textOfFile(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('windows-1252').decode(b) }
}

/** Read a file someone picked: .xlsx, .csv, .tsv or .txt. Throws with words for the person. */
export async function readSheetFile(file: Blob, fileName: string): Promise<WorkbookJson> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error(`This file is too big to bring in (over ${MAX_IMPORT_BYTES / 1024 / 1024} MB)`)
  const name = fileName.replace(/\.(xlsx|xlsm|csv|tsv|txt)$/i, '').trim() || 'Sheet'
  if (/\.(csv|tsv|txt)$/i.test(fileName)) return readCsv(textOfFile(await file.arrayBuffer()), name)
  if (/\.xls$/i.test(fileName)) throw new Error('This is an old Excel file (.xls). Open it in Excel, save it as .xlsx, and bring that in.')
  try {
    return await readExcel(await file.arrayBuffer(), name)
  } catch (e) {
    if (e instanceof Error && /no sheets/.test(e.message)) throw e
    throw new Error('This file could not be read. It has to be an Excel file (.xlsx) or a CSV file.')
  }
}

// ----- Out -----

const styleOfCell = (wb: WorkbookJson, cell: CellJson): Obj | null => (typeof cell.s === 'string' ? wb.styles?.[cell.s] ?? null : cell.s && typeof cell.s === 'object' ? cell.s : null)
const numbers = (o: object | undefined): number[] => Object.keys(o ?? {}).map(Number).filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b)

/** The workbook as an Excel file (.xlsx). */
/** The editor's own reader of formulas, fetched the first time a filled formula has to be written out. */
let shifter: { moveFormulaRefOffset: (formula: string, columns: number, rows: number) => string } | null = null

export async function writeExcel(wb: WorkbookJson): Promise<Blob> {
  const book = new ExcelJS.Workbook()
  book.created = new Date()
  const taken = new Set<string>()
  let filters: Record<string, { ref?: { startRow: number; endRow: number; startColumn: number; endColumn: number } }> = {}
  try { filters = JSON.parse(wb.resources?.find((r) => r.name === FILTER_PLUGIN)?.data || '{}') as typeof filters } catch { /* no filter row then */ }
  const order = (wb.sheetOrder ?? []).filter((id) => wb.sheets?.[id])
  for (const id of order) {
    const tab = wb.sheets[id]
    const fz = tab.freeze
    const ws = book.addWorksheet(tabName(tab.name || 'Sheet', taken), {
      state: tab.hidden ? 'hidden' : 'visible',
      properties: { ...(colourOut(tab.tabColor) ? { tabColor: { argb: colourOut(tab.tabColor)! } } : {}) },
      views: [{
        ...(fz && (fz.xSplit > 0 || fz.ySplit > 0) ? { state: 'frozen' as const, xSplit: Math.max(0, fz.xSplit), ySplit: Math.max(0, fz.ySplit) } : { state: 'normal' as const }),
        showGridLines: tab.showGridlines !== 0, rightToLeft: tab.rightToLeft === 1,
      }],
    })
    for (const c of numbers(tab.columnData)) {
      const col = tab.columnData![c]
      if (typeof col?.w === 'number') ws.getColumn(c + 1).width = colChars(col.w)
      if (col?.hd === 1) ws.getColumn(c + 1).hidden = true
    }
    for (const r of numbers(tab.rowData)) {
      const row = tab.rowData![r]
      if (typeof row?.h === 'number') ws.getRow(r + 1).height = rowPt(row.h)
      if (row?.hd === 1) {
        ws.getRow(r + 1).hidden = true
        // An empty row is only written into the file when it has a height of its own.
        if (typeof row.h !== 'number') ws.getRow(r + 1).height = rowPt(tab.defaultRowHeight ?? 24)
      }
    }
    // A formula pasted over a run of cells is kept once, on the first of them; the others only name it.
    const masters = new Map<string, { r: number; c: number; f: string }>()
    for (const r of numbers(tab.cellData)) for (const c of numbers(tab.cellData[r])) {
      const x = tab.cellData[r][c]
      if (x && typeof x.si === 'string' && typeof x.f === 'string' && x.f.startsWith('=') && x.f.length > 1) masters.set(x.si, { r, c, f: x.f })
    }
    const named: { r: number; c: number; si: string; result: unknown }[] = []
    for (const r of numbers(tab.cellData)) {
      const row = tab.cellData[r]
      for (const c of numbers(row)) {
        const cell = row[c]
        if (!cell) continue
        const target = ws.getCell(r + 1, c + 1)
        const link = linkOf(cell)
        const isBool = cell.t === 3
        const result = isBool ? cell.v === 1 || cell.v === true || cell.v === '1' : cell.v
        const own = typeof cell.f === 'string' && cell.f.startsWith('=') && cell.f.length > 1
        if (!own && typeof cell.si === 'string' && masters.has(cell.si)) named.push({ r, c, si: cell.si, result })
        if (own) target.value = { formula: formulaOut(cell.f!.slice(1)), result: result as ExcelJS.CellFormulaValue['result'] }
        else if (link) target.value = { text: link.text || link.url, hyperlink: link.url }
        else if (cell.p) target.value = textOf(cell)
        else if (result !== undefined && result !== null && result !== '') target.value = result as ExcelJS.CellValue
        const s = styleOfCell(wb, cell)
        if (s) {
          const { style, numFmt } = styleOut(s)
          if (style.font) target.font = style.font
          if (style.fill) target.fill = style.fill
          if (style.border) target.border = style.border
          if (style.alignment) target.alignment = style.alignment
          if (numFmt) target.numFmt = numFmt
        }
        if (link && !target.font?.color) target.font = { ...(target.font ?? {}), color: { argb: `FF${OFFICE_THEME[10]}` }, underline: true }
      }
    }
    // Each of those cells gets the formula written out for its own place (B3 where the first one says B2), by
    // the editor's own reading of formulas: the one that shows the sheet on screen, so the file says the same.
    if (named.length) {
      shifter ??= new (await import('@univerjs/engine-formula')).LexerTreeBuilder()
      for (const x of named) {
        const m = masters.get(x.si)!
        const target = ws.getCell(x.r + 1, x.c + 1)
        const was = target.value
        try {
          const f = shifter.moveFormulaRefOffset(m.f, x.c - m.c, x.r - m.r)
          target.value = typeof f === 'string' && f.length > 1 ? { formula: formulaOut(f.replace(/^=/, '')), result: x.result as ExcelJS.CellFormulaValue['result'] } : was
        } catch { target.value = was }
      }
    }
    for (const m of tab.mergeData ?? []) {
      if (m.endRow > m.startRow || m.endColumn > m.startColumn) { try { ws.mergeCells(m.startRow + 1, m.startColumn + 1, m.endRow + 1, m.endColumn + 1) } catch { /* overlaps another one: left as it is */ } }
    }
    const ref = filters[id]?.ref
    if (ref) ws.autoFilter = { from: { row: ref.startRow + 1, column: ref.startColumn + 1 }, to: { row: Math.max(ref.startRow, ref.endRow) + 1, column: ref.endColumn + 1 } }
  }
  if (!order.length) book.addWorksheet('Sheet1')
  const buf = await book.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/** A name that is safe as a file name on every system. */
export const fileNameOf = (name: string, ext: string): string => `${name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Sheet'}.${ext}`

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

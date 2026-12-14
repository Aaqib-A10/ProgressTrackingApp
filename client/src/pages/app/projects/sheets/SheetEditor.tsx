import { useEffect, useRef, type MutableRefObject } from 'react'
import { CommandType, LocaleType, createUniver, defaultTheme, mergeLocales } from '@univerjs/presets'
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core'
import { UniverSheetsConditionalFormattingPreset } from '@univerjs/preset-sheets-conditional-formatting'
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation'
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter'
import { UniverSheetsFindReplacePreset } from '@univerjs/preset-sheets-find-replace'
import { UniverSheetsSortPreset } from '@univerjs/preset-sheets-sort'
import { UniverSheetsHyperLinkPreset } from '@univerjs/preset-sheets-hyper-link'
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note'
import { UniverSheetsTablePreset } from '@univerjs/preset-sheets-table'
import coreEn from '@univerjs/preset-sheets-core/locales/en-US'
import conditionalEn from '@univerjs/preset-sheets-conditional-formatting/locales/en-US'
import validationEn from '@univerjs/preset-sheets-data-validation/locales/en-US'
import filterEn from '@univerjs/preset-sheets-filter/locales/en-US'
import findEn from '@univerjs/preset-sheets-find-replace/locales/en-US'
import sortEn from '@univerjs/preset-sheets-sort/locales/en-US'
import linkEn from '@univerjs/preset-sheets-hyper-link/locales/en-US'
import noteEn from '@univerjs/preset-sheets-note/locales/en-US'
import tableEn from '@univerjs/preset-sheets-table/locales/en-US'
import '@univerjs/preset-sheets-core/lib/index.css'
import '@univerjs/preset-sheets-conditional-formatting/lib/index.css'
import '@univerjs/preset-sheets-data-validation/lib/index.css'
import '@univerjs/preset-sheets-filter/lib/index.css'
import '@univerjs/preset-sheets-find-replace/lib/index.css'
import '@univerjs/preset-sheets-sort/lib/index.css'
import '@univerjs/preset-sheets-hyper-link/lib/index.css'
import '@univerjs/preset-sheets-note/lib/index.css'
import '@univerjs/preset-sheets-table/lib/index.css'
import './sheets.css'
import type { WorkbookJson } from './xlsx'

/**
 * The spreadsheet itself: the grid, the formula bar, the toolbar and the tabs at the bottom. It is the open
 * source Univer editor; everything it needs is part of Metriq's own files (nothing is loaded from another
 * site). This file is big, so it is loaded only when a sheet is opened.
 */

export interface SheetHandle {
  /** The whole workbook as it is on screen now. */
  snapshot: () => WorkbookJson
  /** Show another workbook (the newest from the server, or an earlier version) in place of what is there. */
  load: (data: WorkbookJson) => void
  /** The tab that is showing, as CSV text (what the cells show). */
  csv: () => { name: string; text: string }
  /** Someone is typing in a cell and has not pressed Enter yet (that text is in no snapshot). */
  isTyping: () => boolean
  /** What is being typed in a cell is put into the cell, as Enter would do. */
  commitTyping: () => Promise<void>
  /** Where links would go: the picked cell, the words it holds, how many of the `n` cells from it down hold something, and how many rows are left. */
  /** Hold the picked cell for a link (what is being typed is put into its cell first). False when no cell is picked. */
  linkStart: () => Promise<boolean>
  linkPlace: (n: number) => LinkPlace | null
  /** Links into the picked cell and the cells under it, one each. The words shown are the names; one link put on a cell that holds words keeps those words. */
  putLinks: (links: { name: string; url: string }[]) => Promise<number>
  undo: () => void
  redo: () => void
}

export interface LinkPlace { cell: string; text: string; taken: number; room: number; skipped: boolean }

type Shade = '50' | '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900'
const SHADES: [Shade, number][] = [['50', 0.94], ['100', 0.88], ['200', 0.76], ['300', 0.6], ['400', 0.3], ['500', 0.12], ['600', 0], ['700', -0.14], ['800', -0.28], ['900', -0.42]]

/** The app's own accent colour as the editor's scale of blues, so the selection, buttons and links match the rest of Metriq. */
function accentScale(): Record<Shade, string> | null {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
  const rgb = raw.split(/[\s,]+/).map(Number)
  if (rgb.length < 3 || rgb.slice(0, 3).some((n) => !Number.isFinite(n))) return null
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
  const mix = (t: number) => `#${rgb.slice(0, 3).map((c) => hex(t >= 0 ? c + (255 - c) * t : c * (1 + t))).join('')}`
  return Object.fromEntries(SHADES.map(([k, t]) => [k, mix(t)])) as Record<Shade, string>
}
const themeNow = () => { const primary = accentScale(); return primary ? { ...defaultTheme, primary } : defaultTheme }

/** Only a link that opens a web page, a mail or a place in the sheet is followed. */
const safeLink = (url: string): boolean => /^(https?:\/\/|mailto:|tel:|#)/i.test(url.trim())

let unitCount = 0

const RECALC = /^formula\.mutation\.(set-(formula|array-formula|cell-formula|trigger-formula|query-formula|feature|other|image)|remove-(feature|other)|register-function)/

export default function SheetEditor({ data, editable, dark, onChange, onTyping, linkName, handle, onReady }: {
  data: WorkbookJson
  editable: boolean
  dark: boolean
  /** Something in the workbook changed (a cell, a format, a tab, a column...). */
  onChange: () => void
  /** Someone started typing in a cell. */
  onTyping?: () => void
  /** The name of the page or sheet of Metriq an address leads to (null when it is not one): an address pasted into a cell shows as that name. */
  linkName?: (url: string) => Promise<string | null>
  handle: MutableRefObject<SheetHandle | null>
  /** The grid is on screen and can be read. */
  onReady?: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const changed = useRef(onChange)
  changed.current = onChange
  const typing = useRef(onTyping)
  typing.current = onTyping
  const nameOf = useRef(linkName)
  nameOf.current = linkName
  const live = useRef<{ api: ReturnType<typeof createUniver>['univerAPI']; setEditable: (v: boolean) => void } | null>(null)
  const wantEditable = useRef(editable)
  wantEditable.current = editable
  const first = useRef(data)
  const wantDark = useRef(dark)
  wantDark.current = dark
  const isReady = useRef(onReady)
  isReady.current = onReady

  useEffect(() => {
    const host = box.current
    if (!host) return
    let close: (() => void) | null = null
    // The editor starts a moment after the page is in place, and only once: in development React puts every
    // screen up twice, and an editor started and shut down in the same breath leaves the second one empty.
    const starting = window.setTimeout(() => { close = start(host) }, 0)
    return () => {
      window.clearTimeout(starting)
      handle.current = null
      live.current = null
      // Shut down after React has finished its own work (the editor has React roots of its own).
      const c = close
      if (c) window.setTimeout(c, 0)
    }

    function start(into: HTMLDivElement): () => void {
      const el = document.createElement('div')
      el.style.cssText = 'height:100%;width:100%'
      into.appendChild(el)
      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: { [LocaleType.EN_US]: mergeLocales(coreEn, conditionalEn, validationEn, filterEn, findEn, sortEn, linkEn, noteEn, tableEn) },
        theme: themeNow(),
        darkMode: wantDark.current,
        presets: [
          UniverSheetsCorePreset({ container: el, header: true, toolbar: true, contextMenu: true }),
          UniverSheetsConditionalFormattingPreset(),
          UniverSheetsDataValidationPreset(),
          UniverSheetsFilterPreset(),
          UniverSheetsFindReplacePreset(),
          UniverSheetsSortPreset(),
          UniverSheetsHyperLinkPreset({ urlHandler: { navigateToOtherWebsite: (url: string) => { if (safeLink(url)) window.open(url, '_blank', 'noopener,noreferrer') } } }),
          UniverSheetsNotePreset(),
          UniverSheetsTablePreset(),
        ],
      })

      // Someone who may only read gets the page's own words for it, not the editor's "range is protected" window.
      univerAPI.setPermissionDialogVisible(false)

      let unitId = ''
      // While a workbook is being put on screen, the editor's own set-up steps are not the person's changes.
      let quiet = 0
      const hush = (ms: number) => { quiet++; window.setTimeout(() => { quiet-- }, ms) }
      const show = (wb: WorkbookJson) => {
        // Where the person was (which tab, how far down and across), so a newer copy of the sheet does not
        // throw someone who is reading back to the top of the first tab.
        let was: { tab: string; row: number; col: number } | null = null
        if (unitId) {
          try {
            const sheet = univerAPI.getActiveWorkbook()?.getActiveSheet()
            const at = sheet?.getScrollState()
            if (sheet) was = { tab: sheet.getSheetId(), row: at?.sheetViewStartRow ?? 0, col: at?.sheetViewStartColumn ?? 0 }
          } catch { was = null }
        }
        hush(400)
        if (unitId) univerAPI.disposeUnit(unitId)
        unitId = `sheet-${Date.now().toString(36)}-${unitCount++}`
        const book = univerAPI.createWorkbook({ ...wb, id: unitId } as never)
        book.setEditable(wantEditable.current)
        if (was) {
          const { tab, row, col } = was
          const mine = unitId
          const goBack = () => {
            if (unitId !== mine) return
            try {
              const sheet = book.getSheetBySheetId(tab)
              if (!sheet) return
              if (book.getActiveSheet()?.getSheetId() !== tab) book.setActiveSheet(sheet)
              if (row > 0 || col > 0) sheet.scrollToCell(row, col)
            } catch { /* that tab is gone, or the grid is not up yet */ }
          }
          goBack()
          // Once more when the grid has been drawn: scrolling needs it.
          window.setTimeout(goBack, 80)
        }
        return book
      }
      // One listener for as long as the editor lives: a change to the workbook that is showing.
      const stopListening = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (e) => {
        if (quiet || e.type !== CommandType.MUTATION) return
        // Someone who only reads can still pick a value in a filter that is there; that is their view, not a change.
        if (!wantEditable.current) return
        if ((e.params as { unitId?: string } | undefined)?.unitId !== unitId) return
        // The formula engine working out results is not the person changing the sheet.
        if (e.options?.fromFormula || e.options?.fromCollab || RECALC.test(e.id)) return
        changed.current()
      })
      const stopTyping = univerAPI.addEvent(univerAPI.Event.SheetEditStarted, () => { if (!quiet && wantEditable.current) typing.current?.() })
      show(first.current)

      const book = () => univerAPI.getActiveWorkbook()
      // The cell that is picked (the first one, when several are).
      const place = () => {
        const sheet = book()?.getActiveSheet()
        const cell = sheet?.getActiveCell() ?? sheet?.getActiveRange()
        if (!sheet || !cell) return null
        const row = cell.getRow()
        return { sheet, row, col: cell.getColumn(), room: Math.max(0, sheet.getMaxRows() - row) }
      }
      // The cell a link is going into is held from the moment the window opens: ending what is being typed
      // moves the picked cell one down, and a newer copy of the sheet starts again at A1.
      let pin: { unit: string; tab: string; row: number; col: number } | null = null
      const pinned = () => {
        if (!pin || pin.unit !== unitId) return null
        const sheet = book()?.getSheetBySheetId(pin.tab)
        return sheet ? { sheet, row: pin.row, col: pin.col } : null
      }
      type Pinned = NonNullable<ReturnType<typeof pinned>>
      // The rows the links go into: the held one, then down the column over what is showing. A row that is
      // hidden or filtered out, and a cell swallowed by a merged one, is stepped over.
      const rowsFor = (p: Pinned, n: number) => {
        const core = p.sheet.getSheet()
        const max = p.sheet.getMaxRows()
        const rows = [p.row]
        let skipped = false
        for (let r = p.row + 1; r < max && rows.length < n; r++) {
          const merged = core.getMergedCell(r, p.col)
          if (!core.getRowVisible(r) || core.isRowFiltered(r) || (merged && (merged.startRow !== r || merged.startColumn !== p.col))) { skipped = true; continue }
          rows.push(r)
        }
        return { rows, skipped }
      }
      const holds = (p: Pinned, row: number) => { const c = p.sheet.getRange(row, p.col); return !!c.getFormula() || String(c.getDisplayValue() ?? '') !== '' }
      const linkPlace = (n: number): LinkPlace | null => {
        try {
          const p = pinned()
          if (!p) return null
          const { rows, skipped } = rowsFor(p, Math.max(1, n))
          const first = p.sheet.getRange(p.row, p.col)
          return { cell: first.getA1Notation(), text: first.getFormula() ? '' : String(first.getDisplayValue() ?? '').trim(), taken: rows.filter((r) => holds(p, r)).length, room: rows.length, skipped }
        } catch { return null }
      }
      // An address of a page or sheet of Metriq pasted into a cell shows as the name of that page or sheet.
      const stopPasting = univerAPI.addEvent(univerAPI.Event.ClipboardPasted, (e) => {
        const text = (e.text ?? '').trim()
        const ask = nameOf.current
        if (quiet || !wantEditable.current || !ask || !/^https?:\/\/\S+$/i.test(text) || text.length > 400) return
        const p = place()
        if (!p) return
        const mine = unitId
        void ask(text).then(async (name) => {
          if (!name || unitId !== mine || !wantEditable.current) return
          const cell = p.sheet.getRange(p.row, p.col)
          // Only when that cell still holds the address and nothing else.
          if (String(cell.getDisplayValue() ?? '').trim() === text) await cell.setHyperLink(text, name)
        }).catch(() => { /* the address stays as it was pasted */ })
      })
      // Opening and closing the sheet for writing is the page's doing, not a change to the sheet.
      live.current = { api: univerAPI, setEditable: (v) => { hush(100); book()?.setEditable(v) } }
      handle.current = {
        snapshot: () => {
          const snap = book()?.save() as unknown as WorkbookJson | undefined
          if (!snap) throw new Error('The sheet is not open')
          return { ...snap, id: '' }
        },
        load: (wb) => { show(wb) },
        csv: () => {
          const b = book()
          const sheet = b?.getActiveSheet()
          if (!b || !sheet) return { name: 'Sheet', text: '' }
          const name = sheet.getSheetName()
          const range = sheet.getDataRange()
          const rows = range.getDisplayValues()
          const raw = range.getValues()
          // Text that Excel would run as a formula ("=cmd...", "@SUM...") is written with a leading apostrophe,
          // also when a formula made that text. A number and a phone number ("+92 300 ...") are written as they are.
          const guarded = (x: string, r: number, c: number) => (typeof raw[r]?.[c] === 'string' && /^[=@\t\r]|^[+-](?![\d\s().+-]*$)/.test(x) ? `'${x}` : x)
          return { name, text: rows.map((row, r) => row.map((x, c) => { const t = guarded(x, r, c); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }).join(',')).join('\r\n') }
        },
        isTyping: () => { try { return !!book()?.isCellEditing() } catch { return false } },
        commitTyping: async () => { try { const b = book(); if (b?.isCellEditing()) await b.endEditingAsync(true) } catch { /* nothing was being typed */ } },
        linkStart: async () => {
          pin = null
          try {
            // Before the typing is ended: ending it moves the picked cell one down.
            const p = place()
            if (!p) return false
            const held = { unit: unitId, tab: p.sheet.getSheetId(), row: p.row, col: p.col }
            const b = book()
            if (b?.isCellEditing()) await b.endEditingAsync(true)
            if (unitId !== held.unit) return false
            pin = held
            // Back onto that cell, so the person sees where the link goes.
            try { p.sheet.getRange(p.row, p.col).activate() } catch { /* the cell stays held all the same */ }
            return true
          } catch { return false }
        },
        linkPlace,
        putLinks: async (links) => {
          const p = pinned()
          if (!p || !wantEditable.current || !links.length) return 0
          const { rows } = rowsFor(p, links.length)
          const first = p.sheet.getRange(p.row, p.col)
          // One link on a cell that holds words: the words stay and get the link.
          const keep = links.length === 1 && !first.getFormula() ? String(first.getDisplayValue() ?? '').trim() : ''
          let done = 0
          for (let i = 0; i < rows.length; i++) {
            // A newer copy of the sheet came meanwhile: nothing more is written into it.
            if (!pinned() || !wantEditable.current) break
            const cell = p.sheet.getRange(rows[i], p.col)
            // A formula would stay under the name and come back in the Excel file: it goes first.
            if (cell.getFormula()) cell.clearContent()
            if (await cell.setHyperLink(links[i].url, (i === 0 && keep) || links[i].name)) done++
          }
          return done
        },
        undo: () => { void univerAPI.undo() },
        redo: () => { void univerAPI.redo() },
      }
      isReady.current?.()

      return () => {
        stopListening.dispose()
        stopTyping.dispose()
        stopPasting.dispose()
        try { univer.dispose() } catch { /* already gone */ }
        el.remove()
        // What the editor put on the page itself: its dark marker and its colours.
        document.documentElement.classList.remove('univer-dark')
        document.getElementById('univer-theme-css-variables')?.remove()
      }
    }
  }, [handle])

  useEffect(() => { live.current?.setEditable(editable) }, [editable])
  useEffect(() => {
    const l = live.current
    if (!l) return
    l.api.toggleDarkMode(dark)
    l.api.setTheme(themeNow())
  }, [dark])

  return <div ref={box} className="sheet-editor h-full w-full" />
}

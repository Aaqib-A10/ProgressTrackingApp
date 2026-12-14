import { describe, expect, it, vi } from 'vitest'

// The rules under test need no database.
vi.mock('../prisma', () => ({ prisma: {} }))

import { SHEET_TEXT_MAX, SheetError, blankWorkbook, cleanSheetName, cleanWorkbook, columnLetter, sheetEditingNow, statsOf, trashDaysLeft } from './sheets'

const HALF = '\ud83d' // the first half of an emoji, as left by text cut in the wrong place
const link = (text: string, url: string) => ({ p: { body: { dataStream: `${text}\r\n`, customRanges: [{ rangeType: 0, properties: { url } }] } } })
const hasNul = (v: unknown): boolean => (typeof v === 'string' ? v.includes('\u0000')
  : !!v && typeof v === 'object' && (Object.keys(v).some((k) => k.includes('\u0000')) || Object.values(v).some(hasNul)))

describe('a workbook before it is kept', () => {
  it('counts tabs and filled cells and reads the words out under their headings', () => {
    const c = cleanWorkbook({
      sheetOrder: ['a', 'b'],
      sheets: {
        a: { id: 'a', name: 'Backlinks', cellData: { 0: { 0: { v: 'Site' }, 1: { v: 'URL' }, 2: { v: 'DA' } }, 1: { 0: { v: 'Acme' }, 1: link('acme.com', 'https://acme.com/page'), 2: { v: 55 }, 5: { f: '=C2*2', v: 110 } }, 3: { 1: { v: '' }, 2: { v: true } } } },
        b: { id: 'b', name: 'Empty' },
      },
    })
    expect(c.stats.tabs).toBe(2)
    expect(c.stats.cells).toBe(8)
    expect(c.stats.text).toBe('Tab "Backlinks":\nColumns (row 1): Site | URL | DA\nRow 2: Site: Acme | URL: acme.com | DA: 55 | F: 110\nRow 4: DA: true')
    expect(c.bytes).toBe(Buffer.byteLength(JSON.stringify(c.data)))
  })

  it('empties links that would run code and keeps the others', () => {
    const c = cleanWorkbook({
      sheets: { a: { id: 'a', cellData: { 0: {
        0: link('x', 'javascript:alert(1)'), 1: link('x', ' JavaScript :alert(1)'), 2: link('x', 'java\tscript:alert(1)'), 3: link('x', 'data:text/html,<script>1</script>'),
        4: link('x', 'https://ok.example/a?b=javascript:'), 5: link('x', 'mailto:a@b.example'),
      } } } },
      resources: [{ name: 'SOME_PLUGIN', data: '{"a":{"url":"javascript:alert(2)","payload":"vbscript:x"},"b":{"url":"https://fine.example"}}' }],
    })
    const row = (c.data.sheets as Record<string, { cellData: Record<string, Record<string, ReturnType<typeof link>>> }>).a.cellData[0]
    const urls = [0, 1, 2, 3, 4, 5].map((i) => row[i].p.body.customRanges[0].properties.url)
    expect(urls).toEqual(['', '', '', '', 'https://ok.example/a?b=javascript:', 'mailto:a@b.example'])
    const res = (c.data.resources as { data: string }[])[0].data
    expect(res).not.toMatch(/javascript|vbscript/)
    expect(res).toContain('https://fine.example')
  })

  it('finds a link hidden behind an escape in what an add-on keeps, and is not fooled by a tab named "__proto__"', () => {
    const c = cleanWorkbook({
      sheetOrder: ['__proto__', 'a'],
      sheets: { a: { id: 'a', cellData: { 0: { 0: { v: 'x' } } } } },
      resources: [
        { name: 'SHEET_HYPER_LINK_PLUGIN', data: '{"a":[{"id":"1","payload":"\\u006aavascript:alert(1)"},{"id":"2","payload":"java\\tscript:alert(2)"},{"id":"3","payload":"https://fine.example"}]}' },
        { name: 'BROKEN', data: '{"url":"javascript:alert(3)"' },
      ],
    })
    expect(c.data.sheetOrder).toEqual(['a'])
    expect(c.stats.tabs).toBe(1)
    const [links, broken] = (c.data.resources as { data: string }[]).map((r) => r.data)
    expect((JSON.parse(links) as { a: { payload: string }[] }).a.map((x) => x.payload)).toEqual(['', '', 'https://fine.example'])
    expect(broken).not.toMatch(/javascript/)
  })

  it('takes out what the database refuses inside text, so a save never fails on it', () => {
    const c = cleanWorkbook({
      name: 'N\u0000ame', list: ['a\u0000b', HALF],
      sheets: { a: { id: 'a', name: 'T', cellData: { 0: { 0: { v: `Ac\u0000me${HALF}` }, 1: { v: `${'x'.repeat(399)}\ud83d\ude00tail` } } } }, ['bad\u0000key']: { id: 'z' } },
      sheetOrder: ['a', 'bad\u0000key'],
    })
    expect(hasNul(c.data)).toBe(false)
    expect(JSON.stringify(c.data)).not.toMatch(/\\ud83d(?!\\ude00)/)
    expect(Object.keys(c.data.sheets as object)).toEqual(['a'])
    expect(c.data.sheetOrder).toEqual(['a'])
    // A long cell is cut for the search text on a whole character.
    expect(c.stats.text).toContain(`${'x'.repeat(399)}...`)
    expect(JSON.stringify(c.stats.text)).not.toContain('\\ud83d')
  })

  it('puts the order of the tabs right', () => {
    const c = cleanWorkbook({ sheetOrder: ['b', 'ghost', 'b', 7], sheets: { a: { id: 'a' }, b: { id: 'b' } }, styles: null })
    expect(c.data.sheetOrder).toEqual(['b', 'a'])
    expect(c.data.styles).toEqual({})
  })

  it('refuses what is not a workbook, in words', () => {
    for (const bad of [null, 'x', [], {}, { sheets: [] }, { sheets: {} }, { sheets: { a: 'x' } }]) expect(() => cleanWorkbook(bad)).toThrow(SheetError)
    const deep: Record<string, unknown> = {}
    let cur = deep
    for (let i = 0; i < 200; i++) { cur.x = {}; cur = cur.x as Record<string, unknown> }
    expect(() => cleanWorkbook({ sheets: { a: { id: 'a', deep } } })).toThrow(SheetError)
    const many: Record<string, unknown> = {}
    for (let i = 0; i < 201; i++) many[`t${i}`] = { id: `t${i}` }
    expect(() => cleanWorkbook({ sheets: many })).toThrow(/200 tabs/)
  })

  it('refuses a workbook that is too big, and says how big', () => {
    const cellData: Record<string, unknown> = {}
    for (let r = 0; r < 1100; r++) cellData[r] = { 0: { v: 'y'.repeat(10_000) } }
    expect(() => cleanWorkbook({ sheets: { a: { id: 'a', cellData } } })).toThrow(/too big to save: \d+\.\d MB/)
  })

  it('stops the search text at its limit and says so', () => {
    const cellData: Record<string, unknown> = {}
    for (let r = 0; r < 400; r++) cellData[r] = { 0: { v: `row ${r} ${'w'.repeat(300)}` } }
    const s = statsOf({ sheets: { a: { id: 'a', name: 'Big', cellData } } })
    expect(s.cells).toBe(400)
    expect(s.text.length).toBeLessThanOrEqual(SHEET_TEXT_MAX + 60)
    expect(s.text.endsWith('(The rest of the sheet is left out here.)')).toBe(true)
  })

  it('makes an empty workbook the check accepts', () => {
    const c = cleanWorkbook(blankWorkbook('Plan'))
    expect(c.stats).toEqual({ tabs: 1, cells: 0, text: '' })
  })
})

describe('small rules', () => {
  it('names columns like a spreadsheet', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
  })
  it('cleans a name', () => {
    expect(cleanSheetName(`  a\u0000b\n c ${HALF}`)).toBe('a b c')
    expect(cleanSheetName('n'.repeat(300))).toHaveLength(200)
  })
  it('knows who is working in a sheet, for 90 seconds after their last sign of life', () => {
    const now = Date.now()
    expect(sheetEditingNow({ editingById: 'u1', editingAt: new Date(now - 30_000) }, now)).toBe('u1')
    expect(sheetEditingNow({ editingById: 'u1', editingAt: new Date(now - 91_000) }, now)).toBeNull()
    expect(sheetEditingNow({ editingById: null, editingAt: new Date(now) }, now)).toBeNull()
  })
  it('counts the days a sheet has left in the Trash', () => {
    const now = Date.now()
    expect(trashDaysLeft(new Date(now), now)).toBe(30)
    expect(trashDaysLeft(new Date(now - 29.5 * 86_400_000), now)).toBe(1)
    expect(trashDaysLeft(new Date(now - 40 * 86_400_000), now)).toBe(0)
  })
})

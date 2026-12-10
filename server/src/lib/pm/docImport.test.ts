import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { fetchGoogle, googleId, guessTab, readWorkbook, type SheetTab } from './docImport'

type Cell = string | { t: string; link?: string; formula?: string } | null

/** A small .xlsx, built the way Google Sheets writes one. */
async function workbook(tabs: { name: string; rows: Cell[][] }[]): Promise<Buffer> {
  const zip = new JSZip()
  const shared: string[] = []
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const col = (i: number) => String.fromCharCode(65 + i)
  zip.file('xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns:r="x"><sheets>${tabs.map((t, i) => `<sheet name="${esc(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships>${tabs.map((_, i) => `<Relationship Id="rId${i + 1}" Type="ws" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`)
  tabs.forEach((t, ti) => {
    const links: string[] = []
    const rels: string[] = []
    const rows = t.rows.map((r, ri) => {
      const cells = r.map((c, ci) => {
        if (c === null) return ''
        const v = typeof c === 'string' ? { t: c } : c
        const ref = `${col(ci)}${ri + 1}`
        if (v.link) { rels.push(`<Relationship Id="h${rels.length + 1}" Type="hl" Target="${esc(v.link)}" TargetMode="External"/>`); links.push(`<hyperlink r:id="h${rels.length}" ref="${ref}"/>`) }
        if (v.formula) return `<c r="${ref}" t="str"><f>${esc(v.formula)}</f><v>${esc(v.t)}</v></c>`
        shared.push(v.t)
        return `<c r="${ref}" t="s"><v>${shared.length - 1}</v></c>`
      }).join('')
      return cells ? `<row r="${ri + 1}">${cells}</row>` : ''
    }).join('')
    zip.file(`xl/worksheets/sheet${ti + 1}.xml`, `<worksheet><sheetData>${rows}</sheetData>${links.length ? `<hyperlinks>${links.join('')}</hyperlinks>` : ''}</worksheet>`)
    if (rels.length) zip.file(`xl/worksheets/_rels/sheet${ti + 1}.xml.rels`, `<Relationships>${rels.join('')}</Relationships>`)
  })
  zip.file('xl/sharedStrings.xml', `<sst>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

const doc = (n: number) => `https://docs.google.com/document/d/${'A'.repeat(30)}${n}/edit?tab=t.0`
const tabOf = async (rows: Cell[][]): Promise<SheetTab> => (await readWorkbook(await workbook([{ name: 'Pages', rows }])))[0]
const brief = (rows: ReturnType<typeof guessTab>['rows']) => rows.map((r) => `${r.kind}:${r.name}${r.section ? ` <${r.section}>` : ''}${r.googleDoc ? ' +doc' : ''}${r.reviewed ? ' +ok' : ''}`)

describe('reading a spreadsheet of pages', () => {
  it('reads the tabs, the words and the address behind a cell', async () => {
    const tabs = await readWorkbook(await workbook([
      { name: 'R & D', rows: [['Home <page>', { t: 'Home copy', link: doc(1) }], [], ['Blog', { t: 'Open', formula: `HYPERLINK("${doc(2)}","Open")` }], ['Typed', 'https://example.com/a']] },
      { name: 'Second', rows: [['x']] },
    ]))
    expect(tabs.map((t) => t.name)).toEqual(['R & D', 'Second'])
    const [a] = tabs
    expect(a.rows.map((r) => r.n)).toEqual([1, 3, 4])
    expect(a.rows[0]).toMatchObject({ cells: ['Home <page>', 'Home copy'], links: [null, doc(1)] })
    expect(a.rows[1].links[1]).toBe(doc(2))
    expect(a.rows[2].links[1]).toBe('https://example.com/a')
  })

  it('refuses what is not an .xlsx, and never keeps an address that is not a web address', async () => {
    await expect(readWorkbook(Buffer.from('name,link\na,b'))).rejects.toMatchObject({ status: 415 })
    await expect(readWorkbook(Buffer.from('PK not really a zip'))).rejects.toMatchObject({ status: 422 })
    const t = await tabOf([['Bad', { t: 'click', link: 'javascript:alert(1)' }], ['File', { t: 'f', link: 'file:///etc/passwd' }]])
    expect(t.rows.flatMap((r) => r.links)).toEqual([null, null, null, null])
  })
})

describe('guessing what each row is', () => {
  it('name beside its document, headings in capitals, pages still to be written, "Review Done"', async () => {
    const g = guessTab(await tabOf([
      ['HOMEPAGE'],
      ['Homepage'],
      ['SERVICES'],
      ['Services Mega Page', { t: 'Services copy', link: doc(1) }, 'Review Done'],
      ['ITAD', { t: 'ITAD copy', link: doc(2) }, 'Reveiw Done'],
      ['Mail In Program'],
      ['Buyback', { t: 'Buyback copy', link: doc(3) }],
    ]))
    expect(brief(g.rows)).toEqual([
      'SECTION:HOMEPAGE', 'PAGE:Homepage <HOMEPAGE>', 'SECTION:SERVICES',
      'PAGE:Services Mega Page <SERVICES> +doc +ok', 'PAGE:ITAD <SERVICES> +doc +ok', 'PAGE:Mail In Program <SERVICES>', 'PAGE:Buyback <SERVICES> +doc',
    ])
    expect(g).toMatchObject({ pages: 5, sections: 2, withDoc: 3, reviewed: 2 })
    expect(g.rows[1].note).toMatch(/made empty/)
  })

  it('headings in ordinary letters, and the link on the name itself', async () => {
    const g = guessTab(await tabOf([
      ['Home Page'],
      [{ t: 'School Mentor | Home Page', link: doc(1) }],
      ['Other Pages'],
      [{ t: 'Pricing Page', link: doc(2) }],
    ]))
    expect(brief(g.rows)).toEqual(['SECTION:Home Page', 'PAGE:School Mentor | Home Page <Home Page> +doc', 'SECTION:Other Pages', 'PAGE:Pricing Page <Other Pages> +doc'])
  })

  it('the column names, and the meta title and description beside a page', async () => {
    const g = guessTab(await tabOf([
      ['Services', 'Meta Title', 'Meta Description'],
      [{ t: 'Managed IT', link: doc(1) }, 'Managed IT | 99', 'We run your IT.'],
    ]))
    expect(g.rows[0]).toMatchObject({ kind: 'SKIP', note: 'The column names' })
    expect(g.rows[1]).toMatchObject({ kind: 'PAGE', name: 'Managed IT', metaTitle: 'Managed IT | 99', metaDescription: 'We run your IT.' })
  })

  it('documents laid out side by side under a row of headings: one page each, the heading is its section', async () => {
    const g = guessTab(await tabOf([
      ['LOCATION PAGES'],
      ['Wisconsin', 'Georgia', 'Texas'],
      [{ t: 'Bulbs in New Berlin', link: doc(1) }, { t: 'Bulbs in Atlanta', link: doc(2) }, { t: 'Bulbs in Fort Worth', link: doc(3) }],
      [{ t: 'Batteries in New Berlin', link: doc(4) }, null, { t: 'Batteries in Fort Worth', link: doc(5) }],
    ]))
    expect(brief(g.rows)).toEqual([
      'SECTION:LOCATION PAGES', 'SKIP:Wisconsin · Georgia · Texas <LOCATION PAGES>',
      'PAGE:Bulbs in New Berlin <Wisconsin> +doc', 'PAGE:Bulbs in Atlanta <Georgia> +doc', 'PAGE:Bulbs in Fort Worth <Texas> +doc',
      'PAGE:Batteries in New Berlin <Wisconsin> +doc', 'PAGE:Batteries in Fort Worth <Texas> +doc',
    ])
    expect(new Set(g.rows.map((r) => r.id)).size).toBe(g.rows.length)
  })

  it('a sheet with no documents at all is a plain list of pages', async () => {
    const g = guessTab(await tabOf([['Home'], ['About us'], ['Contact']]))
    expect(brief(g.rows)).toEqual(['PAGE:Home', 'PAGE:About us', 'PAGE:Contact'])
  })
})

describe('fetching from Google', () => {
  it('finds the id in a Sheets or Docs address, and in nothing else', () => {
    expect(googleId('https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ-0123456789_abcde/edit?gid=894401661#gid=894401661', 'spreadsheets')).toBe('1aBcDeFgHiJkLmNoPqRsTuVwXyZ-0123456789_abcde')
    expect(googleId('https://docs.google.com/document/u/0/d/1ZyXwVuTsRqPoNmLkJiHgFeDcBa-9876543210_zyxwv/edit', 'document')).toBe('1ZyXwVuTsRqPoNmLkJiHgFeDcBa-9876543210_zyxwv')
    expect(googleId('https://docs.google.com/document/d/1ZyXwVuTsRqPoNmLkJiHgFeDcBa-9876543210_zyxwv/edit', 'spreadsheets')).toBeNull()
    expect(googleId('https://evil.example/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ-0123456789_abcde', 'spreadsheets')).toBeNull()
    expect(googleId('http://169.254.169.254/latest/meta-data', 'document')).toBeNull()
  })

  const id = 'B'.repeat(40)
  const res = (status: number, body: string | Buffer, headers: Record<string, string> = {}) => new Response(status >= 300 && status < 400 ? null : body, { status, headers })

  it('asks only Google, follows it only to Google, and gives the file with its name', async () => {
    const asked: string[] = []
    const fake = (async (u: string) => {
      asked.push(u)
      if (u.includes('docs.google.com')) return res(307, '', { location: 'https://doc-0g-export.googleusercontent.com/export/x' })
      return res(200, Buffer.from('PK\u0003\u0004rest'), { 'content-disposition': `attachment; filename="x.docx"; filename*=UTF-8''HOME%20PAGE%20COPY.docx` })
    }) as unknown as typeof fetch
    const got = await fetchGoogle('document', id, fake)
    expect(asked).toEqual([`https://docs.google.com/document/d/${id}/export?format=docx`, 'https://doc-0g-export.googleusercontent.com/export/x'])
    expect(got.name).toBe('HOME PAGE COPY')
    expect(got.buf.subarray(0, 2).toString()).toBe('PK')
  })

  it('a private file, a page instead of a file, or a hop to another site is refused in plain words', async () => {
    const to = (r: Response) => (async () => r) as unknown as typeof fetch
    await expect(fetchGoogle('document', id, to(res(302, '', { location: 'https://accounts.google.com/ServiceLogin' })))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Anyone with the link/) })
    await expect(fetchGoogle('document', id, to(res(302, '', { location: 'http://169.254.169.254/latest' })))).rejects.toMatchObject({ status: 422 })
    await expect(fetchGoogle('document', id, to(res(302, '', { location: 'https://evil.example/x' })))).rejects.toMatchObject({ status: 422 })
    await expect(fetchGoogle('spreadsheets', id, to(res(200, '<html>Sign in</html>')))).rejects.toMatchObject({ status: 422 })
    await expect(fetchGoogle('spreadsheets', id, to(res(404, 'no')))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/no file/) })
    await expect(fetchGoogle('document', '../../etc', to(res(200, 'PK')))).rejects.toMatchObject({ status: 422 })
  })
})

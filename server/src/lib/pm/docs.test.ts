import { describe, it, expect } from 'vitest'
import { DocError, cleanDoc, countWords, docBlocks, docImageIds, docText, safeHref, type DocNode } from './docSchema'
import { diffDocs, diffStats, wordParts } from './docDiff'

// What a document may hold (nothing the browser sends is trusted) and how two versions are compared.

const p = (text: string, marks?: DocNode['marks']): DocNode => ({ type: 'paragraph', content: text ? [{ type: 'text', text, ...(marks ? { marks } : {}) }] : [] })
const h = (level: number, text: string): DocNode => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })
const doc = (...content: DocNode[]): DocNode => ({ type: 'doc', content })

describe('cleanDoc', () => {
  it('keeps what the editor writes', () => {
    const d = doc(
      h(1, 'Home page'),
      { type: 'paragraph', attrs: { textAlign: 'center', variant: 'title' }, content: [{ type: 'text', text: 'Hello', marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: '#ff0000', fontSize: '14pt' } }] }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [p('One')] }] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 2, rowspan: 1, colwidth: [120, 80] }, content: [p('Cell')] }] }] },
      { type: 'docImage', attrs: { imageId: 'cmabc1234567890', alt: 'Team', width: 300, align: 'left' } },
    )
    const out = cleanDoc(d)
    expect(out.content![0]).toEqual(h(1, 'Home page'))
    expect(out.content![1].attrs).toEqual({ textAlign: 'center', variant: 'title' })
    expect(out.content![1].content![0].marks).toEqual([{ type: 'bold' }, { type: 'textStyle', attrs: { color: '#ff0000', fontSize: '14pt' } }])
    expect(out.content![3].content![0].content![0].attrs).toEqual({ colspan: 2, rowspan: 1, colwidth: [120, 80] })
    expect(out.content![4].attrs).toEqual({ imageId: 'cmabc1234567890', alt: 'Team', width: 300, align: 'left' })
  })

  it('drops scripts, unknown attributes and links that are not web addresses', () => {
    const out = cleanDoc(doc({
      type: 'paragraph', attrs: { onclick: 'alert(1)', style: 'position:fixed', textAlign: 'nowhere' },
      content: [
        { type: 'text', text: 'click', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }, { type: 'bold', attrs: { onmouseover: 'x' } }] },
        { type: 'text', text: ' here', marks: [{ type: 'link', attrs: { href: ' https://example.com/a ', target: '_top', onclick: 'x' } }] },
        { type: 'text', text: ' red', marks: [{ type: 'textStyle', attrs: { color: 'url(javascript:1)', fontFamily: 'x;}body{display:none' } }, { type: 'script' }] },
      ],
    }))
    const [a, b, c] = out.content![0].content!
    expect(out.content![0].attrs).toBeUndefined()
    expect(a).toEqual({ type: 'text', text: 'click', marks: [{ type: 'bold' }] })
    expect(b.marks).toEqual([{ type: 'link', attrs: { href: 'https://example.com/a' } }])
    expect(c).toEqual({ type: 'text', text: ' red' })
  })

  it('refuses a part it does not know, a picture from elsewhere, and something that is not a document', () => {
    expect(() => cleanDoc(doc({ type: 'iframe', attrs: { src: 'https://evil.example' } }))).toThrow(DocError)
    expect(() => cleanDoc(doc({ type: 'image', attrs: { src: 'https://evil.example/x.png' } }))).toThrow(DocError)
    expect(() => cleanDoc(doc({ type: 'docImage', attrs: { imageId: '../../etc/passwd' } }))).toThrow(DocError)
    expect(() => cleanDoc({ type: 'paragraph' })).toThrow(DocError)
    expect(() => cleanDoc('<p>hi</p>')).toThrow(DocError)
    expect(() => cleanDoc(null)).toThrow(DocError)
  })

  it('refuses a document nested too deeply, and gives an empty one a first line', () => {
    let deep: DocNode = p('x')
    for (let i = 0; i < 60; i++) deep = { type: 'blockquote', content: [deep] }
    expect(() => cleanDoc(doc(deep))).toThrow(/nested/)
    expect(cleanDoc({ type: 'doc' })).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
  })

  it('safeHref lets through web, mail, phone and in-page links only', () => {
    expect(safeHref('https://a.b/c')).toBe('https://a.b/c')
    expect(safeHref('mailto:a@b.c')).toBe('mailto:a@b.c')
    expect(safeHref('tel:+1555')).toBe('tel:+1555')
    expect(safeHref('#top')).toBe('#top')
    expect(safeHref('JaVaScRiPt:alert(1)')).toBeUndefined()
    expect(safeHref('data:text/html,<script>')).toBeUndefined()
    expect(safeHref('//evil.example')).toBeUndefined()
    expect(safeHref(5)).toBeUndefined()
  })
})

describe('the words of a document', () => {
  const d = doc(
    h(1, 'Services'),
    p('We recycle  old   laptops.'),
    { type: 'orderedList', content: [{ type: 'listItem', content: [p('Collect'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('By van')] }] }] }] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p('Plan')] }, { type: 'tableHeader', content: [p('Price')] }] }] },
    { type: 'docImage', attrs: { imageId: 'cmabc1234567890', alt: 'A van' } },
  )
  it('one line per paragraph, list item and table row', () => {
    const blocks = docBlocks(d)
    expect(blocks.map((b) => [b.kind, b.text, b.depth ?? 0])).toEqual([
      ['heading', 'Services', 0], ['paragraph', 'We recycle old laptops.', 0], ['number', 'Collect', 0], ['bullet', 'By van', 1], ['row', 'Plan | Price', 0], ['picture', 'A van', 0],
    ])
    expect(docText(d)).toBe('Services\nWe recycle old laptops.\nCollect\nBy van\nPlan | Price\nA van')
    expect(countWords(docText(d))).toBe(13)
    expect(docImageIds(d)).toEqual(['cmabc1234567890'])
  })
})

describe('what changed between two versions', () => {
  const before = doc(h(1, 'Home'), p('We recycle old laptops and phones for free.'), h(2, 'Why us'), p('Certified since 2010.'), p('Call us today.'))
  const after = doc(h(1, 'Home'), p('We recycle old laptops, tablets and phones at no cost.'), h(2, 'Why us'), p('Certified since 2010.'), p('Free pickup in every state.'), p('Call us today.'))

  it('names the changed line, the new line, and the heading they are under', () => {
    const d = diffDocs(before, after)
    expect(d.lines.map((l) => l.op)).toEqual(['same', 'changed', 'same', 'same', 'added', 'same'])
    const changed = d.lines[1]
    expect(changed.under).toBe('Home')
    expect(changed.parts!.filter((x) => x.t === 'add').map((x) => x.text.trim()).join(' ')).toContain('tablets')
    expect(changed.parts!.filter((x) => x.t === 'del').map((x) => x.text.trim()).join(' ')).toContain('free')
    expect(d.lines[4]).toMatchObject({ op: 'added', text: 'Free pickup in every state.', under: 'Why us' })
    expect(d.changes).toBe(2)
    expect(d.added).toBeGreaterThanOrEqual(7)
    expect(d.removed).toBeGreaterThanOrEqual(1)
    expect(diffStats(before, after)).toEqual({ added: d.added, removed: d.removed, changes: d.changes })
  })

  it('nothing changed is nothing changed; a removed line is removed', () => {
    expect(diffDocs(before, before)).toMatchObject({ added: 0, removed: 0, changes: 0 })
    const d = diffDocs(after, before)
    expect(d.lines.filter((l) => l.op === 'removed').map((l) => l.text)).toEqual(['Free pickup in every state.'])
  })

  it('says when only the look changed (same words, now bold)', () => {
    const d = diffDocs(doc(p('Call us today.')), doc(p('Call us today.', [{ type: 'bold' }])))
    expect(d.lines.map((l) => l.op)).toEqual(['look'])
    expect(d).toMatchObject({ added: 0, removed: 0, changes: 1 })
  })

  it('word by word', () => {
    const parts = wordParts('the quick brown fox', 'the slow brown fox jumps')
    expect(parts.filter((x) => x.t === 'del').map((x) => x.text.trim())).toEqual(['quick'])
    expect(parts.filter((x) => x.t === 'add').map((x) => x.text.trim())).toEqual(['slow', 'jumps'])
    expect(parts.filter((x) => x.t !== 'del').map((x) => x.text).join('').replace(/\s+/g, ' ').trim()).toBe('the slow brown fox jumps')
  })

  it('a long document with one changed line is compared quickly', () => {
    const many = Array.from({ length: 3000 }, (_, i) => p(`Line number ${i} of the long page about recycling.`))
    const changed = many.map((x, i) => (i === 1500 ? p('A completely new sentence here instead.') : x))
    const t = Date.now()
    const d = diffDocs(doc(...many), doc(...changed))
    expect(Date.now() - t).toBeLessThan(2000)
    expect(d.lines.filter((l) => l.op !== 'same').length).toBeLessThanOrEqual(2)
  })
})

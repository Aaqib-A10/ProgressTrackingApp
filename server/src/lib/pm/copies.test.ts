import { describe, it, expect } from 'vitest'
import { baseKey, findCopies, nameKey, textWanted, type CopyRow } from './copies'

const row = (id: string, name: string, o: Partial<CopyRow> = {}): CopyRow => ({
  id, name, kind: 'DOC', size: 10, words: 200, status: null, liveUrl: null, hasCategory: false, busy: false, lock: null, changedAt: 100, createdAt: 100, ...o,
})
const LONG = 'How Marketplace Integration Simplifies Order Management'
const texts = (o: Record<string, string>) => new Map(Object.entries(o))

describe('copies of a document', () => {
  it('compares names without capitals, spaces and signs, and knows the number the app adds', () => {
    expect(nameKey('  Home-Page: copy ')).toBe(nameKey('home page copy'))
    expect(baseKey('Home page (2)')).toBe(nameKey('Home page'))
    expect(baseKey('a (12).pdf')).toBe(nameKey('a.pdf'))
    expect(baseKey('Plan (2027)')).not.toBe(nameKey('Plan'))
    expect(nameKey('C++ developer')).not.toBe(nameKey('C# developer'))
    expect(nameKey('की')).not.toBe(nameKey('का'))
    expect(nameKey('!!!')).not.toBe(nameKey('???'))
  })

  it('keeps the live one and offers the old import with no status', () => {
    const rows = [row('old', LONG, { words: 11016 }), row('live', LONG, { words: 1809, status: 'LIVE', hasCategory: true, changedAt: 500 })]
    expect(findCopies(rows, texts({ old: 'whole', live: 'blog' }))).toEqual([{ keep: 'live', copies: [{ id: 'old', reason: 'NAME', sameText: false, tick: true }] }])
  })

  it('does not offer a copy somebody uses, a newer one, or a short title with other words', () => {
    const live = row('live', LONG, { status: 'LIVE', changedAt: 500 })
    const tick = (o: Partial<CopyRow>) => findCopies([live, row('x', LONG, o)], texts({ live: 'a', x: 'b' }))[0].copies[0].tick
    expect(tick({})).toBe(true)
    expect(tick({ status: 'DRAFT' })).toBe(false)
    expect(tick({ busy: true })).toBe(false)
    expect(tick({ changedAt: 900 })).toBe(false)
    expect(tick({ name: LONG.replace('How', 'How:') })).toBe(false)
    const locked = findCopies([{ ...live, lock: 'f' }, row('x', LONG)], texts({ live: 'a', x: 'a' }))
    expect(locked[0].copies[0].tick).toBe(false)
    const short = findCopies([row('a', 'Brief', { changedAt: 500 }), row('b', 'Brief')], texts({ a: 'one', b: 'two' }))
    expect(short[0].copies[0]).toMatchObject({ reason: 'NAME', tick: false })
    const same = findCopies([row('a', 'Brief', { changedAt: 500 }), row('b', 'Brief')], texts({ a: 'one', b: 'one' }))
    expect(same[0].copies[0]).toMatchObject({ reason: 'NAME', sameText: true, tick: true })
  })

  it('a blank page is never the one that stays, and a fuller one is not offered while neither is finished', () => {
    const g = findCopies([row('full', LONG, { words: 2000 }), row('blank', LONG, { words: 0, hasCategory: true, changedAt: 900 })], texts({ full: 'a', blank: '' }))
    expect(g[0].keep).toBe('full')
    const h = findCopies([row('full', LONG, { words: 2000 }), row('thin', LONG, { words: 50, hasCategory: true, changedAt: 900 })], texts({ full: 'a', thin: 'b' }))
    expect(h).toEqual([{ keep: 'thin', copies: [{ id: 'full', reason: 'NAME', sameText: false, tick: false }] }])
    const pictures = findCopies([row('p', LONG, { words: 0 }), row('q', LONG, { words: 0, changedAt: 900 })], texts({ p: '-1', q: '-0' }))
    expect(pictures[0].copies[0].tick).toBe(false)
  })

  it('an archived one does not stay in the place of one in use', () => {
    expect(findCopies([row('arch', LONG, { status: 'ARCHIVED', hasCategory: true }), row('work', LONG)], texts({ arch: 'a', work: 'a' }))[0]).toMatchObject({ keep: 'work', copies: [{ id: 'arch', tick: false }] })
  })

  it('takes "(2)" for a copy only when the words are the same', () => {
    expect(findCopies([row('a', 'Home page'), row('b', 'Home page (2)')], texts({ a: 't', b: 't' }))[0].copies[0]).toMatchObject({ reason: 'SAME', tick: true })
    expect(findCopies([row('a', 'Home page'), row('b', 'Home page (2)')], texts({ a: 't', b: 'u' }))).toEqual([])
  })

  it('shows the same words under other names, never ticked, and not the short ones', () => {
    const g = findCopies([row('a', 'First blog', { createdAt: 1 }), row('b', 'Second blog', { createdAt: 2 }), row('c', 'Third blog', { words: 20 }), row('d', 'Fourth blog', { words: 20 })], texts({ a: 't', b: 't', c: 's', d: 's' }))
    expect(g).toEqual([{ keep: 'a', copies: [{ id: 'b', reason: 'TEXT', sameText: true, tick: false }] }])
  })

  it('uploaded files need the same size; a document and a file are not copies of each other', () => {
    const f = (id: string, size: number) => row(id, 'logo.png', { kind: 'FILE', size, words: 0 })
    expect(findCopies([f('a', 1), f('b', 2)], new Map())).toEqual([])
    expect(findCopies([f('a', 1), f('b', 1)], new Map())[0].copies).toMatchObject([{ reason: 'NAME', tick: false }])
    expect(findCopies([row('a', 'Plan', { kind: 'FILE' }), row('b', 'Plan')], new Map())).toEqual([])
  })

  it('asks for the text of possible copies only', () => {
    expect(textWanted([row('a', 'One', { words: 300 }), row('b', 'Two', { words: 300 }), row('c', 'Three', { words: 301 }), row('d', 'Four', { words: 5 }), row('e', 'four (2)', { words: 9 })]).sort()).toEqual(['a', 'b', 'd', 'e'])
  })
})

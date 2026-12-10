import { countWords, docBlocks, type DocBlock, type DocNode } from './docSchema'

/**
 * What changed between two versions of a document, in words a person can read: which lines were
 * added, removed or reworded (with the exact words), and under which heading. Lines are matched
 * first (longest run of lines that stayed the same), then a removed line next to an added line
 * that mostly says the same is shown as one reworded line, word by word.
 */

export type Part = { t: 'same' | 'add' | 'del'; text: string }

export interface DiffLine {
  op: 'same' | 'added' | 'removed' | 'changed' | 'look'
  kind: DocBlock['kind']
  level?: number
  depth?: number
  /** The line's words (for a removed line: as they were). */
  text: string
  /** A reworded line, word by word. */
  parts?: Part[]
  /** The nearest heading above it. */
  under: string | null
}

export interface DocDiff {
  lines: DiffLine[]
  added: number
  removed: number
  /** How many places changed (a reworded line counts once). */
  changes: number
}

const MAX_CELLS = 6_000_000

/** Longest common subsequence of two lists of keys: the pairs [i, j] that stay. */
function lcsPairs(a: string[], b: string[]): [number, number][] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  const head: [number, number][] = Array.from({ length: start }, (_, i) => [i, i])
  const tail: [number, number][] = Array.from({ length: a.length - endA }, (_, i) => [endA + i, endB + i])
  const n = endA - start
  const m = endB - start
  if (!n || !m) return [...head, ...tail]
  const mid: [number, number][] = []
  if (n * m > MAX_CELLS) {
    // Too big to compare cell by cell: keep the lines that appear exactly once on both sides, in order.
    const once = (xs: string[], from: number, to: number) => { const c = new Map<string, number[]>(); for (let i = from; i < to; i++) (c.get(xs[i]) ?? c.set(xs[i], []).get(xs[i])!).push(i); return c }
    const inA = once(a, start, endA)
    const inB = once(b, start, endB)
    let lastJ = -1
    for (let i = start; i < endA; i++) {
      const ja = inA.get(a[i])!
      const jb = inB.get(a[i])
      if (ja.length === 1 && jb?.length === 1 && jb[0] > lastJ) { mid.push([i, jb[0]]); lastJ = jb[0] }
    }
    return [...head, ...mid, ...tail]
  }
  const w = m + 1
  const t = new Uint32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i * w + j] = a[start + i] === b[start + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
    }
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[start + i] === b[start + j]) { mid.push([start + i, start + j]); i++; j++ }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++
    else j++
  }
  return [...head, ...mid, ...tail]
}

const tokens = (s: string): string[] => s.match(/\s+|[^\s\w]|\w+/g) ?? []

/** Two wordings of one line, word by word. */
export function wordParts(before: string, after: string): Part[] {
  const a = tokens(before)
  const b = tokens(after)
  const keep = lcsPairs(a, b)
  const out: Part[] = []
  const push = (t: Part['t'], text: string) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last && last.t === t) last.text += text
    else out.push({ t, text })
  }
  let i = 0
  let j = 0
  for (const [ki, kj] of [...keep, [a.length, b.length] as [number, number]]) {
    push('del', a.slice(i, ki).join(''))
    push('add', b.slice(j, kj).join(''))
    if (ki < a.length) push('same', a[ki])
    i = ki + 1
    j = kj + 1
  }
  // A lone space between two changes reads better inside them ("old words" → "new words", not word by word).
  for (let k = 1; k < out.length - 1; k++) {
    if (out[k].t === 'same' && !out[k].text.trim() && out[k - 1].t !== 'same' && out[k + 1].t !== 'same') {
      const sp = out[k].text
      const dels = [out[k - 1], out[k + 1]].filter((p) => p.t === 'del')
      const adds = [out[k - 1], out[k + 1]].filter((p) => p.t === 'add')
      if (dels.length === 2 || adds.length === 2) { out[k - 1].text += sp; out.splice(k, 1); k-- }
    }
  }
  return out
}

/** How alike two lines are, 0 to 1 (by the words they share). */
function alike(a: string, b: string): number {
  const wa = a.toLowerCase().match(/\w+/g) ?? []
  const wb = b.toLowerCase().match(/\w+/g) ?? []
  if (!wa.length || !wb.length) return 0
  const have = new Map<string, number>()
  for (const w of wa) have.set(w, (have.get(w) ?? 0) + 1)
  let shared = 0
  for (const w of wb) { const n = have.get(w) ?? 0; if (n > 0) { shared++; have.set(w, n - 1) } }
  return (2 * shared) / (wa.length + wb.length)
}

const PAIR_AT = 0.45
const keyOf = (b: DocBlock) => `${b.kind}\u0001${b.level ?? ''}\u0001${b.text}`

export function diffDocs(before: DocNode, after: DocNode): DocDiff {
  const a = docBlocks(before)
  const b = docBlocks(after)
  const keep = lcsPairs(a.map(keyOf), b.map(keyOf))
  const lines: DiffLine[] = []
  let under: string | null = null
  let added = 0
  let removed = 0
  let changes = 0
  const line = (op: DiffLine['op'], blk: DocBlock, extra: Partial<DiffLine> = {}): void => {
    if (op !== 'removed' && (blk.kind === 'heading' || blk.kind === 'title') && blk.text) under = blk.text
    lines.push({ op, kind: blk.kind, ...(blk.level ? { level: blk.level } : {}), ...(blk.depth ? { depth: blk.depth } : {}), text: blk.text, under: blk.kind === 'heading' || blk.kind === 'title' ? null : under, ...extra })
  }
  const hunk = (dels: DocBlock[], adds: DocBlock[]): void => {
    let i = 0
    let j = 0
    const gone = (x: DocBlock) => { line('removed', x); removed += countWords(x.text); changes++ }
    const came = (x: DocBlock) => { line('added', x); added += countWords(x.text); changes++ }
    while (i < dels.length || j < adds.length) {
      if (i >= dels.length) { came(adds[j++]); continue }
      if (j >= adds.length) { gone(dels[i++]); continue }
      if (alike(dels[i].text, adds[j].text) >= PAIR_AT) {
        const parts = wordParts(dels[i].text, adds[j].text)
        added += parts.filter((p) => p.t === 'add').reduce((n, p) => n + countWords(p.text), 0)
        removed += parts.filter((p) => p.t === 'del').reduce((n, p) => n + countWords(p.text), 0)
        changes++
        line('changed', adds[j], { parts })
        i++; j++
        continue
      }
      // Not the same line: is the removed one reworded a little further down, or the added one a little further up?
      const ahead = [1, 2, 3].find((k) => j + k < adds.length && alike(dels[i].text, adds[j + k].text) >= PAIR_AT)
      const behind = [1, 2, 3].find((k) => i + k < dels.length && alike(dels[i + k].text, adds[j].text) >= PAIR_AT)
      if (ahead && (!behind || ahead <= behind)) came(adds[j++])
      else if (behind) gone(dels[i++])
      else { gone(dels[i++]); came(adds[j++]) }
    }
  }
  let i = 0
  let j = 0
  for (const [ki, kj] of [...keep, [a.length, b.length] as [number, number]]) {
    if (ki > i || kj > j) hunk(a.slice(i, ki), b.slice(j, kj))
    if (ki < a.length) {
      // Same words: say so when only the look changed (bold, a colour, a link's address).
      if (a[ki].look !== b[kj].look) { line('look', b[kj]); changes++ } else line('same', b[kj])
    }
    i = ki + 1
    j = kj + 1
  }
  return { lines, added, removed, changes }
}

/** Only the numbers (for the list of versions). */
export function diffStats(before: DocNode, after: DocNode): { added: number; removed: number; changes: number } {
  const { added, removed, changes } = diffDocs(before, after)
  return { added, removed, changes }
}

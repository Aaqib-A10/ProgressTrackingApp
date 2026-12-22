/**
 * The same document or file kept more than once in a project, and which one to keep.
 *
 *  - NAME: two documents with the same name (capitals, spaces and punctuation do not count), wherever they are.
 *    For uploaded files the size has to be the same too: "logo.png" of two brands are two files.
 *  - SAME: the same words under the same name with a number after it ("Home page" and "Home page (2)").
 *  - TEXT: the same words under another name (a sheet whose rows all link to one Google Doc makes these).
 *
 * Nothing is decided here: `tick` is only what the window offers first. A person presses the button.
 */

export type CopyReason = 'NAME' | 'SAME' | 'TEXT'

export interface CopyRow {
  id: string
  kind: string
  name: string
  size: number
  words: number
  status: string | null
  liveUrl: string | null
  hasCategory: boolean
  /** Handed over, being written in, commented on, shared or with an outside link: somebody needs this very one. */
  busy: boolean
  /** The locked folder it is behind, if any: others may not be able to open it there. */
  lock: string | null
  /** When its words (or the file itself) last changed. */
  changedAt: number
  createdAt: number
}

export interface CopyFound { id: string; reason: CopyReason; sameText: boolean; tick: boolean }
export interface CopyGroup { keep: string; copies: CopyFound[] }

/** Documents shorter than this are often the same on purpose (a template not filled in yet). */
export const TEXT_WORDS = 100
/** "Brief" or "Home page" in two folders can be two documents; a long title is one. */
const LONG_TITLE_WORDS = 4

const RANK: Record<string, number> = { LIVE: 6, APPROVED: 5, IN_REVIEW: 4, CHANGES: 3, PENDING: 2, DRAFT: 1, ARCHIVED: -1 }

const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#]+/gu, ' ').trim()
/** The name to compare by. A name of only signs keeps them, so that two of those are not taken for one. */
export const nameKey = (name: string): string => plain(name) || name.trim().toLowerCase()
/** The same, without the number the app puts after a name that is taken ("Home page (2)", "a (2).pdf"). */
export const baseKey = (name: string): string => nameKey(name.replace(/ \(\d{1,3}\)(?=\.[A-Za-z0-9]{1,8}$|$)/, ''))

const sameWritten = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase()
const blank = (r: CopyRow) => r.kind === 'DOC' && r.words === 0

/** The better one first: further along, not blank, with a live link, in a category, changed last, then the older one. */
function better(a: CopyRow, b: CopyRow): number {
  return (RANK[b.status ?? ''] ?? 0) - (RANK[a.status ?? ''] ?? 0)
    || Number(blank(a)) - Number(blank(b))
    || Number(!!b.liveUrl) - Number(!!a.liveUrl)
    || Number(b.hasCategory) - Number(a.hasCategory)
    || b.changedAt - a.changedAt
    || a.createdAt - b.createdAt
    || a.id.localeCompare(b.id)
}

/** The rows whose content has to be compared: the caller works out the mark of these only. */
export function textWanted(rows: CopyRow[]): string[] {
  const docs = rows.filter((r) => r.kind === 'DOC')
  const byBase = groupBy(docs, (r) => baseKey(r.name))
  const byWords = groupBy(docs.filter((r) => r.words >= TEXT_WORDS), (r) => String(r.words))
  return [...new Set([...byBase, ...byWords].filter((g) => g.length > 1).flat().map((r) => r.id))]
}

/** `textOf`: a mark of what is in each document (its words and how many pictures); the same mark is the same content. */
export function findCopies(rows: CopyRow[], textOf: Map<string, string>): CopyGroup[] {
  const sameText = (a: CopyRow, b: CopyRow) => (a.kind === 'DOC'
    ? textOf.has(a.id) && textOf.get(a.id) === textOf.get(b.id)
    : a.size === b.size)
  const groups = new Map<string, CopyFound[]>()
  const left: CopyRow[] = []

  for (const [i, kind] of ['DOC', 'FILE'].entries()) {
    const all = rows.filter((r) => r.kind === kind)
    // Under one name (with or without a number after it); an uploaded file also needs the same size.
    for (const g of groupBy(all, (r) => (i === 0 ? baseKey(r.name) : `${baseKey(r.name)}|${r.size}`))) {
      let rest = [...g].sort(better)
      while (rest.length) {
        const [keep, ...others] = rest
        const mine = others.filter((o) => nameKey(o.name) === nameKey(keep.name) || sameText(keep, o))
        if (mine.length) {
          groups.set(keep.id, mine.map((o) => {
            const same = sameText(keep, o)
            return { id: o.id, reason: nameKey(o.name) === nameKey(keep.name) ? 'NAME' as const : 'SAME' as const, sameText: same, tick: mayTick(keep, o, same) }
          }))
        }
        if (kind === 'DOC') left.push(keep)
        rest = others.filter((o) => !mine.includes(o))
      }
    }
  }

  // The same words under another name, among the ones that stay.
  for (const g of groupBy(left.filter((r) => r.words >= TEXT_WORDS && textOf.has(r.id)), (r) => textOf.get(r.id)!)) {
    if (g.length < 2) continue
    const [keep, ...others] = [...g].sort(better)
    groups.set(keep.id, [...(groups.get(keep.id) ?? []), ...others.map((o) => ({ id: o.id, reason: 'TEXT' as const, sameText: true, tick: false }))])
  }
  return [...groups].map(([keep, copies]) => ({ keep, copies }))
}

/**
 * Offered for the Trash at once only when nobody seems to need it and nothing newer or fuller would go.
 * An uploaded file never is: its name and size are compared, not what is in it.
 */
function mayTick(keep: CopyRow, copy: CopyRow, same: boolean): boolean {
  if (copy.kind !== 'DOC' || copy.busy || copy.status || copy.liveUrl) return false
  if (keep.lock && keep.lock !== copy.lock) return false
  if (same) return true
  // Other words: only the very same title, and the one that stays is finished or has at least as many words.
  if (!sameWritten(keep.name, copy.name) || blank(keep)) return false
  if (!['LIVE', 'APPROVED'].includes(keep.status ?? '') && copy.words > keep.words) return false
  return copy.changedAt <= keep.changedAt && nameKey(keep.name).split(' ').length >= LONG_TITLE_WORDS
}

function groupBy<T>(list: T[], key: (x: T) => string): T[][] {
  const m = new Map<string, T[]>()
  for (const x of list) { const k = key(x); const g = m.get(k); if (g) g.push(x); else m.set(k, [x]) }
  return [...m.values()]
}

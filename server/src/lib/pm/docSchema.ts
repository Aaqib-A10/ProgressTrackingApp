/**
 * What a Metriq document may hold. The editor (client/src/pages/app/projects/docs) keeps a document
 * as a tree of nodes (paragraphs, headings, lists, tables, pictures) with marks on the text (bold,
 * a link, a colour). Nothing the browser sends is trusted: cleanDoc rebuilds the tree from the
 * parts named here and drops everything else, so a saved document can never carry a script, a
 * javascript: link or a picture from another site. The screens draw the tree themselves (never as
 * raw HTML).
 */

export class DocError extends Error {}

export type DocNode = { type: string; attrs?: Record<string, unknown>; content?: DocNode[]; marks?: DocMark[]; text?: string }
export type DocMark = { type: string; attrs?: Record<string, unknown> }

export const MAX_DOC_BYTES = 3 * 1024 * 1024
const MAX_NODES = 60_000
const MAX_DEPTH = 40

const ALIGN = new Set(['left', 'center', 'right', 'justify'])
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[\d.]{1,5}\s*)?\))$/i
const FONT = /^[\w\s,'"-]{1,80}$/
const SIZE = /^\d{1,3}(\.\d{1,4})?(px|pt)$/
const IMAGE_ID = /^[a-z0-9]{10,40}$/i

const str = (v: unknown, re: RegExp): string | undefined => (typeof v === 'string' && re.test(v.trim()) ? v.trim() : undefined)
const int = (v: unknown, min: number, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) && Math.round(v) >= min && Math.round(v) <= max ? Math.round(v) : undefined)
const lineHeight = (v: unknown): string | undefined => {
  const n = Number(v)
  return v != null && v !== '' && Number.isFinite(n) && n >= 0.8 && n <= 4 ? String(Math.round(n * 100) / 100) : undefined
}

/** A link a document may carry: a web address, an email or phone link, or a place in the same document. */
export function safeHref(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const h = v.trim().slice(0, 2000)
  return /^(https?:\/\/|mailto:|tel:|#)/i.test(h) ? h : undefined
}

const blockAttrs = (a: Record<string, unknown>) => ({
  ...(ALIGN.has(String(a.textAlign)) && a.textAlign !== 'left' ? { textAlign: a.textAlign } : {}),
  ...(lineHeight(a.lineHeight) ? { lineHeight: lineHeight(a.lineHeight) } : {}),
  ...(int(a.indent, 1, 8) ? { indent: int(a.indent, 1, 8) } : {}),
})

const cellAttrs = (a: Record<string, unknown>) => ({
  colspan: int(a.colspan, 1, 50) ?? 1,
  rowspan: int(a.rowspan, 1, 200) ?? 1,
  colwidth: Array.isArray(a.colwidth) && a.colwidth.length <= 50 && a.colwidth.every((w) => int(w, 10, 4000)) ? a.colwidth.map((w) => Math.round(w as number)) : null,
  ...(str(a.backgroundColor, COLOR) ? { backgroundColor: str(a.backgroundColor, COLOR) } : {}),
})

/** Each kind of node: its cleaned attributes. Leaves have no children. */
const NODES: Record<string, { attrs?: (a: Record<string, unknown>) => Record<string, unknown>; leaf?: boolean }> = {
  doc: {},
  paragraph: { attrs: (a) => ({ ...blockAttrs(a), ...(a.variant === 'title' || a.variant === 'subtitle' ? { variant: a.variant } : {}) }) },
  heading: { attrs: (a) => ({ level: int(a.level, 1, 6) ?? 1, ...blockAttrs(a) }) },
  bulletList: {},
  orderedList: { attrs: (a) => ({ start: int(a.start, 0, 100_000) ?? 1 }) },
  listItem: {},
  taskList: {},
  taskItem: { attrs: (a) => ({ checked: a.checked === true }) },
  blockquote: {},
  codeBlock: {},
  horizontalRule: { leaf: true },
  hardBreak: { leaf: true },
  table: {},
  tableRow: {},
  tableCell: { attrs: cellAttrs },
  tableHeader: { attrs: cellAttrs },
  docImage: {
    leaf: true,
    attrs: (a) => {
      const imageId = str(a.imageId, IMAGE_ID)
      if (!imageId) throw new DocError('A picture in the document is not one that was added to it')
      return { imageId, alt: typeof a.alt === 'string' ? a.alt.slice(0, 300) : '', width: int(a.width, 20, 2000) ?? null, align: a.align === 'left' || a.align === 'right' ? a.align : 'center' }
    },
  },
}

const MARKS: Record<string, (a: Record<string, unknown>) => Record<string, unknown> | null | undefined> = {
  bold: () => undefined,
  italic: () => undefined,
  underline: () => undefined,
  strike: () => undefined,
  code: () => undefined,
  subscript: () => undefined,
  superscript: () => undefined,
  // A link with an address we do not allow loses the link, not the words.
  link: (a) => (safeHref(a.href) ? { href: safeHref(a.href) } : null),
  textStyle: (a) => {
    const out = {
      ...(str(a.color, COLOR) ? { color: str(a.color, COLOR) } : {}),
      ...(str(a.fontFamily, FONT) ? { fontFamily: str(a.fontFamily, FONT) } : {}),
      ...(str(a.fontSize, SIZE) ? { fontSize: str(a.fontSize, SIZE) } : {}),
    }
    return Object.keys(out).length ? out : null
  },
  highlight: (a) => (str(a.color, COLOR) ? { color: str(a.color, COLOR) } : undefined),
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The document rebuilt from the allowed parts. Throws DocError for something that is not a document. */
export function cleanDoc(input: unknown): DocNode {
  if (!isObj(input) || input.type !== 'doc') throw new DocError('That is not a document')
  let count = 0
  const walk = (n: unknown, depth: number): DocNode | null => {
    if (!isObj(n) || typeof n.type !== 'string') throw new DocError('The document is damaged')
    if (++count > MAX_NODES) throw new DocError('The document is too long to save: split it into two')
    if (depth > MAX_DEPTH) throw new DocError('The document is nested too deeply')
    if (n.type === 'text') {
      // eslint-disable-next-line no-control-regex
      const text = typeof n.text === 'string' ? n.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '') : ''
      if (!text) return null
      const marks: DocMark[] = []
      for (const m of Array.isArray(n.marks) ? n.marks : []) {
        if (!isObj(m) || typeof m.type !== 'string' || !MARKS[m.type] || marks.some((x) => x.type === m.type)) continue
        const attrs = MARKS[m.type](isObj(m.attrs) ? m.attrs : {})
        if (attrs === null) continue
        marks.push(attrs ? { type: m.type, attrs } : { type: m.type })
      }
      return marks.length ? { type: 'text', text, marks } : { type: 'text', text }
    }
    const spec = NODES[n.type]
    if (!spec) throw new DocError(`The document has a part Metriq does not know ("${n.type.slice(0, 40)}")`)
    const out: DocNode = { type: n.type }
    if (spec.attrs) {
      const attrs = spec.attrs(isObj(n.attrs) ? n.attrs : {})
      if (Object.keys(attrs).length) out.attrs = attrs
    }
    if (!spec.leaf && Array.isArray(n.content)) {
      const kids = n.content.map((c) => walk(c, depth + 1)).filter((c): c is DocNode => !!c)
      if (kids.length) out.content = kids
    }
    return out
  }
  const doc = walk(input, 0)!
  if (!doc.content?.length) doc.content = [{ type: 'paragraph' }]
  if (Buffer.byteLength(JSON.stringify(doc)) > MAX_DOC_BYTES) throw new DocError('The document is too long to save: split it into two')
  return doc
}

export const emptyDoc = (): DocNode => ({ type: 'doc', content: [{ type: 'paragraph' }] })

/** The words of one node and everything under it, on one line. */
export function inlineText(n: DocNode): string {
  if (n.type === 'text') return n.text ?? ''
  if (n.type === 'hardBreak') return ' '
  return (n.content ?? []).map(inlineText).join('')
}

/** One line of a document, as the comparison and the plain text see it. */
export interface DocBlock {
  kind: 'title' | 'subtitle' | 'heading' | 'paragraph' | 'bullet' | 'number' | 'check' | 'quote' | 'code' | 'row' | 'picture' | 'rule'
  level?: number
  /** How deep in nested lists. */
  depth?: number
  checked?: boolean
  text: string
  /** The cells of a table row. */
  cells?: string[]
  /** Everything else about it (bold, colours, links, alignment): two lines with the same words and a different look differ here. */
  look: string
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()
const lookOf = (n: DocNode): string => JSON.stringify(n, (k, v) => (k === 'text' ? undefined : v))

/** The document as a list of lines, top to bottom. */
export function docBlocks(doc: DocNode): DocBlock[] {
  const out: DocBlock[] = []
  const walk = (n: DocNode, ctx: { depth: number; quote?: boolean }) => {
    switch (n.type) {
      case 'paragraph': {
        const text = tidy(inlineText(n))
        const variant = n.attrs?.variant as 'title' | 'subtitle' | undefined
        out.push({ kind: variant ?? (ctx.quote ? 'quote' : 'paragraph'), text, look: lookOf(n) })
        break
      }
      case 'heading': out.push({ kind: 'heading', level: Number(n.attrs?.level ?? 1), text: tidy(inlineText(n)), look: lookOf(n) }); break
      case 'codeBlock': out.push({ kind: 'code', text: inlineText(n), look: '' }); break
      case 'horizontalRule': out.push({ kind: 'rule', text: '', look: '' }); break
      case 'docImage': out.push({ kind: 'picture', text: String(n.attrs?.alt ?? ''), look: String(n.attrs?.imageId ?? '') }); break
      case 'bulletList': case 'orderedList': case 'taskList': {
        const list = n.type === 'bulletList' ? 'bullet' : n.type === 'orderedList' ? 'number' : 'check'
        for (const item of n.content ?? []) {
          // The item's own words are its first paragraph; lists inside it go one step deeper.
          const [first, ...rest] = item.content ?? []
          const own = first && first.type === 'paragraph' ? first : null
          out.push({ kind: list, depth: ctx.depth, checked: item.attrs?.checked === true, text: own ? tidy(inlineText(own)) : '', look: own ? lookOf(own) : '' })
          for (const c of own ? rest : item.content ?? []) walk(c, { ...ctx, depth: ctx.depth + 1 })
        }
        break
      }
      case 'blockquote': for (const c of n.content ?? []) walk(c, { ...ctx, quote: true }); break
      case 'table':
        for (const row of n.content ?? []) {
          const cells = (row.content ?? []).map((c) => tidy((c.content ?? []).map(inlineText).join(' ')))
          out.push({ kind: 'row', cells, text: cells.join(' | '), look: lookOf(row) })
        }
        break
      default: for (const c of n.content ?? []) walk(c, ctx)
    }
  }
  walk(doc, { depth: 0 })
  return out
}

/** The plain words of a document (for search, for Metra, for counting). */
export function docText(doc: DocNode): string {
  return docBlocks(doc).map((b) => b.text).filter(Boolean).join('\n')
}

export const countWords = (text: string): number => (text.match(/\S+/g) ?? []).length

/** The ids of the pictures a document shows. */
export function docImageIds(doc: DocNode): string[] {
  const ids: string[] = []
  const walk = (n: DocNode) => { if (n.type === 'docImage' && n.attrs?.imageId) ids.push(String(n.attrs.imageId)); n.content?.forEach(walk) }
  walk(doc)
  return ids
}

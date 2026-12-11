import { Extension, Node, type Editor, type Extensions } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style'
import TextAlign from '@tiptap/extension-text-align'
import Highlight from '@tiptap/extension-highlight'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { CharacterCount, Placeholder } from '@tiptap/extensions'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PmNode } from '@tiptap/pm/model'

/**
 * What a Metriq document is made of, for the editor: the same parts the server allows
 * (server/src/lib/pm/docSchema.ts). The editor, the read-only view of an older version and the
 * reading-in of Word files all use this one list, so a document looks the same everywhere.
 *
 * Ours on top of the standard parts: pictures kept in Metriq (docImage), Title / Subtitle, line
 * spacing and indent on paragraphs, coloured table cells, and find and replace.
 */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blockLook: {
      /** Line spacing of the paragraphs in the selection (null = the default). */
      setLineHeight: (value: string | null) => ReturnType
      indentMore: () => ReturnType
      indentLess: () => ReturnType
      /** Title or Subtitle (null = an ordinary paragraph). */
      setVariant: (value: 'title' | 'subtitle' | null) => ReturnType
    }
    docImage: {
      insertDocImage: (attrs: { imageId: string; alt?: string; width?: number | null }) => ReturnType
      setDocImage: (attrs: { width?: number | null; align?: 'left' | 'center' | 'right'; alt?: string }) => ReturnType
    }
    docSearch: {
      setSearch: (term: string, matchCase?: boolean) => ReturnType
      /** The next (1) or previous (-1) place the words were found. */
      searchStep: (dir: 1 | -1) => ReturnType
      replaceFound: (text: string) => ReturnType
      replaceAllFound: (text: string) => ReturnType
    }
  }
}

const MAX_INDENT = 8
const BLOCKS = ['paragraph', 'heading']

/** "1.5", "150%" → "1.5"; "18px" or "normal" → nothing (only a plain multiple is kept). */
function readLineHeight(v: string): string | null {
  const s = v.trim()
  const n = s.endsWith('%') ? parseFloat(s) / 100 : /^[\d.]+$/.test(s) ? parseFloat(s) : NaN
  return Number.isFinite(n) && n >= 0.8 && n <= 4 ? String(Math.round(n * 100) / 100) : null
}

/** A left margin of a pasted or imported paragraph, as steps of indent (36pt, 48px or 2.5em a step). */
function readIndent(el: HTMLElement): number | null {
  const own = Number(el.getAttribute('data-indent'))
  if (own >= 1) return Math.min(MAX_INDENT, Math.round(own))
  const m = el.style.marginLeft || el.style.paddingLeft
  if (!m) return null
  const n = parseFloat(m)
  if (!Number.isFinite(n) || n <= 0) return null
  const steps = Math.round(m.endsWith('pt') ? n / 36 : m.endsWith('em') ? n / 2.5 : n / 48)
  return steps >= 1 ? Math.min(MAX_INDENT, steps) : null
}

export const BlockLook = Extension.create({
  name: 'blockLook',
  addGlobalAttributes() {
    return [
      {
        types: BLOCKS,
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (el) => readLineHeight(el.style.lineHeight || ''),
            renderHTML: (a) => (a.lineHeight ? { style: `line-height: ${a.lineHeight}` } : {}),
          },
          indent: {
            default: null,
            parseHTML: (el) => readIndent(el),
            renderHTML: (a) => (a.indent ? { 'data-indent': String(a.indent), style: `margin-left: ${Number(a.indent) * 2.5}em` } : {}),
          },
        },
      },
      {
        types: ['paragraph'],
        attributes: {
          variant: {
            default: null,
            parseHTML: (el) => (el.classList.contains('doc-title') ? 'title' : el.classList.contains('doc-subtitle') ? 'subtitle' : null),
            renderHTML: (a) => (a.variant ? { class: `doc-${a.variant}` } : {}),
          },
        },
      },
    ]
  },
  addCommands() {
    /** Change the paragraphs and headings the selection touches. */
    const each = (change: (node: PmNode) => Record<string, unknown> | null) => ({ tr, state, dispatch }: { tr: import('@tiptap/pm/state').Transaction; state: import('@tiptap/pm/state').EditorState; dispatch?: unknown }) => {
      const { from, to } = state.selection
      let done = false
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (!BLOCKS.includes(node.type.name)) return
        const attrs = change(node)
        if (!attrs) return
        if (dispatch) tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs })
        done = true
      })
      return done
    }
    return {
      setLineHeight: (value) => each(() => ({ lineHeight: value })),
      indentMore: () => each((n) => ((n.attrs.indent ?? 0) < MAX_INDENT ? { indent: (n.attrs.indent ?? 0) + 1 } : null)),
      indentLess: () => each((n) => (n.attrs.indent ? { indent: n.attrs.indent > 1 ? n.attrs.indent - 1 : null } : null)),
      setVariant: (value) => each((n) => (n.type.name === 'paragraph' ? { variant: value } : null)),
    }
  },
  addKeyboardShortcuts() {
    return {
      'Mod-]': () => this.editor.commands.indentMore(),
      'Mod-[': () => this.editor.commands.indentLess(),
    }
  },
})

// ---------- Pictures ----------

/**
 * A picture of the document. It names a picture that was added to this document (its id); the
 * address it is loaded from is worked out here, never stored, so a document cannot show a picture
 * from another site.
 */
export const DocImage = Node.create<{ src: (imageId: string) => string }>({
  name: 'docImage',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addOptions() {
    return { src: (id: string) => id }
  },
  addAttributes() {
    return {
      imageId: { default: null, rendered: false, parseHTML: (el) => el.getAttribute('data-image-id') },
      alt: { default: '', rendered: false, parseHTML: (el) => el.getAttribute('alt') ?? '' },
      width: { default: null, rendered: false, parseHTML: (el) => Number(el.getAttribute('width')) || parseInt(el.style.width, 10) || null },
      align: { default: 'center', rendered: false, parseHTML: (el) => (['left', 'right'].includes(el.getAttribute('data-align') ?? '') ? el.getAttribute('data-align') : 'center') },
    }
  },
  parseHTML() {
    return [{ tag: 'img[data-image-id]' }]
  },
  renderHTML({ node }) {
    const a = node.attrs
    return ['img', { src: this.options.src(String(a.imageId)), 'data-image-id': a.imageId, alt: a.alt || '', 'data-align': a.align, class: `doc-image doc-image-${a.align}`, ...(a.width ? { width: String(a.width) } : {}) }]
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node
      const dom = document.createElement('div')
      const frame = document.createElement('span')
      frame.className = 'doc-image-frame'
      const img = document.createElement('img')
      img.draggable = false
      const grip = document.createElement('span')
      grip.className = 'doc-image-grip'
      grip.title = 'Drag to resize'
      frame.append(img, grip)
      dom.append(frame)
      const paint = (n: PmNode) => {
        dom.className = `doc-image-box doc-image-${n.attrs.align}${dom.classList.contains('is-selected') ? ' is-selected' : ''}`
        const src = this.options.src(String(n.attrs.imageId))
        if (img.getAttribute('src') !== src) img.src = src
        img.alt = n.attrs.alt || ''
        img.style.width = n.attrs.width ? `${n.attrs.width}px` : ''
      }
      paint(node)
      grip.addEventListener('mousedown', (e) => {
        if (!editor.isEditable) return
        e.preventDefault()
        e.stopPropagation()
        const startX = e.clientX
        const shown = img.getBoundingClientRect().width
        // The page may be zoomed: a pixel on screen is not a pixel of the document.
        const scale = shown / (img.offsetWidth || shown) || 1
        const move = (m: MouseEvent) => { img.style.width = `${Math.max(40, Math.min(1600, Math.round((shown + m.clientX - startX) / scale)))}px` }
        const up = () => {
          document.removeEventListener('mousemove', move)
          document.removeEventListener('mouseup', up)
          const pos = getPos()
          const width = parseInt(img.style.width, 10)
          if (typeof pos === 'number' && width) editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, width }))
        }
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', up)
      })
      return {
        dom,
        update: (n) => {
          if (n.type.name !== 'docImage') return false
          current = n
          paint(n)
          return true
        },
        selectNode: () => dom.classList.add('is-selected'),
        deselectNode: () => dom.classList.remove('is-selected'),
        stopEvent: (e) => e.target === grip,
        ignoreMutation: () => true,
      }
    }
  },
  addCommands() {
    return {
      insertDocImage: (attrs) => ({ commands }) => commands.insertContent({ type: this.name, attrs }),
      setDocImage: (attrs) => ({ commands }) => commands.updateAttributes(this.name, attrs),
    }
  },
})

// ---------- Tables: a background colour per cell ----------

const cellBackground = {
  backgroundColor: {
    default: null,
    parseHTML: (el: HTMLElement) => el.style.backgroundColor || null,
    renderHTML: (a: Record<string, unknown>) => (a.backgroundColor ? { style: `background-color: ${a.backgroundColor}` } : {}),
  },
}
const Cell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...cellBackground } } })
const HeaderCell = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...cellBackground } } })

// ---------- Find and replace ----------

export interface SearchStorage { term: string; matchCase: boolean; results: { from: number; to: number }[]; index: number }
const searchKey = new PluginKey<DecorationSet>('docSearch')

function findAll(doc: PmNode, term: string, matchCase: boolean): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  if (!term) return out
  const needle = matchCase ? term : term.toLowerCase()
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    // A line break or a picture inside the line counts as one place, like in the document.
    const text = node.textBetween(0, node.content.size, undefined, '￼')
    const hay = matchCase ? text : text.toLowerCase()
    for (let i = hay.indexOf(needle); i !== -1 && out.length < 5000; i = hay.indexOf(needle, i + needle.length)) out.push({ from: pos + 1 + i, to: pos + 1 + i + needle.length })
    return false
  })
  return out
}

export const DocSearch = Extension.create<object, SearchStorage>({
  name: 'docSearch',
  addStorage() {
    return { term: '', matchCase: false, results: [], index: 0 }
  },
  addCommands() {
    const s = this.storage
    return {
      setSearch: (term, matchCase = false) => ({ tr, dispatch }) => {
        s.term = term
        s.matchCase = matchCase
        s.index = 0
        if (dispatch) dispatch(tr.setMeta(searchKey, true))
        return true
      },
      searchStep: (dir) => ({ tr, dispatch }) => {
        if (!s.results.length) return false
        s.index = (s.index + dir + s.results.length) % s.results.length
        if (dispatch) dispatch(tr.setMeta(searchKey, true))
        return true
      },
      replaceFound: (text) => ({ tr, dispatch }) => {
        const r = s.results[s.index]
        if (!r) return false
        if (dispatch) dispatch(text ? tr.insertText(text, r.from, r.to) : tr.delete(r.from, r.to))
        return true
      },
      replaceAllFound: (text) => ({ tr, dispatch }) => {
        if (!s.results.length) return false
        if (dispatch) {
          // From the end, so the places found earlier in the document do not move.
          for (const r of [...s.results].reverse()) { if (text) tr.insertText(text, r.from, r.to); else tr.delete(r.from, r.to) }
          dispatch(tr)
        }
        return true
      },
    }
  },
  addProseMirrorPlugins() {
    const s = this.storage
    return [
      new Plugin<DecorationSet>({
        key: searchKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old, _before, state) {
            if (!tr.docChanged && !tr.getMeta(searchKey)) return old
            s.results = findAll(state.doc, s.term, s.matchCase)
            if (s.index >= s.results.length) s.index = Math.max(0, s.results.length - 1)
            if (!s.results.length) return DecorationSet.empty
            return DecorationSet.create(state.doc, s.results.map((r, i) => Decoration.inline(r.from, r.to, { class: i === s.index ? 'doc-found doc-found-current' : 'doc-found' })))
          },
        },
        props: { decorations(state) { return searchKey.getState(state) } },
      }),
    ]
  },
})

// ---------- The whole list ----------

export function docExtensions(opts: { imageSrc: (imageId: string) => string; placeholder?: string }): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['mailto', 'tel'], HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } },
      dropcursor: { color: 'rgb(var(--primary))', width: 2 },
    }),
    TextStyle, Color, FontFamily, FontSize,
    Highlight.configure({ multicolor: true }),
    Subscript, Superscript,
    TextAlign.configure({ types: BLOCKS }),
    TaskList, TaskItem.configure({ nested: true }),
    Table.configure({ resizable: true, cellMinWidth: 60 }), TableRow, Cell, HeaderCell,
    BlockLook,
    DocImage.configure({ src: opts.imageSrc }),
    DocSearch,
    CharacterCount,
    ...(opts.placeholder ? [Placeholder.configure({ placeholder: opts.placeholder })] : []),
  ]
}

/** The headings of the document, for the outline at its side. */
export function outlineOf(editor: Editor): { level: number; text: string; pos: number }[] {
  const out: { level: number; text: string; pos: number }[] = []
  editor.state.doc.forEach((node, pos) => {
    const title = node.type.name === 'paragraph' && node.attrs.variant === 'title'
    if (node.type.name !== 'heading' && !title) return
    const text = node.textContent.trim()
    if (text) out.push({ level: title ? 0 : Number(node.attrs.level), text, pos })
  })
  return out
}

export const searchOf = (editor: Editor): SearchStorage => (editor.storage as unknown as { docSearch: SearchStorage }).docSearch
export const countsOf = (editor: Editor): { words: number; characters: number } => {
  const c = (editor.storage as unknown as { characterCount: { words: () => number; characters: () => number } }).characterCount
  return { words: c.words(), characters: c.characters() }
}

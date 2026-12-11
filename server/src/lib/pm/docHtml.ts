import type { DocMark, DocNode } from './docSchema'
import { safeHref } from './docSchema'

/**
 * A Metriq document as one read-only web page, for someone outside the company who opens it by a
 * link (they have no editor and no sign-in). The page is built from the document's tree, part by
 * part: every word is escaped, only the styles named here are written, and pictures are placed
 * inside the page itself, so it asks no other address for anything and can be saved as one file.
 * It carries no script; the answer that sends it also forbids scripts (see pmFileLinksController).
 */

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

// The same checks the document was saved with (docSchema), made again here: this page is written as
// raw HTML, so nothing is put into a style or an address on trust.
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[\d.]{1,5}\s*)?\))$/i
const FONT = /^[\w\s,'-]{1,80}$/
const SIZE = /^\d{1,3}(\.\d{1,4})?(px|pt)$/
const ALIGN = new Set(['center', 'right', 'justify'])
const ok = (v: unknown, re: RegExp): string | null => (typeof v === 'string' && re.test(v.trim()) ? v.trim() : null)
const num = (v: unknown, min: number, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null)
const style = (parts: (string | null | false | undefined)[]): string => { const s = parts.filter(Boolean).join(';'); return s ? ` style="${s}"` : '' }

function blockStyle(a: Record<string, unknown> = {}): string {
  const lh = Number(a.lineHeight)
  return style([
    ALIGN.has(String(a.textAlign)) && `text-align:${a.textAlign}`,
    a.lineHeight != null && Number.isFinite(lh) && lh >= 0.8 && lh <= 4 && `line-height:${lh}`,
    num(a.indent, 1, 8) != null && `margin-left:${num(a.indent, 1, 8)! * 2}em`,
  ])
}

function cellAttrs(a: Record<string, unknown> = {}): string {
  const col = num(a.colspan, 2, 50)
  const row = num(a.rowspan, 2, 200)
  const width = Array.isArray(a.colwidth) && a.colwidth.length === 1 ? num(a.colwidth[0], 10, 4000) : null
  return `${col ? ` colspan="${col}"` : ''}${row ? ` rowspan="${row}"` : ''}${style([ok(a.backgroundColor, COLOR) && `background:${ok(a.backgroundColor, COLOR)}`, width != null && `width:${width}px`])}`
}

/** Wraps a run of words in its marks, the link outermost. */
function marked(text: string, marks: DocMark[] = []): string {
  let out = esc(text)
  const wrap: Record<string, [string, string]> = { bold: ['<strong>', '</strong>'], italic: ['<em>', '</em>'], underline: ['<u>', '</u>'], strike: ['<s>', '</s>'], code: ['<code>', '</code>'], subscript: ['<sub>', '</sub>'], superscript: ['<sup>', '</sup>'] }
  for (const m of marks) if (wrap[m.type]) out = `${wrap[m.type][0]}${out}${wrap[m.type][1]}`
  for (const m of marks) {
    const a = m.attrs ?? {}
    if (m.type === 'textStyle') {
      // A font name may be saved in double quotes; the style is written inside double quotes, so they become single ones.
      const font = ok(typeof a.fontFamily === 'string' ? a.fontFamily.replace(/"/g, "'") : null, FONT)
      const st = style([ok(a.color, COLOR) && `color:${ok(a.color, COLOR)}`, font && `font-family:${font}`, ok(a.fontSize, SIZE) && `font-size:${ok(a.fontSize, SIZE)}`])
      if (st) out = `<span${st}>${out}</span>`
    }
    if (m.type === 'highlight') out = `<mark${style([`background:${ok(a.color, COLOR) ?? '#fef08a'}`])}>${out}</mark>`
  }
  const link = marks.find((m) => m.type === 'link')
  const href = link && safeHref(link.attrs?.href)
  // A place inside the same document has nowhere to go on this page; the words stay.
  if (href && !href.startsWith('#')) out = `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${out}</a>`
  return out
}

export interface DocPageOptions {
  title: string
  /** The line under the title, e.g. the company's name. */
  from?: string | null
  /** A picture of this document as a data: address, or null when it cannot be shown. */
  image: (imageId: string) => string | null
}

/** The body of the page: the document's parts in order. */
export function docBodyHtml(doc: DocNode, image: DocPageOptions['image']): string {
  const kids = (n: DocNode): string => (n.content ?? []).map(node).join('')
  const node = (n: DocNode): string => {
    const a = n.attrs ?? {}
    switch (n.type) {
      case 'text': return marked(n.text ?? '', n.marks)
      case 'paragraph': {
        const cls = a.variant === 'title' ? ' class="title"' : a.variant === 'subtitle' ? ' class="subtitle"' : ''
        return `<p${cls}${blockStyle(a)}>${kids(n) || '<br>'}</p>`
      }
      case 'heading': { const l = num(a.level, 1, 6) ?? 1; return `<h${l}${blockStyle(a)}>${kids(n)}</h${l}>` }
      case 'bulletList': return `<ul>${kids(n)}</ul>`
      case 'orderedList': { const s = num(a.start, 0, 100_000); return `<ol${s != null && s !== 1 ? ` start="${s}"` : ''}>${kids(n)}</ol>` }
      case 'listItem': return `<li>${kids(n)}</li>`
      case 'taskList': return `<ul class="tasks">${kids(n)}</ul>`
      case 'taskItem': return `<li><span class="box" aria-hidden="true">${a.checked === true ? '&#9745;' : '&#9744;'}</span><div${a.checked === true ? ' class="done"' : ''}>${kids(n)}</div></li>`
      case 'blockquote': return `<blockquote>${kids(n)}</blockquote>`
      case 'codeBlock': return `<pre><code>${kids(n)}</code></pre>`
      case 'horizontalRule': return '<hr>'
      case 'hardBreak': return '<br>'
      case 'table': return `<div class="table"><table>${kids(n)}</table></div>`
      case 'tableRow': return `<tr>${kids(n)}</tr>`
      case 'tableCell': return `<td${cellAttrs(a)}>${kids(n)}</td>`
      case 'tableHeader': return `<th${cellAttrs(a)}>${kids(n)}</th>`
      case 'docImage': {
        const src = typeof a.imageId === 'string' ? image(a.imageId) : null
        const alt = typeof a.alt === 'string' ? esc(a.alt) : ''
        if (!src || !/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src)) return `<p class="nopic">[Picture${alt ? `: ${alt}` : ''}]</p>`
        const w = num(a.width, 20, 2000)
        const align = a.align === 'left' || a.align === 'right' ? a.align : 'center'
        return `<figure class="pic ${align}"><img src="${src}" alt="${alt}"${w ? ` width="${w}"` : ''}></figure>`
      }
      default: return kids(n)
    }
  }
  return kids(doc)
}

const CSS = `
*{box-sizing:border-box}html{background:#f1f5f9}
body{margin:0;font-family:Arial,Helvetica,sans-serif;font-size:11pt;line-height:1.5;color:#111827}
header{max-width:860px;margin:0 auto;padding:18px 24px 10px;font-size:13px;color:#64748b}
header b{display:block;font-size:15px;color:#0f172a;font-weight:600}
main{max-width:860px;margin:0 auto 40px;padding:56px 64px;background:#fff;border:1px solid #e2e8f0;border-radius:6px;overflow-wrap:anywhere}
p{margin:0 0 8pt}p.title{font-size:26pt;line-height:1.2;margin:0 0 4pt}p.subtitle{font-size:15pt;color:#555;margin:0 0 12pt}
h1{font-size:20pt;margin:18pt 0 6pt;line-height:1.25}h2{font-size:16pt;margin:16pt 0 6pt;line-height:1.3}h3{font-size:13pt;margin:14pt 0 4pt}h4,h5,h6{font-size:11pt;margin:12pt 0 4pt}
ul,ol{margin:0 0 8pt;padding-left:26pt}li>p{margin:0 0 2pt}
ul.tasks{list-style:none;padding-left:4pt}ul.tasks>li{display:flex;gap:8px;align-items:flex-start}ul.tasks .box{flex:none}ul.tasks .done{color:#64748b;text-decoration:line-through}ul.tasks>li>div{min-width:0;flex:1}
blockquote{margin:0 0 8pt;padding-left:12pt;border-left:3px solid #cbd5e1;color:#475569}
pre{background:#f1f5f9;padding:8pt;border-radius:4px;font-family:Consolas,Menlo,monospace;font-size:10pt;white-space:pre-wrap}code{font-family:Consolas,Menlo,monospace;font-size:.95em}
a{color:#1a56db}hr{border:0;border-top:1px solid #cbd5e1;margin:14pt 0}mark{padding:0 1px;color:inherit}
.table{overflow-x:auto;margin:4pt 0 10pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #94a3b8;padding:5pt 7pt;vertical-align:top;text-align:left}th{background:#f1f5f9}td>p:last-child,th>p:last-child{margin-bottom:0}
figure.pic{margin:6pt 0 10pt;text-align:center}figure.pic.left{text-align:left}figure.pic.right{text-align:right}img{max-width:100%;height:auto}
.nopic{color:#64748b;font-style:italic}
@media (max-width:700px){main{padding:24px 18px;border-radius:0;border-left:0;border-right:0}header{padding:14px 18px 8px}}
@media print{html{background:#fff}header{display:none}main{border:0;margin:0;padding:0;max-width:none}}
`.trim()

/** The whole page. */
export function docPageHtml(doc: DocNode, o: DocPageOptions): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${esc(o.title)}</title><style>${CSS}</style></head>
<body><header><b>${esc(o.title)}</b>${o.from ? esc(o.from) : ''}</header><main>${docBodyHtml(doc, o.image)}</main></body></html>`
}

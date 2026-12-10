import { generateHTML, generateJSON, type Editor } from '@tiptap/react'
import { docImageUrl, docsApi, type DocJson } from '../../../../lib/pmDocsApi'
import { docExtensions } from './editorKit'

/**
 * Bringing text in (a Word file turned into a web page by the server, or pasted HTML) and taking a
 * document out (Word, web page, print or PDF).
 *
 * Coming in, pictures that are inside the HTML itself are saved to the document first and the
 * rest are dropped: a document only ever shows pictures kept in Metriq.
 */

const MAX_PICTURE = 10 * 1024 * 1024

async function dataUrlToBlob(src: string): Promise<Blob | null> {
  try {
    const blob = await (await fetch(src)).blob()
    return /^image\/(png|jpeg|gif|webp)$/.test(blob.type) && blob.size <= MAX_PICTURE ? blob : null
  } catch { return null }
}

/** Save the pictures inside the HTML to the document and point the HTML at them. Returns the HTML to read in. */
export async function takeInHtml(html: string, fileId: string): Promise<{ html: string; pictures: number; dropped: number }> {
  const dom = new DOMParser().parseFromString(html, 'text/html')
  let pictures = 0
  let dropped = 0
  for (const img of Array.from(dom.querySelectorAll('img'))) {
    const src = img.getAttribute('src') ?? ''
    const blob = src.startsWith('data:image/') ? await dataUrlToBlob(src) : null
    let id: string | null = null
    if (blob) { try { id = (await docsApi.uploadImage(fileId, blob)).id } catch { id = null } }
    if (!id) { img.remove(); dropped += 1; continue }
    img.removeAttribute('src')
    img.setAttribute('data-image-id', id)
    // A picture sits on its own line in a Metriq document: lift it out of the paragraph it came in.
    const p = img.closest('p')
    if (p && p.parentNode) p.parentNode.insertBefore(img, p)
    pictures += 1
  }
  // Paragraphs left with nothing in them after their picture moved out.
  for (const p of Array.from(dom.querySelectorAll('p'))) if (!p.textContent?.trim() && !p.querySelector('br,img')) p.remove()
  return { html: dom.body.innerHTML, pictures, dropped }
}

/** HTML as a document, without an editor on screen (used when many files are read in at once). */
export function htmlToDoc(html: string, fileId: string): DocJson {
  return generateJSON(html, docExtensions({ imageSrc: (id) => docImageUrl(fileId, id) })) as DocJson
}

export function docToHtml(doc: DocJson, fileId: string): string {
  return generateHTML(doc, docExtensions({ imageSrc: (id) => docImageUrl(fileId, id) }))
}

// ---------- Taking a document out ----------

const PAGE_CSS = `
body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; line-height: 1.5; color: #111; max-width: 6.5in; margin: 1in auto; }
p { margin: 0 0 8pt; } h1 { font-size: 20pt; margin: 18pt 0 6pt; } h2 { font-size: 16pt; margin: 16pt 0 5pt; } h3 { font-size: 13.5pt; margin: 14pt 0 4pt; }
h4 { font-size: 12pt; margin: 12pt 0 4pt; } h5, h6 { font-size: 11pt; margin: 10pt 0 3pt; color: #555; } h6 { font-style: italic; }
p.doc-title { font-size: 26pt; font-weight: 600; line-height: 1.15; margin: 0 0 4pt; } p.doc-subtitle { font-size: 15pt; color: #666; margin: 0 0 14pt; }
table { border-collapse: collapse; width: 100%; margin: 4pt 0 10pt; } td, th { border: 1px solid #888; padding: 5pt 7pt; vertical-align: top; text-align: left; } th { background: #f1f1f1; }
blockquote { margin: 0 0 8pt; padding-left: 12pt; border-left: 3px solid #ccc; color: #555; } pre { background: #f3f3f3; padding: 8pt; font-family: Consolas, monospace; font-size: 10pt; white-space: pre-wrap; }
code { font-family: Consolas, monospace; } img { max-width: 100%; height: auto; } a { color: #1a56db; } hr { border: 0; border-top: 1px solid #bbb; margin: 14pt 0; }
ul[data-type="taskList"] { list-style: none; padding-left: 0; } ul[data-type="taskList"] li { display: flex; gap: 6pt; } ul[data-type="taskList"] li > div { flex: 1; } ul[data-type="taskList"] p { margin: 0 0 3pt; }
img.doc-image-center { display: block; margin-left: auto; margin-right: auto; } img.doc-image-right { display: block; margin-left: auto; }
@media print { body { margin: 0; max-width: none; } @page { margin: 0.9in; } }
`

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const asDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result))
  r.onerror = () => reject(r.error)
  r.readAsDataURL(blob)
})

/** The whole document as one web page, its pictures inside it (so the file works on its own). */
export async function standalonePage(editor: Editor, title: string): Promise<string> {
  const dom = new DOMParser().parseFromString(`<div>${editor.getHTML()}</div>`, 'text/html')
  for (const img of Array.from(dom.querySelectorAll('img'))) {
    try {
      const res = await fetch(img.getAttribute('src') ?? '', { credentials: 'include' })
      if (!res.ok) throw new Error('picture')
      img.setAttribute('src', await asDataUrl(await res.blob()))
      img.removeAttribute('data-image-id')
    } catch { img.remove() }
  }
  // Checklists come out as plain boxes Word and a browser both show.
  for (const box of Array.from(dom.querySelectorAll('ul[data-type="taskList"] > li'))) {
    const label = box.querySelector(':scope > label')
    if (label) label.textContent = box.getAttribute('data-checked') === 'true' ? '☑' : '☐'
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>${dom.body.firstElementChild?.innerHTML ?? ''}</body></html>`
}

function download(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}

const fileName = (title: string) => title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Document'

/** A file Word opens (a web page saved with Word's file ending; headings, tables, lists and pictures come through). */
export async function exportWord(editor: Editor, title: string) {
  const page = (await standalonePage(editor, title)).replace('<html>', '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">')
  download(`${fileName(title)}.doc`, new Blob(['﻿', page], { type: 'application/msword' }))
}

export async function exportWebPage(editor: Editor, title: string) {
  download(`${fileName(title)}.html`, new Blob([await standalonePage(editor, title)], { type: 'text/html' }))
}

/** The browser's own print window: print it, or pick "Save as PDF". */
export async function printDoc(editor: Editor, title: string) {
  const page = await standalonePage(editor, title)
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;'
  document.body.append(frame)
  frame.srcdoc = page
  frame.onload = () => {
    const w = frame.contentWindow
    if (!w) return
    w.focus()
    w.print()
    setTimeout(() => frame.remove(), 60_000)
  }
}

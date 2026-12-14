import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Baseline, Bold, ChevronDown, Code, Highlighter, ImagePlus, IndentDecrease, IndentIncrease, Italic,
  FileSymlink, Link2, List, ListChecks, ListOrdered, Minus, Plus, Quote, Redo2, RemoveFormatting, Search, Strikethrough, Subscript, Superscript, Table as TableIcon,
  Trash2, Underline, Undo2, UnfoldVertical,
} from 'lucide-react'
import { cn } from '../../../../lib/cn'
import { BLOCK_STYLES, CELL_COLORS, DEFAULT_SIZE, FONTS, HIGHLIGHT_COLORS, SIZES, SPACINGS, TEXT_COLORS, type BlockStyle } from './choices'

/**
 * The editor's toolbar: styles, font, size, bold and the rest, colours, links, pictures, tables,
 * lists, alignment and spacing. A second row appears while the cursor is in a table or on a picture.
 * Buttons never take the cursor out of the text (mouse down is swallowed).
 */

const keep = (e: React.MouseEvent) => e.preventDefault()

function Btn({ on, disabled, title, onClick, children, wide }: { on?: boolean; disabled?: boolean; title: string; onClick: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <button
      type="button" title={title} aria-label={title} aria-pressed={on} disabled={disabled} onMouseDown={keep} onClick={onClick}
      className={cn('inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md text-ink-muted transition-colors hover:bg-slate-100 hover:text-ink disabled:pointer-events-none disabled:opacity-35', wide ? 'px-2 text-[12.5px] font-medium' : 'w-7', on && 'bg-primary/10 text-primary-ink hover:bg-primary/15 hover:text-primary-ink')}
    >
      {children}
    </button>
  )
}

const Sep = () => <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden />

/** A button that opens a small panel under itself; closed by a click elsewhere or Escape. */
function Pop({ title, label, width = 200, children, on, disabled }: { title: string; label: ReactNode; width?: number; children: (close: () => void) => ReactNode; on?: boolean; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key) }
  }, [open])
  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button" title={title} aria-label={title} aria-haspopup="true" aria-expanded={open} disabled={disabled} onMouseDown={keep} onClick={() => setOpen((v) => !v)}
        className={cn('inline-flex h-7 items-center gap-0.5 rounded-md px-1.5 text-[12.5px] font-medium text-ink-muted transition-colors hover:bg-slate-100 hover:text-ink disabled:pointer-events-none disabled:opacity-35', (open || on) && 'bg-slate-100 text-ink')}
      >
        {label}<ChevronDown size={12} className="text-ink-faint" />
      </button>
      {open && (
        <div style={{ width }} className="absolute left-0 top-full z-40 mt-1 max-h-[340px] overflow-y-auto rounded-lg border border-line bg-card p-1 shadow-lg">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

function Row({ onClick, active, children, className }: { onClick: () => void; active?: boolean; children: ReactNode; className?: string }) {
  return <button type="button" onMouseDown={keep} onClick={onClick} className={cn('flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-body-md text-ink hover:bg-slate-100', active && 'bg-primary/10 text-primary-ink', className)}>{children}</button>
}

function Swatches({ colors, current, onPick, onClear, clearLabel }: { colors: string[]; current: string | null; onPick: (c: string) => void; onClear: () => void; clearLabel: string }) {
  return (
    <div className="p-1.5">
      <div className="grid grid-cols-6 gap-1.5">
        {colors.map((c) => (
          <button key={c} type="button" title={c} aria-label={c} onMouseDown={keep} onClick={() => onPick(c)} style={{ background: c }} className={cn('h-6 w-6 rounded-full border border-line-strong/70', current?.toLowerCase() === c && 'ring-2 ring-primary ring-offset-1 ring-offset-card')} />
        ))}
      </div>
      <button type="button" onMouseDown={keep} onClick={onClear} className="mt-2 w-full rounded-md px-2 py-1 text-left text-body-sm text-ink-muted hover:bg-slate-100 hover:text-ink">{clearLabel}</button>
    </div>
  )
}

/**
 * Put a link where the cursor is. Words that are selected (or the link the cursor is on) get the address;
 * with nothing selected, `words` (or the address itself) is written there as the link, and what is typed
 * after it is plain text again.
 */
export function putLink(editor: Editor, href: string, words?: string): void {
  const chain = editor.chain().focus()
  if (editor.state.selection.empty && !editor.isActive('link')) chain.insertContent([{ type: 'text', text: words || href, marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ' ' }]).run()
  else chain.extendMarkRange('link').setLink({ href }).run()
}

/** The address of a link: typed here, applied to the selected words. Or a page or sheet of the project, picked from a list. */
function LinkBox({ editor, close, onPickOwn }: { editor: Editor; close: () => void; onPickOwn?: () => void }) {
  const had = (editor.getAttributes('link').href as string | undefined) ?? ''
  const [url, setUrl] = useState(had)
  const apply = () => {
    let href = url.trim()
    if (!href) { editor.chain().focus().extendMarkRange('link').unsetLink().run(); close(); return }
    if (!/^(https?:\/\/|mailto:|tel:|#)/i.test(href)) href = `https://${href}`
    putLink(editor, href)
    close()
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); apply() }} className="space-y-2 p-1.5">
      <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste or type a web address" aria-label="Link address" className="h-8 w-full rounded-md border border-line bg-card px-2 text-body-md text-ink focus:border-primary focus:outline-none" />
      <div className="flex items-center gap-2">
        <button type="submit" className="h-7 rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-on hover:bg-primary-700">Apply</button>
        {had && <button type="button" onClick={() => { editor.chain().focus().extendMarkRange('link').unsetLink().run(); close() }} className="h-7 rounded-md px-2 text-[12.5px] font-medium text-danger-ink hover:bg-slate-100">Remove link</button>}
        {had && <a href={had} target="_blank" rel="noopener noreferrer" className="ml-auto text-[12.5px] font-medium text-primary-ink hover:underline">Open</a>}
      </div>
      {onPickOwn && (
        <button type="button" onMouseDown={keep} onClick={() => { close(); onPickOwn() }} className="flex w-full items-center gap-2 rounded-md border-t border-line px-1 pb-0.5 pt-2 text-left text-[12.5px] font-medium text-primary-ink hover:underline">
          <FileSymlink size={14} className="shrink-0" />A page or sheet of this project
        </button>
      )}
      <p className="px-1 text-[11.5px] leading-snug text-ink-muted">{/Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl'} + click on a link in the text opens it.</p>
    </form>
  )
}

/** Pick how many rows and columns the new table has by sweeping over a grid. */
function TableGrid({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [at, setAt] = useState<[number, number]>([3, 3])
  return (
    <div className="p-2">
      <div className="grid grid-cols-8 gap-[3px]" onMouseLeave={() => setAt([3, 3])}>
        {Array.from({ length: 64 }, (_, i) => {
          const r = Math.floor(i / 8) + 1
          const c = (i % 8) + 1
          return <button key={i} type="button" aria-label={`${r} by ${c} table`} onMouseDown={keep} onMouseEnter={() => setAt([r, c])} onClick={() => onPick(r, c)} className={cn('h-4 w-4 rounded-[3px] border', r <= at[0] && c <= at[1] ? 'border-primary/60 bg-primary/20' : 'border-line-strong/70 bg-card')} />
        })}
      </div>
      <p className="mt-2 text-center text-body-sm tabular-nums text-ink-muted">{at[0]} rows × {at[1]} columns</p>
    </div>
  )
}

export function Toolbar({ editor, onPickImage, onFind, onPickLink, busyImage }: { editor: Editor; onPickImage: () => void; onFind: () => void; /** Open the list of the project's pages and sheets to link to one. */ onPickLink?: () => void; busyImage?: boolean }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const ts = e.getAttributes('textStyle') as { fontSize?: string; fontFamily?: string; color?: string }
      const level = e.isActive('heading') ? (e.getAttributes('heading').level as number) : 0
      const variant = e.isActive('paragraph') ? (e.getAttributes('paragraph').variant as string | null) : null
      const block = (e.getAttributes(level ? 'heading' : 'paragraph') ?? {}) as { lineHeight?: string | null; textAlign?: string | null }
      const image = e.isActive('docImage') ? (e.getAttributes('docImage') as { align: string; width: number | null; alt: string }) : null
      return {
        canUndo: e.can().undo(), canRedo: e.can().redo(),
        style: (level ? `h${level}` : variant === 'title' ? 'title' : variant === 'subtitle' ? 'subtitle' : 'paragraph') as BlockStyle,
        font: ts.fontFamily ?? null, size: ts.fontSize ?? null, color: ts.color ?? null,
        bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'), code: e.isActive('code'),
        sub: e.isActive('subscript'), sup: e.isActive('superscript'), highlight: e.isActive('highlight') ? ((e.getAttributes('highlight').color as string | undefined) ?? HIGHLIGHT_COLORS[0]) : null,
        link: e.isActive('link'),
        align: block.textAlign ?? 'left', spacing: block.lineHeight ?? null,
        bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'), quote: e.isActive('blockquote'), codeBlock: e.isActive('codeBlock'),
        inTable: e.isActive('table'), inList: e.isActive('listItem') || e.isActive('taskItem'), inTask: e.isActive('taskItem'),
        cellColor: e.isActive('table') ? (((e.getAttributes('tableCell').backgroundColor ?? e.getAttributes('tableHeader').backgroundColor) as string | null) ?? null) : null,
        image,
      }
    },
  })
  const c = () => editor.chain().focus()

  const setStyle = (k: BlockStyle) => {
    if (k === 'paragraph') c().setParagraph().setVariant(null).run()
    else if (k === 'title' || k === 'subtitle') c().setParagraph().setVariant(k).run()
    else c().setVariant(null).setHeading({ level: Number(k.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6 }).run()
  }
  const sizeNow = s.size ? Math.round(parseFloat(s.size) * (s.size.endsWith('px') ? 0.75 : 1) * 10) / 10 : null
  const setSize = (n: number | null) => (n ? c().setFontSize(`${n}pt`).run() : c().unsetFontSize().run())
  const stepSize = (dir: 1 | -1) => {
    const now = sizeNow ?? DEFAULT_SIZE
    const next = dir > 0 ? SIZES.find((x) => x > now) ?? Math.min(400, Math.round(now) + 4) : [...SIZES].reverse().find((x) => x < now) ?? Math.max(6, Math.round(now) - 1)
    setSize(next)
  }
  const fontLabel = FONTS.find((f) => f.value && s.font && f.value.split(',')[0].replace(/'/g, '').trim().toLowerCase() === s.font.split(',')[0].replace(/['"]/g, '').trim().toLowerCase())?.label ?? (s.font ? s.font.split(',')[0].replace(/['"]/g, '') : 'Default')
  const indent = (dir: 1 | -1) => {
    const item = s.inTask ? 'taskItem' : 'listItem'
    if (s.inList) { if (dir > 0) c().sinkListItem(item).run(); else c().liftListItem(item).run() } else if (dir > 0) c().indentMore().run(); else c().indentLess().run()
  }

  return (
    <div className="border-b border-line bg-card" role="toolbar" aria-label="Formatting">
      <div className="flex flex-wrap items-center gap-y-1 px-2 py-1.5">
        <Btn title="Undo (Ctrl+Z)" disabled={!s.canUndo} onClick={() => c().undo().run()}><Undo2 size={15} /></Btn>
        <Btn title="Redo (Ctrl+Y)" disabled={!s.canRedo} onClick={() => c().redo().run()}><Redo2 size={15} /></Btn>
        <Sep />
        <Pop title="Paragraph style" width={210} label={<span className="w-[92px] truncate text-left">{BLOCK_STYLES.find((b) => b.key === s.style)?.label}</span>}>
          {(close) => BLOCK_STYLES.map((b) => <Row key={b.key} active={s.style === b.key} onClick={() => { setStyle(b.key); close() }}><span className={b.cls}>{b.label}</span></Row>)}
        </Pop>
        <Sep />
        <Pop title="Font" width={200} label={<span className="w-[86px] truncate text-left">{fontLabel}</span>}>
          {(close) => FONTS.map((f) => <Row key={f.label} active={f.label === fontLabel} onClick={() => { if (f.value) c().setFontFamily(f.value).run(); else c().unsetFontFamily().run(); close() }}><span style={f.value ? { fontFamily: f.value } : undefined}>{f.label}</span></Row>)}
        </Pop>
        <Sep />
        <Btn title="Smaller text" onClick={() => stepSize(-1)}><Minus size={13} /></Btn>
        <Pop title="Font size" width={84} label={<span className="w-6 text-center tabular-nums">{sizeNow ?? DEFAULT_SIZE}</span>}>
          {(close) => <>{SIZES.map((n) => <Row key={n} active={sizeNow === n} onClick={() => { setSize(n); close() }} className="justify-center tabular-nums">{n}</Row>)}<Row onClick={() => { setSize(null); close() }} className="justify-center text-ink-muted">Default</Row></>}
        </Pop>
        <Btn title="Bigger text" onClick={() => stepSize(1)}><Plus size={13} /></Btn>
        <Sep />
        <Btn title="Bold (Ctrl+B)" on={s.bold} onClick={() => c().toggleBold().run()}><Bold size={15} /></Btn>
        <Btn title="Italic (Ctrl+I)" on={s.italic} onClick={() => c().toggleItalic().run()}><Italic size={15} /></Btn>
        <Btn title="Underline (Ctrl+U)" on={s.underline} onClick={() => c().toggleUnderline().run()}><Underline size={15} /></Btn>
        <Btn title="Strikethrough" on={s.strike} onClick={() => c().toggleStrike().run()}><Strikethrough size={15} /></Btn>
        <Pop title="Text colour" width={196} label={<span className="flex flex-col items-center"><Baseline size={14} /><span className="-mt-px h-[3px] w-4 rounded-full" style={{ background: s.color ?? 'rgb(var(--ink))' }} /></span>}>
          {(close) => <Swatches colors={TEXT_COLORS} current={s.color} clearLabel="Default colour" onPick={(col) => { c().setColor(col).run(); close() }} onClear={() => { c().unsetColor().run(); close() }} />}
        </Pop>
        <Pop title="Highlight" width={196} on={!!s.highlight} label={<span className="flex flex-col items-center"><Highlighter size={14} /><span className="-mt-px h-[3px] w-4 rounded-full" style={{ background: s.highlight ?? 'rgb(var(--line-strong))' }} /></span>}>
          {(close) => <Swatches colors={HIGHLIGHT_COLORS} current={s.highlight} clearLabel="No highlight" onPick={(col) => { c().setHighlight({ color: col }).run(); close() }} onClear={() => { c().unsetHighlight().run(); close() }} />}
        </Pop>
        <Sep />
        <Pop title="Link" width={300} on={s.link} label={<Link2 size={15} />}>
          {(close) => <LinkBox editor={editor} close={close} onPickOwn={onPickLink} />}
        </Pop>
        <Btn title="Picture" disabled={busyImage} onClick={onPickImage}><ImagePlus size={15} /></Btn>
        <Pop title="Table" width={188} on={s.inTable} label={<TableIcon size={15} />}>
          {(close) => <TableGrid onPick={(rows, cols) => { c().insertTable({ rows, cols, withHeaderRow: true }).run(); close() }} />}
        </Pop>
        <Sep />
        <Btn title="Align left" on={s.align === 'left'} onClick={() => c().setTextAlign('left').run()}><AlignLeft size={15} /></Btn>
        <Btn title="Centre" on={s.align === 'center'} onClick={() => c().setTextAlign('center').run()}><AlignCenter size={15} /></Btn>
        <Btn title="Align right" on={s.align === 'right'} onClick={() => c().setTextAlign('right').run()}><AlignRight size={15} /></Btn>
        <Btn title="Justify" on={s.align === 'justify'} onClick={() => c().setTextAlign('justify').run()}><AlignJustify size={15} /></Btn>
        <Pop title="Line spacing" width={140} label={<UnfoldVertical size={15} />}>
          {(close) => SPACINGS.map((sp) => <Row key={sp.label} active={s.spacing === sp.value} onClick={() => { c().setLineHeight(sp.value).run(); close() }}>{sp.label}</Row>)}
        </Pop>
        <Sep />
        <Btn title="Bulleted list" on={s.bullet} onClick={() => c().toggleBulletList().run()}><List size={15} /></Btn>
        <Btn title="Numbered list" on={s.ordered} onClick={() => c().toggleOrderedList().run()}><ListOrdered size={15} /></Btn>
        <Btn title="Checklist" on={s.task} onClick={() => c().toggleTaskList().run()}><ListChecks size={15} /></Btn>
        <Btn title="Less indent (Ctrl+[)" onClick={() => indent(-1)}><IndentDecrease size={15} /></Btn>
        <Btn title="More indent (Ctrl+])" onClick={() => indent(1)}><IndentIncrease size={15} /></Btn>
        <Sep />
        <Btn title="Quote" on={s.quote} onClick={() => c().toggleBlockquote().run()}><Quote size={15} /></Btn>
        <Btn title="Line across the page" onClick={() => c().setHorizontalRule().run()}><Minus size={15} /></Btn>
        <Pop title="More" width={190} label={<span className="text-[12.5px]">More</span>}>
          {(close) => (
            <>
              <Row active={s.sup} onClick={() => { c().toggleSuperscript().run(); close() }}><Superscript size={14} />Superscript</Row>
              <Row active={s.sub} onClick={() => { c().toggleSubscript().run(); close() }}><Subscript size={14} />Subscript</Row>
              <Row active={s.code} onClick={() => { c().toggleCode().run(); close() }}><Code size={14} />Code (in a line)</Row>
              <Row active={s.codeBlock} onClick={() => { c().toggleCodeBlock().run(); close() }}><Code size={14} />Code block</Row>
            </>
          )}
        </Pop>
        <Btn title="Clear formatting" onClick={() => c().unsetAllMarks().clearNodes().run()}><RemoveFormatting size={15} /></Btn>
        <Sep />
        <Btn title="Find and replace (Ctrl+F)" onClick={onFind}><Search size={15} /></Btn>
      </div>

      {s.inTable && (
        <div className="flex flex-wrap items-center gap-y-1 border-t border-line bg-slate-50 px-2 py-1 text-ink-muted">
          <span className="mr-1 px-1 text-[11.5px] font-semibold uppercase tracking-wide text-ink-faint">Table</span>
          <Btn wide title="Add a row above" onClick={() => c().addRowBefore().run()}>Row above</Btn>
          <Btn wide title="Add a row below" onClick={() => c().addRowAfter().run()}>Row below</Btn>
          <Btn wide title="Delete this row" onClick={() => c().deleteRow().run()}>Delete row</Btn>
          <Sep />
          <Btn wide title="Add a column to the left" onClick={() => c().addColumnBefore().run()}>Column left</Btn>
          <Btn wide title="Add a column to the right" onClick={() => c().addColumnAfter().run()}>Column right</Btn>
          <Btn wide title="Delete this column" onClick={() => c().deleteColumn().run()}>Delete column</Btn>
          <Sep />
          <Btn wide title="Merge the selected cells, or split a merged one" onClick={() => c().mergeOrSplit().run()}>Merge / split</Btn>
          <Btn wide title="Make the first row a heading row, or not" onClick={() => c().toggleHeaderRow().run()}>Heading row</Btn>
          <Pop title="Cell colour" width={196} label={<span className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded-[3px] border border-line-strong" style={{ background: s.cellColor ?? 'transparent' }} />Cell colour</span>}>
            {(close) => <Swatches colors={CELL_COLORS} current={s.cellColor} clearLabel="No colour" onPick={(col) => { c().setCellAttribute('backgroundColor', col).run(); close() }} onClear={() => { c().setCellAttribute('backgroundColor', null).run(); close() }} />}
          </Pop>
          <Sep />
          <Btn wide title="Delete the whole table" onClick={() => c().deleteTable().run()}><Trash2 size={13} />Delete table</Btn>
        </div>
      )}

      {s.image && (
        <div className="flex flex-wrap items-center gap-y-1 border-t border-line bg-slate-50 px-2 py-1 text-ink-muted">
          <span className="mr-1 px-1 text-[11.5px] font-semibold uppercase tracking-wide text-ink-faint">Picture</span>
          <Btn title="Picture on the left" on={s.image.align === 'left'} onClick={() => c().setDocImage({ align: 'left' }).run()}><AlignLeft size={15} /></Btn>
          <Btn title="Picture in the middle" on={s.image.align === 'center'} onClick={() => c().setDocImage({ align: 'center' }).run()}><AlignCenter size={15} /></Btn>
          <Btn title="Picture on the right" on={s.image.align === 'right'} onClick={() => c().setDocImage({ align: 'right' }).run()}><AlignRight size={15} /></Btn>
          <Sep />
          {([['Small', 200], ['Medium', 400], ['Large', 640]] as const).map(([label, w]) => <Btn key={label} wide title={`${label} (${w} px wide)`} on={s.image!.width === w} onClick={() => c().setDocImage({ width: w }).run()}>{label}</Btn>)}
          <Btn wide title="Its own size" on={!s.image.width} onClick={() => c().setDocImage({ width: null }).run()}>Original</Btn>
          <Sep />
          <label className="flex items-center gap-1.5 text-[12.5px]">
            <span className="text-ink-muted">Description</span>
            <input value={s.image.alt} onChange={(e) => editor.commands.setDocImage({ alt: e.target.value.slice(0, 300) })} placeholder="What the picture shows" className="h-7 w-52 rounded-md border border-line bg-card px-2 text-[12.5px] text-ink focus:border-primary focus:outline-none" />
          </label>
          <Sep />
          <Btn wide title="Remove the picture" onClick={() => c().deleteSelection().run()}><Trash2 size={13} />Remove</Btn>
        </div>
      )}
    </div>
  )
}

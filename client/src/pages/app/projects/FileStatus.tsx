import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, Check, ChevronDown, ExternalLink, Globe, Pencil, Plus, Settings2, Trash2, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls, fmtDateTime } from '../../../components/projects/pmUi'
import { errMsg, projectsApi, type FileCategory, type FileStatus, type PmFileItem } from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'
import { SendForApproval, WaitingFor } from './SendForApproval'

/**
 * Status, approval and categories of project files: the pills, the pickers, the filter bar and the
 * "Manage categories" window. Approved and Live are for project admins (the server checks it too).
 */

export const STATUSES: { key: FileStatus; label: string; cls: string; dot: string }[] = [
  { key: 'DRAFT', label: 'Draft', cls: 'bg-slate-500/10 text-ink-muted', dot: 'bg-slate-400' },
  { key: 'PENDING', label: 'Pending', cls: 'bg-yellow-subtle text-yellow-ink', dot: 'bg-yellow-vivid' },
  { key: 'IN_REVIEW', label: 'In review', cls: 'bg-blue-subtle text-blue-ink', dot: 'bg-blue-vivid' },
  { key: 'CHANGES', label: 'Changes needed', cls: 'bg-red-subtle text-red-ink', dot: 'bg-red-vivid' },
  { key: 'APPROVED', label: 'Approved', cls: 'bg-green-subtle text-green-ink', dot: 'bg-green-vivid' },
  { key: 'LIVE', label: 'Live', cls: 'bg-teal-subtle text-teal-ink', dot: 'bg-teal-vivid' },
  { key: 'ARCHIVED', label: 'Archived', cls: 'bg-slate-500/10 text-ink-faint', dot: 'bg-slate-300' },
]
const NEEDS_ADMIN = new Set<FileStatus>(['APPROVED', 'LIVE'])
export const statusOf = (k: FileStatus | null | undefined) => STATUSES.find((s) => s.key === k) ?? null

export const CATEGORY_TONES: Record<string, { chip: string; dot: string }> = {
  slate: { chip: 'bg-slate-500/10 text-ink-muted', dot: 'bg-slate-400' },
  indigo: { chip: 'bg-blue-subtle text-blue-ink', dot: 'bg-blue-vivid' },
  teal: { chip: 'bg-teal-subtle text-teal-ink', dot: 'bg-teal-vivid' },
  green: { chip: 'bg-green-subtle text-green-ink', dot: 'bg-green-vivid' },
  amber: { chip: 'bg-yellow-subtle text-yellow-ink', dot: 'bg-yellow-vivid' },
  red: { chip: 'bg-red-subtle text-red-ink', dot: 'bg-red-vivid' },
  pink: { chip: 'bg-pink-subtle text-pink-ink', dot: 'bg-pink-vivid' },
  violet: { chip: 'bg-purple-subtle text-purple-ink', dot: 'bg-purple-vivid' },
}
const tone = (c: string) => CATEGORY_TONES[c] ?? CATEGORY_TONES.slate

/** Which statuses this person may pick for this file. */
export function statusChoices(file: Pick<PmFileItem, 'status' | 'canApprove'>): FileStatus[] {
  if (!file.canApprove && file.status && NEEDS_ADMIN.has(file.status)) return []
  return STATUSES.map((s) => s.key).filter((k) => file.canApprove || !NEEDS_ADMIN.has(k))
}

// ---------- A menu drawn over the page (never cut off by the list's edges) ----------

export function FloatingMenu({ anchor, onClose, children, width = 200 }: { anchor: HTMLElement; onClose: () => void; children: React.ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    const h = ref.current?.offsetHeight ?? 0
    const below = r.bottom + 4 + h <= window.innerHeight - 8
    setPos({ top: below ? r.bottom + 4 : Math.max(8, r.top - 4 - h), left: Math.min(Math.max(8, r.right - width), window.innerWidth - width - 8) })
  }, [anchor, width])
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { onClose(); anchor.focus() } }
    const moved = () => onClose()
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', key)
    window.addEventListener('resize', moved)
    window.addEventListener('scroll', moved, true)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', key)
      window.removeEventListener('resize', moved)
      window.removeEventListener('scroll', moved, true)
    }
  }, [anchor, onClose])
  return createPortal(
    <div ref={ref} role="menu" style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width }} className="z-[60] rounded-lg border border-line bg-card py-1 shadow-lg">
      {children}
    </div>,
    document.body,
  )
}

export function MenuButton({ onClick, children, danger, active }: { onClick: () => void; children: React.ReactNode; danger?: boolean; active?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-body-md hover:bg-slate-50', danger ? 'text-danger-ink' : 'text-ink', active && 'font-medium')}>
      {children}
    </button>
  )
}

// ---------- Pills ----------

export function StatusPill({ status, className }: { status: FileStatus | null | undefined; className?: string }) {
  const s = statusOf(status)
  if (!s) return <span className={cn('text-body-sm text-ink-faint', className)}>No status</span>
  return <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-px text-[11.5px] font-medium', s.cls, className)}><span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} />{s.label}</span>
}

export function CategoryChip({ category, onClick }: { category: { name: string; color: string } | null | undefined; onClick?: () => void }) {
  if (!category) return null
  const cls = cn('shrink-0 rounded-full px-2 py-px text-[11px] font-medium', tone(category.color).chip)
  return onClick ? <button type="button" onClick={(e) => { e.stopPropagation(); onClick() }} className={cn(cls, 'hover:opacity-80')} title={`Show all in ${category.name}`}>{category.name}</button> : <span className={cls}>{category.name}</span>
}

/** "Approved by Anees" under the status, with the date on hover. */
export function ApprovedBy({ file }: { file: Pick<PmFileItem, 'approvedBy' | 'approvedAt' | 'status'> }) {
  if (!file.approvedBy || !file.status || !['APPROVED', 'LIVE', 'ARCHIVED'].includes(file.status)) return null
  return <p className="mt-0.5 truncate text-[11px] text-ink-faint" title={file.approvedAt ? `Approved ${fmtDateTime(file.approvedAt)}` : undefined}>Approved by {file.approvedBy.name}</p>
}

/** The status of a row: a pill that opens the choices (when this person may change it). */
export function StatusPicker({ file, projectKey, onChanged }: { file: PmFileItem; projectKey?: string; onChanged: () => void }) {
  const { addToast } = useToast()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [sending, setSending] = useState(false)
  const [goingLive, setGoingLive] = useState(false)
  // The server says which statuses this person may set (a writer sends for approval, an admin approves...).
  const choices = file.statusChoices ?? (file.canEdit ? statusChoices(file) : [])
  async function pick(s: FileStatus | null) {
    setAnchor(null)
    // In a project, "In review" asks who should approve it.
    if (s === 'IN_REVIEW' && projectKey) { setSending(true); return }
    if (s === (file.status ?? null)) return
    // Live asks where it can be seen.
    if (s === 'LIVE') { setGoingLive(true); return }
    try {
      await projectsApi.setFileStatus(file.id, s)
      addToast({ type: 'success', message: s === 'APPROVED' ? `"${file.name}" approved` : `"${file.name}": ${statusOf(s)?.label ?? 'no status'}` })
      onChanged()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  const title = file.statusBy && file.statusAt ? `Set by ${file.statusBy.name}, ${fmtDateTime(file.statusAt)}` : undefined
  if (!choices.length) return <div title={title}><StatusPill status={file.status} /><LiveLink file={file} onChanged={onChanged} /><ApprovedBy file={file} /><WaitingFor file={file} className="mt-0.5 block" /></div>
  return (
    <div>
      <button type="button" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} title={title ?? 'Set the status'} aria-haspopup="menu" aria-expanded={!!anchor} className="group/st inline-flex items-center gap-0.5 rounded-full hover:ring-2 hover:ring-line">
        <StatusPill status={file.status} />
        <ChevronDown size={12} className="text-ink-faint opacity-0 group-hover/st:opacity-100" />
      </button>
      <LiveLink file={file} onChanged={onChanged} />
      <ApprovedBy file={file} />
      <WaitingFor file={file} className="mt-0.5 block" />
      {goingLive && <span onClick={(e) => e.stopPropagation()}><LiveDialog file={file} onClose={() => setGoingLive(false)} onDone={() => { setGoingLive(false); onChanged() }} /></span>}
      {sending && projectKey && <SendForApproval file={file} projectKey={projectKey} onClose={() => setSending(false)} onSent={() => { setSending(false); onChanged() }} />}
      {anchor && (
        <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)} width={190}>
          {choices.map((k) => (
            <MenuButton key={k} onClick={() => pick(k)} active={file.status === k}>
              <span className={cn('h-2 w-2 rounded-full', statusOf(k)!.dot)} /><span className="flex-1">{statusOf(k)!.label}</span>{file.status === k && <Check size={13} className="text-ink-muted" />}
            </MenuButton>
          ))}
          {file.status && ((file.canApprove && choices.includes('DRAFT')) || !file.statusChoices) && <><div className="my-1 border-t border-line" /><MenuButton onClick={() => pick(null)}><X size={13} className="text-ink-muted" />No status</MenuButton></>}
          {!file.canApprove && <p className="border-t border-line px-3 pb-1 pt-1.5 text-[11px] leading-snug text-ink-faint">Approved is set by a project admin.</p>}
        </FloatingMenu>
      )}
    </div>
  )
}

// ---------- Live: where it can be seen ----------

/** A web address as typed ("example.com/blog/x" becomes "https://example.com/blog/x"), or null when it is not one. */
export function cleanWebUrl(text: string): string | null {
  let t = text.trim()
  if (!t) return null
  if (!/^https?:\/\//i.test(t)) t = `https://${t.replace(/^\/+/, '')}`
  try {
    const u = new URL(t)
    return /^https?:$/.test(u.protocol) && u.hostname.includes('.') && !/\s/.test(t) ? u.toString() : null
  } catch { return null }
}

const shortUrl = (u: string) => {
  try { const x = new URL(u); return `${x.hostname.replace(/^www\./, '')}${x.pathname === '/' ? '' : x.pathname.replace(/\/$/, '')}` } catch { return u }
}

/** Put it live (asks where it can be seen, with an optional note), or change the live link of one that is. */
export function LiveDialog({ file, edit, withNote, onClose, onDone }: { file: PmFileItem; edit?: boolean; withNote?: boolean; onClose: () => void; onDone: (f: PmFileItem) => void }) {
  const { addToast } = useToast()
  const page = file.doc?.pageUrl && cleanWebUrl(file.doc.pageUrl) && /^https?:\/\//i.test(file.doc.pageUrl) ? file.doc.pageUrl : ''
  const [url, setUrl] = useState(file.liveUrl ?? page)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    const u = cleanWebUrl(url)
    if (!u) { setError('Paste the whole address of the live page, e.g. https://example.com/blog/post'); return }
    setBusy(true); setError('')
    try {
      const r = edit ? await projectsApi.setLiveUrl(file.id, u) : await projectsApi.setFileStatus(file.id, 'LIVE', note.trim() || undefined, undefined, u)
      addToast({ type: 'success', message: edit ? 'Live link saved' : `"${file.name}" is live` })
      onDone(r.file)
    } catch (e) { setError(errMsg(e)) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={edit ? 'Live link' : 'Mark as live'} size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={busy || !url.trim()}>{edit ? 'Save' : 'Mark as live'}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void save() }} className="space-y-3">
        <p className="text-body-md text-ink-muted">{edit ? 'Where it can be seen now.' : 'Where can it be seen now? Paste the link of the live page: everyone in the project opens it from the file\'s row.'}</p>
        <label className="block">
          <span className="mb-1 block text-body-sm font-medium text-ink">Live link</span>
          <input autoFocus inputMode="url" value={url} onChange={(e) => { setUrl(e.target.value); setError('') }} placeholder="https://example.com/blog/your-post" maxLength={2000} aria-invalid={!!error} className={fieldCls} />
        </label>
        {error && <p role="alert" className="text-body-sm text-danger-ink">{error}</p>}
        {withNote && !edit && (
          <label className="block">
            <span className="mb-1 block text-body-sm font-medium text-ink">A note (optional)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} className={cn(fieldCls, 'h-auto resize-y py-2')} />
          </label>
        )}
      </form>
    </Modal>
  )
}

/** The live link under the status: opens the live page; a pencil changes it (for who may). */
export function LiveLink({ file, onChanged, className }: { file: PmFileItem; onChanged?: (f: PmFileItem) => void; className?: string }) {
  const [editing, setEditing] = useState(false)
  if (file.status !== 'LIVE') return null
  const dialog = editing && onChanged && <span onClick={(e) => e.stopPropagation()}><LiveDialog file={file} edit onClose={() => setEditing(false)} onDone={(f) => { setEditing(false); onChanged(f) }} /></span>
  if (!file.liveUrl) {
    if (!file.canSetLiveUrl || !onChanged) return null
    return (
      <span className={cn('mt-0.5 flex text-[11.5px]', className)}>
        <button type="button" onClick={(e) => { e.stopPropagation(); setEditing(true) }} className="inline-flex items-center gap-1 font-medium text-primary-ink hover:underline"><Globe size={11} />Add live link</button>
        {dialog}
      </span>
    )
  }
  return (
    <span className={cn('mt-0.5 flex max-w-[240px] items-center gap-1 text-[11.5px]', className)}>
      <a href={file.liveUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title={`Open the live page: ${file.liveUrl}`} className="inline-flex min-w-0 items-center gap-1 font-medium text-primary-ink hover:underline">
        <Globe size={11} className="shrink-0" /><span className="truncate">{shortUrl(file.liveUrl)}</span><ExternalLink size={10} className="shrink-0 opacity-70" />
      </a>
      {file.canSetLiveUrl && onChanged && (
        <button type="button" onClick={(e) => { e.stopPropagation(); setEditing(true) }} aria-label="Change the live link" title="Change the live link" className="shrink-0 rounded p-0.5 text-ink-faint hover:bg-slate-100 hover:text-ink"><Pencil size={11} /></button>
      )}
      {dialog}
    </span>
  )
}

// ---------- When: what was done in a period ----------

export const WHEN = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'rolling3m', label: 'Last 3 months' },
] as const

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.slice(0, 4) !== String(new Date().getFullYear()) ? { year: 'numeric' } : {}) })

/** "This week", or "1 Dec – 15 Dec" for dates picked; null when there is no period. */
export function whenLabel(range: string | null, start?: string | null, end?: string | null): string | null {
  if (range === 'custom') return start && end ? (start === end ? shortDay(start) : `${shortDay(start)} – ${shortDay(end)}`) : null
  return WHEN.find((w) => w.key === range)?.label ?? null
}

function WhenFilter({ range, start, end, onRange, pill }: { range: string | null; start: string | null; end: string | null; onRange: (range: string | null, start?: string, end?: string) => void; pill: (on: boolean) => string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const today = isoDay(new Date())
  const [from, setFrom] = useState(start ?? isoDay(new Date(Date.now() - 29 * 86400000)))
  const [to, setTo] = useState(end ?? today)
  const label = whenLabel(range, start, end)
  const custom = range === 'custom' && !!label
  // How many days the two dates take in; 0 while they cannot be shown.
  const days = from && to && from <= to ? Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 86400000) + 1 : 0
  const wrong = !!from && !!to && from > to
  useEffect(() => { if (start && end) { setFrom(start); setTo(end) } }, [start, end])
  const pick = (r: string | null) => { setAnchor(null); onRange(r) }
  // Opening shows the dates in use, not ones typed earlier and left.
  const toggle = (el: HTMLElement) => { if (!anchor && start && end) { setFrom(start); setTo(end) } setAnchor(anchor ? null : el) }
  const row = (key: string | null, text: string, on: boolean) => (
    <MenuButton key={key ?? 'any'} onClick={() => pick(key)} active={on}>
      <span className="flex-1">{text}</span>{on && <Check size={14} className="shrink-0 text-primary-ink" />}
    </MenuButton>
  )
  // The calendar icon: quieter, and light on a dark field (the page's own rule for dark turns it dark again).
  const dateCls = cn(fieldCls, 'min-w-0 flex-1 aria-[invalid=true]:border-danger [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-60 dark:[&::-webkit-calendar-picker-indicator]:invert-0')
  return (
    <>
      <button type="button" onClick={(e) => toggle(e.currentTarget)} aria-haspopup="menu" aria-expanded={!!anchor} className={pill(!!label)} title="Show what was added or changed in a period">
        <CalendarDays size={13} />{label ?? 'Any time'}<ChevronDown size={13} />
      </button>
      {anchor && (
        <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)} width={264}>
          {row(null, 'Any time', !label)}
          {WHEN.map((w) => row(w.key, w.label, range === w.key))}
          <div className="my-1 border-t border-line" />
          <form onSubmit={(e) => { e.preventDefault(); if (days) { setAnchor(null); onRange('custom', from, to) } }} className="px-3 pb-2">
            <p className={cn('flex items-center justify-between py-1.5 text-[11px] font-semibold uppercase tracking-wide', custom ? 'text-ink' : 'text-ink-faint')}>
              Custom range{custom && <Check size={14} className="shrink-0 text-primary-ink" />}
            </p>
            <div className="space-y-1.5">
              <label className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-body-sm text-ink-muted">From</span>
                <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-invalid={wrong} className={dateCls} />
              </label>
              <label className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-body-sm text-ink-muted">To</span>
                <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-invalid={wrong} className={dateCls} />
              </label>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <p aria-live="polite" className={cn('min-w-0 truncate text-body-sm tabular-nums', wrong ? 'text-danger-ink' : 'text-ink-muted')}>
                {wrong ? 'From is after To' : days ? `${days} ${days === 1 ? 'day' : 'days'}` : 'Pick both dates'}
              </p>
              <Button type="submit" size="sm" className="px-3.5" disabled={!days}>Apply</Button>
            </div>
          </form>
        </FloatingMenu>
      )}
    </>
  )
}

// ---------- The bar above the list: categories and status ----------

export function FilterBar({ categories, status, category, canAddCategory, onStatus, onCategory, onManage, range = null, start = null, end = null, onRange }: {
  range?: string | null
  start?: string | null
  end?: string | null
  onRange?: (range: string | null, start?: string, end?: string) => void
  categories: FileCategory[]
  status: FileStatus | 'NONE' | null
  category: string | null
  canAddCategory: boolean
  onStatus: (s: FileStatus | 'NONE' | null) => void
  onCategory: (id: string | null) => void
  onManage: () => void
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const pill = (on: boolean) => cn('inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-medium transition-colors', on ? 'border-primary/40 bg-primary/10 text-primary-ink' : 'border-line bg-card text-ink-muted hover:text-ink')
  const st = status === 'NONE' ? { label: 'No status' } : statusOf(status)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" onClick={() => onCategory(null)} className={pill(!category)}>All</button>
      {categories.map((c) => (
        <button key={c.id} type="button" onClick={() => onCategory(category === c.id ? null : c.id)} className={pill(category === c.id)}>
          <span className={cn('h-2 w-2 rounded-full', tone(c.color).dot)} />{c.name}<span className="tabular-nums text-ink-faint">{c.count}</span>
        </button>
      ))}
      {categories.length > 0 && <button type="button" onClick={() => onCategory(category === 'NONE' ? null : 'NONE')} className={pill(category === 'NONE')}>No category</button>}
      {canAddCategory && (
        <button type="button" onClick={onManage} className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-[12.5px] font-medium text-ink-muted hover:bg-slate-100 hover:text-ink" title="Add, rename or remove categories">
          {categories.length ? <Settings2 size={13} /> : <Plus size={13} />}{categories.length ? 'Categories' : 'Add a category'}
        </button>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        {onRange && <WhenFilter range={range} start={start} end={end} onRange={onRange} pill={pill} />}
        <button type="button" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} aria-haspopup="menu" aria-expanded={!!anchor} className={pill(!!status)}>
          {st ? <>Status: {st.label}</> : 'Any status'}<ChevronDown size={13} />
        </button>
        {anchor && (
          <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)} width={190}>
            <MenuButton onClick={() => { setAnchor(null); onStatus(null) }} active={!status}><span className="h-2 w-2" />Any status</MenuButton>
            {STATUSES.map((s) => <MenuButton key={s.key} onClick={() => { setAnchor(null); onStatus(s.key) }} active={status === s.key}><span className={cn('h-2 w-2 rounded-full', s.dot)} />{s.label}</MenuButton>)}
            <MenuButton onClick={() => { setAnchor(null); onStatus('NONE') }} active={status === 'NONE'}><span className="h-2 w-2 rounded-full border border-line-strong" />No status</MenuButton>
          </FloatingMenu>
        )}
      </div>
    </div>
  )
}

// ---------- Manage categories ----------

export function CategoriesDialog({ projectKey, categories, onClose, onChanged }: { projectKey: string; categories: FileCategory[]; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<FileCategory | null>(null)
  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true)
    try { await fn(); if (ok) addToast({ type: 'success', message: ok }); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title="Categories" size="sm" footer={<Button variant="secondary" onClick={onClose}>Done</Button>}>
      <div className="space-y-3">
        <p className="text-body-sm text-ink-muted">Group this project's files, e.g. Case studies, Blogs, Proposals. Pick a category above the list to see everything in it, from every folder; what you upload while it is picked goes into it.</p>
        <form onSubmit={(e) => { e.preventDefault(); const n = name.trim(); if (n) run(async () => { await projectsApi.createCategory(projectKey, { name: n }); setName('') }) }} className="flex gap-2">
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="New category, e.g. Case studies" aria-label="New category name" className={cn(fieldCls, 'flex-1')} />
          <Button type="submit" disabled={!name.trim() || busy} leadingIcon={<Plus size={15} />}>Add</Button>
        </form>
        {categories.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {categories.map((c) => <CategoryRow key={c.id} c={c} busy={busy} onRename={(n) => run(() => projectsApi.updateCategory(c.id, { name: n }))} onColor={(col) => run(() => projectsApi.updateCategory(c.id, { color: col }))} onRemove={() => setRemoving(c)} />)}
          </ul>
        )}
      </div>
      {removing && (
        <Modal open onClose={() => setRemoving(null)} title={`Remove "${removing.name}"?`} size="sm" footer={<><Button variant="secondary" onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" onClick={() => { const c = removing; setRemoving(null); run(() => projectsApi.deleteCategory(c.id), `"${c.name}" removed`) }}>Remove category</Button></>}>
          <p className="text-body-md text-ink">{removing.count ? `Its ${removing.count} file${removing.count === 1 ? ' stays' : 's stay'} where ${removing.count === 1 ? 'it is' : 'they are'}, with no category.` : 'No file is in it.'} Nothing is deleted.</p>
        </Modal>
      )}
    </Modal>
  )
}

function CategoryRow({ c, busy, onRename, onColor, onRemove }: { c: FileCategory; busy: boolean; onRename: (n: string) => void; onColor: (c: string) => void; onRemove: () => void }) {
  const [name, setName] = useState(c.name)
  useEffect(() => setName(c.name), [c.name])
  const save = () => { const n = name.trim(); if (n && n !== c.name) onRename(n); else setName(c.name) }
  return (
    <li className="flex items-center gap-2 px-3 py-2">
      {c.canEdit ? (
        <>
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} maxLength={60} aria-label={`Name of ${c.name}`} className={cn(fieldCls, 'h-8 flex-1 text-[13px]')} />
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Colour">
            {Object.keys(CATEGORY_TONES).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={c.color === t} aria-label={t} disabled={busy} onClick={() => c.color !== t && onColor(t)} className={cn('h-4 w-4 rounded-full', CATEGORY_TONES[t].dot, c.color === t ? 'ring-2 ring-ink/40 ring-offset-1 ring-offset-card' : 'opacity-60 hover:opacity-100')} />
            ))}
          </div>
          <button type="button" onClick={onRemove} disabled={busy} title="Remove category" aria-label={`Remove ${c.name}`} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-danger-ink"><Trash2 size={14} /></button>
        </>
      ) : (
        <span className="flex flex-1 items-center gap-2 text-body-md text-ink"><span className={cn('h-2 w-2 rounded-full', tone(c.color).dot)} />{c.name}<span className="text-body-sm text-ink-faint">(made by someone else)</span></span>
      )}
      <span className="w-14 text-right text-body-sm tabular-nums text-ink-faint">{c.count} file{c.count === 1 ? '' : 's'}</span>
    </li>
  )
}

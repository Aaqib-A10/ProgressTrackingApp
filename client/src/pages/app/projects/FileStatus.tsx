import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Plus, Settings2, Trash2, X } from 'lucide-react'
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
  // The server says which statuses this person may set (a writer sends for approval, an admin approves...).
  const choices = file.statusChoices ?? (file.canEdit ? statusChoices(file) : [])
  async function pick(s: FileStatus | null) {
    setAnchor(null)
    // In a project, "In review" asks who should approve it.
    if (s === 'IN_REVIEW' && projectKey) { setSending(true); return }
    if (s === (file.status ?? null)) return
    try {
      await projectsApi.setFileStatus(file.id, s)
      addToast({ type: 'success', message: s === 'APPROVED' ? `"${file.name}" approved` : `"${file.name}": ${statusOf(s)?.label ?? 'no status'}` })
      onChanged()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  const title = file.statusBy && file.statusAt ? `Set by ${file.statusBy.name}, ${fmtDateTime(file.statusAt)}` : undefined
  if (!choices.length) return <div title={title}><StatusPill status={file.status} /><ApprovedBy file={file} /><WaitingFor file={file} className="mt-0.5 block" /></div>
  return (
    <div>
      <button type="button" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} title={title ?? 'Set the status'} aria-haspopup="menu" aria-expanded={!!anchor} className="group/st inline-flex items-center gap-0.5 rounded-full hover:ring-2 hover:ring-line">
        <StatusPill status={file.status} />
        <ChevronDown size={12} className="text-ink-faint opacity-0 group-hover/st:opacity-100" />
      </button>
      <ApprovedBy file={file} />
      <WaitingFor file={file} className="mt-0.5 block" />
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

// ---------- The bar above the list: categories and status ----------

export function FilterBar({ categories, status, category, canAddCategory, onStatus, onCategory, onManage }: {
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
      <div className="ml-auto">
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

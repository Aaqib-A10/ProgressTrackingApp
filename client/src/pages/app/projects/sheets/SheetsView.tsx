import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Copy, Download, FileUp, Link2, Loader2, MoreHorizontal, Pencil, PenLine, Plus, RotateCcw, Search, Table2, Trash2 } from 'lucide-react'
import { Button } from '../../../../components/ui/Button'
import { Modal } from '../../../../components/ui/Modal'
import { EmptyState } from '../../../../components/ui/EmptyState'
import { useToast } from '../../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtAgo, fmtDateTime } from '../../../../components/projects/pmUi'
import { errMsg } from '../../../../lib/projectsApi'
import { bytesOf, sheetsApi, type SheetItem, type SheetList, type SheetTrashItem } from '../../../../lib/sheetsApi'
import { cn } from '../../../../lib/cn'
import { FloatingMenu, MenuButton } from '../FileStatus'
import { copyLink, sheetUrl } from '../projectLinks'

/**
 * The Sheets tab of a project: its spreadsheets. A sheet opens in the spreadsheet editor on a page of its
 * own. A new one starts empty, or from an Excel or CSV file, or from a Google Sheet by its link.
 */

const FILE_TYPES = '.xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv'
const nameOfFile = (n: string) => n.replace(/\.(xlsx|csv|tsv|txt)$/i, '').trim() || 'Sheet'
const size = (s: { tabs: number; cells: number }) => `${s.cells.toLocaleString()} filled cell${s.cells === 1 ? '' : 's'}${s.tabs > 1 ? ` · ${s.tabs} tabs` : ''}`

export function SheetsView({ projectKey }: { projectKey: string }) {
  const { addToast } = useToast()
  const navigate = useNavigate()
  const [data, setData] = useState<SheetList | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState('')
  const [creating, setCreating] = useState(false)
  const [linking, setLinking] = useState(false)
  const [renaming, setRenaming] = useState<SheetItem | null>(null)
  const [deleting, setDeleting] = useState<SheetItem | null>(null)
  const [trashOpen, setTrashOpen] = useState(false)
  const [menu, setMenu] = useState<{ anchor: HTMLElement; sheet: SheetItem } | null>(null)
  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try { setData(await sheetsApi.list(projectKey)); setError('') } catch (e) { setError(errMsg(e, 'The sheets could not be read')) }
  }, [projectKey])
  useEffect(() => { setData(null); void load() }, [load])
  // Who is working in which sheet follows the server while the tab is open.
  useEffect(() => {
    const t = window.setInterval(() => { if (!document.hidden) void load() }, 30_000)
    return () => window.clearInterval(t)
  }, [load])

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (data?.sheets ?? []).filter((s) => !needle || s.name.toLowerCase().includes(needle))
  }, [data, q])
  const open = (id: string) => navigate(`/app/projects/${projectKey}/sheets/${id}`)

  const bringIn = async (file: Blob, fileName: string) => {
    setBusy(`Reading ${fileName}`)
    try {
      const { readSheetFile, tooBig } = await import('./xlsx')
      const name = nameOfFile(fileName)
      const book = await readSheetFile(file, fileName)
      if (tooBig(book)) throw new Error('This file is too big for one sheet (over 10 MB once it is read). Split it into smaller files, or take out the tabs you do not need.')
      setBusy('Making the sheet')
      const r = await sheetsApi.create(projectKey, name, { ...book, name })
      addToast({ type: 'success', message: `"${r.sheet.name}" was brought in` })
      open(r.sheet.id)
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'That file could not be brought in') }) } finally { setBusy('') }
  }
  const download = async (s: SheetItem) => {
    setMenu(null)
    setBusy(`Making the Excel file of ${s.name}`)
    try {
      const [{ writeExcel, download: save, fileNameOf }, got] = await Promise.all([import('./xlsx'), sheetsApi.open(s.id)])
      save(await writeExcel(got.data), fileNameOf(s.name, 'xlsx'))
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The Excel file could not be made') }) } finally { setBusy('') }
  }
  const copy = async (s: SheetItem) => {
    setMenu(null)
    try { const r = await sheetsApi.copy(s.id); addToast({ type: 'success', message: `Made "${r.sheet.name}"` }); void load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  const remove = async (s: SheetItem) => {
    try { await sheetsApi.remove(s.id); setDeleting(null); addToast({ type: 'success', message: `"${s.name}" is in the Trash for 30 days` }); void load() } catch (e) { setDeleting(null); addToast({ type: 'error', message: errMsg(e) }); void load() }
  }

  if (error && !data) return <EmptyState icon={<Table2 />} title={error} action={<Button size="sm" variant="secondary" onClick={() => void load()}>Try again</Button>} />
  if (!data) return <div className="space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-100" />)}</div>
  const canAdd = data.perms.canAdd

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a sheet by its name" aria-label="Find a sheet" className={cn(fieldCls, 'h-7 pl-8 text-[12.5px]')} />
        </div>
        <span className="text-[12px] tabular-nums text-ink-faint">{shown.length === data.sheets.length ? `${data.sheets.length} sheet${data.sheets.length === 1 ? '' : 's'}` : `${shown.length} of ${data.sheets.length} sheets`}</span>
        {!!busy && <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-muted"><Loader2 size={13} className="animate-spin" />{busy}</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {(data.trash > 0 || canAdd) && <Button size="sm" variant="ghost" leadingIcon={<Trash2 size={15} />} onClick={() => setTrashOpen(true)}>Trash{data.trash ? ` (${data.trash})` : ''}</Button>}
          {canAdd && <Button size="sm" variant="secondary" leadingIcon={<FileUp size={15} />} disabled={!!busy} aria-haspopup="menu" onClick={(e) => setAddMenu(addMenu ? null : e.currentTarget)}>Bring in</Button>}
          {canAdd && <Button size="sm" leadingIcon={<Plus size={16} />} disabled={!!busy} onClick={() => setCreating(true)}>New sheet</Button>}
        </div>
      </div>

      {data.sheets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-card">
          <EmptyState guide
            icon={<Table2 />} title="No sheets yet"
            hint={canAdd ? 'A sheet is a spreadsheet inside this project: backlinks, keywords, content plans, anything in rows and columns. Start an empty one, or bring in an Excel file, a CSV file or a Google Sheet.' : 'Sheets appear here when the team adds them.'}
            action={canAdd ? <div className="flex flex-wrap justify-center gap-2"><Button size="sm" leadingIcon={<Plus size={16} />} onClick={() => setCreating(true)}>New sheet</Button><Button size="sm" variant="secondary" leadingIcon={<FileUp size={15} />} onClick={() => fileInput.current?.click()}>Bring in a file</Button></div> : undefined}
          />
        </div>
      ) : shown.length === 0 ? (
        <EmptyState compact icon={<Search />} title="No sheet has that name" />
      ) : (
        <ul className="overflow-hidden rounded-xl border border-line bg-card shadow-xs">
          {shown.map((s) => (
            <li key={s.id} className="flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0 hover:bg-slate-50">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-green-subtle text-green-ink"><Table2 size={17} /></span>
              <Link to={`/app/projects/${projectKey}/sheets/${s.id}`} className="min-w-0 flex-1">
                <p className="truncate text-body-md font-medium text-ink" title={s.name}>{s.name}</p>
                <p className="truncate text-[12px] text-ink-muted">{size(s)}</p>
              </Link>
              {s.editing && (
                <span className="hidden shrink-0 items-center gap-1 rounded-full bg-yellow-subtle px-2 py-0.5 text-[11.5px] font-medium text-yellow-ink sm:inline-flex" title={`${s.editing.by?.name ?? 'Someone'} is working in this sheet now`}>
                  <PenLine size={11} />{s.editing.by?.name ?? 'Someone'}
                </span>
              )}
              <span className="hidden min-w-0 max-w-[220px] shrink-0 items-center gap-1.5 text-[12px] text-ink-muted md:inline-flex" title={`Changed ${fmtDateTime(s.updatedAt)}`}>
                {s.updatedBy && <PersonAvatar person={s.updatedBy} size={18} />}
                <span className="truncate">{s.updatedBy ? `${s.updatedBy.name}, ` : ''}{fmtAgo(s.updatedAt)}</span>
              </span>
              <Button size="sm" variant="secondary" className="hidden sm:inline-flex" onClick={() => open(s.id)}>Open</Button>
              <button type="button" title="More" aria-label={`More for ${s.name}`} aria-haspopup="menu" onClick={(e) => setMenu(menu?.sheet.id === s.id ? null : { anchor: e.currentTarget, sheet: s })} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><MoreHorizontal size={16} /></button>
            </li>
          ))}
        </ul>
      )}

      <input ref={fileInput} type="file" accept={FILE_TYPES} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void bringIn(f, f.name) }} />
      {addMenu && (
        <FloatingMenu anchor={addMenu} onClose={() => setAddMenu(null)} width={250}>
          <MenuButton onClick={() => { setAddMenu(null); fileInput.current?.click() }}><FileUp size={14} className="text-ink-muted" />An Excel or CSV file</MenuButton>
          <MenuButton onClick={() => { setAddMenu(null); setLinking(true) }}><Link2 size={14} className="text-ink-muted" />A Google Sheet by its link</MenuButton>
        </FloatingMenu>
      )}
      {menu && (
        <FloatingMenu anchor={menu.anchor} onClose={() => setMenu(null)} width={230}>
          <MenuButton onClick={() => open(menu.sheet.id)}><Table2 size={14} className="text-ink-muted" />Open</MenuButton>
          {menu.sheet.canWrite && <MenuButton onClick={() => { setRenaming(menu.sheet); setMenu(null) }}><Pencil size={14} className="text-ink-muted" />Rename</MenuButton>}
          {menu.sheet.canWrite && <MenuButton onClick={() => void copy(menu.sheet)}><Copy size={14} className="text-ink-muted" />Make a copy</MenuButton>}
          <MenuButton onClick={() => { const s = menu.sheet; setMenu(null); void copyLink(sheetUrl(projectKey, s.id), `"${s.name}"`, addToast) }}><Link2 size={14} className="text-ink-muted" />Copy link</MenuButton>
          <MenuButton onClick={() => void download(menu.sheet)}><Download size={14} className="text-ink-muted" />Download as Excel (.xlsx)</MenuButton>
          {menu.sheet.canDelete && (
            <>
              <div className="my-1 border-t border-line" />
              <MenuButton danger onClick={() => { setDeleting(menu.sheet); setMenu(null) }}><Trash2 size={14} />Delete</MenuButton>
            </>
          )}
        </FloatingMenu>
      )}

      {creating && <NameDialog title="New sheet" label="Name of the sheet" start="" action="Make the sheet" onClose={() => setCreating(false)} onDone={async (name) => { const r = await sheetsApi.create(projectKey, name); open(r.sheet.id) }} />}
      {renaming && <NameDialog title="Rename the sheet" label="Name of the sheet" start={renaming.name} action="Rename" onClose={() => setRenaming(null)} onDone={async (name) => { await sheetsApi.rename(renaming.id, name); setRenaming(null); void load() }} />}
      {linking && <LinkDialog projectKey={projectKey} onClose={() => setLinking(false)} onFile={(file, name) => { setLinking(false); void bringIn(file, name) }} />}
      {deleting && (
        <Modal open onClose={() => setDeleting(null)} title={`Delete "${deleting.name}"?`} size="sm"
          footer={<><Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button><Button variant="danger" onClick={() => void remove(deleting)}>Move to the Trash</Button></>}>
          <p className="text-body-md text-ink-muted">It goes to the Trash of Sheets. It can be put back for {data.trashDays} days, then it is deleted for good.</p>
        </Modal>
      )}
      {trashOpen && <TrashDialog projectKey={projectKey} onClose={() => setTrashOpen(false)} onChanged={() => void load()} />}
    </div>
  )
}

/** One field and one button: the name of a new sheet, or a new name for one. */
function NameDialog({ title, label, start, action, onClose, onDone }: { title: string; label: string; start: string; action: string; onClose: () => void; onDone: (name: string) => Promise<void> }) {
  const [name, setName] = useState(start)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    if (busy) return
    const wanted = name.trim()
    if (!wanted) { setError('Give the sheet a name'); return }
    setBusy(true)
    try { await onDone(wanted) } catch (e) { setError(errMsg(e)); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={title} size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void go()} disabled={busy}>{busy ? 'One moment' : action}</Button></>}>
      <label className="block text-body-sm font-medium text-ink" htmlFor="sheet-name">{label}</label>
      <input id="sheet-name" autoFocus value={name} maxLength={200} placeholder="For example: Backlinks" onChange={(e) => { setName(e.target.value); setError('') }} onKeyDown={(e) => { if (e.key === 'Enter') void go() }} className={cn(fieldCls, 'mt-1.5')} />
      {error && <p className="mt-2 text-body-sm text-danger-ink">{error}</p>}
    </Modal>
  )
}

/** A Google Sheet by its link: the server asks Google for it as an Excel file, the browser reads that file. */
function LinkDialog({ projectKey, onClose, onFile }: { projectKey: string; onClose: () => void; onFile: (file: Blob, name: string) => void }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    if (busy) return
    if (!url.trim()) { setError('Paste the link of the Google Sheet'); return }
    setBusy(true)
    try {
      const got = await sheetsApi.fromGoogle(projectKey, url.trim())
      onFile(new Blob([bytesOf(got.file)]), `${got.name || 'Google Sheet'}.xlsx`)
    } catch (e) { setError(errMsg(e, 'That Google Sheet could not be read')); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title="Bring in a Google Sheet" size="md" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void go()} disabled={busy}>{busy ? 'Reading it' : 'Bring it in'}</Button></>}>
      <label className="block text-body-sm font-medium text-ink" htmlFor="sheet-link">Link of the Google Sheet</label>
      <input id="sheet-link" autoFocus value={url} placeholder="https://docs.google.com/spreadsheets/d/..." onChange={(e) => { setUrl(e.target.value); setError('') }} onKeyDown={(e) => { if (e.key === 'Enter') void go() }} className={cn(fieldCls, 'mt-1.5')} />
      {error && <p className="mt-2 text-body-sm text-danger-ink">{error}</p>}
      <p className="mt-3 text-body-sm text-ink-muted">In Google Sheets, set Share to "Anyone with the link" first, or Google will not hand the sheet over. Every tab comes in, with its values, formulas, formats, links, merged cells and column widths. It is a copy: changes made here afterwards do not go back to Google, and changes made in Google do not come here.</p>
    </Modal>
  )
}

/** What was deleted in the last 30 days: put it back, or delete it for good. */
function TrashDialog({ projectKey, onClose, onChanged }: { projectKey: string; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [data, setData] = useState<{ days: number; items: SheetTrashItem[] } | null>(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<SheetTrashItem | null>(null)
  const load = useCallback(async () => {
    try { setData(await sheetsApi.trash(projectKey)); setError('') } catch (e) { setError(errMsg(e, 'The Trash could not be read')) }
  }, [projectKey])
  useEffect(() => { void load() }, [load])
  const restore = async (t: SheetTrashItem) => {
    try { const r = await sheetsApi.restore(t.id); addToast({ type: 'success', message: `"${r.sheet.name}" is back in Sheets` }); onChanged(); void load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  const purge = async (t: SheetTrashItem) => {
    try { await sheetsApi.purge(t.id); setConfirm(null); onChanged(); void load() } catch (e) { setConfirm(null); addToast({ type: 'error', message: errMsg(e) }) }
  }
  return (
    <Modal open onClose={onClose} title="Trash of Sheets" size="lg" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error && <p className="text-body-md text-danger-ink">{error}</p>}
      {!data && !error && <div className="space-y-2">{[0, 1].map((i) => <div key={i} className="h-12 animate-pulse rounded-md bg-slate-100" />)}</div>}
      {data && !data.items.length && <EmptyState compact icon={<Trash2 />} title="The Trash is empty" hint={`A deleted sheet stays here for ${data.days} days.`} />}
      {data && !!data.items.length && (
        <>
          <p className="mb-2 text-body-sm text-ink-muted">A deleted sheet stays here for {data.days} days, then it is deleted for good.</p>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {data.items.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
                <Table2 size={16} className="shrink-0 text-ink-faint" />
                <div className="min-w-0 flex-1 basis-[200px]">
                  <p className="truncate text-body-md font-medium text-ink" title={t.name}>{t.name}</p>
                  <p className="text-[12px] text-ink-muted">{t.daysLeft} day{t.daysLeft === 1 ? '' : 's'} left · Deleted {fmtAgo(t.deletedAt)}{t.deletedBy ? ` by ${t.deletedBy.name}` : ''} · {size(t)}</p>
                </div>
                {t.canRestore && <Button size="sm" variant="secondary" leadingIcon={<RotateCcw size={14} />} onClick={() => void restore(t)}>Put back</Button>}
                {t.canPurge && (confirm?.id === t.id
                  ? <Button size="sm" variant="danger" onClick={() => void purge(t)}>Yes, delete for good</Button>
                  : <Button size="sm" variant="ghost" onClick={() => setConfirm(t)}>Delete for good</Button>)}
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  )
}

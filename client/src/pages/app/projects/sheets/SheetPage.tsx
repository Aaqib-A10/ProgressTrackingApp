import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Check, CloudOff, Copy, Download, Eye, FileSymlink, History, Link2, Loader2, MoreHorizontal, PenLine, Table2, Trash2, X } from 'lucide-react'
import { Button } from '../../../../components/ui/Button'
import { Modal } from '../../../../components/ui/Modal'
import { useToast } from '../../../../components/ui/Toast'
import { BackLink } from '../../../../components/ui/BackLink'
import { PersonAvatar, fmtAgo, fmtDateTime } from '../../../../components/projects/pmUi'
import { useAuth } from '../../../../lib/auth'
import { flagOn } from '../../../../lib/flags'
import { useTheme } from '../../../../lib/theme'
import { errMsg, type PersonRef } from '../../../../lib/projectsApi'
import { refusal } from '../../../../lib/pmDocsApi'
import { sheetsApi, type SheetItem, type SheetOpen, type SheetVersion, type SheetVersions } from '../../../../lib/sheetsApi'
import { cn } from '../../../../lib/cn'
import { FloatingMenu, MenuButton } from '../FileStatus'
import { LinkPicker, copyLink, nameOfLink, sheetUrl, type LinkTarget } from '../projectLinks'
import type { SheetHandle } from './SheetEditor'
import type { WorkbookJson } from './xlsx'

/**
 * One sheet of a project, open in the spreadsheet editor. It saves by itself a moment after every change.
 * One person works in a sheet at a time: someone who opens it meanwhile reads it, sees who has it, and can
 * take it over. Earlier versions are kept and can be looked at and put back.
 */

// The editor is big: it loads when a sheet is opened, not with the rest of the app.
const SheetEditor = lazy(() => import('./SheetEditor'))

const IDLE_MS = 5 * 60_000
const SAVE_AFTER_MS = 2000
const SAVE_AT_LEAST_MS = 12_000
type Who = { by: PersonRef | null; at?: string }

export default function SheetPage() {
  const { key = '', sheetId = '' } = useParams()
  const [open, setOpen] = useState<SheetOpen | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let off = false
    setOpen(null)
    setError('')
    sheetsApi.open(sheetId).then((o) => { if (!off) setOpen(o) }).catch((e) => { if (!off) setError(errMsg(e, 'This sheet could not be opened')) })
    return () => { off = true }
  }, [sheetId])
  if (!flagOn('project-sheets') || error) {
    return (
      <div className="mx-auto mt-16 max-w-md text-center">
        <Table2 size={28} className="mx-auto text-ink-faint" />
        <p className="mt-3 text-body-lg font-medium text-ink">{error || 'Sheets are switched off for your company.'}</p>
        <BackLink to={`/app/projects/${key}?view=sheets`} label="Go back" className="mt-4 inline-flex items-center gap-1.5 text-body-md font-medium text-primary-ink hover:underline"><ArrowLeft size={14} />Go back</BackLink>
      </div>
    )
  }
  if (!open) return <div className="space-y-3"><div className="h-9 animate-pulse rounded-md bg-slate-100" /><div className="h-[70vh] animate-pulse rounded-md bg-slate-100" /></div>
  return <Sheet key={open.sheet.id} first={open} />
}

const Banner = ({ tone, icon, children }: { tone: 'amber' | 'red' | 'blue'; icon: ReactNode; children: ReactNode }) => (
  <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2 text-body-md', tone === 'amber' ? 'border-yellow-ring bg-yellow-subtle text-yellow-ink' : tone === 'red' ? 'border-red-ring bg-red-subtle text-red-ink' : 'border-primary/20 bg-primary/5 text-ink')}>
    <span className="shrink-0">{icon}</span>{children}
  </div>
)
const BannerBtn = ({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled?: boolean }) => <button type="button" disabled={disabled} onClick={onClick} className="rounded-md border border-current/30 bg-card/60 px-2.5 py-1 text-[12.5px] font-semibold hover:bg-card disabled:opacity-60">{children}</button>

function Sheet({ first }: { first: SheetOpen }) {
  const { user } = useAuth()
  const { addToast } = useToast()
  const navigate = useNavigate()
  const { theme } = useTheme()
  const id = first.sheet.id
  const projectKey = first.project.key
  const back = `/app/projects/${projectKey}?view=sheets`

  const [sheet, setSheet] = useState<SheetItem>(first.sheet)
  const [name, setName] = useState(first.sheet.name)
  const [writer, setWriter] = useState<Who | null>(first.sheet.editing)
  const [conflict, setConflict] = useState<Who | null>(null)
  const [save, setSave] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved')
  const [saveError, setSaveError] = useState('')
  const [savedAt, setSavedAt] = useState(first.sheet.updatedAt)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [history, setHistory] = useState(false)
  const [looking, setLooking] = useState<SheetVersion | null>(null)
  const [busy, setBusy] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [ready, setReady] = useState(false)
  const [linking, setLinking] = useState(false)
  // While the window that picks a link is open, a newer copy of the sheet waits: it would move the picked cell.
  const linkingRef = useRef(false)
  linkingRef.current = linking

  const handle = useRef<SheetHandle | null>(null)
  const revision = useRef(first.sheet.revision)
  const dirty = useRef(false)
  const dirtySince = useRef(0)
  const active = useRef(0)
  const claimed = useRef(false)
  const saving = useRef<Promise<boolean> | null>(null)
  const timer = useRef<number>()
  const lookingRef = useRef(false)
  const writerRef = useRef(writer)
  writerRef.current = writer

  const canWrite = sheet.canWrite
  const editable = canWrite && !writer && !conflict && !looking

  const refused = useCallback((e: unknown): boolean => {
    const r = refusal(e)
    if (r?.status !== 423) return false
    claimed.current = false
    setWriter({ by: r.by ?? null, at: r.at ?? new Date().toISOString() })
    return true
  }, [])

  /** Save what is on screen now (or `given`, taken a moment ago). True when the server has it, or there was nothing to save. */
  const saveNow = useCallback(async (force = false, given?: WorkbookJson): Promise<boolean> => {
    // One save at a time. Whoever waited looks again afterwards: the save before may have left work behind, or failed.
    while (saving.current) await saving.current
    if ((!dirty.current && !force) || lookingRef.current) return true
    let data = given
    try { data ??= handle.current?.snapshot() } catch { /* the editor is gone */ }
    if (!data) return false
    const sending = data
    window.clearTimeout(timer.current)
    dirty.current = false
    dirtySince.current = 0
    setSave('saving')
    const run = (async () => {
      try {
        const r = await sheetsApi.save(id, sending, revision.current, force)
        revision.current = r.revision
        setSavedAt(r.savedAt)
        setSheet((s) => ({ ...s, revision: r.revision, tabs: r.tabs, cells: r.cells, bytes: r.bytes, updatedAt: r.savedAt, updatedBy: user ? { id: user.id, name: user.name } : s.updatedBy }))
        setConflict(null)
        setSaveError('')
        setSave(dirty.current ? 'dirty' : 'saved')
        return true
      } catch (e) {
        dirty.current = true
        const r = refusal(e)
        if (refused(e)) { /* someone else has it: the banner says so */ }
        else if (r?.status === 409) setConflict({ by: r.by ?? null, at: r.at })
        else if (r?.status === 413) setSaveError('Not saved: this sheet is too big (over 10 MB). Take out a tab or some rows.')
        else {
          setSaveError(errMsg(e, 'Not saved: no connection'))
          // A dropped connection: try again by itself. A refusal (too big, not allowed) waits for the next change.
          if (!r || r.status >= 500 || r.status === 0) timer.current = window.setTimeout(() => void saveNow(), 5000)
        }
        setSave('error')
        return false
      }
    })()
    saving.current = run
    const ok = await run
    saving.current = null
    return ok
  }, [id, user, refused])

  const claim = useCallback(() => {
    claimed.current = true
    sheetsApi.editing(id).catch(refused)
  }, [id, refused])

  const onChanged = useCallback(() => {
    if (lookingRef.current) return
    dirty.current = true
    active.current = Date.now()
    setSave((s) => (s === 'saving' ? s : 'dirty'))
    if (!claimed.current) claim()
    if (!dirtySince.current) dirtySince.current = Date.now()
    window.clearTimeout(timer.current)
    // A moment after the work stops; while someone works without a pause, at least every twelve seconds.
    timer.current = window.setTimeout(() => void saveNow(), Date.now() - dirtySince.current > SAVE_AT_LEAST_MS - SAVE_AFTER_MS ? 0 : SAVE_AFTER_MS)
  }, [claim, saveNow])

  // Typing in a cell is working in the sheet, before Enter makes it a change: the sheet is kept for this person.
  const onTyping = useCallback(() => {
    if (lookingRef.current) return
    active.current = Date.now()
    if (!claimed.current) claim()
  }, [claim])

  /**
   * Take the newest sheet from the server (what is on screen is dropped). With `onlyIfClean` nothing is
   * replaced when the person changed something, or is typing in a cell, while the answer was on its way.
   */
  const reload = useCallback(async (onlyIfClean = false): Promise<boolean> => {
    try {
      const o = await sheetsApi.open(id)
      // The editor is not up yet: it would start from what the page opened with, so nothing moves on.
      if (!handle.current) return false
      if (onlyIfClean && (dirty.current || saving.current || lookingRef.current || linkingRef.current || handle.current.isTyping())) return false
      window.clearTimeout(timer.current)
      dirty.current = false
      dirtySince.current = 0
      revision.current = o.sheet.revision
      lookingRef.current = false
      handle.current?.load(o.data)
      setSheet(o.sheet); setName(o.sheet.name); setWriter(o.sheet.editing); setConflict(null); setSave('saved'); setSaveError(''); setSavedAt(o.sheet.updatedAt); setLooking(null)
      return true
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The sheet could not be read again') }); return false }
  }, [id, addToast])

  const takeOver = async () => {
    try {
      await sheetsApi.editing(id, true)
      claimed.current = true
      active.current = Date.now()
      // Nothing changed here yet: start from their newest work. Otherwise the next save says if the two differ.
      if (!dirty.current) await reload(true)
      setWriter(null)
      if (dirty.current) void saveNow()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }

  // The sheet is kept while this person is active; left alone for five minutes it is free again.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!claimed.current) return
      if (Date.now() - active.current > IDLE_MS && !dirty.current && !handle.current?.isTyping()) { claimed.current = false; void sheetsApi.stopEditing(id).catch(() => {}); return }
      sheetsApi.editing(id).catch(refused)
    }, 30_000)
    return () => window.clearInterval(t)
  }, [id, refused])

  // While nothing is being changed here: who has it, its name, and the newest content follow the server.
  const following = useRef(false)
  useEffect(() => {
    const follow = async () => {
      if (document.hidden || following.current || saving.current || lookingRef.current) return
      following.current = true
      try {
        const st = await sheetsApi.state(id)
        if (saving.current || lookingRef.current) return
        const had = writerRef.current
        setWriter(st.editing)
        setSheet((s) => (s.canWrite === st.canWrite && s.name === st.name ? s : { ...s, canWrite: st.canWrite, name: st.name }))
        if (!document.activeElement?.hasAttribute('data-sheet-name')) setName(st.name)
        if (dirty.current) {
          // Changes made here are waiting because someone else had the sheet. They are gone now: save, and the
          // save says whether their work and this differ (nothing is written over unasked).
          if (had && !st.editing) void saveNow()
          return
        }
        if (st.revision !== revision.current) await reload(true)
      } catch (e) {
        if (refusal(e)?.status === 404) { addToast({ type: 'error', message: 'This sheet was deleted' }); navigate(back) }
      } finally { following.current = false }
    }
    const t = window.setInterval(() => void follow(), 12_000)
    // Back on a page that was left open: look at once, before the person types on top of an old copy.
    const seen = () => { if (!document.hidden) void follow() }
    document.addEventListener('visibilitychange', seen)
    window.addEventListener('focus', seen)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', seen)
      window.removeEventListener('focus', seen)
    }
  }, [id, reload, saveNow, addToast, navigate, back])

  /** What is being typed in a cell goes into the cell first, then everything is saved. */
  const settle = useCallback(async (): Promise<boolean> => {
    await handle.current?.commitTyping()
    return saveNow()
  }, [saveNow])

  // Leaving saves what is not saved and gives the sheet back.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current || saving.current || handle.current?.isTyping()) { e.preventDefault(); e.returnValue = '' } }
    const hidden = () => { if (document.hidden && dirty.current) void saveNow() }
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key?.toLowerCase() === 's') { e.preventDefault(); void settle() } }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('keydown', key, true)
      window.clearTimeout(timer.current)
    }
  }, [saveNow, settle])
  // Only when the page really goes (not when saveNow is made anew), so the sheet is not given back mid-work.
  const saveRef = useRef(saveNow)
  saveRef.current = saveNow
  useEffect(() => () => {
    // The editor goes away with this page, so what it holds is taken now and sent after.
    let last: WorkbookJson | undefined
    if (dirty.current && !lookingRef.current) { try { last = handle.current?.snapshot() } catch { /* nothing to take */ } }
    void (async () => {
      // A save that is still on its way is waited for, so giving the sheet back comes after it.
      try { if (last) await saveRef.current(false, last); else if (saving.current) await saving.current } catch { /* the page is gone */ }
      if (claimed.current) { claimed.current = false; void sheetsApi.stopEditing(id).catch(() => {}) }
    })()
  }, [id])

  // The browser tab carries the sheet's name while it is open, and gets its own title back afterwards.
  useEffect(() => { const was = document.title; return () => { document.title = was } }, [])
  useEffect(() => { document.title = `${sheet.name} · Metriq` }, [sheet.name])

  const skipRename = useRef(false)
  const rename = async () => {
    // Escape leaves the name as it was.
    if (skipRename.current) { skipRename.current = false; setName(sheet.name); return }
    const wanted = name.trim()
    if (!wanted || wanted === sheet.name) { setName(sheet.name); return }
    try { const r = await sheetsApi.rename(id, wanted); setSheet((s) => ({ ...s, name: r.sheet.name })); setName(r.sheet.name) } catch (e) { setName(sheet.name); addToast({ type: 'error', message: errMsg(e) }) }
  }

  const downloadExcel = async () => {
    setMenu(null)
    setBusy('Making the Excel file')
    try {
      const { writeExcel, download, fileNameOf } = await import('./xlsx')
      const data = handle.current?.snapshot()
      if (!data) return
      download(await writeExcel(data), fileNameOf(sheet.name, 'xlsx'))
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The Excel file could not be made') }) } finally { setBusy('') }
  }
  const downloadCsv = async () => {
    setMenu(null)
    try {
      const { download, fileNameOf } = await import('./xlsx')
      const got = handle.current?.csv()
      if (!got) return
      download(new Blob(['\uFEFF', got.text], { type: 'text/csv;charset=utf-8' }), fileNameOf(`${sheet.name} - ${got.name}`, 'csv'))
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The CSV file could not be made') }) }
  }
  const makeCopy = async () => {
    setMenu(null)
    if (!(await settle())) { addToast({ type: 'error', message: 'The sheet could not be saved, so no copy was made' }); return }
    try { const r = await sheetsApi.copy(id); addToast({ type: 'success', message: `Made "${r.sheet.name}"` }); navigate(`/app/projects/${projectKey}/sheets/${r.sheet.id}`) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  const remove = async () => {
    if (removing) return
    setRemoving(true)
    try {
      // What is on screen goes into the Trash with the sheet. If it cannot be saved, the sheet stays.
      if (!(await settle())) { setDeleting(false); addToast({ type: 'error', message: 'What you changed could not be saved, so the sheet was not deleted. See the message at the top.' }); return }
      window.clearTimeout(timer.current)
      await sheetsApi.remove(id)
      dirty.current = false
      claimed.current = false
      addToast({ type: 'success', message: `"${sheet.name}" is in the Trash of Sheets for 30 days` })
      navigate(back)
    } catch (e) { setDeleting(false); addToast({ type: 'error', message: errMsg(e) }) } finally { setRemoving(false) }
  }

  // A link to a page or another sheet of the project, put into the cell that is picked.
  const cellBtn = 'inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-ink-muted transition-colors hover:bg-slate-100 hover:text-ink'
  const openLinks = async () => {
    if (!(await handle.current?.linkStart())) { addToast({ type: 'info', message: 'Click the cell the link should go into first.' }); return }
    setLinking(true)
  }
  const aboutLinks = (count: number): string => {
    const at = handle.current?.linkPlace(Math.max(1, count))
    if (!at) return ''
    if (count <= 1) return at.text ? `${at.cell} keeps its words and gets the link.` : at.taken ? `What ${at.cell} holds now is replaced by the name, as a link that opens the page or sheet.` : `The name goes into ${at.cell}, as a link that opens the page or sheet.`
    const fit = Math.min(count, at.room)
    if (fit < 2) return `Only ${at.cell} has room under it: one link goes in.`
    return `The names go into ${at.cell} and the ${fit - 1} cell${fit === 2 ? '' : 's'} under it, one in each, as links.${at.skipped ? ' Hidden rows and merged cells are stepped over.' : ''}${at.taken ? ` ${at.taken} of those cells hold${at.taken === 1 ? 's' : ''} something now: it is replaced.` : ''}${fit < count ? ` The tab has room for ${fit} only.` : ''}`
  }
  const putLinks = async (picked: LinkTarget[]) => {
    setLinking(false)
    try {
      const done = (await handle.current?.putLinks(picked.map((t) => ({ name: t.name, url: t.url })))) ?? 0
      if (!done) addToast({ type: 'error', message: 'The link could not be put into the sheet' })
      else if (done < picked.length) addToast({ type: 'info', message: `${done} of ${picked.length} links added. The others had no room, or their cells did not take them.` })
      else addToast({ type: 'success', message: done === 1 ? `Linked to "${picked[0].name}". Point at the cell and click the address that appears to open it.` : `${done} links added, one under the other` })
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The link could not be put into the sheet') }) }
  }

  // Earlier versions: look at one (nothing is changed), put it back, or go back to the sheet as it is now.
  const look = async (v: SheetVersion) => {
    if (!(await settle())) { addToast({ type: 'error', message: 'The sheet could not be saved first. See the message at the top.' }); return }
    setBusy('Opening that version')
    try {
      const got = await sheetsApi.version(id, v.id)
      // What was changed while the version was on its way is saved first, so looking never drops it.
      if (!handle.current || !(await saveNow())) return
      lookingRef.current = true
      setLooking(v)
      handle.current?.load(got.data)
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy('') }
  }
  const putBack = async () => {
    if (!looking) return
    setBusy('Putting that version back')
    try {
      await sheetsApi.restoreVersion(id, looking.id)
      // Putting a version back is not working in the sheet: it is free for whoever changes it next.
      claimed.current = false
      await reload()
      addToast({ type: 'success', message: 'That version is the sheet now. What was there before is kept under Versions.' })
    } catch (e) {
      const r = refusal(e)
      addToast({ type: 'error', message: refused(e) ? `${r?.by?.name ?? 'Someone else'} is working in this sheet now, so that version was not put back.` : errMsg(e) })
    } finally { setBusy('') }
  }

  // The editor fills the page under the bar: the page area's own padding is taken back, so nothing scrolls but the grid.
  const head = useRef<HTMLDivElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ height: 600, padB: 0 })
  useEffect(() => {
    const main = wrap.current?.closest('main')
    if (!main) return
    const measure = () => setBox({ height: Math.max(320, main.clientHeight - (head.current?.offsetHeight ?? 0)), padB: parseFloat(getComputedStyle(main).paddingBottom) || 0 })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(main)
    if (head.current) ro.observe(head.current)
    return () => ro.disconnect()
  }, [])

  return (
    <div ref={wrap} className="-mx-4 -mt-4 sm:-mx-8 sm:-mt-7" style={{ marginBottom: -box.padB }}>
      <div ref={head} className="border-b border-line bg-card">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2">
          <BackLink to={back} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><ArrowLeft size={16} /></BackLink>
          <Table2 size={18} className="shrink-0 text-green-ink" />
          <div className="min-w-[140px] flex-1 basis-[220px]">
            <input
              value={name} disabled={!canWrite} aria-label="Name of the sheet" maxLength={200} data-sheet-name=""
              onChange={(e) => setName(e.target.value)} onBlur={() => void rename()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { skipRename.current = true; e.currentTarget.blur() } }}
              className="w-full truncate rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[15px] font-semibold text-ink hover:border-line focus:border-primary focus:outline-none disabled:hover:border-transparent"
            />
            <p className="flex items-center gap-2 truncate px-1.5 text-[12px] text-ink-muted">
              <Link to={back} className="truncate hover:text-ink">{first.project.name}</Link>
              <SaveState state={save} error={saveError} canWrite={canWrite} at={savedAt} onRetry={() => void saveNow()} />
              {!!busy && <span className="inline-flex shrink-0 items-center gap-1"><Loader2 size={12} className="animate-spin" />{busy}</span>}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {editable && ready && <button type="button" title="Put a link to a page or another sheet of this project into the picked cell" onClick={() => void openLinks()} className={cellBtn}><FileSymlink size={15} /><span className="hidden md:inline">Link to a page</span></button>}
            <button type="button" title="Copy the link to this sheet" onClick={() => void copyLink(sheetUrl(projectKey, id), 'this sheet', addToast)} className={cellBtn}><Link2 size={15} /><span className="hidden lg:inline">Copy link</span></button>
            <button type="button" title="Versions" aria-pressed={history} onClick={() => setHistory((h) => !h)} className={cn('inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium transition-colors', history ? 'bg-primary/10 text-primary-ink' : 'text-ink-muted hover:bg-slate-100 hover:text-ink')}>
              <History size={15} /><span className="hidden lg:inline">Versions</span>
            </button>
            <Button size="sm" variant="secondary" leadingIcon={<Download size={14} />} onClick={() => void downloadExcel()} disabled={!ready}>Excel</Button>
            <button type="button" title="More" aria-label="More" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><MoreHorizontal size={16} /></button>
          </div>
        </div>
        {looking && (
          <Banner tone="blue" icon={<Eye size={15} className="text-primary-ink" />}>
            <span className="flex-1">You are looking at the version of <b className="font-semibold">{fmtDateTime(looking.savedAt)}</b>{looking.savedBy ? ` by ${looking.savedBy.name}` : ''}. Nothing is changed by looking.</span>
            {canWrite && !writer && <BannerBtn onClick={() => void putBack()} disabled={!!busy}>Put this version back</BannerBtn>}
            <BannerBtn onClick={() => void reload()} disabled={!!busy}>Back to the sheet as it is now</BannerBtn>
          </Banner>
        )}
        {writer && !looking && (
          <Banner tone="amber" icon={<PenLine size={15} />}>
            <span className="flex-1"><b className="font-semibold">{writer.by?.name ?? 'Someone else'}</b> is working in this sheet now, so you can read it but not change it. What they save shows here by itself.{save !== 'saved' && ' What you changed here is not saved yet.'}</span>
            {canWrite && <BannerBtn onClick={() => void takeOver()}>Take over</BannerBtn>}
          </Banner>
        )}
        {conflict && !looking && (
          <Banner tone="red" icon={<AlertTriangle size={15} />}>
            <span className="flex-1">{conflict.by?.name ?? 'Someone'} changed this sheet{conflict.at ? ` ${fmtAgo(conflict.at)}` : ''} after you opened it, so your changes were not saved over theirs.</span>
            <BannerBtn onClick={() => void reload()}>Take theirs</BannerBtn>
            <BannerBtn onClick={() => { setConflict(null); void saveNow(true) }}>Keep mine</BannerBtn>
          </Banner>
        )}
        {!canWrite && !looking && <p className="border-t border-line bg-slate-50 px-4 py-1.5 text-[12.5px] text-ink-muted">{first.project.status === 'ACTIVE' ? 'You can read this sheet but not change it: viewers of a project only read.' : 'This project is archived, so its sheets can be read but not changed.'}</p>}
      </div>

      <div className="relative flex" style={{ height: box.height }}>
        <div className="min-w-0 flex-1">
          <Suspense fallback={<div className="flex h-full items-center justify-center gap-2 text-body-md text-ink-muted"><Loader2 size={16} className="animate-spin" />Opening the sheet</div>}>
            <SheetEditor data={first.data} editable={editable} dark={theme === 'dark'} onChange={onChanged} onTyping={onTyping} linkName={nameOfLink} handle={handle} onReady={() => setReady(true)} />
          </Suspense>
        </div>
        {history && <VersionsPanel sheetId={id} at={savedAt} looking={looking} onLook={(v) => void look(v)} onClose={() => setHistory(false)} />}
      </div>

      {menu && (
        <FloatingMenu anchor={menu} onClose={() => setMenu(null)} width={240}>
          {ready && <MenuButton onClick={() => void downloadExcel()}><Download size={14} className="text-ink-muted" />Download as Excel (.xlsx)</MenuButton>}
          {ready && <MenuButton onClick={() => void downloadCsv()}><Download size={14} className="text-ink-muted" />Download this tab as CSV</MenuButton>}
          {canWrite && <MenuButton onClick={() => void makeCopy()}><Copy size={14} className="text-ink-muted" />Make a copy</MenuButton>}
          <MenuButton onClick={() => { setMenu(null); void copyLink(sheetUrl(projectKey, id), 'this sheet', addToast) }}><Link2 size={14} className="text-ink-muted" />Copy the link to this sheet</MenuButton>
          {editable && ready && <MenuButton onClick={() => { setMenu(null); void openLinks() }}><FileSymlink size={14} className="text-ink-muted" />Link to a page or sheet</MenuButton>}
          <MenuButton onClick={() => { setMenu(null); setHistory(true) }}><History size={14} className="text-ink-muted" />Versions</MenuButton>
          {sheet.canDelete && !writer && (
            <>
              <div className="my-1 border-t border-line" />
              <MenuButton danger onClick={() => { setMenu(null); setDeleting(true) }}><Trash2 size={14} />Delete</MenuButton>
            </>
          )}
        </FloatingMenu>
      )}
      {linking && <LinkPicker projectKey={projectKey} not={{ kind: 'sheet', id }} many about={aboutLinks} onPick={(picked) => void putLinks(picked)} onClose={() => setLinking(false)} />}
      <Modal open={deleting} onClose={() => setDeleting(false)} title="Delete this sheet?" size="sm"
        footer={<><Button variant="secondary" onClick={() => setDeleting(false)}>Cancel</Button><Button variant="danger" disabled={removing} onClick={() => void remove()}>Move to the Trash</Button></>}>
        <p className="text-body-md text-ink-muted"><b className="font-semibold text-ink">{sheet.name}</b> goes to the Trash of the project's Sheets, where it stays for 30 days. Anyone who can change sheets in this project can put it back from there.</p>
      </Modal>
    </div>
  )
}

function SaveState({ state, error, canWrite, at, onRetry }: { state: 'saved' | 'dirty' | 'saving' | 'error'; error: string; canWrite: boolean; at: string; onRetry: () => void }) {
  if (!canWrite) return <span className="shrink-0">Changed {fmtAgo(at)}</span>
  if (state === 'error') return error ? <button type="button" onClick={onRetry} title="Try to save again" className="inline-flex min-w-0 items-center gap-1 font-medium text-danger-ink hover:underline"><CloudOff size={12} className="shrink-0" /><span className="truncate">{error}</span></button> : <span className="inline-flex shrink-0 items-center gap-1 font-medium text-danger-ink"><CloudOff size={12} />Not saved</span>
  if (state === 'saved') return <span className="inline-flex shrink-0 items-center gap-1"><Check size={12} className="text-green-ink" />Saved</span>
  return <span className="inline-flex shrink-0 items-center gap-1"><Loader2 size={12} className="animate-spin" />Saving</span>
}

/** The earlier versions that were kept, the newest first. */
function VersionsPanel({ sheetId, at, looking, onLook, onClose }: { sheetId: string; at: string; looking: SheetVersion | null; onLook: (v: SheetVersion) => void; onClose: () => void }) {
  const [data, setData] = useState<SheetVersions | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let off = false
    sheetsApi.versions(sheetId).then((d) => { if (!off) { setData(d); setError('') } }).catch((e) => { if (!off) setError(errMsg(e, 'The versions could not be read')) })
    return () => { off = true }
  }, [sheetId, at])
  return (
    <aside aria-label="Versions" className="absolute inset-y-0 right-0 z-10 flex w-full max-w-[340px] flex-col border-l border-line bg-card shadow-xl lg:static lg:shadow-none">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <h2 className="flex-1 text-body-md font-semibold text-ink">Versions</h2>
        <button type="button" aria-label="Close the panel" onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><X size={15} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error && <p className="text-body-md text-danger-ink">{error}</p>}
        {!data && !error && <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-md bg-slate-100" />)}</div>}
        {data && (
          <ul className="space-y-1.5">
            <li className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2">
              <p className="text-body-md font-medium text-ink">The sheet now</p>
              <p className="text-[12px] text-ink-muted">{data.current.savedBy ? `${data.current.savedBy.name}, ` : ''}{fmtAgo(data.current.savedAt)} · {data.current.cells.toLocaleString()} filled cells</p>
            </li>
            {data.versions.map((v) => (
              <li key={v.id} className={cn('flex items-center gap-2 rounded-lg border px-3 py-2', looking?.id === v.id ? 'border-primary/40 bg-primary/5' : 'border-line')}>
                {v.savedBy && <PersonAvatar person={v.savedBy} size={22} />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-md font-medium text-ink" title={fmtDateTime(v.savedAt)}>{fmtDateTime(v.savedAt)}</p>
                  <p className="truncate text-[12px] text-ink-muted">{v.savedBy?.name ?? 'Someone'} · {v.cells.toLocaleString()} filled cells{v.tabs > 1 ? ` · ${v.tabs} tabs` : ''}</p>
                </div>
                <button type="button" onClick={() => onLook(v)} disabled={looking?.id === v.id} className="shrink-0 rounded-md border border-line bg-card px-2 py-1 text-[12px] font-medium text-ink hover:bg-slate-50 disabled:opacity-60">{looking?.id === v.id ? 'Showing' : 'Look at it'}</button>
              </li>
            ))}
            {!data.versions.length && <li className="px-1 py-3 text-body-md text-ink-muted">No earlier versions yet. One is kept when the sheet is changed after a pause of ten minutes, or by someone else.</li>}
          </ul>
        )}
        <p className="mt-3 px-1 text-[12px] text-ink-faint">The newest 40 versions of a sheet are kept.</p>
      </div>
    </aside>
  )
}

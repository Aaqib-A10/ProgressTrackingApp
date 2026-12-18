import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Check, FileText, FolderKanban, Play, Plus, Search, Upload } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fmtBytes } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { mediaHref, socialApi, type MediaItem, type MediaKind, type PostDetail, type Project, type ProjectCard } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { fieldBare, localDay } from './socialUi'
import { NewPostDialog } from './PostBoard'
import { measure } from './PostMedia'

/**
 * What the screens of Social Media Management share: which project is picked (the same one from screen
 * to screen), the head of a page, the "Create post" button, and the project's media library as a picker.
 */

const KEY = 'pt-social-project'
/** The project picked last on any of these screens. '' is "Every project", picked on purpose; null is nothing picked yet. */
const remembered = (): string | null => { try { return localStorage.getItem(KEY) } catch { return null } }
const remember = (slug: string) => { try { localStorage.setItem(KEY, slug) } catch { /* storage off */ } }

export interface Picked {
  /** null while they load. Archived projects are left out. */
  projects: ProjectCard[] | null
  /** The list of projects is here: until then nothing is picked, and a screen asks for nothing. */
  ready: boolean
  /** The list of projects, or the picked project, could not be read (NoProject says so, with "Try again"). */
  failed: boolean
  retry: () => void
  /** The project picked; '' is every project (only on a screen that shows them together). */
  slug: string
  /** The picked project in full; null while it loads or with every project. */
  project: Project | null
  pick: (slug: string) => void
  /** Sets or clears parts of the address (`?post=` and the like). */
  set: (next: Record<string, string | null>) => void
  params: URLSearchParams
  /** Read the picked project again (its accounts changed). The copy on screen stays until the new one is here. */
  reload: () => Promise<void>
}

/**
 * The projects the person is in and the one picked: `?project=` in the address, else the one picked last on any
 * of these screens, else the first. With `all`, nothing picked means every project.
 */
export function usePickedProject({ all = false }: { all?: boolean } = {}): Picked {
  const [params, setParams] = useSearchParams()
  const [projects, setProjects] = useState<ProjectCard[] | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [listFailed, setListFailed] = useState(false)
  const [projectFailed, setProjectFailed] = useState(false)
  const [tick, setTick] = useState(0)
  /** Counts the picks made here: the project remembered in the browser is read again after each. */
  const [picks, setPicks] = useState(0)
  useEffect(() => {
    let on = true
    const today = localDay(new Date())
    // A list that could not be read is not "no project": the page says it could not be read.
    socialApi.overview(today, today).then((r) => { if (on) { setProjects(r.projects.filter((p) => !p.archived)); setListFailed(false) } }).catch(() => { if (on) setListFailed(true) })
    return () => { on = false }
  }, [tick])
  const asked = params.get('project') ?? ''
  const slug = useMemo(() => {
    // Until the list is here nothing is picked: an address naming a project that is gone would only fail.
    if (!projects) return ''
    if (asked && projects.some((p) => p.slug === asked)) return asked
    const last = remembered()
    if (last && projects.some((p) => p.slug === last)) return last
    return all ? '' : projects[0]?.slug ?? ''
  }, [projects, asked, all, picks]) // eslint-disable-line react-hooks/exhaustive-deps
  // Arrived by a link that names the project: it is the picked one on the other screens too.
  useEffect(() => { if (asked && asked === slug) remember(asked) }, [asked, slug])
  const current = useRef('')
  useEffect(() => {
    let on = true
    current.current = slug
    setProject(null)
    setProjectFailed(false)
    if (slug) socialApi.project(slug).then((r) => { if (on) setProject(r.project) }).catch(() => { if (on) setProjectFailed(true) })
    return () => { on = false }
  }, [slug, tick])
  const set = useCallback((next: Record<string, string | null>) => {
    setParams((prev) => { const p = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) } return p }, { replace: !('post' in next) })
  }, [setParams])
  const pick = useCallback((s: string) => { remember(s); setPicks((n) => n + 1); set({ project: s || null }) }, [set])
  // The same project, read again: what is on screen (and any window open on it) stays until the new copy arrives.
  const reload = useCallback(async () => {
    if (!slug) return
    try { const r = await socialApi.project(slug); if (current.current === slug) setProject(r.project) } catch { /* the copy on screen stays */ }
  }, [slug])
  const retry = useCallback(() => setTick((n) => n + 1), [])
  return { projects, ready: !!projects, failed: listFailed || projectFailed, retry, slug, project, pick, set, params, reload }
}

export function ProjectSelect({ picked, all }: { picked: Picked; all?: boolean }) {
  const { projects, slug, pick } = picked
  if (!projects || projects.length < 2) return null
  return (
    <select value={slug} onChange={(e) => pick(e.target.value)} aria-label="Project" className={cn(fieldBare, 'h-9 w-auto max-w-[240px] px-3 text-body-md')}>
      {all && <option value="">Every project</option>}
      {projects.map((p) => <option key={p.id} value={p.slug}>{p.name}</option>)}
    </select>
  )
}

/** The title of a page with what it is for, and on the right its project picker and buttons. */
export function PageHead({ title, hint, children }: { title: string; hint: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-headline-lg text-ink">{title}</h1>
        <p className="text-body-md text-ink-muted">{hint}</p>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

/** Shown in place of a page's content while the projects load, and when the person is in none. */
export function NoProject({ picked }: { picked: Picked }) {
  if (picked.failed) return <Card><EmptyState icon={<FolderKanban />} title="This could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={picked.retry}>Try again</Button>} /></Card>
  if (!picked.projects) return <div className="space-y-3"><div className="skeleton h-24 w-full" /><div className="skeleton h-64 w-full" /></div>
  if (picked.projects.length) return null
  return <Card><EmptyState guide icon={<FolderKanban />} title="No social project yet" hint="Everything here belongs to a social project: its accounts, posts, files and posting times." action={<Link to="/app/social" className="text-body-md font-medium text-primary-ink hover:underline">Open Social Projects</Link>} /></Card>
}

/** "Create post": in the picked project, or in one picked from a short list. The new post opens when it is made. */
export function CreatePost({ picked, onCreated, size = 'md' }: { picked: Picked; onCreated: (post: PostDetail) => void; size?: 'sm' | 'md' }) {
  const { addToast } = useToast()
  const [menu, setMenu] = useState(false)
  const [into, setInto] = useState<Project | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setMenu(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [menu])
  const projects = picked.projects ?? []
  if (!projects.length) return null
  async function start(slug: string) {
    setMenu(false)
    try {
      const p = picked.project?.slug === slug ? picked.project : (await socialApi.project(slug)).project
      if (!p.me.works) { addToast({ type: 'error', message: `You can read ${p.name}, not write posts in it` }); return }
      setInto(p)
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not open the project') }) }
  }
  const one = picked.slug || (projects.length === 1 ? projects[0].slug : '')
  return (
    <div ref={box} className="relative">
      <Button size={size} leadingIcon={<Plus size={size === 'sm' ? 14 : 16} />} aria-haspopup={one ? undefined : 'menu'} aria-expanded={one ? undefined : menu} onClick={() => (one ? void start(one) : setMenu((m) => !m))}>Create post</Button>
      {menu && (
        <div role="menu" className="absolute right-0 z-30 mt-1 max-h-72 w-60 overflow-y-auto rounded-card border border-line bg-card p-1 shadow-lg">
          <p className="px-2 py-1 text-[11.5px] font-medium uppercase tracking-wide text-ink-faint">In which project?</p>
          {projects.map((p) => <button key={p.id} type="button" role="menuitem" onClick={() => void start(p.slug)} className="block w-full truncate rounded-md px-2 py-1.5 text-left text-body-md text-ink hover:bg-slate-100">{p.name}</button>)}
        </div>
      )}
      {into && <NewPostDialog project={into} onClose={() => setInto(null)} onCreated={(p) => { setInto(null); onCreated(p) }} />}
    </div>
  )
}

// ---------- the media library ----------

export const LIBRARY_FILE_MAX = 25 * 1024 * 1024
export const lengthOf = (ms: number | null) => { if (ms == null) return ''; const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
export const mediaLine = (m: Pick<MediaItem, 'width' | 'height' | 'durationMs' | 'size'>) => [m.width && m.height ? `${m.width} × ${m.height}` : '', lengthOf(m.durationMs), fmtBytes(m.size)].filter(Boolean).join(' · ')

/** Files into a project's library, one after the other. What could not be kept is said by name; the ones kept come back. */
export async function uploadToLibrary(slug: string, files: File[], said: (message: string) => void, progress?: (text: string | null) => void): Promise<MediaItem[]> {
  const kept: MediaItem[] = []
  for (const f of files) {
    if (f.size > LIBRARY_FILE_MAX) { said(`${f.name} is larger than 25 MB: add a large video on the post itself`); continue }
    progress?.(`${f.name}…`)
    try {
      const m = await measure(f, f.name)
      kept.push((await socialApi.uploadMedia(slug, f, f.name, { width: m.w, height: m.h, durationMs: m.ms })).item)
    } catch (e) { said(`${f.name}: ${errMsg(e, 'could not be uploaded')}`) }
  }
  progress?.(null)
  return kept
}

/** A small look at a library file: the picture, the first frame of the video, or the kind of document. */
export function MediaThumb({ item, className }: { item: Pick<MediaItem, 'id' | 'name' | 'kind' | 'size'>; className?: string }) {
  const [failed, setFailed] = useState(false)
  const src = `${mediaHref(item.id)}?inline=1&v=${item.size}`
  if (item.kind === 'image' && !failed) return <img src={`${src}&w=480`} alt={item.name} loading="lazy" decoding="async" onError={() => setFailed(true)} className={cn('h-full w-full object-cover', className)} />
  if (item.kind === 'video' && !failed) {
    return (
      <span className={cn('relative block h-full w-full bg-slate-950', className)}>
        <video src={`${src}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} onError={() => setFailed(true)} className="pointer-events-none h-full w-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-card/90 text-ink shadow-xs"><Play size={12} className="translate-x-px" /></span></span>
      </span>
    )
  }
  return (
    <span className={cn('flex h-full w-full flex-col items-center justify-center gap-1 bg-slate-50 px-1.5 text-center text-[11px] text-ink-muted', className)}>
      <FileText size={18} /><span className="line-clamp-2 break-all">{item.name}</span>
    </span>
  )
}

/** Pick files from a project's library (and add new ones to it without leaving). */
export function MediaPicker({ slug, title = 'Media library', confirm = 'Add', max = 20, kinds, onClose, onPick }: { slug: string; title?: string; confirm?: string; max?: number; kinds?: MediaKind[]; onClose: () => void; onPick: (items: MediaItem[]) => Promise<void> | void }) {
  const { addToast } = useToast()
  const [list, setList] = useState<MediaItem[] | null>(null)
  const [canAdd, setCanAdd] = useState(false)
  const [q, setQ] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [broken, setBroken] = useState(false)
  const load = useCallback(() => {
    setBroken(false)
    socialApi.media(slug).then((r) => { setList(r.media); setCanAdd(r.canAdd) }).catch((e) => { setBroken(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the library') }) })
  }, [slug]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load])
  const shown = useMemo(() => (list ?? []).filter((m) => (!kinds || kinds.includes(m.kind)) && (!q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase()))), [list, q, kinds])
  const toggle = (id: string) => setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= max ? cur : [...cur, id]))
  async function upload(files: FileList | null) {
    if (!files?.length) return
    const kept = await uploadToLibrary(slug, Array.from(files), (message) => addToast({ type: 'error', message }), setBusy)
    if (input.current) input.current.value = ''
    if (kept.length) { setList((cur) => [...kept.reverse(), ...(cur ?? [])]); setIds((cur) => [...cur, ...kept.map((k) => k.id)].slice(0, max)) }
  }
  async function done() {
    const items = ids.map((id) => list?.find((m) => m.id === id)).filter((m): m is MediaItem => !!m)
    if (!items.length) return
    setAdding(true)
    try { await onPick(items) } finally { setAdding(false) }
  }
  return (
    <Modal open onClose={onClose} title={title} size="lg"
      footer={<><span className="mr-auto text-body-sm text-ink-muted">{ids.length ? `${ids.length} picked` : `Pick up to ${max}`}</span><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ids.length || adding} onClick={() => void done()}>{adding ? 'Adding…' : confirm}</Button></>}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the library" aria-label="Search the library" className={cn(fieldBare, 'h-9 w-full pl-8 pr-3 text-body-md')} />
          </label>
          {canAdd && (
            <>
              <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
              <Button variant="secondary" leadingIcon={<Upload size={14} />} disabled={!!busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Upload'}</Button>
            </>
          )}
        </div>
        {busy && <p className="truncate text-body-sm text-ink-muted" role="status">{busy}</p>}
        {broken ? <EmptyState compact icon={<FileText />} title="The library could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={load}>Try again</Button>} />
          : !list ? <div className="skeleton h-48 w-full" />
          : !shown.length ? <EmptyState compact icon={<FileText />} title={list.length ? 'Nothing found' : 'The library is empty'} hint={list.length ? 'Try other words.' : 'Upload the pictures and videos this project uses again and again: they are kept here for every post.'} />
          : (
            <div className="grid max-h-[420px] grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4 md:grid-cols-5">
              {shown.map((m) => {
                const on = ids.includes(m.id)
                return (
                  <button key={m.id} type="button" aria-pressed={on} onClick={() => toggle(m.id)} title={`${m.name} · ${mediaLine(m)}`}
                    className={cn('relative aspect-square overflow-hidden rounded-md border-2 text-left', on ? 'border-primary' : 'border-transparent ring-1 ring-line hover:ring-line-strong')}>
                    <MediaThumb item={m} />
                    {on && <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-on shadow-xs"><Check size={12} /></span>}
                  </button>
                )
              })}
            </div>
          )}
      </div>
    </Modal>
  )
}

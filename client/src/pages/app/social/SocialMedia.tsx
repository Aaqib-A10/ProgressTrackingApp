import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Download, Images, Pencil, Search, Trash2, Upload } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { MediaViewer, type MediaItem as Viewed } from '../../../components/ui/MediaViewer'
import { saveFile } from '../../../lib/fastDownload'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls, fmtAgo, fmtBytes } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { mediaHref, socialApi, type MediaItem, type MediaKind, type StockPhoto } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { Tabs, fieldBare, useNoStrayDrop } from './socialUi'
import { MediaThumb, NoProject, PageHead, ProjectSelect, mediaLine, uploadToLibrary, usePickedProject } from './suiteUi'

/**
 * /app/social/media — the pictures, videos and documents a project uses again and again, kept in one place and
 * added to any post (or a template) from there. "Stock photos" searches free photos and keeps the ones picked
 * in the library, with the photographer's name.
 */

type Tab = 'uploads' | 'stock'
type Kind = '' | MediaKind

export default function SocialMedia() {
  const { addToast } = useToast()
  const picked = usePickedProject()
  const { slug, params, set } = picked
  const tab = (params.get('tab') === 'stock' ? 'stock' : 'uploads') as Tab
  const [list, setList] = useState<MediaItem[] | null>(null)
  const [canAdd, setCanAdd] = useState(false)
  const [stockOn, setStockOn] = useState(true)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Kind>('')
  const [busy, setBusy] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [view, setView] = useState<Viewed | null>(null)
  const [edit, setEdit] = useState<MediaItem | null>(null)
  const [gone, setGone] = useState<MediaItem | null>(null)
  const [broken, setBroken] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [tick, setTick] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  /** The project on screen now: an upload that ends after another project was picked does not land in its list. */
  const here = useRef(slug)
  here.current = slug
  useNoStrayDrop()

  useEffect(() => {
    // What belongs to the project that was on screen goes with it: its list, and any window open on one of its files.
    setList(null); setBroken(false); setView(null); setEdit(null); setGone(null)
    if (!slug) return
    let on = true
    socialApi.media(slug).then((r) => { if (on) { setList(r.media); setCanAdd(r.canAdd); setStockOn(r.stock) } })
      .catch((e) => { if (on) { setBroken(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the library') }) } })
    return () => { on = false }
  }, [slug, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (list ?? []).filter((m) => (!kind || m.kind === kind) && (!q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase()))), [list, q, kind])
  const total = useMemo(() => (list ?? []).reduce((n, m) => n + m.size, 0), [list])

  async function upload(files: File[]) {
    if (!files.length || !slug) return
    if (busy) { addToast({ type: 'error', message: 'Files are still being uploaded: add these when they are done' }); return }
    const into = slug
    const name = picked.projects?.find((p) => p.slug === into)?.name ?? 'the project'
    setBusy('…')
    const kept = await uploadToLibrary(into, files, (message) => addToast({ type: 'error', message }), setBusy)
    if (input.current) input.current.value = ''
    if (!kept.length) return
    if (here.current === into) setList((cur) => [...[...kept].reverse(), ...(cur ?? [])])
    addToast({ type: 'success', message: `${kept.length} file${kept.length === 1 ? '' : 's'} kept in the library of ${name}` })
  }
  async function takeOut(m: MediaItem) {
    if (dropping) return
    setDropping(true)
    try { await socialApi.dropMedia(m.id); setList((cur) => (cur ?? []).filter((x) => x.id !== m.id)); addToast({ type: 'success', message: `${m.name} is out of the library` }); setGone(null) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setDropping(false) }
  }
  const look = (m: MediaItem) => {
    if (m.kind === 'image' || m.kind === 'video') setView({ href: mediaHref(m.id), name: m.name, kind: m.kind, size: fmtBytes(m.size) })
    else if (/\.pdf$/i.test(m.name)) window.open(`${mediaHref(m.id)}?inline=1`, '_blank', 'noopener')
    else void saveFile(mediaHref(m.id), m.name)
  }

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <PageHead title="Media Library" hint="The pictures and videos a project uses again and again, ready for any post.">
        <ProjectSelect picked={picked} />
        {canAdd && tab === 'uploads' && (
          <>
            <input ref={input} type="file" multiple hidden onChange={(e) => void upload(Array.from(e.target.files ?? []))} />
            <Button leadingIcon={<Upload size={15} />} disabled={!!busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Upload'}</Button>
          </>
        )}
      </PageHead>
      {NoProject({ picked }) ?? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Tabs label="Where from" value={tab} onChange={(t) => set({ tab: t === 'uploads' ? null : t })} options={[{ value: 'uploads', label: 'Uploads', count: list?.length }, { value: 'stock', label: 'Stock photos' }]} />
            {tab === 'uploads' && (
              <span className="ml-auto flex flex-wrap items-center gap-2">
                <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} aria-label="Kind of file" className={cn(fieldBare, 'h-9 w-auto px-3 text-body-md')}>
                  <option value="">Every kind</option><option value="image">Pictures</option><option value="video">Videos</option><option value="document">Documents</option>
                </select>
                <label className="relative w-full sm:w-60">
                  <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search the library" className={cn(fieldBare, 'h-9 w-full pl-8 pr-3 text-body-md')} />
                </label>
              </span>
            )}
          </div>

          {tab === 'stock' ? <Stock slug={slug} on={stockOn} canAdd={canAdd} onKept={(m, into) => { if (here.current === into) setList((cur) => [m, ...(cur ?? [])]) }} /> : (
            <div className={cn('rounded-card border bg-card p-3 shadow-xs', over ? 'border-primary bg-primary/5' : 'border-line')}
              onDragOver={(e) => { if (canAdd && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { if (canAdd && e.dataTransfer.files.length) { e.preventDefault(); setOver(false); void upload(Array.from(e.dataTransfer.files)) } }}>
              {busy && <p className="mb-2 truncate text-body-sm text-ink-muted" role="status">Uploading {busy}</p>}
              {broken ? <EmptyState icon={<Images />} title="The library could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={() => setTick((n) => n + 1)}>Try again</Button>} />
                : !list ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton aspect-square w-full" />)}</div>
                : !shown.length ? (
                  <EmptyState guide={!list.length} icon={<Images />} title={list.length ? 'Nothing found' : 'The library is empty'}
                    hint={list.length ? 'Try other words or another kind.' : canAdd ? 'Upload the logo, the product shots and the videos of this project, or drop them here. Files up to 25 MB.' : 'Nobody has kept a file here yet.'}
                    action={!list.length && canAdd ? <Button variant="secondary" leadingIcon={<Upload size={14} />} onClick={() => input.current?.click()}>Upload files</Button> : undefined} />
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {shown.map((m) => (
                        <figure key={m.id} className="group relative">
                          <button type="button" onClick={() => look(m)} title={`${m.name} · ${mediaLine(m)}`} className="block aspect-square w-full overflow-hidden rounded-md border border-line bg-slate-100"><MediaThumb item={m} /></button>
                          <span className="absolute right-1 top-1 flex gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                            <a href={mediaHref(m.id)} aria-label={`Download ${m.name}`} title="Download" className={tile}><Download size={12} /></a>
                            {m.canChange && <button type="button" aria-label={`Rename ${m.name}`} title="Rename" onClick={() => setEdit(m)} className={tile}><Pencil size={12} /></button>}
                            {m.canChange && <button type="button" aria-label={`Take ${m.name} out of the library`} title="Take out of the library" onClick={() => setGone(m)} className={tile}><Trash2 size={12} /></button>}
                          </span>
                          <figcaption className="mt-1 min-w-0">
                            <span className="block truncate text-[12.5px] font-medium text-ink" title={m.name}>{m.name}</span>
                            <span className="block truncate text-[11px] tabular-nums text-ink-muted">{mediaLine(m)}</span>
                            <span className="block truncate text-[11px] text-ink-faint">{m.source === 'STOCK' && m.credit ? <>Photo by {m.creditUrl ? <a href={m.creditUrl} target="_blank" rel="noreferrer noopener" className="hover:underline">{m.credit}</a> : m.credit}</> : <>{m.uploadedBy.name.split(' ')[0]} · {fmtAgo(m.createdAt)}</>}</span>
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                    <p className="mt-3 text-body-sm text-ink-muted">{list.length} file{list.length === 1 ? '' : 's'} · {fmtBytes(total)}{canAdd && ' · drop files anywhere in this box to add them'}</p>
                  </>
                )}
            </div>
          )}
        </>
      )}
      {view && <MediaViewer item={view} onClose={() => setView(null)} />}
      {edit && <Rename item={edit} onClose={() => setEdit(null)} onSaved={(m) => { setList((cur) => (cur ?? []).map((x) => (x.id === m.id ? { ...x, ...m, templates: x.templates } : x))); setEdit(null) }} />}
      {gone && (
        <Modal open onClose={() => setGone(null)} title="Take it out of the library?" size="sm"
          footer={<><Button variant="secondary" onClick={() => setGone(null)}>Keep it</Button><Button variant="danger" disabled={dropping} onClick={() => void takeOut(gone)}>{dropping ? 'Taking it out…' : 'Take it out'}</Button></>}>
          <p className="text-body-md text-ink"><b className="font-medium">{gone.name}</b> is taken out of the library for everyone. Posts that already carry it keep their own copy.</p>
          {gone.templates > 0 && <p className="mt-2 text-body-sm text-warning-ink">{gone.templates === 1 ? 'One template carries' : `${gone.templates} templates carry`} this file: it is taken off {gone.templates === 1 ? 'it' : 'them'} too.</p>}
        </Modal>
      )}
    </div>
  )
}

const tile = 'rounded bg-card/95 p-1 text-ink-muted shadow-xs ring-1 ring-line hover:text-ink'

function Rename({ item, onClose, onSaved }: { item: MediaItem; onClose: () => void; onSaved: (m: MediaItem) => void }) {
  const { addToast } = useToast()
  const ext = /\.[^.]+$/.exec(item.name)?.[0] ?? ''
  const [name, setName] = useState(ext ? item.name.slice(0, -ext.length) : item.name)
  const [busy, setBusy] = useState(false)
  async function save() {
    if (!name.trim() || busy) return
    setBusy(true)
    try { onSaved((await socialApi.renameMedia(item.id, name.trim())).item) } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not rename it') }) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title="Rename the file" size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !name.trim()} onClick={() => void save()}>Save</Button></>}>
      <label className="block">
        <span className="mb-1 block text-body-sm font-medium text-ink">Name</span>
        <span className="flex items-center gap-1.5"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={190} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} className={fieldCls} />{ext && <span className="shrink-0 text-body-md text-ink-muted">{ext}</span>}</span>
      </label>
    </Modal>
  )
}

/** Free photos to search. Only the words typed leave Metriq; a photo picked is copied into the library with its photographer's name. */
function Stock({ slug, on, canAdd, onKept }: { slug: string; on: boolean; canAdd: boolean; onKept: (m: MediaItem, into: string) => void }) {
  const { addToast } = useToast()
  const [q, setQ] = useState('')
  const [asked, setAsked] = useState('')
  const [photos, setPhotos] = useState<StockPhoto[] | null>(null)
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [off, setOff] = useState(!on)
  const [saving, setSaving] = useState<number | null>(null)
  const [kept, setKept] = useState<number[]>([])
  useEffect(() => { setOff(!on) }, [on])
  const now = useRef(slug)
  now.current = slug
  // "Kept" is said of this project's library: in another project the same photo can be kept again.
  useEffect(() => { setKept([]) }, [slug])

  async function search(words: string, p: number) {
    if (!words.trim()) return
    setLoading(true)
    try {
      const r = await socialApi.stock(words.trim(), p)
      if (!r.on) { setOff(true); return }
      setPhotos((cur) => (p === 1 ? r.photos : [...(cur ?? []), ...r.photos]))
      setMore(r.more); setPage(p); setAsked(words.trim())
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The photos could not be searched') }) } finally { setLoading(false) }
  }
  async function keep(p: StockPhoto) {
    if (saving != null) return
    setSaving(p.id)
    const into = slug
    try { onKept((await socialApi.saveStock(into, p.id)).item, into); if (now.current === into) setKept((k) => [...k, p.id]); addToast({ type: 'success', message: `Kept in the library, photo by ${p.credit}` }) } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The photo could not be kept') }) } finally { setSaving(null) }
  }

  if (off) return <Card><EmptyState icon={<Images />} title="Stock photos are not set up" hint="Free stock photos are not switched on for this Metriq yet. Whoever looks after the server can switch them on; until then, upload your own pictures on the Uploads tab." /></Card>
  return (
    <Card>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void search(q, 1) }}>
        <label className="relative min-w-0 flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} placeholder="Search free photos: office, laptop, team…" aria-label="Search free photos" className={cn(fieldBare, 'h-9 w-full pl-8 pr-3 text-body-md')} />
        </label>
        <Button type="submit" disabled={loading || !q.trim()}>{loading && page === 1 ? 'Searching…' : 'Search'}</Button>
      </form>
      {!photos ? <p className="mt-6 pb-4 text-center text-body-md text-ink-muted">Search millions of free photos. The ones you keep go into this project's library.</p>
        : !photos.length ? <EmptyState compact icon={<Images />} title={`No photo for "${asked}"`} hint="Try other words, in English." />
        : (
          <>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {photos.map((p) => {
                const has = kept.includes(p.id)
                return (
                  <figure key={p.id} className="group relative">
                    <span className="block aspect-[4/3] w-full overflow-hidden rounded-md border border-line bg-slate-100">{p.thumb && <img src={p.thumb} alt={p.alt || `Photo by ${p.credit}`} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-full w-full object-cover" />}</span>
                    {canAdd && (
                      <span className="absolute inset-x-1.5 top-1.5 flex justify-end">
                        <Button size="sm" variant={has ? 'secondary' : 'primary'} disabled={has || saving === p.id} leadingIcon={has ? <Check size={13} /> : undefined} onClick={() => void keep(p)} className={cn(!has && 'opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100', saving === p.id && 'opacity-100')}>{has ? 'In the library' : saving === p.id ? 'Keeping…' : 'Keep in library'}</Button>
                      </span>
                    )}
                    <figcaption className="mt-1 truncate text-[11.5px] text-ink-muted">Photo by <a href={p.creditUrl} target="_blank" rel="noreferrer noopener" className="font-medium text-ink hover:underline">{p.credit}</a> · {p.width} × {p.height}</figcaption>
                  </figure>
                )
              })}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-body-sm text-ink-muted">Photos provided by <a href="https://www.pexels.com" target="_blank" rel="noreferrer noopener" className="font-medium text-primary-ink hover:underline">Pexels</a>, free to use.</p>
              {more && <Button variant="secondary" disabled={loading} onClick={() => void search(asked, page + 1)}>{loading ? 'Loading…' : 'More photos'}</Button>}
            </div>
          </>
        )}
    </Card>
  )
}

import { eachAtOnce } from '../../../lib/pieces'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronRight, Download, Eye, File as FileIcon, ScrollText, FileImage, FileSpreadsheet, FileText, Folder, FolderInput, FolderPlus, Globe, History, Link2, Lock, MoreHorizontal, Paperclip, Pencil, RotateCcw, Search, Share2, Trash2, Upload, Users, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtAgo, fmtBytes, fmtDateTime } from '../../../components/projects/pmUi'
import { MAX_FILE_BYTES, errMsg, projectsApi, sendProjectFile, type FileCategory, type FileStatus, type FilesListing, type NameTaken, type PmFileItem, type PmFolderItem, type TrashItem } from '../../../lib/projectsApi'
import { ApprovedBy, CategoriesDialog, CategoryChip, FilterBar, FloatingMenu, MenuButton, STATUSES, StatusPicker, statusChoices, statusOf, whenLabel } from './FileStatus'
import { LockDialog, OutsideLinksDialog, ShareDialog, VersionsDialog, apiUrl, type ItemRef } from './FileSharing'
import { saveFile } from '../../../lib/fastDownload'
import { SmartVideo } from '../../../components/ui/SmartVideo'
import { cn } from '../../../lib/cn'
import { flagOn } from '../../../lib/flags'
import { docsApi } from '../../../lib/pmDocsApi'
import { AlreadyHere, CopiesBar, FilesAlreadyHere, askNames } from './Copies'

/**
 * The Files tab of a project: its own folders, files and links (case studies, proposals,
 * contracts), seen only by the project's members. ?folder=<id> in the URL is the open folder, so
 * a folder can be shared as a link. Files attached to tasks show in "From tasks", read only.
 * A folder can be locked to chosen people; a file or folder can be shared with colleagues outside
 * the project, or (switch on) opened by a link by someone outside the company. Files keep versions.
 */

const TASKS = 'tasks'

export function TypeIcon({ item, size = 18 }: { item: Pick<PmFileItem, 'kind' | 'ext'>; size?: number }) {
  if (item.kind === 'LINK') return <Link2 size={size} className="text-teal-ink" />
  if (item.kind === 'DOC') return <ScrollText size={size} className="text-primary-ink" />
  if (item.ext === 'pdf') return <FileText size={size} className="text-danger-ink" />
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(item.ext)) return <FileImage size={size} className="text-primary-ink" />
  if (['xls', 'xlsx', 'csv'].includes(item.ext)) return <FileSpreadsheet size={size} className="text-success-ink" />
  if (['doc', 'docx', 'txt', 'rtf', 'ppt', 'pptx', 'md'].includes(item.ext)) return <FileText size={size} className="text-primary-ink" />
  return <FileIcon size={size} className="text-ink-muted" />
}

type Editing = { kind: 'file'; item: PmFileItem } | { kind: 'folder'; item: PmFolderItem }

export function FilesView({ projectKey }: { projectKey: string }) {
  const { addToast } = useToast()
  const [params, setParams] = useSearchParams()
  const folder = params.get('folder')
  const status = params.get('status') as FileStatus | 'NONE' | null
  const category = params.get('category')
  // A period: what was added or changed then (Today, This week, This month, Last 3 months, or days picked).
  const range = params.get('range')
  const start = params.get('start')
  const end = params.get('end')
  const when = whenLabel(range, start, end)
  const [data, setData] = useState<FilesListing | null>(null)
  const [error, setError] = useState('')
  // What is searched is in the address, so coming back from a document finds the same list.
  const asked = (params.get('find') ?? '').trim()
  const [q, setQ] = useState(asked)
  const [search, setSearch] = useState(asked)
  const [busy, setBusy] = useState<string>('')
  const [dragOver, setDragOver] = useState(false)
  const [newFolder, setNewFolder] = useState(false)
  const [newDoc, setNewDoc] = useState(false)
  const navigate = useNavigate()
  const openDoc = (id: string) => navigate(`/app/projects/${projectKey}/docs/${id}`)
  const [newLink, setNewLink] = useState(false)
  // Something of that name is in the project already: the person says what to do.
  const [taken, setTaken] = useState<NameTaken | null>(null)
  const [again, setAgain] = useState<{ files: File[]; rest: File[]; taken: NameTaken[] } | null>(null)
  const [round, setRound] = useState(0)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [moving, setMoving] = useState<Editing | null>(null)
  const [deleting, setDeleting] = useState<Editing | null>(null)
  const [preview, setPreview] = useState<PmFileItem | null>(null)
  const [trashOpen, setTrashOpen] = useState(false)
  const [sharing, setSharing] = useState<ItemRef | null>(null)
  const [linking, setLinking] = useState<ItemRef | null>(null)
  const [locking, setLocking] = useState<PmFolderItem | null>(null)
  const [versions, setVersions] = useState<PmFileItem | null>(null)
  const [managing, setManaging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const n = ++seq.current
    try {
      const r = await projectsApi.files(projectKey, search || status || category || when ? { q: search, status, category, ...(when ? { range, start, end } : {}) } : { folder })
      if (n === seq.current) { setData(r); setError('') }
    } catch (e) {
      if (n !== seq.current) return
      // The open folder was deleted by someone else: go back to the top.
      if (folder && /does not exist/.test(errMsg(e))) { openFolder(null); return }
      setError(errMsg(e, 'Could not load the files'))
    }
  }, [projectKey, folder, search, status, category, when]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setTimeout(() => setSearch(q.trim()), 300); return () => clearTimeout(t) }, [q])
  useEffect(() => {
    if (search === asked) return
    setParams((p) => { const n = new URLSearchParams(p); if (search) n.set('find', search); else n.delete('find'); return n }, { replace: true })
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps
  // The address changed by itself (back and forward): the search box follows it.
  useEffect(() => { if (asked !== search) { setQ(asked); setSearch(asked) } }, [asked]) // eslint-disable-line react-hooks/exhaustive-deps

  function openFolder(id: string | null) {
    const n = new URLSearchParams(params)
    if (id) n.set('folder', id); else n.delete('folder')
    n.delete('status'); n.delete('category'); n.delete('range'); n.delete('start'); n.delete('end'); n.delete('find')
    setParams(n, { replace: false })
    setQ(''); setSearch('')
  }
  /** Filter by status or category (across every folder). */
  function setFilter(key: 'status' | 'category', value: string | null) {
    const n = new URLSearchParams(params)
    if (value) n.set(key, value); else n.delete(key)
    n.delete('folder')
    setParams(n, { replace: true })
  }
  /** Filter by when it was added or changed (across every folder). */
  function setRange(r: string | null, from?: string, to?: string) {
    const n = new URLSearchParams(params)
    n.delete('range'); n.delete('start'); n.delete('end')
    if (r) { n.set('range', r); if (r === 'custom' && from && to) { n.set('start', from); n.set('end', to) } }
    n.delete('folder')
    setParams(n, { replace: true })
  }

  const filtered = !!search || !!status || !!category || !!when
  const inTasks = folder === TASKS && !filtered
  // While a category is picked, new files go to the top of Files, in that category.
  const pickedCategory = category && category !== 'NONE' ? data?.categories.find((c) => c.id === category) ?? null : null
  const canAdd = !!data?.perms.canAdd && !inTasks && !search && !status && (!category || !!pickedCategory)
  const here = inTasks || category ? null : folder
  const intoCategory = async (f: PmFileItem) => { if (pickedCategory) await projectsApi.updateFile(f.id, { categoryId: pickedCategory.id }) }

  const makeDoc = async (name: string) => { const r = await docsApi.create(projectKey, { name, folderId: here, categoryId: pickedCategory?.id ?? null }); openDoc(r.file.id) }

  async function uploadMany(all: File[]) {
    if (!all.length || !canAdd) return
    const list = all.filter((f) => f.size <= MAX_FILE_BYTES || (addToast({ type: 'error', message: `${f.name} is over 250 MB` }), false))
    if (!list.length) return
    // The same file (name and size), or one of that name in this very folder: ask first.
    const found = await askNames(projectKey, 'FILE', [...new Set(list.map((f) => f.name))])
    const hit = new Map<File, NameTaken>()
    for (const f of list) { const t = found.find((x) => x.name === f.name && (x.file.size === f.size || x.file.folderId === here)); if (t) hit.set(f, t) }
    if (hit.size) setAgain({ files: list, rest: list.filter((f) => !hit.has(f)), taken: [...hit.values()] })
    else await sendMany(list)
  }

  async function sendMany(list: File[]) {
    // Three files go up side by side (each big one in pieces, several at once: lib/pieces.ts); progress counts bytes.
    const total = list.reduce((n, f) => n + f.size, 0) || 1
    const sent = new Map<File, number>()
    let finished = 0
    const show = () => setBusy(`Uploading ${list.length === 1 ? list[0].name : `${list.length} files, ${finished} done`} (${Math.round(([...sent.values()].reduce((a, b) => a + b, 0) / total) * 100)}%)`)
    show()
    await eachAtOnce(list, 3, async (f) => {
      try { await intoCategory(await sendProjectFile(f, { key: projectKey, folderId: here }, (p) => { sent.set(f, p * f.size); show() })) } catch (e) { addToast({ type: 'error', message: `${f.name}: ${errMsg(e, 'upload failed')}` }) }
      sent.set(f, f.size)
      finished++
      show()
    })
    setBusy('')
    setRound((n) => n + 1)
    await load()
  }

  async function act(fn: () => Promise<unknown>, ok?: string) {
    try { await fn(); if (ok) addToast({ type: 'success', message: ok }); await load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }

  if (error) return <p className="rounded-card border border-danger/30 bg-danger/5 p-4 text-body-md text-danger-ink">{error}</p>
  if (!data) return <div className="h-48 animate-pulse rounded-card bg-slate-100" />

  const empty = !data.folders.length && !data.files.length && !(data.taskFiles && !folder && !filtered)
  const filterWords = [search && `"${search}"`, category && (category === 'NONE' ? 'no category' : pickedCategory?.name), status && (status === 'NONE' ? 'no status' : statusOf(status)?.label), when].filter(Boolean).join(' · ')

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Folder" className="flex min-w-0 flex-wrap items-center gap-1 text-body-md">
          <button type="button" onClick={() => openFolder(null)} className={cn('rounded px-1 font-medium', data.path.length || filtered ? 'text-ink-muted hover:text-ink' : 'text-ink')}>Files</button>
          {!filtered && data.path.map((p, i) => (
            <span key={p.id} className="flex items-center gap-1">
              <ChevronRight size={14} className="text-ink-faint" />
              <button type="button" onClick={() => openFolder(p.id)} className={cn('flex max-w-[220px] items-center gap-1 truncate rounded px-1 font-medium', i === data.path.length - 1 ? 'text-ink' : 'text-ink-muted hover:text-ink')}>{i === data.path.length - 1 && data.folder?.locked && <Lock size={12} className="shrink-0 text-ink-muted" />}<span className="truncate">{p.name}</span></button>
            </span>
          ))}
          {filtered && <span className="flex items-center gap-1"><ChevronRight size={14} className="text-ink-faint" /><span className="font-medium text-ink">{search ? 'Search: ' : ''}{filterWords}</span></span>}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names, notes, tags, words in PDFs" aria-label="Search files" className={cn(fieldCls, 'h-8 pl-8 text-[12.5px]')} />
            {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"><X size={13} /></button>}
          </div>
          {canAdd && <Button size="sm" variant="secondary" leadingIcon={<FolderPlus size={15} />} onClick={() => setNewFolder(true)}>New folder</Button>}
          {canAdd && flagOn('project-docs') && <Button size="sm" variant="secondary" leadingIcon={<ScrollText size={15} />} onClick={() => setNewDoc(true)} title="Write a document here, in Metriq's own editor">New document</Button>}
          {canAdd && <Button size="sm" variant="secondary" leadingIcon={<Link2 size={15} />} onClick={() => setNewLink(true)}>Add link</Button>}
          {canAdd && <Button size="sm" leadingIcon={<Upload size={15} />} onClick={() => fileInput.current?.click()} disabled={!!busy}>Upload</Button>}
          <Button size="sm" variant="ghost" leadingIcon={<Trash2 size={15} />} onClick={() => setTrashOpen(true)}>Trash{data.trashCount ? ` (${data.trashCount})` : ''}</Button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ''; uploadMany(l) }} />
        </div>
      </div>

      {!inTasks && (
        <FilterBar
          categories={data.categories} status={status} category={category} canAddCategory={data.perms.canAdd && data.project.status === 'ACTIVE'}
          onStatus={(v) => setFilter('status', v)} onCategory={(v) => setFilter('category', v)} onManage={() => setManaging(true)}
          range={when ? range : null} start={start} end={end} onRange={setRange}
        />
      )}
      {when && !inTasks && data.filter.range && (
        <p className="text-body-sm text-ink-muted" role="status">
          <b className="font-medium tabular-nums text-ink">{data.files.length}{data.files.length >= 500 ? '+' : ''}</b> item{data.files.length === 1 ? '' : 's'} added or changed · {when} · from every folder
        </p>
      )}
      {pickedCategory && canAdd && <p className="text-body-sm text-ink-muted">Showing <b className="font-medium text-ink">{pickedCategory.name}</b> from every folder. Files you upload or links you add now go into this category.</p>}

      {!inTasks && <CopiesBar projectKey={projectKey} canTidy={data.perms.canAdd && data.project.status === 'ACTIVE'} stamp={`${round}|${data.trashCount}|${data.categories.map((c) => c.count).join()}`} onChanged={load} />}

      {busy && <p className="rounded-lg border border-primary/25 bg-primary/[0.05] px-3 py-2 text-body-sm text-primary-ink">{busy}</p>}
      {data.project.status !== 'ACTIVE' && <p className="text-body-sm text-ink-muted">This project is archived: its files can be opened, not changed.</p>}

      {/* List (also the drop zone) */}
      <div
        onDragOver={(e) => { if (canAdd && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragOver(true) } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false) }}
        onDrop={(e) => { if (!canAdd) return; e.preventDefault(); setDragOver(false); uploadMany(Array.from(e.dataTransfer.files)) }}
        className={cn('relative overflow-hidden rounded-card border bg-card', dragOver ? 'border-primary ring-[3px] ring-primary/15' : 'border-line')}
      >
        {dragOver && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-primary/[0.06] text-body-md font-semibold text-primary-ink"><Upload size={18} className="mr-2" /> Drop to upload here</div>}
        {empty ? (
          <div className="flex flex-col items-center gap-2 py-14 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-ink-muted"><Folder size={20} /></span>
            <p className="text-body-md font-medium text-ink">{search ? 'Nothing matches that search' : filtered ? 'No file here yet' : inTasks ? 'No task has a file yet' : folder ? 'This folder is empty' : 'No files yet'}</p>
            {!filtered && canAdd && <p className="text-body-sm text-ink-muted">Drag files here, or use Upload. Make folders for case studies, proposals, contracts and designs.</p>}
            {!filtered && !canAdd && !inTasks && <p className="text-body-sm text-ink-muted">Files the team saves for this project will appear here.</p>}
          </div>
        ) : (
          <table className="w-full table-fixed text-left text-body-md">
            <thead className="border-b border-line bg-slate-50 text-[12px] font-medium text-ink-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                {!inTasks && <th className="hidden w-40 px-3 py-2 font-medium sm:table-cell">Status</th>}
                {/* Below 1500 px of window this column gives its room to the name, and says its piece on a line under it. */}
                <th className="hidden w-44 px-3 py-2 font-medium min-[1500px]:table-cell">{inTasks ? 'Task' : 'Added by'}</th>
                <th className="hidden w-32 px-3 py-2 font-medium sm:table-cell">Changed</th>
                <th className="hidden w-20 px-3 py-2 text-right font-medium sm:table-cell">Size</th>
                <th className="w-36 px-3 py-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {!folder && !filtered && data.taskFiles > 0 && (
                <tr className="group hover:bg-slate-50">
                  <td className="px-4 py-2.5" colSpan={6}>
                    <button type="button" onClick={() => openFolder(TASKS)} className="flex items-center gap-2.5 text-left">
                      <Paperclip size={18} className="text-ink-muted" />
                      <span className="font-medium text-ink">From tasks</span>
                      <span className="text-body-sm text-ink-muted">{data.taskFiles} file{data.taskFiles === 1 ? '' : 's'} attached to tasks</span>
                    </button>
                  </td>
                </tr>
              )}
              {data.folders.map((f) => (
                <tr key={f.id} className="group hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    {/* max-w-full: a button is as wide as what is in it, so without it a long name runs over the next columns. */}
                    <button type="button" onClick={() => openFolder(f.id)} className="flex min-w-0 max-w-full items-center gap-2.5 text-left">
                      <span className="relative shrink-0">
                        <Folder size={18} className="fill-yellow-muted text-yellow-vivid" />
                        {f.locked && <Lock size={10} strokeWidth={2.75} className="absolute -bottom-0.5 -right-1 rounded-sm bg-card text-ink" aria-label="Locked" />}
                      </span>
                      <span className="min-w-0 font-medium text-ink line-clamp-2 break-words" title={f.name}>{f.name}</span>
                      <span className="shrink-0 text-body-sm text-ink-faint">{f.items} item{f.items === 1 ? '' : 's'}</span>
                      <SharedBadges shares={f.shares} links={f.links} />
                    </button>
                    {f.location !== undefined && <p className="ml-7 truncate text-body-sm text-ink-muted">in {f.location || 'Files'}</p>}
                    <p className="ml-7 mt-0.5 truncate text-body-sm text-ink-muted min-[1500px]:hidden">Added by {f.createdBy.name}</p>
                  </td>
                  <td className="hidden px-3 py-2.5 sm:table-cell" />
                  <td className="hidden px-3 py-2.5 min-[1500px]:table-cell"><Who person={f.createdBy} /></td>
                  <td className="hidden px-3 py-2.5 text-body-sm text-ink-muted sm:table-cell" title={fmtDateTime(f.updatedAt)}>{fmtAgo(f.updatedAt)}</td>
                  <td className="hidden px-3 py-2.5 sm:table-cell" />
                  <td className="px-3 py-2.5">
                    <Actions>
                      {f.canShare && <Act label="Share with colleagues" onClick={() => setSharing({ folderId: f.id, name: f.name })}><Share2 size={15} /></Act>}
                      <MoreMenu label={`More for ${f.name}`} items={[
                        f.canEdit && { label: 'Rename', icon: <Pencil size={14} />, onClick: () => setEditing({ kind: 'folder', item: f }) },
                        (f.canLock || f.locked) && { label: 'Who can open', icon: <Lock size={14} />, onClick: () => setLocking(f) },
                        f.canLink && data.perms.linksOn && { label: 'Link for outside people', icon: <Globe size={14} />, onClick: () => setLinking({ folderId: f.id, name: f.name }) },
                        f.canMove && { label: 'Move', icon: <FolderInput size={14} />, onClick: () => setMoving({ kind: 'folder', item: f }) },
                        f.canDelete && { label: 'Delete', icon: <Trash2 size={14} />, onClick: () => setDeleting({ kind: 'folder', item: f }), danger: true },
                      ]} />
                    </Actions>
                  </td>
                </tr>
              ))}
              {data.files.map((f) => (
                <tr key={f.id} className="group hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <button type="button" onClick={() => (f.kind === 'DOC' ? openDoc(f.id) : f.kind === 'LINK' ? window.open(f.url!, '_blank', 'noopener,noreferrer') : f.previewUrl ? setPreview(f) : void saveFile(apiUrl(f.downloadUrl!), f.name))} className="flex min-w-0 max-w-full items-center gap-2.5 text-left">
                      <span className="shrink-0"><TypeIcon item={f} /></span>
                      <span className="min-w-0 font-medium text-ink line-clamp-2 break-words" title={f.name}>{f.name}</span>
                      <CategoryChip category={f.category} onClick={() => f.category && setFilter('category', f.category.id)} />
                      {f.version > 1 && <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-[11px] font-semibold tabular-nums text-ink-muted" title={`Version ${f.version}`}>v{f.version}</span>}
                      <SharedBadges shares={f.shares} links={f.links} />
                    </button>
                    {!f.task && f.status && <div className="ml-7 mt-1 sm:hidden"><StatusPicker file={f} projectKey={projectKey} onChanged={load} /></div>}
                    {f.match && <p className="ml-7 mt-0.5 line-clamp-2 text-body-sm text-ink-muted"><span className="font-medium text-ink">In the file:</span> {f.match}</p>}
                    {(f.description || f.tags.length > 0 || f.location !== undefined) && (
                      <div className="ml-7 mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-body-sm text-ink-muted">
                        {f.location !== undefined && <span className="truncate">in {f.location || 'Files'}</span>}
                        {f.description && <span className="truncate">{f.description}</span>}
                        {f.tags.map((t) => <button key={t} type="button" onClick={() => setQ(t)} className="rounded-full bg-slate-100 px-2 py-px text-[11px] font-medium text-ink-muted hover:text-ink">{t}</button>)}
                      </div>
                    )}
                    <p className="ml-7 mt-0.5 truncate text-body-sm text-ink-muted min-[1500px]:hidden">{f.task ? <><span className="font-mono">{f.task.code}</span> {f.task.title}</> : `Added by ${f.uploadedBy.name}`}</p>
                  </td>
                  {!inTasks && <td className="hidden px-3 py-2.5 sm:table-cell">{!f.task && <StatusPicker file={f} projectKey={projectKey} onChanged={load} />}</td>}
                  <td className="hidden px-3 py-2.5 min-[1500px]:table-cell">{f.task ? <span className="block truncate text-body-sm"><span className="font-mono text-ink-muted">{f.task.code}</span> {f.task.title}</span> : <Who person={f.uploadedBy} />}</td>
                  <td className="hidden px-3 py-2.5 text-body-sm text-ink-muted sm:table-cell" title={fmtDateTime(f.updatedAt)}>{fmtAgo(f.updatedAt)}</td>
                  <td className="hidden px-3 py-2.5 text-right text-body-sm tabular-nums text-ink-muted sm:table-cell">{f.kind === 'LINK' ? 'Link' : f.kind === 'DOC' ? `${(f.doc?.words ?? 0).toLocaleString()} words` : fmtBytes(f.size)}</td>
                  <td className="px-3 py-2.5">
                    <Actions>
                      {f.kind === 'DOC' && <Act label="Open" onClick={() => openDoc(f.id)}><Eye size={15} /></Act>}
                      {f.previewUrl && <Act label="Open" onClick={() => setPreview(f)}><Eye size={15} /></Act>}
                      {f.downloadUrl && <a href={apiUrl(f.downloadUrl)} title="Download" aria-label={`Download ${f.name}`} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><Download size={15} /></a>}
                      {f.kind === 'LINK' && <a href={f.url!} target="_blank" rel="noreferrer noopener" title="Open link" aria-label={`Open ${f.name}`} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><Link2 size={15} /></a>}
                      {f.canShare && <Act label="Share with colleagues" onClick={() => setSharing({ fileId: f.id, name: f.name })}><Share2 size={15} /></Act>}
                      {!f.task && <MoreMenu label={`More for ${f.name}`} items={[
                        f.canEdit && { label: 'Details', icon: <Pencil size={14} />, onClick: () => setEditing({ kind: 'file', item: f }) },
                        f.kind === 'FILE' && { label: f.canVersion ? 'Versions / upload new' : 'Versions', icon: <History size={14} />, onClick: () => setVersions(f) },
                        f.canLink && data.perms.linksOn && { label: 'Link for outside people', icon: <Globe size={14} />, onClick: () => setLinking({ fileId: f.id, name: f.name }) },
                        f.canMove && { label: 'Move', icon: <FolderInput size={14} />, onClick: () => setMoving({ kind: 'file', item: f }) },
                        f.canDelete && { label: 'Delete', icon: <Trash2 size={14} />, onClick: () => setDeleting({ kind: 'file', item: f }), danger: true },
                      ]} />}
                    </Actions>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {inTasks && <p className="text-body-sm text-ink-muted">These are the files attached to this project's tasks. Add or remove them in the task itself.</p>}

      {newDoc && <NameDialog title="New document" label="Name of the document" placeholder="e.g. Home page copy" onClose={() => setNewDoc(false)} onSave={async (name) => { const [t] = await askNames(projectKey, 'DOC', [name]); if (t) { setNewDoc(false); setTaken(t) } else await makeDoc(name) }} />}
      {taken && <AlreadyHere taken={taken} onClose={() => setTaken(null)} onOpen={openDoc} onAnother={() => makeDoc(taken.name)} />}
      {again && <FilesAlreadyHere taken={again.taken} total={again.files.length} onClose={() => setAgain(null)}
        onSkip={() => { const { rest } = again; setAgain(null); void sendMany(rest) }}
        onAll={() => { const all = again.files; setAgain(null); void sendMany(all) }} />}
      {newFolder && <NameDialog title="New folder" label="Folder name" placeholder="e.g. Case studies" onClose={() => setNewFolder(false)} onSave={async (name) => { await projectsApi.createFolder(projectKey, name, here); setNewFolder(false); await load() }} />}
      {newLink && <LinkDialog onClose={() => setNewLink(false)} onSave={async (b) => { const r = await projectsApi.addLink(projectKey, { ...b, folderId: here }); await intoCategory(r.file); setNewLink(false); await load() }} />}
      {editing?.kind === 'folder' && <NameDialog title="Rename folder" label="Folder name" initial={editing.item.name} onClose={() => setEditing(null)} onSave={async (name) => { await projectsApi.updateFolder(editing.item.id, { name }); setEditing(null); await load() }} />}
      {editing?.kind === 'file' && <DetailsDialog file={editing.item} categories={data.categories} onClose={() => setEditing(null)} onSave={async (b) => { await projectsApi.updateFile(editing.item.id, b); setEditing(null); await load() }} />}
      {moving && <MoveDialog projectKey={projectKey} moving={moving} onClose={() => setMoving(null)} onMove={async (to) => {
        await (moving.kind === 'folder' ? projectsApi.updateFolder(moving.item.id, { parentId: to }) : projectsApi.updateFile(moving.item.id, { folderId: to }))
        setMoving(null); addToast({ type: 'success', message: `Moved "${moving.item.name}"` }); await load()
      }} />}
      {deleting && (
        <Modal open onClose={() => setDeleting(null)} title={`Delete "${deleting.item.name}"?`} size="sm" footer={<><Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button><Button variant="danger" onClick={() => { const d = deleting; setDeleting(null); act(() => (d.kind === 'folder' ? projectsApi.trashFolder(d.item.id) : projectsApi.trashFile(d.item.id)), `"${d.item.name}" moved to the Trash`) }}>Move to Trash</Button></>}>
          <p className="text-body-md text-ink">{deleting.kind === 'folder' ? 'The folder and everything in it go to the Trash.' : 'It goes to the Trash.'} It can be put back for 30 days, then it is deleted for good.</p>
        </Modal>
      )}
      {preview && <PreviewDialog file={preview} onClose={() => setPreview(null)} />}
      {trashOpen && <TrashDialog projectKey={projectKey} onClose={() => setTrashOpen(false)} onChanged={load} />}
      {sharing && <ShareDialog item={sharing} onClose={() => setSharing(null)} onChanged={load} />}
      {linking && <OutsideLinksDialog item={linking} onClose={() => setLinking(null)} onChanged={load} />}
      {locking && <LockDialog folder={locking} onClose={() => setLocking(null)} onChanged={load} />}
      {versions && <VersionsDialog file={versions} onClose={() => setVersions(null)} onChanged={load} />}
      {managing && <CategoriesDialog projectKey={projectKey} categories={data.categories} onClose={() => setManaging(false)} onChanged={load} />}
    </div>
  )
}

/** Who else has it: colleagues it is shared with, outside links that work. */
export function SharedBadges({ shares, links }: { shares: number; links: number }) {
  if (!shares && !links) return null
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-ink-faint">
      {shares > 0 && <span className="flex items-center gap-0.5" title={`Shared with ${shares} ${shares === 1 ? 'colleague' : 'colleagues'}`}><Users size={12} />{shares}</span>}
      {links > 0 && <span className="flex items-center gap-0.5" title={`${links} outside link${links === 1 ? '' : 's'} working`}><Globe size={12} />{links}</span>}
    </span>
  )
}

type MenuItem = { label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean }
/** The less used actions of a row, in a small menu. */
export function MoreMenu({ label, items }: { label: string; items: (MenuItem | false | null | undefined)[] }) {
  // Drawn over the page, so the list's edges never cut it off (the list hides what overflows it).
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const shown = items.filter((x): x is MenuItem => !!x)
  if (!shown.length) return null
  return (
    <>
      <button type="button" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} title="More" aria-label={label} aria-haspopup="menu" aria-expanded={!!anchor} className={cn('flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink', anchor && 'bg-slate-100 text-ink')}><MoreHorizontal size={15} /></button>
      {anchor && (
        <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)} width={210}>
          {shown.map((m, i) => (
            <span key={m.label}>
              {m.danger && i > 0 && <div className="my-1 border-t border-line" />}
              <MenuButton danger={m.danger} onClick={() => { setAnchor(null); m.onClick() }}><span className={m.danger ? '' : 'text-ink-muted'}>{m.icon}</span>{m.label}</MenuButton>
            </span>
          ))}
        </FloatingMenu>
      )}
    </>
  )
}

export function Who({ person }: { person: { id: string; name: string } }) {
  return <span className="flex min-w-0 items-center gap-2 text-body-sm text-ink-muted"><PersonAvatar person={person} size={20} /><span className="truncate">{person.name}</span></span>
}
export function Actions({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center justify-end gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">{children}</div>
}
export function Act({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} title={label} aria-label={label} className={cn('flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100', danger ? 'hover:text-danger-ink' : 'hover:text-ink')}>{children}</button>
}

function useSaving(addToastFallback = 'Could not save') {
  const { addToast } = useToast()
  const [saving, setSaving] = useState(false)
  const run = async (fn: () => Promise<void>) => {
    setSaving(true)
    try { await fn() } catch (e) { addToast({ type: 'error', message: errMsg(e, addToastFallback) }) } finally { setSaving(false) }
  }
  return { saving, run }
}

export function NameDialog({ title, label, placeholder, initial = '', onClose, onSave }: { title: string; label: string; placeholder?: string; initial?: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState(initial)
  const { saving, run } = useSaving()
  const submit = () => name.trim() && run(() => onSave(name.trim()))
  return (
    <Modal open onClose={onClose} title={title} size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} disabled={!name.trim() || saving}>Save</Button></>}>
      <label className="block text-body-sm font-medium text-ink">{label}
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder={placeholder} maxLength={120} className={cn(fieldCls, 'mt-1.5')} />
      </label>
    </Modal>
  )
}

export function LinkDialog({ onClose, onSave }: { onClose: () => void; onSave: (b: { url: string; name?: string; description?: string }) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const { saving, run } = useSaving()
  const ok = /^https?:\/\/\S+\.\S+/i.test(url.trim())
  return (
    <Modal open onClose={onClose} title="Add a link" size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => run(() => onSave({ url: url.trim(), name: name.trim() || undefined, description: description.trim() || undefined }))} disabled={!ok || saving}>Add link</Button></>}>
      <div className="space-y-3">
        <label className="block text-body-sm font-medium text-ink">Web address
          <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/..." className={cn(fieldCls, 'mt-1.5')} />
        </label>
        <label className="block text-body-sm font-medium text-ink">Name <span className="font-normal text-ink-muted">(optional)</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Figma design" maxLength={200} className={cn(fieldCls, 'mt-1.5')} />
        </label>
        <label className="block text-body-sm font-medium text-ink">Note <span className="font-normal text-ink-muted">(optional)</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} className={cn(fieldCls, 'mt-1.5')} />
        </label>
      </div>
    </Modal>
  )
}

export function DetailsDialog({ file, categories, onClose, onSave }: {
  file: PmFileItem
  /** The project's categories (members); absent where they cannot be chosen (shared with me). */
  categories?: FileCategory[]
  onClose: () => void
  onSave: (b: { name: string; description: string | null; tags: string[]; url?: string; status?: FileStatus | null; categoryId?: string | null }) => Promise<void>
}) {
  const [name, setName] = useState(file.name)
  const [status, setStatus] = useState<FileStatus | ''>(file.status ?? '')
  const [categoryId, setCategoryId] = useState(file.category?.id ?? '')
  const choices = statusChoices(file)
  const [description, setDescription] = useState(file.description ?? '')
  const [tags, setTags] = useState(file.tags.join(', '))
  const [url, setUrl] = useState(file.url ?? '')
  const { saving, run } = useSaving()
  const tagList = tags.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 20)
  return (
    <Modal open onClose={onClose} title="Details" size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => run(() => onSave({
      name: name.trim(), description: description.trim() || null, tags: tagList, ...(file.kind === 'LINK' ? { url: url.trim() } : {}),
      ...((status || null) !== (file.status ?? null) ? { status: status || null } : {}),
      ...(categories && (categoryId || null) !== (file.category?.id ?? null) ? { categoryId: categoryId || null } : {}),
    }))} disabled={!name.trim() || saving}>Save</Button></>}>
      <div className="space-y-3">
        <label className="block text-body-sm font-medium text-ink">Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={200} className={cn(fieldCls, 'mt-1.5')} />
        </label>
        {file.kind === 'LINK' && (
          <label className="block text-body-sm font-medium text-ink">Web address
            <input value={url} onChange={(e) => setUrl(e.target.value)} className={cn(fieldCls, 'mt-1.5')} />
          </label>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-body-sm font-medium text-ink">Status
            <select value={status} onChange={(e) => setStatus(e.target.value as FileStatus | '')} disabled={!choices.length} className={cn(fieldCls, 'mt-1.5')}>
              <option value="">No status</option>
              {STATUSES.filter((x) => (choices.includes(x.key) && x.key !== 'LIVE') || x.key === file.status).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </label>
          {categories && (
            <label className="block text-body-sm font-medium text-ink">Category
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={cn(fieldCls, 'mt-1.5')}>
                <option value="">No category</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
        </div>
        {!file.canApprove && <p className="-mt-1 text-[11.5px] text-ink-faint">{choices.length ? 'Approved and Live are set by a project admin.' : 'This file is approved: only a project admin can change its status.'}</p>}
        <ApprovedBy file={file} />
        <label className="block text-body-sm font-medium text-ink">Note
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={2000} placeholder="What it is, for whom, which version" className={cn(fieldCls, 'mt-1.5 h-auto py-2')} />
        </label>
        <label className="block text-body-sm font-medium text-ink">Tags <span className="font-normal text-ink-muted">(separated by commas)</span>
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="case study, recycling, 2026" className={cn(fieldCls, 'mt-1.5')} />
        </label>
        <p className="text-body-sm text-ink-muted">Added by {file.uploadedBy.name}, {fmtDateTime(file.createdAt)}{file.kind === 'FILE' ? ` · ${fmtBytes(file.size)}` : ''}</p>
      </div>
    </Modal>
  )
}

function MoveDialog({ projectKey, moving, onClose, onMove }: { projectKey: string; moving: Editing; onClose: () => void; onMove: (to: string | null) => Promise<void> }) {
  const [folders, setFolders] = useState<{ id: string; name: string; parentId: string | null }[] | null>(null)
  const [to, setTo] = useState<string | null>(moving.kind === 'file' ? moving.item.folderId : moving.item.parentId)
  const { saving, run } = useSaving('Could not move')
  useEffect(() => { projectsApi.allFolders(projectKey).then((r) => setFolders(r.folders)).catch(() => setFolders([])) }, [projectKey])
  // The folder tree, flattened with depth; a folder cannot go inside itself.
  const rows = useMemo(() => {
    if (!folders) return []
    const kids = new Map<string | null, typeof folders>()
    for (const f of folders) kids.set(f.parentId, [...(kids.get(f.parentId) ?? []), f])
    const out: { id: string; name: string; depth: number }[] = []
    const walk = (parent: string | null, depth: number) => {
      for (const f of kids.get(parent) ?? []) {
        if (moving.kind === 'folder' && f.id === moving.item.id) continue
        out.push({ id: f.id, name: f.name, depth }); walk(f.id, depth + 1)
      }
    }
    walk(null, 0)
    return out
  }, [folders, moving])
  const current = moving.kind === 'file' ? moving.item.folderId : moving.item.parentId
  return (
    <Modal open onClose={onClose} title={`Move "${moving.item.name}"`} size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => run(() => onMove(to))} disabled={saving || to === current}>Move here</Button></>}>
      {!folders ? <div className="h-24 animate-pulse rounded-lg bg-slate-100" /> : (
        <ul className="max-h-72 space-y-0.5 overflow-y-auto">
          {[{ id: null as string | null, name: 'Files (the top)', depth: 0 }, ...rows.map((r) => ({ ...r, depth: r.depth + 1 }))].map((r) => (
            <li key={r.id ?? 'top'}>
              <button type="button" onClick={() => setTo(r.id)} style={{ paddingLeft: 8 + r.depth * 16 }} className={cn('flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-body-md', to === r.id ? 'bg-primary/[0.08] font-medium text-primary-ink' : 'text-ink hover:bg-slate-50')}>
                <Folder size={15} className="shrink-0 text-yellow-vivid" /><span className="truncate">{r.name}</span>{r.id === current && <span className="ml-auto text-body-sm text-ink-faint">now here</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

export function PreviewDialog({ file, onClose }: { file: PmFileItem; onClose: () => void }) {
  const src = apiUrl(file.previewUrl!)
  const video = ['mp4', 'm4v', 'webm', 'mov'].includes(file.ext)
  const image = !video && file.ext !== 'pdf'
  const [noPlay, setNoPlay] = useState(false)
  return (
    <Modal open onClose={onClose} title={file.name} size="xl" footer={<><a href={apiUrl(file.downloadUrl!)} className="inline-flex h-9 items-center gap-1.5 rounded-btn border border-line bg-card px-3 text-body-md font-medium text-ink shadow-xs hover:bg-slate-50"><Download size={15} /> Download</a><Button onClick={onClose}>Close</Button></>}>
      {video
        // Plays as it arrives: the browser asks for the parts it needs, so nothing is downloaded first.
        ? noPlay
          ? <p className="py-10 text-center text-body-md text-ink-muted">This browser cannot play this video. Download it to watch it.</p>
          : <div className="relative flex min-h-40 justify-center"><SmartVideo src={src} autoPlay download={false} preload="auto" label={file.name} onError={() => setNoPlay(true)} className="max-h-[70vh] max-w-full rounded-lg bg-slate-950" /></div>
        : image
        ? <img src={src} alt={file.name} className="mx-auto max-h-[70vh] max-w-full rounded-lg object-contain" />
        : <iframe src={src} title={file.name} className="h-[70vh] w-full rounded-lg border border-line" />}
    </Modal>
  )
}

function TrashDialog({ projectKey, onClose, onChanged }: { projectKey: string; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [data, setData] = useState<{ items: TrashItem[]; days: number } | null>(null)
  const [confirm, setConfirm] = useState<TrashItem | null>(null)
  const load = useCallback(() => projectsApi.trash(projectKey).then(setData).catch((e) => addToast({ type: 'error', message: errMsg(e) })), [projectKey, addToast])
  useEffect(() => { load() }, [load])
  async function act(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); addToast({ type: 'success', message: ok }); await load(); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  return (
    <Modal open onClose={onClose} title="Trash" size="lg" footer={<Button onClick={onClose}>Close</Button>}>
      {!data ? <div className="h-24 animate-pulse rounded-lg bg-slate-100" /> : data.items.length === 0 ? (
        <p className="py-8 text-center text-body-md text-ink-muted">The Trash is empty. Deleted files stay here for {data.days} days.</p>
      ) : (
        <>
          <p className="mb-3 text-body-sm text-ink-muted">Deleted files and folders stay here for {data.days} days, then they are deleted for good.</p>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {data.items.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-3 py-2.5">
                {t.kind === 'FOLDER' ? <Folder size={18} className="shrink-0 text-yellow-vivid" /> : t.kind === 'LINK' ? <Link2 size={18} className="shrink-0 text-teal-ink" /> : <FileIcon size={18} className="shrink-0 text-ink-muted" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-md font-medium text-ink">{t.name}{t.inside > 0 && <span className="font-normal text-ink-muted"> · with {t.inside} item{t.inside === 1 ? '' : 's'} inside</span>}</p>
                  <p className="text-body-sm text-ink-muted">Deleted {fmtAgo(t.deletedAt)}{t.deletedBy ? ` by ${t.deletedBy.name}` : ''} · gone for good in {t.daysLeft} day{t.daysLeft === 1 ? '' : 's'}</p>
                </div>
                {t.canRestore && <Button size="sm" variant="secondary" leadingIcon={<RotateCcw size={14} />} onClick={() => act(() => projectsApi.restoreTrash(t.id), `"${t.name}" is back`)}>Put back</Button>}
                {t.canPurge && <Button size="sm" variant="ghost" onClick={() => setConfirm(t)}>Delete for good</Button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {confirm && (
        <Modal open onClose={() => setConfirm(null)} title={`Delete "${confirm.name}" for good?`} size="sm" footer={<><Button variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button><Button variant="danger" onClick={() => { const c = confirm; setConfirm(null); act(() => projectsApi.purgeTrash(c.id), `"${c.name}" deleted for good`) }}>Delete for good</Button></>}>
          <p className="text-body-md text-ink">{confirm.kind === 'FOLDER' ? 'The folder and everything in it are' : 'It is'} removed from the server. This cannot be undone.</p>
        </Modal>
      )}
    </Modal>
  )
}

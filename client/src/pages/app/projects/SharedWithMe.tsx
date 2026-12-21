import { eachAtOnce } from '../../../lib/pieces'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronRight, Download, Eye, Folder, FolderPlus, History, Inbox, Link2, Pencil, Trash2, Upload, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fmtAgo, fmtBytes, fmtDateTime } from '../../../components/projects/pmUi'
import { MAX_FILE_BYTES, errMsg, projectsApi, sendProjectFile, type PmFileItem, type SharedItem, type SharedListing } from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'
import { Act, Actions, DetailsDialog, LinkDialog, MoreMenu, NameDialog, PreviewDialog, TypeIcon, Who } from './FilesView'
import { VersionsDialog, apiUrl } from './FileSharing'
import { saveFile } from '../../../lib/fastDownload'
import { StatusPicker } from './FileStatus'

/**
 * /app/projects/shared — files and folders colleagues shared with me from projects I am not in (or
 * not in that part of). ?share=<id> opens one; inside a shared folder ?folder=<id> is the open folder.
 */
export default function SharedWithMe() {
  const [params, setParams] = useSearchParams()
  const shareId = params.get('share')
  const [items, setItems] = useState<SharedItem[] | null>(null)
  const [error, setError] = useState('')
  const { addToast } = useToast()
  const load = useCallback(() => projectsApi.sharedWithMe().then((r) => { setItems(r.items); setError('') }).catch((e) => setError(errMsg(e, 'Could not load what is shared with you'))), [])
  useEffect(() => { load() }, [load])
  const open = items?.find((i) => i.id === shareId)

  async function forget(it: SharedItem) {
    try { await projectsApi.removeShare(it.id); addToast({ type: 'success', message: `"${it.name}" removed from your list` }); if (shareId === it.id) setParams({}); await load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/app/projects" className="flex h-8 w-8 items-center justify-center rounded-btn text-ink-muted hover:bg-slate-100 hover:text-ink" aria-label="Back to projects"><ArrowLeft size={17} /></Link>
        <div>
          <h1 className="text-h2 font-semibold text-ink">Shared with me</h1>
          <p className="text-body-md text-ink-muted">Files and folders colleagues shared with you from their projects.</p>
        </div>
      </div>

      {error && <p className="rounded-card border border-danger/30 bg-danger/5 p-4 text-body-md text-danger-ink">{error}</p>}
      {!items && !error && <div className="h-48 animate-pulse rounded-card bg-slate-100" />}

      {items && shareId && open?.kind === 'FOLDER' ? (
        <SharedFolder shareId={shareId} item={open} onBack={() => setParams({})} />
      ) : items && (
        items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-card border border-line bg-card py-14 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-ink-muted"><Inbox size={20} /></span>
            <p className="text-body-md font-medium text-ink">Nothing is shared with you yet</p>
            <p className="max-w-md text-body-sm text-ink-muted">When a colleague shares a file or folder of their project with you, it appears here and you get a notification.</p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-card border border-line bg-card">
            <table className="w-full table-fixed text-left text-body-md">
              <thead className="border-b border-line bg-slate-50 text-[12px] font-medium text-ink-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">Name</th>
                  <th className="hidden w-56 px-3 py-2 font-medium md:table-cell">Project</th>
                  <th className="hidden w-48 px-3 py-2 font-medium sm:table-cell">Shared by</th>
                  <th className="w-28 px-3 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((it) => <SharedRow key={it.id} it={it} highlight={it.id === shareId} onOpenFolder={() => setParams({ share: it.id })} onForget={() => forget(it)} />)}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  )
}

function SharedRow({ it, highlight, onOpenFolder, onForget }: { it: SharedItem; highlight: boolean; onOpenFolder: () => void; onForget: () => void }) {
  const navigate = useNavigate()
  const [preview, setPreview] = useState(false)
  const ref = useRef<HTMLTableRowElement>(null)
  useEffect(() => { if (highlight) ref.current?.scrollIntoView({ block: 'center' }) }, [highlight])
  const f = it.file
  const openIt = () => (it.kind === 'FOLDER' ? onOpenFolder() : it.kind === 'DOC' && f ? navigate(`/app/projects/${it.project.key}/docs/${f.id}`) : it.kind === 'LINK' ? window.open(f!.url!, '_blank', 'noopener,noreferrer') : f?.previewUrl ? setPreview(true) : f?.downloadUrl && void saveFile(apiUrl(f.downloadUrl), it.name))
  return (
    <tr ref={ref} className={cn('group hover:bg-slate-50', highlight && 'bg-primary/[0.05]')}>
      <td className="px-4 py-2.5">
        <button type="button" onClick={openIt} className="flex min-w-0 max-w-full items-center gap-2.5 text-left">
          <span className="shrink-0">{it.kind === 'FOLDER' ? <Folder size={18} className="fill-yellow-muted text-yellow-vivid" /> : <TypeIcon item={{ kind: it.kind, ext: f?.ext ?? '' }} />}</span>
          <span className="min-w-0 font-medium text-ink line-clamp-2 break-words" title={it.name}>{it.name}</span>
          <span className={cn('shrink-0 rounded-full px-2 py-px text-[11px] font-medium', it.canEdit ? 'bg-primary/10 text-primary-ink' : 'bg-slate-100 text-ink-muted')}>{it.canEdit ? 'Can edit' : 'Can view'}</span>
        </button>
        {f && it.kind === 'FILE' && <p className="ml-7 text-body-sm text-ink-muted">{fmtBytes(f.size)}</p>}
      </td>
      <td className="hidden px-3 py-2.5 text-body-sm text-ink-muted md:table-cell"><span className="font-mono">{it.project.key}</span> {it.project.name}{it.project.archived && ' (archived)'}</td>
      <td className="hidden px-3 py-2.5 sm:table-cell" title={fmtDateTime(it.sharedAt)}><Who person={it.sharedBy} /><span className="ml-7 block text-body-sm text-ink-faint">{fmtAgo(it.sharedAt)}</span></td>
      <td className="px-3 py-2.5">
        <Actions>
          {it.kind === 'FOLDER' && <Act label="Open" onClick={onOpenFolder}><Folder size={15} /></Act>}
          {f?.previewUrl && <Act label="Open" onClick={() => setPreview(true)}><Eye size={15} /></Act>}
          {f?.downloadUrl && <a href={apiUrl(f.downloadUrl)} title="Download" aria-label={`Download ${it.name}`} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><Download size={15} /></a>}
          {it.kind === 'LINK' && f?.url && <a href={f.url} target="_blank" rel="noreferrer noopener" title="Open link" aria-label={`Open ${it.name}`} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><Link2 size={15} /></a>}
          <Act label="Remove from my list" onClick={onForget}><X size={15} /></Act>
        </Actions>
        {preview && f?.previewUrl && <PreviewDialog file={{ name: it.name, ext: f.ext, previewUrl: f.previewUrl, downloadUrl: f.downloadUrl } as PmFileItem} onClose={() => setPreview(false)} />}
      </td>
    </tr>
  )
}

/** Inside a folder shared with me: open, download; with "can edit" also add, change and upload versions. */
function SharedFolder({ shareId, item, onBack }: { shareId: string; item: SharedItem; onBack: () => void }) {
  const { addToast } = useToast()
  const [params, setParams] = useSearchParams()
  const folder = params.get('folder')
  const [data, setData] = useState<SharedListing | null>(null)
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [preview, setPreview] = useState<PmFileItem | null>(null)
  const [editing, setEditing] = useState<PmFileItem | null>(null)
  const [versions, setVersions] = useState<PmFileItem | null>(null)
  const [deleting, setDeleting] = useState<PmFileItem | null>(null)
  const [newFolder, setNewFolder] = useState(false)
  const [newLink, setNewLink] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const load = useCallback(() => projectsApi.sharedFolder(shareId, folder).then((r) => { setData(r); setError('') }).catch((e) => setError(errMsg(e))), [shareId, folder])
  useEffect(() => { load() }, [load])
  const openFolder = (id: string | null) => setParams(id ? { share: shareId, folder: id } : { share: shareId })
  const here = data?.folder?.id ?? null

  async function uploadMany(all: File[]) {
    const list = all.filter((f) => f.size <= MAX_FILE_BYTES || (addToast({ type: 'error', message: `${f.name} is over 250 MB` }), false))
    if (!list.length) return
    // Three files side by side, as on a project's Files (FilesView); progress counts bytes.
    const total = list.reduce((n, f) => n + f.size, 0) || 1
    const sent = new Map<File, number>()
    let finished = 0
    const show = () => setBusy(`Uploading ${list.length === 1 ? list[0].name : `${list.length} files, ${finished} done`} (${Math.round(([...sent.values()].reduce((a, b) => a + b, 0) / total) * 100)}%)`)
    show()
    await eachAtOnce(list, 3, async (f) => {
      try { await sendProjectFile(f, { shareId, folderId: here }, (p) => { sent.set(f, p * f.size); show() }) } catch (e) { addToast({ type: 'error', message: `${f.name}: ${errMsg(e, 'upload failed')}` }) }
      sent.set(f, f.size)
      finished++
      show()
    })
    setBusy(''); await load()
  }

  if (error) return <p className="rounded-card border border-danger/30 bg-danger/5 p-4 text-body-md text-danger-ink">{error}</p>
  if (!data) return <div className="h-48 animate-pulse rounded-card bg-slate-100" />
  const canAdd = data.perms.canAdd
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Folder" className="flex min-w-0 flex-wrap items-center gap-1 text-body-md">
          <button type="button" onClick={onBack} className="rounded px-1 font-medium text-ink-muted hover:text-ink">Shared with me</button>
          {data.path.map((p, i) => (
            <span key={p.id} className="flex items-center gap-1">
              <ChevronRight size={14} className="text-ink-faint" />
              <button type="button" onClick={() => openFolder(i === 0 ? null : p.id)} className={cn('max-w-[220px] truncate rounded px-1 font-medium', i === data.path.length - 1 ? 'text-ink' : 'text-ink-muted hover:text-ink')}>{p.name}</button>
            </span>
          ))}
        </nav>
        <span className="text-body-sm text-ink-faint">from {data.project.key} {data.project.name} · shared by {item.sharedBy.name}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {canAdd && <Button size="sm" variant="secondary" leadingIcon={<FolderPlus size={15} />} onClick={() => setNewFolder(true)}>New folder</Button>}
          {canAdd && <Button size="sm" variant="secondary" leadingIcon={<Link2 size={15} />} onClick={() => setNewLink(true)}>Add link</Button>}
          {canAdd && <Button size="sm" leadingIcon={<Upload size={15} />} onClick={() => input.current?.click()} disabled={!!busy}>Upload</Button>}
          <input ref={input} type="file" multiple hidden onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ''; uploadMany(l) }} />
        </div>
      </div>
      {busy && <p className="rounded-lg border border-primary/25 bg-primary/[0.05] px-3 py-2 text-body-sm text-primary-ink">{busy}</p>}
      <div className="overflow-hidden rounded-card border border-line bg-card">
        {!data.folders.length && !data.files.length ? (
          <p className="py-14 text-center text-body-md text-ink-muted">This folder is empty.</p>
        ) : (
          <table className="w-full table-fixed text-left text-body-md">
            <tbody className="divide-y divide-line">
              {data.folders.map((f) => (
                <tr key={f.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5" colSpan={3}>
                    <button type="button" onClick={() => openFolder(f.id)} className="flex min-w-0 max-w-full items-center gap-2.5 text-left">
                      <Folder size={18} className="shrink-0 fill-yellow-muted text-yellow-vivid" />
                      <span className="min-w-0 font-medium text-ink line-clamp-2 break-words" title={f.name}>{f.name}</span>
                      <span className="shrink-0 text-body-sm text-ink-faint">{f.items} item{f.items === 1 ? '' : 's'}</span>
                    </button>
                  </td>
                </tr>
              ))}
              {data.files.map((f) => (
                <tr key={f.id} className="group hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <button type="button" onClick={() => (f.kind === 'DOC' ? navigate(`/app/projects/${data.project.key}/docs/${f.id}`) : f.kind === 'LINK' ? window.open(f.url!, '_blank', 'noopener,noreferrer') : f.previewUrl ? setPreview(f) : void saveFile(apiUrl(f.downloadUrl!), f.name))} className="flex min-w-0 max-w-full items-center gap-2.5 text-left">
                      <span className="shrink-0"><TypeIcon item={f} /></span>
                      <span className="min-w-0 font-medium text-ink line-clamp-2 break-words" title={f.name}>{f.name}</span>
                      {f.version > 1 && <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-[11px] font-semibold tabular-nums text-ink-muted">v{f.version}</span>}
                    </button>
                    {f.status && <div className="ml-7 mt-1"><StatusPicker file={f} onChanged={load} /></div>}
                    {f.description && <p className="ml-7 truncate text-body-sm text-ink-muted">{f.description}</p>}
                  </td>
                  <td className="hidden w-48 px-3 py-2.5 md:table-cell"><Who person={f.uploadedBy} /></td>
                  <td className="w-36 px-3 py-2.5">
                    <Actions>
                      {f.previewUrl && <Act label="Open" onClick={() => setPreview(f)}><Eye size={15} /></Act>}
                      {f.downloadUrl && <a href={apiUrl(f.downloadUrl)} title="Download" aria-label={`Download ${f.name}`} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><Download size={15} /></a>}
                      <MoreMenu label={`More for ${f.name}`} items={[
                        f.canEdit && { label: 'Details', icon: <Pencil size={14} />, onClick: () => setEditing(f) },
                        f.kind === 'FILE' && { label: f.canVersion ? 'Versions / upload new' : 'Versions', icon: <History size={14} />, onClick: () => setVersions(f) },
                        f.canDelete && { label: 'Delete', icon: <Trash2 size={14} />, onClick: () => setDeleting(f), danger: true },
                      ]} />
                    </Actions>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {!canAdd && item.canEdit && data.project.status !== 'ACTIVE' && <p className="text-body-sm text-ink-muted">This project is archived: its files can be opened, not changed.</p>}

      {preview && <PreviewDialog file={preview} onClose={() => setPreview(null)} />}
      {editing && <DetailsDialog file={editing} onClose={() => setEditing(null)} onSave={async (b) => { await projectsApi.updateFile(editing.id, b); setEditing(null); await load() }} />}
      {versions && <VersionsDialog file={versions} onClose={() => setVersions(null)} onChanged={load} />}
      {newFolder && <NameDialog title="New folder" label="Folder name" onClose={() => setNewFolder(false)} onSave={async (name) => { await projectsApi.sharedCreateFolder(shareId, name, here); setNewFolder(false); await load() }} />}
      {newLink && <LinkDialog onClose={() => setNewLink(false)} onSave={async (b) => { await projectsApi.sharedAddLink(shareId, { ...b, folderId: here }); setNewLink(false); await load() }} />}
      {deleting && (
        <Modal open onClose={() => setDeleting(null)} title={`Delete "${deleting.name}"?`} size="sm" footer={<><Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button><Button variant="danger" onClick={async () => { const d = deleting; setDeleting(null); try { await projectsApi.trashFile(d.id); addToast({ type: 'success', message: `"${d.name}" moved to the project's Trash` }); await load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }}>Move to Trash</Button></>}>
          <p className="text-body-md text-ink">It goes to the project's Trash, where its members can put it back for 30 days.</p>
        </Modal>
      )}
    </div>
  )
}

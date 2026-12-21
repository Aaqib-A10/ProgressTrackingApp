import { useRef, useState } from 'react'
import { Download, ExternalLink, FileText, Film, Play, Trash2, X } from 'lucide-react'
import { MentionBox, type Member } from '../../../components/MentionBox'
import { MediaViewer, type MediaItem } from '../../../components/ui/MediaViewer'
import { useToast } from '../../../components/ui/Toast'
import { fmtBytes } from '../../../components/projects/pmUi'
import { errMsg, projectsApi, type TaskAttachment } from '../../../lib/projectsApi'
import { showsAs } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { useNoStrayDrop } from '../social/socialUi'

/**
 * Files in the comments of a project task. A screenshot pasted into the comment box, files dropped on it or
 * picked with "Attach" go up to the task at once and are sent with the comment; under the comment a picture
 * or a video is a small look that opens here, a PDF opens in a new tab, and every file can be downloaded.
 * They are files of the task too, so they are also listed under Attachments. Whoever added a file (or a project
 * admin) can delete it from the comment; the task window asks first.
 */

const MAX_FILES = 10
const MAX_BYTES = 25 * 1024 * 1024

export const taskFileHref = (a: Pick<TaskAttachment, 'downloadUrl'>) => (import.meta.env.VITE_API_URL ?? '/api') + a.downloadUrl.replace(/^\/api/, '')

/** A pasted screenshot arrives as "image.png": it gets a name that says what and when. */
const nameOf = (f: File) => {
  if (f.name && f.name !== 'image.png') return f.name
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `screenshot-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`
}

/** The comment box of a task, with its files. */
export function TaskCommentBox({ code, members, canAttach, onPosted }: { code: string; members: Member[]; canAttach: boolean; onPosted: () => Promise<void> }) {
  const { addToast } = useToast()
  const [files, setFiles] = useState<TaskAttachment[]>([])
  const [uploading, setUploading] = useState(0)
  const count = useRef(0)
  count.current = files.length + uploading
  useNoStrayDrop()

  async function attach(list: File[]) {
    for (const f of list) {
      if (count.current >= MAX_FILES) { addToast({ type: 'error', message: `A comment carries ${MAX_FILES} files at most` }); break }
      if (f.size > MAX_BYTES) { addToast({ type: 'error', message: `${f.name || 'The file'} is larger than 25 MB: put a link to it in the comment instead` }); continue }
      if (!f.size) continue
      count.current++
      setUploading((n) => n + 1)
      try {
        const r = await projectsApi.uploadAttachment(code, f, nameOf(f))
        setFiles((cur) => [...cur, r.attachment])
      } catch (e) {
        addToast({ type: 'error', message: `${f.name || 'The file'}: ${errMsg(e, 'could not be attached')}` })
      } finally { setUploading((n) => n - 1) }
    }
  }
  function unattach(id: string) {
    setFiles((cur) => cur.filter((f) => f.id !== id))
    void projectsApi.deleteAttachment(id).catch(() => undefined)
  }

  return (
    <MentionBox members={members} allowAll
      files={canAttach ? {
        onAdd: (fs) => void attach(fs),
        ready: files.length > 0,
        busy: uploading > 0,
        below: (files.length > 0 || uploading > 0) && (
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Files of this comment">
            {files.map((f) => <FileTile key={f.id} file={f} onRemove={() => unattach(f.id)} />)}
            {uploading > 0 && <span className="flex h-16 items-center rounded-md border border-dashed border-line px-3 text-[11.5px] text-ink-muted" role="status">Attaching {uploading === 1 ? 'a file' : `${uploading} files`}…</span>}
          </div>
        ),
      } : undefined}
      onSubmit={async (b, mentions, reset) => {
        try {
          await projectsApi.addComment(code, b, mentions, files.map((f) => f.id))
          reset(); setFiles([])
          await onPosted()
        } catch (e) {
          addToast({ type: 'error', message: errMsg(e, 'Could not post') })
          // A file taken off the task meanwhile (or sent in another tab) leaves the box, so the next try goes through.
          try {
            const free = new Set((await projectsApi.task(code)).task.attachments.filter((a) => !a.commentId).map((a) => a.id))
            setFiles((cur) => cur.filter((f) => free.has(f.id)))
          } catch { /* the task could not be read: keep what is there */ }
        }
      }} />
  )
}

/** The files a comment went out with. `onDelete` is given for the ones this person may delete (it asks first). */
export function CommentFileList({ files, canDelete, onDelete }: { files: TaskAttachment[]; canDelete?: (f: TaskAttachment) => boolean; onDelete?: (f: TaskAttachment) => void }) {
  if (!files.length) return null
  return <div className="mt-1.5 flex flex-wrap gap-1.5">{files.map((f) => <FileTile key={f.id} file={f} onDelete={onDelete && canDelete?.(f) ? () => onDelete(f) : undefined} />)}</div>
}

/** A picture or a video is a small look that opens in the viewer; anything else a line with its name. */
function FileTile({ file, onRemove, onDelete }: { file: TaskAttachment; onRemove?: () => void; onDelete?: () => void }) {
  const kind = showsAs({ name: file.originalName, mimeType: file.mimeType })
  const href = taskFileHref(file)
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState<MediaItem | null>(null)
  const corner = 'absolute top-0.5 rounded bg-card/95 p-0.5 text-ink-muted shadow-xs ring-1 ring-line'
  // Shown when the pointer is over the file; always on a touch screen, where nothing hovers.
  const onHover = 'opacity-0 focus-visible:opacity-100 group-hover/file:opacity-100 [@media(hover:none)]:opacity-100'
  if ((kind === 'image' || kind === 'video') && !failed) {
    return (
      <span className="group/file relative block h-20 w-20 shrink-0">
        <button type="button" onClick={() => setView({ href, name: file.originalName, kind, size: fmtBytes(file.size) })} title={`${file.originalName} · ${fmtBytes(file.size)}`} className="block h-full w-full overflow-hidden rounded-md border border-line bg-slate-100">
          {kind === 'image'
            ? <img src={`${href}?inline=1&w=480`} alt={file.originalName} loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-full w-full object-cover" />
            : <span className="relative block h-full w-full bg-slate-950"><video src={`${href}?inline=1#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} onError={() => setFailed(true)} className="pointer-events-none h-full w-full object-cover" /><span className="absolute inset-0 flex items-center justify-center"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-card/90 text-ink"><Play size={11} className="translate-x-px" /></span></span></span>}
        </button>
        {onRemove
          ? <button type="button" aria-label={`Take ${file.originalName} off`} title="Take it off" onClick={onRemove} className={cn(corner, 'right-0.5 hover:text-ink')}><X size={11} /></button>
          : <a href={href} aria-label={`Download ${file.originalName}`} title="Download" className={cn(corner, onHover, 'right-0.5 hover:text-ink')}><Download size={11} /></a>}
        {onDelete && <button type="button" aria-label={`Delete ${file.originalName}`} title="Delete" onClick={onDelete} className={cn(corner, onHover, 'left-0.5 hover:text-danger-ink')}><Trash2 size={11} /></button>}
        {view && <MediaViewer item={view} onClose={() => setView(null)} />}
      </span>
    )
  }
  return (
    <span className="inline-flex h-16 max-w-[280px] items-center gap-2 rounded-md border border-line bg-slate-50 px-2.5 text-[12px]">
      {kind === 'video' ? <Film size={16} className="shrink-0 text-ink-muted" /> : <FileText size={16} className="shrink-0 text-ink-muted" />}
      <span className="min-w-0">
        <span className="block truncate font-medium text-ink" title={file.originalName}>{file.originalName}</span>
        <span className="flex items-center gap-2 text-[11px] text-ink-muted">{fmtBytes(file.size)}
          {kind === 'pdf' && <a href={`${href}?inline=1`} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 text-primary-ink hover:underline"><ExternalLink size={10} /> Open</a>}
          {!onRemove && <a href={href} className="inline-flex items-center gap-0.5 text-primary-ink hover:underline"><Download size={10} /> Download</a>}
          {onDelete && <button type="button" onClick={onDelete} aria-label={`Delete ${file.originalName}`} className="inline-flex items-center gap-0.5 text-ink-muted hover:text-danger-ink"><Trash2 size={10} /> Delete</button>}
        </span>
      </span>
      {onRemove && <button type="button" aria-label={`Take ${file.originalName} off`} title="Take it off" onClick={onRemove} className="shrink-0 rounded p-0.5 text-ink-muted hover:bg-slate-200 hover:text-ink"><X size={12} /></button>}
    </span>
  )
}

/** The name of a file in the task's Attachments list: a picture or a video opens in the viewer, a PDF in a new tab. */
export function AttachmentName({ file }: { file: TaskAttachment }) {
  const kind = showsAs({ name: file.originalName, mimeType: file.mimeType })
  const href = taskFileHref(file)
  const [view, setView] = useState<MediaItem | null>(null)
  const cls = 'min-w-0 flex-1 truncate text-left font-medium text-ink'
  if (kind === 'pdf') return <a href={`${href}?inline=1`} target="_blank" rel="noreferrer noopener" className={cn(cls, 'hover:text-primary-ink hover:underline')} title={`Open ${file.originalName}`}>{file.originalName}</a>
  if (kind !== 'image' && kind !== 'video') return <span className={cls} title={file.originalName}>{file.originalName}</span>
  return (
    <>
      <button type="button" onClick={() => setView({ href, name: file.originalName, kind, size: fmtBytes(file.size) })} className={cn(cls, 'hover:text-primary-ink hover:underline')} title={`Look at ${file.originalName}`}>{file.originalName}</button>
      {view && <MediaViewer item={view} onClose={() => setView(null)} />}
    </>
  )
}

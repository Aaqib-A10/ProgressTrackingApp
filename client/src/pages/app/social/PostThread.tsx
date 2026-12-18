import { useRef, useState } from 'react'
import { Download, ExternalLink, FileText, Film, ImageIcon, Paperclip, Play, Smile, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { EmojiPicker } from '../../../components/ui/EmojiPicker'
import { MediaViewer, type MediaItem } from '../../../components/ui/MediaViewer'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fmtAgo, fmtBytes } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { assetHref, commentFileHref, isPicture, isVideoFile, showsAs, socialApi, type CommentFile, type PostAsset, type PostDetail, type Project } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { useNoStrayDrop } from './socialUi'

/**
 * The comments of a post. A comment can carry files (a screenshot pasted from the clipboard, files dropped on
 * the box or picked), point at files of the creative ("this picture"), and tell people of the project. A
 * picture or a video in a comment is looked at right here; every file can be downloaded.
 */

const MAX_FILES = 10
const MAX_BYTES = 25 * 1024 * 1024

/** A pasted screenshot arrives as "image.png": it gets a name that says what and when. */
const nameOf = (f: File) => {
  if (f.name && f.name !== 'image.png') return f.name
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `screenshot-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`
}

export function Thread({ post, project, onChanged }: { post: PostDetail; project: Project; onChanged: (p: PostDetail) => void }) {
  const { addToast } = useToast()
  const [body, setBody] = useState('')
  const [tell, setTell] = useState<string[]>([])
  const [files, setFiles] = useState<CommentFile[]>([])
  const [about, setAbout] = useState<string[]>([])
  const [uploading, setUploading] = useState(0)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [pointing, setPointing] = useState(false)
  const [emoji, setEmoji] = useState(false)
  const [view, setView] = useState<MediaItem | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const emojiBtn = useRef<HTMLButtonElement>(null)
  const count = useRef(0)
  count.current = files.length + uploading
  useNoStrayDrop()

  const others = project.approvers.filter((a) => a.id !== project.me.id)
  const nameById = new Map(project.approvers.map((a) => [a.id, a.name]))
  const assetById = new Map(post.assets.map((a) => [a.id, a]))
  const creative = post.assets.filter((a) => a.role !== 'COVER')
  const canWrite = !post.archived

  async function attach(list: File[]) {
    for (const f of list) {
      if (count.current >= MAX_FILES) { addToast({ type: 'error', message: `A comment carries ${MAX_FILES} files at most` }); break }
      if (f.size > MAX_BYTES) { addToast({ type: 'error', message: `${f.name} is larger than 25 MB: put a link to it in the comment instead` }); continue }
      if (!f.size) continue
      count.current++
      setUploading((n) => n + 1)
      try {
        const r = await socialApi.uploadCommentFile(post.id, f, nameOf(f))
        setFiles((cur) => [...cur, r.file])
      } catch (e) {
        addToast({ type: 'error', message: `${f.name || 'The file'}: ${errMsg(e, 'could not be attached')}` })
      } finally { setUploading((n) => n - 1) }
    }
    if (input.current) input.current.value = ''
  }
  function unattach(id: string) {
    setFiles((cur) => cur.filter((f) => f.id !== id))
    void socialApi.dropCommentFile(id).catch(() => undefined)
  }
  function putIn(text: string) {
    const el = area.current
    const at = el ? [el.selectionStart ?? body.length, el.selectionEnd ?? body.length] : [body.length, body.length]
    setBody(body.slice(0, at[0]) + text + body.slice(at[1]))
    window.requestAnimationFrame(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = at[0] + text.length } })
  }
  async function send() {
    if (busy || uploading || (!body.trim() && !files.length)) return
    setBusy(true)
    try {
      onChanged((await socialApi.addComment(post.id, body.trim(), tell, { fileIds: files.map((f) => f.id), assetIds: about })).post)
      setBody(''); setTell([]); setFiles([]); setAbout([]); setPointing(false)
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  const look = (href: string, f: { name: string; mimeType?: string | null; size?: number }) => {
    const kind = showsAs(f)
    if (kind === 'image' || kind === 'video') setView({ href, name: f.name, kind, size: f.size ? fmtBytes(f.size) : undefined })
  }

  return (
    <div className="mt-2 space-y-2.5">
      {post.thread.map((c) => (
        <div key={c.id} className="group flex gap-2 text-body-sm">
          <PersonAvatar person={c.author} size={22} />
          <div className="min-w-0 flex-1">
            <p className="text-ink"><b className="font-medium">{c.author.name}</b> <span className="text-[11px] text-ink-faint">{fmtAgo(c.createdAt)}</span>
              {(c.author.id === project.me.id || project.me.manages) && (
                <button type="button" onClick={async () => { try { onChanged((await socialApi.removeComment(c.id)).post) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }} className="ml-1.5 text-[11px] text-ink-faint opacity-0 hover:text-danger-ink focus-visible:opacity-100 group-hover:opacity-100">Remove</button>
              )}</p>
            {c.assetIds.length > 0 && (
              <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[11.5px] text-ink-muted">About
                {c.assetIds.map((id) => <AssetChip key={id} asset={assetById.get(id)} onLook={(a) => look(assetHref(a.id), a)} />)}
              </p>
            )}
            {c.body && <p className="whitespace-pre-wrap break-words text-ink">{c.body}</p>}
            {c.files.length > 0 && <div className="mt-1 flex flex-wrap gap-1.5">{c.files.map((f) => <FileTile key={f.id} file={f} onLook={() => look(commentFileHref(f.id), f)} />)}</div>}
            {c.mentions.length > 0 && <p className="text-[11px] text-ink-faint">Told {c.mentions.map((id) => nameById.get(id) ?? 'someone').join(', ')}</p>}
          </div>
        </div>
      ))}
      {!post.thread.length && <p className="py-2 text-body-sm text-ink-faint">No comments yet. Ask the designer or the approver something here: you can attach a screenshot or a file.</p>}

      {canWrite && (
        <div className={cn('rounded-btn border p-2 focus-within:border-primary', over ? 'border-primary bg-primary/5' : 'border-line')}
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); void attach(Array.from(e.dataTransfer.files)) } }}>
          <textarea ref={area} value={body} onChange={(e) => setBody(e.target.value)} rows={2} maxLength={4000} placeholder="Write a comment. Paste a screenshot or drop a file here to attach it" aria-label="Write a comment"
            onPaste={(e) => {
              // Words copied from a document or a sheet often come with a picture of themselves: the words are what was meant.
              const fs = Array.from(e.clipboardData.files)
              if (fs.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); void attach(fs) }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send() }} className="w-full resize-y bg-transparent text-body-md text-ink placeholder:text-ink-faint focus:outline-none" />

          {(files.length > 0 || uploading > 0) && (
            <div className="mb-1.5 flex flex-wrap gap-1.5" aria-label="Files of this comment">
              {files.map((f) => <FileTile key={f.id} file={f} onLook={() => look(commentFileHref(f.id), f)} onRemove={() => unattach(f.id)} />)}
              {uploading > 0 && <span className="flex h-16 items-center rounded-md border border-dashed border-line px-3 text-[11.5px] text-ink-muted" role="status">Attaching {uploading === 1 ? 'a file' : `${uploading} files`}…</span>}
            </div>
          )}
          {about.length > 0 && (
            <p className="mb-1.5 flex flex-wrap items-center gap-1 text-[11.5px] text-ink-muted">About
              {about.map((id) => <AssetChip key={id} asset={assetById.get(id)} onRemove={() => setAbout(about.filter((x) => x !== id))} />)}
            </p>
          )}
          {pointing && (
            <div className="mb-1.5 rounded-md border border-line bg-slate-50 p-1.5">
              <p className="mb-1 text-[11.5px] text-ink-muted">Which file of the creative is this comment about?</p>
              <div className="flex flex-wrap gap-1.5">
                {creative.map((a) => {
                  const on = about.includes(a.id)
                  return (
                    <button key={a.id} type="button" aria-pressed={on} title={`${a.name} · round ${a.round}`} onClick={() => setAbout(on ? about.filter((x) => x !== a.id) : [...about, a.id].slice(0, 20))}
                      className={cn('relative h-12 w-12 overflow-hidden rounded border-2 bg-card', on ? 'border-primary' : 'border-transparent ring-1 ring-line hover:ring-line-strong')}>
                      <AssetLook asset={a} />
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1">
            <input ref={input} type="file" multiple hidden onChange={(e) => void attach(Array.from(e.target.files ?? []))} />
            <ToolBtn label="Attach files or a screenshot" onClick={() => input.current?.click()}><Paperclip size={14} /></ToolBtn>
            {creative.length > 0 && <ToolBtn label="Point at a file of the creative" on={pointing} onClick={() => setPointing((p) => !p)}><ImageIcon size={14} /></ToolBtn>}
            <button ref={emojiBtn} type="button" aria-label="Add an emoji" title="Add an emoji" onClick={() => setEmoji((v) => !v)} className={toolCls(emoji)}><Smile size={14} /></button>
            {others.length > 0 && <span className="ml-1 text-[11.5px] text-ink-muted">Tell</span>}
            {others.slice(0, 8).map((p) => {
              const on = tell.includes(p.id)
              return <button key={p.id} type="button" aria-pressed={on} onClick={() => setTell(on ? tell.filter((x) => x !== p.id) : [...tell, p.id])} className={cn('rounded-full px-2 py-px text-[11.5px] font-medium', on ? 'bg-primary/10 text-primary-ink' : 'bg-slate-100 text-ink-muted hover:text-ink')}>{p.name.split(' ')[0]}</button>
            })}
            <Button size="sm" className="ml-auto" disabled={busy || uploading > 0 || (!body.trim() && !files.length)} onClick={() => void send()}>{busy ? 'Sending…' : 'Comment'}</Button>
          </div>
        </div>
      )}
      {emoji && <EmojiPicker anchor={emojiBtn.current} keepOpen onPick={putIn} onClose={() => setEmoji(false)} />}
      {view && <MediaViewer item={view} onClose={() => setView(null)} />}
    </div>
  )
}

const toolCls = (on?: boolean) => cn('inline-flex h-7 w-7 items-center justify-center rounded-md', on ? 'bg-primary/10 text-primary-ink' : 'text-ink-muted hover:bg-slate-100 hover:text-ink')
const ToolBtn = ({ label, on, onClick, children }: { label: string; on?: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-label={label} title={label} aria-pressed={on} onClick={onClick} className={toolCls(on)}>{children}</button>
)

/** A file of a comment: a picture or a video is a small look that opens it here, anything else a line with its name. All can be downloaded. */
function FileTile({ file, onLook, onRemove }: { file: CommentFile; onLook: () => void; onRemove?: () => void }) {
  const kind = showsAs(file)
  const href = commentFileHref(file.id)
  const [failed, setFailed] = useState(false)
  const corner = 'absolute right-0.5 top-0.5 rounded bg-card/95 p-0.5 text-ink-muted shadow-xs ring-1 ring-line hover:text-ink'
  if ((kind === 'image' || kind === 'video') && !failed) {
    return (
      <span className="group/file relative block h-16 w-16 shrink-0">
        <button type="button" onClick={onLook} title={`${file.name} · ${fmtBytes(file.size)}`} className="block h-full w-full overflow-hidden rounded-md border border-line bg-slate-100">
          {kind === 'image'
            ? <img src={`${href}?inline=1&w=480`} alt={file.name} loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-full w-full object-cover" />
            : <span className="relative block h-full w-full bg-slate-950"><video src={`${href}?inline=1#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} onError={() => setFailed(true)} className="pointer-events-none h-full w-full object-cover" /><span className="absolute inset-0 flex items-center justify-center"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-card/90 text-ink"><Play size={11} className="translate-x-px" /></span></span></span>}
        </button>
        {onRemove
          ? <button type="button" aria-label={`Take ${file.name} off`} title="Take it off" onClick={onRemove} className={corner}><X size={11} /></button>
          : <a href={href} aria-label={`Download ${file.name}`} title="Download" className={cn(corner, 'opacity-0 focus-visible:opacity-100 group-hover/file:opacity-100')}><Download size={11} /></a>}
      </span>
    )
  }
  return (
    <span className="inline-flex h-16 max-w-[220px] items-center gap-2 rounded-md border border-line bg-slate-50 px-2.5 text-[12px]">
      {kind === 'video' ? <Film size={16} className="shrink-0 text-ink-muted" /> : <FileText size={16} className="shrink-0 text-ink-muted" />}
      <span className="min-w-0">
        <span className="block truncate font-medium text-ink" title={file.name}>{file.name}</span>
        <span className="flex items-center gap-2 text-[11px] text-ink-muted">{fmtBytes(file.size)}
          {kind === 'pdf' && <a href={`${href}?inline=1`} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 text-primary-ink hover:underline"><ExternalLink size={10} /> Open</a>}
          {!onRemove && <a href={href} className="inline-flex items-center gap-0.5 text-primary-ink hover:underline"><Download size={10} /> Download</a>}
        </span>
      </span>
      {onRemove && <button type="button" aria-label={`Take ${file.name} off`} title="Take it off" onClick={onRemove} className="shrink-0 rounded p-0.5 text-ink-muted hover:bg-slate-200 hover:text-ink"><X size={12} /></button>}
    </span>
  )
}

function AssetLook({ asset }: { asset: PostAsset }) {
  if (isPicture(asset)) return <img src={`${assetHref(asset.id)}?inline=1&v=${asset.size}&w=480`} alt={asset.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
  return <span className="flex h-full w-full items-center justify-center text-ink-muted">{asset.file && isVideoFile(asset) ? <Film size={16} /> : asset.file ? <FileText size={16} /> : <ExternalLink size={16} />}</span>
}

/** A file of the creative a comment points at. One that was taken off the post since is said so. */
function AssetChip({ asset, onLook, onRemove }: { asset: PostAsset | undefined; onLook?: (a: PostAsset) => void; onRemove?: () => void }) {
  if (!asset) return <span className="rounded-full bg-slate-100 px-2 py-px text-ink-faint">a file that is no longer on the post</span>
  const can = !!onLook && asset.file && (isPicture(asset) || isVideoFile(asset))
  const inner = <><span className="h-4 w-4 shrink-0 overflow-hidden rounded-sm"><AssetLook asset={asset} /></span><span className="max-w-[160px] truncate">{asset.name}</span></>
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-px pl-1 pr-2 font-medium text-ink">
      {can ? <button type="button" onClick={() => onLook!(asset)} title="Look at it" className="inline-flex items-center gap-1 hover:underline">{inner}</button> : inner}
      {onRemove && <button type="button" aria-label={`Do not point at ${asset.name}`} onClick={onRemove} className="text-ink-muted hover:text-ink"><X size={11} /></button>}
    </span>
  )
}

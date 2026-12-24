import { PIECES_FROM, pieceSizeFor, sendInPieces } from '../../../lib/pieces'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, BookmarkPlus, Crop, Download, ExternalLink, FileText, Film, ImagePlus, Images, Link2, Maximize2, Play, RotateCcw, Upload, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { MediaViewer, type MediaItem } from '../../../components/ui/MediaViewer'
import { SmartVideo } from '../../../components/ui/SmartVideo'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls, fmtBytes } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { sessionHeaders } from '../../../lib/session'
import { assetHref, isPicture, isVideoFile, socialApi, type PostAsset, type PostDetail, type Problem, type Shape } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { fieldBare } from './socialUi'
import { MediaPicker } from './suiteUi'

/**
 * The files of a post, round by round: pictures, a video, a document, or a link to where the creative
 * is kept. A file is measured in the browser as it is added (the networks refuse a wrong shape), a
 * large video goes up in pieces, a picture can be cut to the shape a network wants, turned into a
 * JPEG and given its alt text, and a video gets its cover: an uploaded picture or one of its frames.
 * The file as it was uploaded is kept, so a cut can be taken back.
 */

/** Files up to this size go in one request; bigger ones (pictures too) in pieces, several at once (lib/pieces.ts). */
const SMALL = PIECES_FROM
const LARGE = 250 * 1024 * 1024
const LONG_SIDE = 4096

// ---------- measuring and cutting, in the browser ----------

/** A picture's size, or a video's size and length. Nothing when the browser cannot read the file. */
export async function measure(file: Blob, name: string): Promise<{ w?: number; h?: number; ms?: number }> {
  try {
    if (/^image\//.test(file.type) || /\.(png|jpe?g|gif|webp)$/i.test(name)) {
      const bmp = await createImageBitmap(file)
      const out = { w: bmp.width, h: bmp.height }
      bmp.close()
      return out
    }
    if (/^video\//.test(file.type) || /\.(mp4|mov|m4v|webm)$/i.test(name)) {
      return await new Promise((done) => {
        const url = URL.createObjectURL(file)
        const v = document.createElement('video')
        const end = (r: { w?: number; h?: number; ms?: number }) => { URL.revokeObjectURL(url); done(r) }
        const timer = window.setTimeout(() => end({}), 8000)
        v.preload = 'metadata'
        v.muted = true
        v.onloadedmetadata = () => { window.clearTimeout(timer); end({ w: v.videoWidth || undefined, h: v.videoHeight || undefined, ms: Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : undefined }) }
        v.onerror = () => { window.clearTimeout(timer); end({}) }
        v.src = url
      })
    }
  } catch { /* not a file the browser can read: the server keeps it without a size */ }
  return {}
}

/** Something this screen found out itself and says in its own words (errMsg only knows what the server said). */
export class Told extends Error {}
export const whyNot = (e: unknown, fallback?: string): string => (e instanceof Told ? e.message : errMsg(e, fallback))

const toBlob = (c: HTMLCanvasElement, quality: number) => new Promise<Blob>((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Told('The picture could not be made'))), 'image/jpeg', quality))
const jpgName = (name: string) => `${name.replace(/\.[^.]+$/, '') || 'picture'}.jpg`

async function fileOf(asset: PostAsset): Promise<Blob> {
  const res = await fetch(assetHref(asset.id), { credentials: 'include', headers: sessionHeaders() })
  if (!res.ok) throw new Told('The file could not be read')
  return res.blob()
}

/** A JPEG of a part of a picture: the largest piece of the wanted shape, moved and zoomed as asked. */
async function cut(src: Blob, ratio: number | null, at = { x: 0.5, y: 0.5 }, zoom = 1, maxBytes = Infinity): Promise<{ blob: Blob; w: number; h: number }> {
  const bmp = await createImageBitmap(src)
  try {
    const W = bmp.width, H = bmp.height
    let cw = W, ch = H
    if (ratio) { if (W / H > ratio) cw = H * ratio; else ch = W / ratio }
    cw /= zoom; ch /= zoom
    const sx = (W - cw) * at.x, sy = (H - ch) * at.y
    let scale = Math.min(1, LONG_SIDE / Math.max(cw, ch))
    for (let quality = 0.92, tries = 0; ; tries++) {
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(cw * scale)); c.height = Math.max(1, Math.round(ch * scale))
      const g = c.getContext('2d')
      if (!g) throw new Told('The picture could not be made')
      g.fillStyle = 'white' // goes into the file, not on the screen: a see-through picture gets a white ground, a JPEG has none
      g.fillRect(0, 0, c.width, c.height)
      g.drawImage(bmp, sx, sy, cw, ch, 0, 0, c.width, c.height)
      const blob = await toBlob(c, quality)
      if (blob.size <= maxBytes || tries >= 8) return { blob, w: c.width, h: c.height }
      if (quality > 0.72) quality -= 0.1; else scale *= 0.8
    }
  } finally { bmp.close() }
}

const ratioOf = (shape: string): number | null => {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(shape)
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null
}

/** What a warning offers with one press: the picture as a JPEG, or cut to the shape the network takes (from its middle). */
export async function applyFix(post: PostDetail, problem: Problem): Promise<PostDetail> {
  const asset = post.assets.find((a) => a.id === problem.fileId)
  if (!asset || !problem.fix) throw new Told('That file is not on the post any more')
  const src = await fileOf(asset)
  if (problem.fix.do === 'JPEG') {
    const made = await cut(src, null, undefined, 1, (problem.field === 'cover' ? 2 : 8) * 1024 * 1024 - 20_000)
    return (await socialApi.uploadAsset(post.id, made.blob, jpgName(asset.name), { w: made.w, h: made.h, replaces: asset.id, crop: 'jpeg' })).post
  }
  const ratio = ratioOf(problem.fix.shape)
  if (!ratio) throw new Told('Open the file and cut it by hand')
  const made = await cut(src, ratio)
  return (await socialApi.uploadAsset(post.id, made.blob, jpgName(asset.name), { w: made.w, h: made.h, replaces: asset.id, crop: problem.fix.shape })).post
}

const length = (ms: number | null) => { if (ms == null) return ''; const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const sizeOf = (a: PostAsset) => [a.width && a.height ? `${a.width} × ${a.height}` : '', length(a.durationMs), a.file ? fmtBytes(a.size) : ''].filter(Boolean).join(' · ')

// ---------- the creative ----------

export function Creative({ post, canEdit, onChanged }: { post: PostDetail; canEdit: boolean; onChanged: (p: PostDetail) => void }) {
  const { addToast } = useToast()
  /** Files being kept in the library right now. */
  const keeping = useRef(new Set<string>())
  const input = useRef<HTMLInputElement>(null)
  const coverInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  /** Files on their way: shown at once as tiles with their own preview and how far they are, as a chat app does. */
  const [going, setGoing] = useState<Going[]>([])
  const goingRef = useRef<Going[]>([])
  goingRef.current = going
  useEffect(() => () => { for (const g of goingRef.current) if (g.url) URL.revokeObjectURL(g.url) }, [])
  const [link, setLink] = useState<string | null>(null)
  const [view, setView] = useState<MediaItem | null>(null)
  const [tool, setTool] = useState<string | null>(null)
  const [library, setLibrary] = useState(false)
  const current = Math.max(post.round, 1)
  const media = post.assets.filter((a) => a.role !== 'COVER')
  const cover = post.assets.find((a) => a.role === 'COVER') ?? null
  const rounds = [...new Set(media.map((a) => a.round))].sort((a, b) => b - a)
  if (!rounds.includes(current)) rounds.unshift(current)
  const video = media.find((a) => a.round === current && a.file && isVideoFile(a)) ?? null
  // A file with several things said about it shows the one that stops the post, else the first.
  const warned = useMemo(() => {
    const m = new Map<string, Problem>()
    for (const p of post.problems) if (p.fileId && (!m.has(p.fileId) || (p.stops && !m.get(p.fileId)!.stops))) m.set(p.fileId, p)
    return m
  }, [post.problems])
  const edited = tool ? post.assets.find((a) => a.id === tool) ?? null : null

  async function sendOne(f: File, key: string): Promise<PostDetail> {
    const m = await measure(f, f.name)
    const at = (p: number) => { setGoing((gs) => gs.map((g) => (g.key === key ? { ...g, p } : g))); setBusy(`${f.name}: ${Math.round(p * 100)}%`) }
    if (f.size <= SMALL) return (await socialApi.uploadAsset(post.id, f, f.name, m, (b) => at(Math.min(0.99, b / Math.max(1, f.size))))).post
    // A larger file (a video) goes up in pieces, several at once.
    const { uploadId, pieceSize } = await socialApi.startUpload(post.id, { name: f.name, mime: f.type || undefined, size: f.size, ...m })
    try {
      await sendInPieces({
        file: f, pieceSize: pieceSizeFor(f.size, pieceSize),
        onProgress: at,
        send: (from, index, piece, onBytes) => socialApi.uploadPiece(uploadId, index, piece, from, onBytes),
      })
      setBusy(`${f.name}: finishing`)
      return (await socialApi.finishUpload(uploadId)).post
    } catch (e) {
      void socialApi.cancelUpload(uploadId).catch(() => undefined)
      throw e
    }
  }
  async function upload(files: FileList | null) {
    if (!files?.length) return
    const picked = Array.from(files).filter((f) => {
      if (f.size <= LARGE) return true
      addToast({ type: 'error', message: `${f.name} is larger than 250 MB: add a link to where it is kept instead` })
      return false
    })
    if (input.current) input.current.value = ''
    if (!picked.length) return
    // Every file shows at once, with its own picture or video, and fills in as it goes; they are sent one after
    // another so the carousel keeps the order they were picked in. Each one takes its place in the post when it arrives.
    const tiles: Going[] = picked.map((f, i) => {
      const kind = f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : 'file'
      return { key: `${Date.now()}-${i}-${f.name}`, name: f.name, kind, url: kind === 'file' ? null : URL.createObjectURL(f), p: 0 }
    })
    setGoing((gs) => [...gs, ...tiles])
    const drop = (key: string) => setGoing((gs) => gs.filter((g) => {
      if (g.key !== key) return true
      if (g.url) URL.revokeObjectURL(g.url)
      return false
    }))
    let i = 0
    try {
      for (; i < picked.length; i++) {
        setBusy(`${picked[i].name}…`)
        const next = await sendOne(picked[i], tiles[i].key)
        onChanged(next)
        drop(tiles[i].key)
      }
    } catch (e) {
      addToast({ type: 'error', message: whyNot(e, `Could not upload ${picked[i]?.name ?? 'the file'}`) })
      for (; i < tiles.length; i++) drop(tiles[i].key)
    } finally {
      setBusy(null)
    }
  }
  async function uploadCover(f: File | undefined) {
    if (!f) return
    setBusy('The cover…')
    try {
      // A cover is sent as a JPEG no larger than the networks take (YouTube: 2 MB).
      const made = await cut(f, null, undefined, 1, 2 * 1024 * 1024 - 20_000)
      onChanged((await socialApi.uploadAsset(post.id, made.blob, jpgName(f.name), { role: 'COVER', w: made.w, h: made.h })).post)
    } catch (e) { addToast({ type: 'error', message: whyNot(e, 'Could not add the cover') }) } finally {
      setBusy(null)
      if (coverInput.current) coverInput.current.value = ''
    }
  }
  const act = async (fn: () => Promise<{ post: PostDetail }>) => { try { onChanged((await fn()).post) } catch (e) { addToast({ type: 'error', message: whyNot(e) }) } }
  const move = (list: PostAsset[], i: number, by: number) => {
    const ids = list.map((a) => a.id)
    const j = i + by
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    void act(() => socialApi.orderAssets(post.id, ids))
  }
  const open = (a: PostAsset) => {
    if (canEdit && a.round === current && a.file && (isPicture(a) || isVideoFile(a))) setTool(a.id)
    else if (isPicture(a)) setView({ href: assetHref(a.id), name: a.name, kind: 'image', size: fmtBytes(a.size) })
    else if (a.file && isVideoFile(a)) setView({ href: assetHref(a.id), name: a.name, kind: 'video', size: fmtBytes(a.size) })
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-body-sm font-medium text-ink">Creative</p>
        {canEdit && (
          <span className="flex items-center gap-1">
            <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
            <Button size="sm" variant="secondary" leadingIcon={<Upload size={13} />} disabled={!!busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Add files'}</Button>
            <Button size="sm" variant="ghost" leadingIcon={<Images size={13} />} onClick={() => setLibrary(true)} title="Pictures and videos kept in this project's Media Library">Library</Button>
            <Button size="sm" variant="ghost" leadingIcon={<Link2 size={13} />} onClick={() => setLink(link == null ? '' : null)}>Add a link</Button>
          </span>
        )}
      </div>
      {busy && <p className="mb-1.5 truncate text-body-sm tabular-nums text-ink-muted" role="status">{busy}</p>}
      {link != null && (
        <form className="mb-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (!link.trim()) return; void act(() => socialApi.addLink(post.id, link.trim())).then(() => setLink(null)) }}>
          <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="Figma, Canva or Drive link — https://" aria-label="Link to the creative" className={cn(fieldBare, 'h-8 w-full px-3 text-[13px]')} />
          <Button size="sm" type="submit" disabled={!/^https?:\/\/\S+$/i.test(link.trim())}>Add</Button>
        </form>
      )}
      {rounds.map((r) => {
        const list = media.filter((a) => a.round === r)
        const now = r === current
        return (
          <div key={r} className={cn('mb-2 rounded-btn border px-2.5 py-2', now ? 'border-line' : 'border-dashed border-line opacity-75')}>
            {(rounds.length > 1 || current > 1) && <p className="mb-1.5 text-[11.5px] font-medium text-ink-muted">Round {r}{now ? ' · current' : ' · earlier'}</p>}
            {!list.length && !(now && going.length) ? <p className="py-3 text-center text-body-sm text-ink-faint">{now && current > 1 ? 'The new creative goes here.' : 'No creative yet. Add the pictures, the video (up to 250 MB) or a link to it.'}</p> : (
              <div className={cn('grid gap-2', list.length === 1 && !(now && going.length) && (isPicture(list[0]) || (list[0].file && isVideoFile(list[0]))) ? 'grid-cols-1' : 'grid-cols-3 sm:grid-cols-4')}>
                {list.map((a, i) => {
                  const warn = now ? warned.get(a.id) : undefined
                  // One picture or one video is shown large, and the video plays right here; several are a grid of previews.
                  const alone = list.length === 1 && !(now && going.length)
                  const edge = warn ? (warn.stops ? 'border-danger' : 'border-warning') : 'border-line'
                  return (
                    <div key={a.id} className="group relative">
                      {isPicture(a) ? (
                        <button type="button" onClick={() => open(a)} className={cn('block w-full overflow-hidden rounded-md border bg-slate-100', alone ? 'aspect-video' : 'aspect-square', edge)} title={warn ? warn.message : `${a.name}${sizeOf(a) ? ` · ${sizeOf(a)}` : ''}`}>
                          <img src={`${assetHref(a.id)}?inline=1&v=${a.size}&w=${alone ? 960 : 480}`} alt={a.altText || a.name} loading="lazy" decoding="async" className={cn('h-full w-full', alone ? 'object-contain' : 'object-cover')} />
                        </button>
                      ) : a.file && isVideoFile(a) ? (
                        <VideoPreview asset={a} poster={now && cover ? `${assetHref(cover.id)}?inline=1&v=${cover.size}` : undefined} large={alone} edge={edge} title={warn ? warn.message : `${a.name}${sizeOf(a) ? ` · ${sizeOf(a)}` : ''}`} onOpen={() => open(a)} />
                      ) : (
                        <a href={a.file ? assetHref(a.id) : a.url ?? '#'} target={a.file ? undefined : '_blank'} rel="noreferrer noopener" title={a.name}
                          className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-md border border-line bg-slate-50 px-1.5 text-center text-[11px] text-ink-muted hover:border-line-strong hover:text-ink">
                          {a.file ? <FileText size={18} /> : <ExternalLink size={18} />}<span className="line-clamp-2 break-all">{a.name}</span>{a.file && <span className="inline-flex items-center gap-0.5 text-[10px] text-ink-faint"><Download size={9} />{fmtBytes(a.size)}</span>}
                        </a>
                      )}
                      {((canEdit && now) || a.file) && (
                        <span className="absolute inset-x-0.5 top-0.5 flex justify-between opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                          <span className="flex gap-0.5">
                            {canEdit && now && list.length > 1 && i > 0 && <IconBtn label="Move earlier" onClick={() => move(list, i, -1)}><ArrowLeft size={11} /></IconBtn>}
                            {canEdit && now && list.length > 1 && i < list.length - 1 && <IconBtn label="Move later" onClick={() => move(list, i, 1)}><ArrowRight size={11} /></IconBtn>}
                          </span>
                          <span className="flex gap-0.5">
                            {alone && a.file && isVideoFile(a) && <IconBtn label={canEdit && now ? 'Open it: pick the cover' : 'Open it larger'} onClick={() => open(a)}><Maximize2 size={11} /></IconBtn>}
                            {canEdit && a.file && <IconBtn label="Keep it in the project's Media Library" onClick={() => {
                              // One copy for one press: a second press while the first is on its way does nothing.
                              if (keeping.current.has(a.id)) return
                              keeping.current.add(a.id)
                              socialApi.toLibrary(a.id).then(() => addToast({ type: 'success', message: `${a.name} is kept in the Media Library` })).catch((e) => addToast({ type: 'error', message: whyNot(e) })).finally(() => keeping.current.delete(a.id))
                            }}><BookmarkPlus size={11} /></IconBtn>}
                            {a.file && <a href={assetHref(a.id)} aria-label={`Download ${a.name}`} title="Download" className={iconCls}><Download size={11} /></a>}
                            {canEdit && now && <IconBtn label={`Remove ${a.name}`} onClick={() => void act(() => socialApi.removeAsset(a.id))}><X size={11} /></IconBtn>}
                          </span>
                        </span>
                      )}
                      <span className="pointer-events-none absolute inset-x-0.5 bottom-0.5 flex items-center justify-between gap-1">
                        {list.length > 1 && now ? <span className="rounded bg-card/90 px-1 text-[10px] font-medium tabular-nums text-ink-muted">{i + 1}</span> : <span />}
                        <span className="flex items-center gap-0.5">
                          {a.crop && <span className="rounded bg-card/90 px-1 text-[10px] font-medium text-ink-muted">{a.crop}</span>}
                          {isPicture(a) && a.altText && <span className="rounded bg-card/90 px-1 text-[10px] font-medium text-ink-muted">ALT</span>}
                          {warn && <span className={cn('rounded bg-card/90 p-0.5', warn.stops ? 'text-danger-ink' : 'text-warning-ink')}><AlertTriangle size={11} /></span>}
                        </span>
                      </span>
                    </div>
                  )
                })}
                {now && going.map((g) => <GoingTile key={g.key} g={g} />)}
              </div>
            )}
          </div>
        )
      })}

      {(video || cover) && (
        <div className="mb-2 flex items-center gap-3 rounded-btn border border-line px-2.5 py-2">
          {cover ? (
            <button type="button" onClick={() => (canEdit ? setTool(cover.id) : setView({ href: assetHref(cover.id), name: cover.name, kind: 'image', size: fmtBytes(cover.size) }))} className="h-16 w-16 shrink-0 overflow-hidden rounded-md border border-line bg-slate-100" title={cover.name}>
              <img src={`${assetHref(cover.id)}?inline=1&v=${cover.size}&w=160`} alt="Cover" className="h-full w-full object-cover" />
            </button>
          ) : <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md border border-dashed border-line text-ink-faint"><ImagePlus size={18} /></span>}
          <div className="min-w-0 flex-1">
            <p className="text-body-sm font-medium text-ink">Cover / thumbnail</p>
            <p className="text-[11.5px] text-ink-muted">{cover ? `${sizeOf(cover)}${cover.crop ? ` · ${cover.crop}` : ''}` : 'What people see before the video plays. Without one the network picks a frame.'}</p>
            {canEdit && (
              <div className="mt-1 flex flex-wrap gap-1">
                <input ref={coverInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void uploadCover(e.target.files?.[0])} />
                <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => coverInput.current?.click()}>{cover ? 'Another picture' : 'Upload a picture'}</Button>
                {video && <Button size="sm" variant="ghost" onClick={() => setTool(video.id)}>Pick a frame</Button>}
                {cover && <Button size="sm" variant="ghost" onClick={() => void act(() => socialApi.removeAsset(cover.id))}>Remove</Button>}
              </div>
            )}
          </div>
        </div>
      )}

      {view && <MediaViewer item={view} onClose={() => setView(null)} />}
      {library && <MediaPicker slug={post.project.slug} title="Add from the Media Library" confirm="Add to the post" onClose={() => setLibrary(false)}
        onPick={async (items) => { try { onChanged((await socialApi.fromLibrary(post.id, items.map((m) => m.id))).post); setLibrary(false) } catch (e) { addToast({ type: 'error', message: whyNot(e, 'Could not add the files') }) } }} />}
      {edited && (isVideoFile(edited)
        ? <VideoTool post={post} asset={edited} onClose={() => setTool(null)} onChanged={onChanged} />
        : <PictureTool post={post} asset={edited} warning={warned.get(edited.id)} onClose={() => setTool(null)} onChanged={onChanged} />)}
    </div>
  )
}

const iconCls = 'rounded bg-card/95 p-1 text-ink-muted shadow-xs ring-1 ring-line hover:text-ink'
const IconBtn = ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className={iconCls}>{children}</button>
)

/**
 * A video of the creative, seen without downloading it. Alone it is shown large and plays right here; among
 * other files it is a small picture of its first frame (or its cover) that opens the player. A file the browser
 * cannot play (a .mov outside Safari) falls back to its name.
 */
/** A file on its way to the post. */
type Going = { key: string; name: string; kind: 'image' | 'video' | 'file'; url: string | null; p: number }

/** A file on its way: its own picture (or the video's first frame) from the computer, at once, with how far it is. */
function GoingTile({ g }: { g: Going }) {
  const pct = Math.round(g.p * 100)
  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-md border border-line bg-slate-100" title={`${g.name}: ${pct}%`} role="status" aria-label={`Uploading ${g.name}: ${pct}%`}>
      {g.kind === 'image' && g.url ? <img src={g.url} alt="" className="h-full w-full object-cover opacity-70" />
        : g.kind === 'video' && g.url ? <video src={g.url} muted playsInline preload="metadata" className="h-full w-full object-cover opacity-70" />
        : <span className="flex h-full w-full flex-col items-center justify-center gap-1 px-1.5 text-center text-[11px] text-ink-muted"><FileText size={18} /><span className="line-clamp-2 break-all">{g.name}</span></span>}
      <span className="absolute inset-x-1.5 bottom-1.5 flex items-center gap-1.5 rounded bg-card/90 px-1.5 py-1">
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-slate-200"><span className="block h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${Math.max(3, pct)}%` }} /></span>
        <span className="text-[10px] font-medium tabular-nums text-ink">{pct}%</span>
      </span>
    </div>
  )
}

function VideoPreview({ asset, poster, large, edge, title, onOpen }: { asset: PostAsset; poster?: string; large: boolean; edge: string; title: string; onOpen: () => void }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [asset.id, asset.size])
  if (failed) {
    return (
      <button type="button" onClick={onOpen} title={title} className={cn('flex w-full flex-col items-center justify-center gap-1 rounded-md border bg-slate-50 px-1.5 text-center text-[11px] text-ink-muted hover:text-ink', large ? 'aspect-video' : 'aspect-square', edge)}>
        <Film size={18} /><span className="line-clamp-2 break-all">{asset.name}</span><span className="text-[10px] tabular-nums text-ink-faint">{sizeOf(asset)}</span>
      </button>
    )
  }
  if (large) {
    return (
      <div className={cn('relative aspect-video w-full overflow-hidden rounded-md border bg-slate-950', edge)} title={title}>
        <SmartVideo src={`${assetHref(asset.id)}?inline=1&v=${asset.size}`} poster={poster} preload="metadata" onError={() => setFailed(true)} className="h-full w-full object-contain" label={asset.name} />
      </div>
    )
  }
  return (
    <button type="button" onClick={onOpen} title={title} className={cn('relative block aspect-square w-full overflow-hidden rounded-md border bg-slate-950', edge)}>
      {/* #t=0.1 makes the browser draw the first frame instead of an empty box. */}
      <video src={`${assetHref(asset.id)}?inline=1&v=${asset.size}#t=0.1`} poster={poster} muted playsInline preload="metadata" tabIndex={-1} onError={() => setFailed(true)} className="pointer-events-none h-full w-full object-cover" />
      <span className="absolute inset-0 flex items-center justify-center"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-card/90 text-ink shadow-xs"><Play size={14} className="translate-x-px" /></span></span>
    </button>
  )
}

// ---------- one picture: its shape, its alt text ----------

function PictureTool({ post, asset, warning, onClose, onChanged }: { post: PostDetail; asset: PostAsset; warning?: Problem; onClose: () => void; onChanged: (p: PostDetail) => void }) {
  const { addToast } = useToast()
  const isCover = asset.role === 'COVER'
  const [shape, setShape] = useState<Shape | null>(null)
  const [at, setAt] = useState({ x: 0.5, y: 0.5 })
  const [zoom, setZoom] = useState(1)
  const [alt, setAlt] = useState(asset.altText ?? '')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setAlt(asset.altText ?? '') }, [asset.altText])
  const has = asset.width && asset.height ? asset.width / asset.height : null
  const src = `${assetHref(asset.id)}?inline=1&v=${asset.size}`
  const jpeg = /\.jpe?g$/i.test(asset.name)

  const run = async (fn: () => Promise<PostDetail>, said: string, close = false) => {
    setBusy(true)
    try { onChanged(await fn()); addToast({ type: 'success', message: said }); setShape(null); setAt({ x: 0.5, y: 0.5 }); setZoom(1); if (close) onClose() } catch (e) { addToast({ type: 'error', message: whyNot(e) }) } finally { setBusy(false) }
  }
  // Done keeps the alt text that was typed and not saved yet.
  const done = () => {
    if (!isCover && alt.trim() !== (asset.altText ?? '')) void run(async () => (await socialApi.updateAsset(asset.id, { altText: alt.trim() || null })).post, 'Alt text saved', true)
    else onClose()
  }
  const doCut = () => shape && run(async () => {
    const made = await cut(await fileOf(asset), shape.ratio, at, zoom, isCover ? 2 * 1024 * 1024 - 20_000 : 8 * 1024 * 1024 - 20_000)
    return (await socialApi.uploadAsset(post.id, made.blob, jpgName(asset.name), { w: made.w, h: made.h, replaces: asset.id, crop: shape.key })).post
  }, `Cut to ${shape.label}`)
  const doJpeg = () => run(async () => {
    const made = await cut(await fileOf(asset), null, undefined, 1, isCover ? 2 * 1024 * 1024 - 20_000 : 8 * 1024 * 1024 - 20_000)
    return (await socialApi.uploadAsset(post.id, made.blob, jpgName(asset.name), { w: made.w, h: made.h, replaces: asset.id, crop: 'jpeg' })).post
  }, 'Made into a JPEG')

  return (
    <Modal open onClose={onClose} size="lg" title={isCover ? 'Cover' : asset.name}
      footer={<><a href={assetHref(asset.id)} className="mr-auto inline-flex items-center gap-1.5 text-body-sm font-medium text-primary-ink hover:underline"><Download size={14} /> Download</a><Button variant="secondary" disabled={busy} onClick={done}>Done</Button></>}>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div>
          <div className="flex max-h-[420px] items-center justify-center rounded-btn border border-line bg-slate-100 p-2">
            {shape ? (
              <div className="max-h-[400px] w-full overflow-hidden rounded" style={{ aspectRatio: String(shape.ratio), maxWidth: `${400 * shape.ratio}px` }}>
                <img src={src} alt="" className="h-full w-full object-cover" style={{ objectPosition: `${at.x * 100}% ${at.y * 100}%`, transform: `scale(${zoom})`, transformOrigin: `${at.x * 100}% ${at.y * 100}%` }} />
              </div>
            ) : <img src={src} alt={asset.altText || asset.name} className="max-h-[400px] max-w-full rounded object-contain" />}
          </div>
          <p className="mt-1.5 text-[11.5px] tabular-nums text-ink-muted">{sizeOf(asset)}{asset.crop ? ` · ${asset.crop === 'jpeg' ? 'made into a JPEG' : `cut to ${asset.crop}`}` : ''}</p>
          {warning && <p className={cn('mt-1 flex gap-1.5 text-body-sm', warning.stops ? 'text-danger-ink' : 'text-warning-ink')}><AlertTriangle size={14} className="mt-0.5 shrink-0" />{warning.message}</p>}
        </div>
        <div className="space-y-4">
          <div>
            <p className="mb-1 flex items-center gap-1.5 text-body-sm font-medium text-ink"><Crop size={14} /> Cut to a shape</p>
            <div className="flex flex-wrap gap-1.5">
              {post.shapes.map((s) => {
                const is = has != null && Math.abs(has - s.ratio) < 0.02
                return (
                  <button key={s.key} type="button" aria-pressed={shape?.key === s.key} disabled={is} onClick={() => { setShape(shape?.key === s.key ? null : s); setAt({ x: 0.5, y: 0.5 }); setZoom(1) }} title={is ? 'The picture has this shape' : s.goodFor}
                    className={cn('rounded-full border px-2.5 py-0.5 text-[12px] font-medium', shape?.key === s.key ? 'border-primary/40 bg-primary/10 text-primary-ink' : is ? 'border-line bg-slate-50 text-ink-faint' : 'border-line bg-card text-ink-muted hover:border-line-strong hover:text-ink')}>{s.label}{is ? ' ✓' : ''}</button>
                )
              })}
            </div>
            {shape ? (
              <div className="mt-2.5 space-y-2">
                <p className="text-[11.5px] text-ink-muted">Good for: {shape.goodFor}</p>
                <Slide label="Left to right" value={at.x} min={0} max={1} onChange={(x) => setAt({ ...at, x })} />
                <Slide label="Top to bottom" value={at.y} min={0} max={1} onChange={(y) => setAt({ ...at, y })} />
                <Slide label="Closer" value={zoom} min={1} max={3} onChange={setZoom} />
                <Button size="sm" disabled={busy} onClick={() => void doCut()}>{busy ? 'Cutting…' : `Cut to ${shape.label}`}</Button>
              </div>
            ) : <p className="mt-1.5 text-[11.5px] text-ink-muted">Pick a shape, move the picture inside it, then cut. The file as you uploaded it is kept.</p>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(!jpeg || asset.size > 8 * 1024 * 1024) && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void doJpeg()} title="Instagram takes JPEG pictures up to 8 MB">Make it a JPEG</Button>}
            {asset.cropped && <Button size="sm" variant="ghost" leadingIcon={<RotateCcw size={13} />} disabled={busy} onClick={() => void run(async () => (await socialApi.restoreOriginal(asset.id)).post, 'Back to the file as it was uploaded')}>Back to the original</Button>}
          </div>
          {!isCover && (
            <label className="block">
              <span className="mb-1 flex items-baseline justify-between gap-2 text-body-sm font-medium text-ink">Alt text<span className="text-[11.5px] font-normal text-ink-muted">What is in the picture, for people who cannot see it</span></span>
              <textarea value={alt} onChange={(e) => setAlt(e.target.value)} rows={3} maxLength={1000} placeholder="A technician wiping a laptop on a workbench" className={cn(fieldCls, 'h-auto resize-y py-2')} />
              {alt.trim() !== (asset.altText ?? '') && <Button size="sm" className="mt-1.5" disabled={busy} onClick={() => void run(async () => (await socialApi.updateAsset(asset.id, { altText: alt.trim() || null })).post, 'Alt text saved')}>Save alt text</Button>}
            </label>
          )}
        </div>
      </div>
    </Modal>
  )
}

const Slide = ({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) => (
  <label className="flex items-center gap-2 text-[12px] text-ink-muted">
    <span className="w-24 shrink-0">{label}</span>
    <input type="range" min={min} max={max} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-primary" />
  </label>
)

// ---------- one video: look at it, pick the frame that is its cover ----------

function VideoTool({ post, asset, onClose, onChanged }: { post: PostDetail; asset: PostAsset; onClose: () => void; onChanged: (p: PostDetail) => void }) {
  const { addToast } = useToast()
  const video = useRef<HTMLVideoElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const itself = `${assetHref(asset.id)}?inline=1&v=${asset.size}`

  async function frame() {
    const v = video.current
    if (!v || !v.videoWidth) { addToast({ type: 'error', message: 'Wait until the video shows, then pick the frame' }); return }
    setBusy(true)
    try {
      v.pause()
      const at = v.currentTime
      const best = await itselfAt(at, v).catch(() => null)
      const cover = best ?? await drawn(v, v.videoWidth, v.videoHeight)
      const smaller = !best && v.dataset.quality === 'light'
      onChanged((await socialApi.uploadAsset(post.id, cover.blob, `cover-${Math.round(at)}s.jpg`, { role: 'COVER', w: cover.w, h: cover.h })).post)
      addToast({ type: 'success', message: `The frame at ${length(at * 1000)} is the cover${smaller ? `, at ${cover.w} by ${cover.h}: pick "Full" on the video and take it again for a larger one` : ''}` })
      onClose()
    } catch (e) { addToast({ type: 'error', message: whyNot(e, 'That frame could not be taken: upload a picture as the cover instead') }) } finally { setBusy(false) }
  }

  /** What shows, as a JPEG no larger than the networks take (2 MB). */
  async function drawn(from: CanvasImageSource, w: number, h: number) {
    const c = document.createElement('canvas')
    const scale = Math.min(1, 1920 / Math.max(w, h))
    c.width = Math.round(w * scale); c.height = Math.round(h * scale)
    c.getContext('2d')?.drawImage(from, 0, 0, c.width, c.height)
    let blob = await toBlob(c, 0.9)
    if (blob.size > 2 * 1024 * 1024) blob = await toBlob(c, 0.75)
    return { blob, w: c.width, h: c.height }
  }
  /**
   * What plays here is usually the light copy, which is smaller: the server then takes the same moment from the video
   * as it was uploaded. Null when what plays is the video itself (the frame that shows is it).
   */
  async function itselfAt(at: number, v: HTMLVideoElement) {
    if (v.dataset.quality !== 'light') return null
    const r = await fetch(`${itself}&frame=${at.toFixed(3)}`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(40_000) })
    if (!r.ok) return null
    const blob = await r.blob()
    const bmp = await createImageBitmap(blob)
    try { return blob.size <= 2 * 1024 * 1024 ? { blob, w: bmp.width, h: bmp.height } : await drawn(bmp, bmp.width, bmp.height) } finally { bmp.close() }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={asset.name}
      footer={<><a href={assetHref(asset.id)} className="mr-auto inline-flex items-center gap-1.5 text-body-sm font-medium text-primary-ink hover:underline"><Download size={14} /> Download</a><Button variant="secondary" onClick={onClose}>Close</Button><Button disabled={busy || failed} onClick={() => void frame()}>{busy ? 'Taking the frame…' : 'Use this frame as the cover'}</Button></>}>
      <div className="space-y-2">
        {failed
          ? <p className="rounded-btn border border-line bg-slate-50 px-3 py-8 text-center text-body-md text-ink-muted">This browser cannot play the file (a .mov often plays only in Safari). It still goes out as it is; upload a picture as its cover.</p>
          : <div className="relative"><SmartVideo videoRef={video} src={itself} download={false} crossOrigin="use-credentials" preload="metadata" label={asset.name} onError={() => setFailed(true)} className="max-h-[440px] w-full rounded-btn bg-slate-950" /></div>}
        <p className="text-[11.5px] tabular-nums text-ink-muted">{sizeOf(asset)}</p>
        <p className="text-body-sm text-ink-muted">Stop the video where it looks best, then use that frame as the cover.</p>
      </div>
    </Modal>
  )
}

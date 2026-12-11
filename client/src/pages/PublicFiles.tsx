import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ChevronRight, Download, Eye, File as FileIcon, FileImage, FileSpreadsheet, FileText, Folder, Link2, Lock } from 'lucide-react'

/**
 * /f/:token — a project file or folder opened by a link, by someone outside the company (no sign-in,
 * read only). The server decides everything (server/src/controllers/pmFileLinksController.ts); this
 * page only shows it. A link with a password asks for it once; the browser keeps a pass for 12 hours.
 */

const BASE = (import.meta.env.VITE_API_URL ?? '/api') as string

interface PublicFile { id: string; kind: 'FILE' | 'LINK' | 'DOC'; name: string; description: string | null; size: number; ext: string; url: string | null; updatedAt: string; downloadUrl: string | null; previewUrl: string | null }
interface Info {
  kind: 'FILE' | 'FOLDER'; name: string; company: string | null; expiresAt: string; needsPassword: boolean; locked: boolean
  path?: { id: string; name: string }[]; folders?: { id: string; name: string }[]; files?: PublicFile[]
}

const url = (u: string) => BASE + u.replace(/^\/api/, '')
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { credentials: 'include', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  if (!res.ok) {
    let msg = res.status === 429 ? 'Too many tries. Wait a few minutes and try again.' : 'It may have ended, been stopped, or been copied wrong. Ask the person who sent it for a new link.'
    try { const j = (await res.json()) as { error?: string }; if (j.error && res.status !== 404) msg = j.error } catch { /* not JSON */ }
    throw new Error(msg)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function TypeIcon({ f }: { f: PublicFile }) {
  if (f.kind === 'LINK') return <Link2 size={18} className="text-teal-ink" />
  if (f.kind === 'DOC') return <FileText size={18} className="text-blue-ink" />
  if (f.ext === 'pdf') return <FileText size={18} className="text-danger-ink" />
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(f.ext)) return <FileImage size={18} className="text-primary-ink" />
  if (['xls', 'xlsx', 'csv'].includes(f.ext)) return <FileSpreadsheet size={18} className="text-success-ink" />
  return <FileIcon size={18} className="text-ink-muted" />
}

export default function PublicFiles() {
  const { token = '' } = useParams()
  const [folder, setFolder] = useState<string | null>(null)
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState('')
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    call<Info>(`/shared-files/${encodeURIComponent(token)}${folder ? `?folder=${encodeURIComponent(folder)}` : ''}`)
      .then((r) => { setInfo(r); setError('') }).catch((e: Error) => setError(e.message))
  }, [token, folder])
  useEffect(() => { load() }, [load])
  useEffect(() => { document.title = info ? `${info.name} · shared files` : 'Shared files' }, [info])

  async function unlock(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setWrong('')
    try { await call(`/shared-files/${encodeURIComponent(token)}/unlock`, { method: 'POST', body: JSON.stringify({ password }) }); setPassword(''); load() } catch (err) { setWrong((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="min-h-screen bg-bg px-4 py-8 md:py-14">
      <div className="mx-auto max-w-3xl">
        {error ? (
          <div className="rounded-card border border-line bg-card p-8 text-center shadow-xs">
            <p className="text-h3 font-semibold text-ink">This link does not open anything</p>
            <p className="mt-2 text-body-md text-ink-muted">{error}</p>
          </div>
        ) : !info ? (
          <div className="h-48 animate-pulse rounded-card bg-slate-100" />
        ) : info.locked ? (
          <form onSubmit={unlock} className="mx-auto max-w-sm rounded-card border border-line bg-card p-6 shadow-xs">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-ink-muted"><Lock size={18} /></span>
            <p className="mt-3 text-h3 font-semibold text-ink">{info.name}</p>
            <p className="mt-1 text-body-md text-ink-muted">{info.company ? `${info.company} shared this with a password.` : 'This is shared with a password.'} Ask the person who sent the link for it.</p>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="off" aria-label="Password" placeholder="Password" className="mt-4 h-10 w-full rounded-btn border border-line bg-card px-3 text-body-md outline-none focus:border-primary focus:ring-[3px] focus:ring-primary/15" />
            {wrong && <p className="mt-2 text-body-sm text-danger-ink">{wrong}</p>}
            <button type="submit" disabled={!password || busy} className="mt-3 h-10 w-full rounded-btn bg-primary text-body-md font-medium text-primary-on disabled:opacity-50">Open</button>
          </form>
        ) : (
          <>
            <div className="mb-4">
              <p className="text-body-sm text-ink-muted">{info.company ? `Shared by ${info.company}` : 'Shared with you'} · read only · works until {fmtDay(info.expiresAt)}</p>
              <h1 className="mt-1 flex items-center gap-2 text-h2 font-semibold text-ink">{info.kind === 'FOLDER' && <Folder size={22} className="fill-yellow-muted text-yellow-vivid" />}{info.name}</h1>
              {info.kind === 'FOLDER' && info.path && info.path.length > 1 && (
                <nav aria-label="Folder" className="mt-2 flex flex-wrap items-center gap-1 text-body-md">
                  {info.path.map((p, i) => (
                    <span key={p.id} className="flex items-center gap-1">
                      {i > 0 && <ChevronRight size={14} className="text-ink-faint" />}
                      <button type="button" onClick={() => setFolder(i === 0 ? null : p.id)} className={i === info.path!.length - 1 ? 'font-medium text-ink' : 'text-ink-muted hover:text-ink'}>{p.name}</button>
                    </span>
                  ))}
                </nav>
              )}
            </div>
            <div className="overflow-hidden rounded-card border border-line bg-card shadow-xs">
              {!info.folders?.length && !info.files?.length ? <p className="py-14 text-center text-body-md text-ink-muted">This folder is empty.</p> : (
                <ul className="divide-y divide-line">
                  {info.folders?.map((f) => (
                    <li key={f.id}>
                      <button type="button" onClick={() => setFolder(f.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
                        <Folder size={18} className="shrink-0 fill-yellow-muted text-yellow-vivid" /><span className="truncate font-medium text-ink">{f.name}</span>
                      </button>
                    </li>
                  ))}
                  {info.files?.map((f) => (
                    <li key={f.id} className="flex items-center gap-3 px-4 py-3">
                      <span className="shrink-0"><TypeIcon f={f} /></span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-body-md font-medium text-ink">{f.name}</p>
                        <p className="truncate text-body-sm text-ink-muted">{f.kind === 'LINK' ? f.url : f.kind === 'DOC' ? 'Document' : fmtBytes(f.size)}{f.description ? ` · ${f.description}` : ''}</p>
                      </div>
                      {f.previewUrl && <a href={url(f.previewUrl)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-line px-2.5 text-body-sm font-medium text-ink hover:bg-slate-50"><Eye size={14} /> Open</a>}
                      {f.downloadUrl && <a href={url(f.downloadUrl)} className="inline-flex h-8 items-center gap-1.5 rounded-btn bg-primary px-2.5 text-body-sm font-medium text-primary-on"><Download size={14} /> Download</a>}
                      {f.kind === 'LINK' && f.url && <a href={f.url} target="_blank" rel="noreferrer noopener" className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-line px-2.5 text-body-sm font-medium text-ink hover:bg-slate-50"><Link2 size={14} /> Open link</a>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="mt-6 text-center text-body-sm text-ink-faint">Shared through Metriq</p>
          </>
        )}
      </div>
    </div>
  )
}

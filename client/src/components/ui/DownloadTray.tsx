import { useEffect, useSyncExternalStore } from 'react'
import { Check, Download as DownloadIcon, RotateCw, TriangleAlert, X } from 'lucide-react'
import { closeDownload, downloads, retryDownload, watchDownloads, watchFileLinks } from '../../lib/fastDownload'
import { watchPictures } from '../../lib/originalPictures'
import { cn } from '../../lib/cn'

const size = (n: number) => (n >= 1024 * 1024 * 1024 ? `${(n / 1024 / 1024 / 1024).toFixed(2)} GB` : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/**
 * Files on their way down (lib/fastDownload.ts): a small list at the top of the screen (clear of the chat's message
 * box) with each one's name, how far it is and how fast, an X to stop it and, when it failed, a way to try again. It also makes every "download" link of the app use the fast way,
 * and a picture saved with a right click the picture itself (lib/originalPictures.ts).
 */
export function DownloadTray() {
  useEffect(() => watchFileLinks(), [])
  useEffect(() => watchPictures(), [])
  const list = useSyncExternalStore(watchDownloads, downloads)
  if (!list.length) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(4.5rem+env(safe-area-inset-top))] z-[95] flex flex-col items-center gap-2 px-3" aria-live="polite">
      {list.map((d) => {
        const part = d.total ? Math.min(1, d.got / d.total) : 0
        const left = d.total && d.rate > 0 ? Math.ceil((d.total - d.got) / d.rate) : null
        return (
          <div key={d.id} role="status" className="pointer-events-auto w-full max-w-sm rounded-card border border-line bg-card px-3 py-2.5 shadow-overlay">
            <div className="flex items-center gap-2">
              <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full', d.state === 'failed' ? 'bg-danger/10 text-danger-ink' : d.state === 'saved' ? 'bg-success/10 text-success-ink' : 'bg-primary/10 text-primary-ink')}>
                {d.state === 'failed' ? <TriangleAlert size={14} /> : d.state === 'saved' ? <Check size={14} /> : <DownloadIcon size={14} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-sm font-medium text-ink" title={d.name}>{d.name}</p>
                <p className="truncate text-[11.5px] tabular-nums text-ink-muted">
                  {d.state === 'failed' ? d.error ?? 'Could not download'
                    : d.state === 'saved' ? `Saved${d.total ? ` · ${size(d.total)}` : ''}`
                      : d.total ? `${Math.round(part * 100)}% · ${size(d.got)} of ${size(d.total)}${d.rate > 0 ? ` · ${size(d.rate)}/s` : ''}${left != null && left > 2 ? ` · ${left >= 90 ? `${Math.round(left / 60)} min` : `${left} s`} left` : ''}`
                        : 'Starting…'}
                </p>
              </div>
              {d.state === 'failed' && <button type="button" onClick={() => retryDownload(d.id)} aria-label={`Try downloading ${d.name} again`} title="Try again" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><RotateCw size={14} /></button>}
              <button type="button" onClick={() => closeDownload(d.id)} aria-label={d.state === 'going' ? `Stop downloading ${d.name}` : 'Close'} title={d.state === 'going' ? 'Stop' : 'Close'} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><X size={14} /></button>
            </div>
            {d.state === 'going' && (
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)} aria-label={`Downloading ${d.name}`}>
                <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${part * 100}%` }} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

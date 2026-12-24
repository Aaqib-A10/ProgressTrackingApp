import { useEffect, useState } from 'react'
import { fetchInParts } from '../../lib/fastDownload'

/** A larger picture is left to the browser. */
const MOST = 80 * 1024 * 1024
/** The last pictures seen in full stay here (up to 100 MB in all) while the page is open, so a second look is at once. */
const HOLD = 100 * 1024 * 1024
const kept = new Map<string, Blob>()
/** Only what never changes under its address: a file sent in chat or added to a task. */
const STAYS = /\/(chat\/files|projects\/attachments)\//
function keep(src: string, blob: Blob): void {
  if (!STAYS.test(src)) return
  kept.delete(src)
  kept.set(src, blob)
  let all = 0
  for (const b of kept.values()) all += b.size
  for (const k of [...kept.keys()]) { if (all <= HOLD || kept.size <= 1) break; all -= kept.get(k)!.size; kept.delete(k) }
}

/** How wide the small copy is (server/src/lib/thumbs.ts). */
const SMALL = 960

/**
 * A stored picture, seen large in its full quality. Its small copy shows at once; then the picture itself, as it was
 * uploaded, is fetched in parts, four at a time (lib/fastDownload.ts), and takes its place. `src` is its address in the
 * page (`...?inline=1`). A moving picture (GIF) is shown as it is: it has no small copy.
 */
export function FullPicture(props: { src: string; name: string; className?: string; onClick?: () => void }) {
  return <Picture key={props.src} {...props} />
}

function Picture({ src, name, className, onClick }: { src: string; name: string; className?: string; onClick?: () => void }) {
  const moving = /\.gif$/i.test(name)
  const [full, setFull] = useState<string | null>(moving ? src : null)
  const [share, setShare] = useState<number | null>(null)
  /** The picture itself is asked for once its small copy is there, so the copy is not held up. */
  const [ask, setAsk] = useState(() => !moving && kept.has(src))
  useEffect(() => {
    if (!ask) return
    let url: string | null = null
    const stop = new AbortController()
    const show = async (blob: Blob) => {
      url = URL.createObjectURL(blob)
      // Read before it is shown, so the small copy is not followed by an empty place.
      const img = new Image()
      img.src = url
      const good = await img.decode().then(() => true, () => false)
      if (!stop.signal.aborted) setFull(good ? url : src)
    }
    const had = kept.get(src)
    if (had) void show(had)
    else {
      const began = Date.now()
      let bytes = 0, total: number | null = null
      fetchInParts(src, {
        signal: stop.signal, most: MOST,
        onStart: (m) => { total = m.total },
        // Said only when it takes a moment.
        onBytes: (n) => { bytes = Math.max(0, bytes + n); if (total && Date.now() - began > 700) setShare(Math.min(99, Math.floor((bytes / total) * 100))) },
      }).then((f) => { if (stop.signal.aborted) return; keep(src, f.blob); return show(f.blob) })
        // Too big to hold, or it could not be fetched this way: the browser fetches it as any picture.
        .catch(() => { if (!stop.signal.aborted) setFull(src) })
    }
    return () => { stop.abort(); if (url) URL.revokeObjectURL(url) }
  }, [ask, src])
  return (
    <>
      <img
        src={full ?? `${src}&w=${SMALL}`}
        data-original={src}
        alt={name}
        onClick={onClick}
        // Wider than a small copy ever is: the server had none to give and sent the picture itself. Nothing more to fetch.
        onLoad={(e) => { if (!full && e.currentTarget.naturalWidth <= SMALL) setAsk(true) }}
        onError={() => { if (!full) setFull(src) }}
        className={className}
      />
      {!full && share != null && (
        <p role="status" className="keep-palette pointer-events-none absolute bottom-6 left-1/2 z-10 -translate-x-1/2 rounded-full bg-slate-900/80 px-3 py-1 text-[11.5px] tabular-nums text-white shadow-xs">Loading the full quality… {share}%</p>
      )}
    </>
  )
}

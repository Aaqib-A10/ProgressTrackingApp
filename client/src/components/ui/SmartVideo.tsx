import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { fetchInParts } from '../../lib/fastDownload'

/** A video held here whole to be played: larger ones keep playing as they arrive. */
const MOST = 300 * 1024 * 1024
/** Seconds the player may stand still while it is playing before the video is fetched the fast way; longer before its first picture. */
const PATIENCE = 5
const PATIENCE_AT_START = 8
/** Fetching it whole is given up when it would take longer than this (seconds): it then plays as it arrives, as before. */
const LONGEST = 75
/** Seconds of fetching before that is judged. */
const JUDGE_AFTER = 6

const mb = (n: number) => (n >= 100 * 1024 * 1024 ? `${Math.round(n / 1024 / 1024)} MB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

// The last videos fetched whole stay here (up to 300 MB in all) while the page is open, so opening one again is at
// once. Only one whose address names its version (`v=`): another address may show a changed file the next time.
const kept = new Map<string, Blob>()
function keep(src: string, blob: Blob): void {
  if (!/[?&]v=/.test(src)) return
  kept.delete(src)
  kept.set(src, blob)
  let all = 0
  for (const b of kept.values()) all += b.size
  for (const k of [...kept.keys()]) { if (all <= MOST || kept.size <= 1) break; all -= kept.get(k)!.size; kept.delete(k) }
}

/**
 * A video player that does not stand still. It plays the video as it arrives, like any player. When what arrives
 * cannot keep up (it is playing and has stood still for five seconds; eight before its first picture), the video is
 * fetched as parts, four at a time (lib/fastDownload.ts), with how far it is shown over the player, and then plays
 * from where it was, with nothing more to wait for. A video too large for that (over 300 MB, or more than 75 seconds
 * away) goes on playing as it arrives, and so does one the person asks to. The element this is put in must be
 * positioned (`relative`): the progress is laid over it.
 */
export function SmartVideo({ src, className, autoPlay, onError, label, ...rest }: {
  src: string
  className?: string
  autoPlay?: boolean
  onError?: () => void
  label?: string
  poster?: string
  preload?: 'none' | 'metadata' | 'auto'
}) {
  const ref = useRef<HTMLVideoElement>(null)
  // 'direct': as it arrives. 'fetching': being fetched in parts. 'held': playing the copy held here.
  const [mode, setMode] = useState<'direct' | 'fetching' | 'held'>(() => (kept.has(src) ? 'held' : 'direct'))
  const [copy, setCopy] = useState<Blob | null>(() => kept.get(src) ?? null)
  const [held, setHeld] = useState<string | null>(null)
  const [got, setGot] = useState<{ bytes: number; total: number | null; rate: number }>({ bytes: 0, total: null, rate: 0 })
  const [box, setBox] = useState<CSSProperties | undefined>(undefined)
  const resume = useRef<{ at: number; play: boolean } | null>(null)
  const gaveUp = useRef(false)
  const shown = useRef(src)

  // Another video: start over.
  useEffect(() => {
    if (shown.current === src) return
    shown.current = src
    const has = kept.get(src)
    setCopy(has ?? null); setMode(has ? 'held' : 'direct'); setBox(undefined); gaveUp.current = false; resume.current = null
  }, [src])
  // The address of the copy held here lives as long as the copy is shown.
  useEffect(() => {
    if (!copy) { setHeld(null); return }
    const url = URL.createObjectURL(copy)
    setHeld(url)
    return () => URL.revokeObjectURL(url)
  }, [copy])

  // Asked to play at once: it is started here (not by the browser's own autoplay), so "playing" is true from the start
  // and false when the browser will not start a video by itself.
  useEffect(() => {
    const v = ref.current
    if (autoPlay && v && !resume.current && (mode === 'direct' || (mode === 'held' && held))) void v.play().catch(() => undefined)
  }, [autoPlay, src, mode, held])

  // Standing still while it is playing?
  useEffect(() => {
    if (mode !== 'direct') return
    const v = ref.current
    if (!v) return
    let still = 0
    const clock = window.setInterval(() => {
      if (gaveUp.current || v.error || v.ended || v.paused || document.hidden) { still = 0; return }
      // HAVE_FUTURE_DATA (3) and up: it has what it needs to go on.
      still = v.readyState < 3 ? still + 1 : 0
      if (still < (v.readyState < 1 ? PATIENCE_AT_START : PATIENCE)) return
      resume.current = { at: v.currentTime || 0, play: true }
      if (v.clientWidth > 0 && v.clientHeight > 0) setBox({ width: v.clientWidth, height: v.clientHeight })
      setMode('fetching')
    }, 1000)
    return () => window.clearInterval(clock)
  }, [mode, src])

  // Fetch it in parts, then play the copy held here.
  useEffect(() => {
    if (mode !== 'fetching') return
    const v = ref.current
    // Stop what was arriving, so its connection is free for the parts.
    if (v) { v.pause(); v.removeAttribute('src'); v.load() }
    const stop = new AbortController()
    const began = Date.now()
    let bytes = 0, total: number | null = null, seenAt = began, seenBytes = 0, rate = 0
    setGot({ bytes: 0, total: null, rate: 0 })
    const back = () => { gaveUp.current = true; setMode('direct') }
    const clock = window.setInterval(() => {
      const now = Date.now(), dt = (now - seenAt) / 1000
      if (dt >= 0.9) { rate = Math.max(0, (bytes - seenBytes) / dt); seenAt = now; seenBytes = bytes }
      setGot({ bytes, total, rate })
      // Far too long to wait for: play it as it arrives after all. Judged once the four connections are at work, by
      // the better of the speed now and the speed so far.
      const sofar = (now - began) / 1000
      const speed = Math.max(rate, bytes / sofar)
      if (sofar >= JUDGE_AFTER && total != null && speed > 0 && (total - bytes) / speed > LONGEST) { stop.abort(); window.clearInterval(clock); back() }
    }, 300)
    fetchInParts(src, { signal: stop.signal, most: MOST, onStart: (m) => { total = m.total }, onBytes: (n) => { bytes = Math.max(0, bytes + n) } })
      .then((f) => { if (stop.signal.aborted) return; keep(src, f.blob); setCopy(f.blob); setMode('held') })
      // Too big to hold, or it could not be fetched this way: back to playing it as it arrives.
      .catch(() => { if (!stop.signal.aborted) back() })
      .finally(() => window.clearInterval(clock))
    return () => { stop.abort(); window.clearInterval(clock) }
  }, [mode, src])

  // Back where it was.
  const onMeta = () => {
    const v = ref.current, r = resume.current
    if (!v || !r || mode === 'fetching') return
    resume.current = null
    if (r.at > 0 && Number.isFinite(v.duration) && r.at < v.duration) v.currentTime = r.at
    if (r.play) void v.play().catch(() => undefined)
    setBox(undefined)
  }

  const part = got.total ? Math.min(1, got.bytes / got.total) : 0
  const left = got.total && got.rate > 0 ? Math.ceil((got.total - got.bytes) / got.rate) : null
  return (
    <>
      <video
        ref={ref}
        {...rest}
        src={mode === 'held' ? held ?? undefined : mode === 'fetching' ? undefined : src}
        controls={mode !== 'fetching'}
        playsInline
        onLoadedMetadata={onMeta}
        onError={() => {
          if (!ref.current?.error) return
          // The copy held here would not play (a kind this browser only plays from the server): back to playing it as
          // it arrives, where a video that cannot be played at all is said so.
          if (mode === 'held') { kept.delete(src); setCopy(null); gaveUp.current = true; resume.current ??= { at: 0, play: true }; setMode('direct') } else if (mode === 'direct') onError?.()
        }}
        className={className}
        style={mode === 'fetching' ? box : undefined}
        aria-label={label}
      />
      {mode === 'fetching' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <div className="keep-palette pointer-events-auto w-full max-w-xs rounded-card bg-slate-900/90 px-4 py-3 text-white shadow-overlay">
            <p className="text-body-sm font-medium" role="status" aria-live="polite">Loading the video{got.total ? ` · ${Math.round(part * 100)}%` : '…'}</p>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)} aria-label="Loading the video">
              <div className="h-full rounded-full bg-white transition-[width] duration-200" style={{ width: `${part * 100}%` }} />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-3">
              <p className="min-w-0 truncate text-[11.5px] tabular-nums text-white/70">{got.total ? `${mb(got.bytes)} of ${mb(got.total)}` : 'Starting'}{got.rate > 0 ? ` · ${mb(got.rate)}/s` : ''}{left != null && left > 2 ? ` · ${left} s left` : ''}</p>
              <button type="button" onClick={() => { gaveUp.current = true; setMode('direct') }} className="shrink-0 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-white/80 underline-offset-2 hover:text-white hover:underline">Play now</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

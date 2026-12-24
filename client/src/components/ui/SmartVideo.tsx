import { useCallback, useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import { Download } from 'lucide-react'
import { fetchInParts, originalOf, saveFile } from '../../lib/fastDownload'
import { cn } from '../../lib/cn'

/** A video held here whole to be played: larger ones keep playing as they arrive. */
const MOST = 300 * 1024 * 1024
/** Seconds the player may stand still while it is playing before the video is fetched the fast way; longer before its first picture. */
const PATIENCE = 5
const PATIENCE_AT_START = 8
/** Fetching it whole is given up when it would take longer than this (seconds): it then plays as it arrives, as before. */
const LONGEST = 75
/** Seconds of fetching before that is judged. */
const JUDGE_AFTER = 6
/** While the light copy is being made it is asked for this often (ms), this many times. */
const ASK_EVERY = 5000
const ASK_TIMES = 60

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

/** The address of a video's light copy (server/src/lib/videoLight.ts). */
const lightOf = (src: string) => { const [a, hash] = src.split('#'); return `${a}${a.includes('?') ? '&' : '?'}light=1${hash ? `#${hash}` : ''}` }
/** Is the light copy there? 'wait' while the server is making it, or when it could not be asked. */
async function askLight(addr: string): Promise<'ok' | 'wait' | 'none'> {
  try {
    const r = await fetch(addr, { method: 'HEAD', credentials: 'include', cache: 'no-store' })
    return r.ok ? 'ok' : r.status === 409 || r.status >= 500 ? 'wait' : 'none'
  } catch { return 'wait' }
}
/** Seconds the player has ready beyond where it plays. */
function ahead(v: HTMLVideoElement): number {
  const t = v.currentTime
  for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= t + 0.5 && v.buffered.end(i) > t) return v.buffered.end(i) - t
  return 0
}

/**
 * A video player that does not stand still.
 *
 * It plays the light copy of the video when the server has one (about a tenth of the size, so it arrives faster than
 * it plays); "Full" in its corner plays the video as it was uploaded. While the light copy is still being made the
 * video itself plays, and the player moves to the light copy, where it was, as soon as it is there (unless what
 * plays is going well).
 *
 * Whatever plays, when what arrives cannot keep up (it is playing and has stood still for five seconds; eight before
 * its first picture), it is fetched as parts, four at a time (lib/fastDownload.ts), with how far it is shown over the
 * player, and then plays from where it was, with nothing more to wait for. A video too large for that (over 300 MB,
 * or more than 75 seconds away) goes on playing as it arrives, and so does one the person asks to. The element this
 * is put in must be positioned (`relative`): the progress and the quality switch are laid over it.
 *
 * Saving it always gives the video as it was uploaded. The browser's own ways (Download in the player's menu, "Save
 * video as" on a right click) save what plays, which is mostly the light copy (24 Dec 2026: "the quality goes down when
 * someone downloads it"), so the first is taken out and the second is not offered while the light copy plays; the
 * Download button does it instead: the one in the corner, or that of the window it is in (then `download={false}`).
 */
export function SmartVideo({ src, className, autoPlay, onError, label, light, download = true, videoRef, ...rest }: {
  src: string
  className?: string
  autoPlay?: boolean
  onError?: () => void
  label?: string
  poster?: string
  preload?: 'none' | 'metadata' | 'auto'
  crossOrigin?: 'anonymous' | 'use-credentials'
  /** Play the light copy when there is one. By default for a video looked at in the page (`inline=1` in its address). */
  light?: boolean
  /** A Download button in the corner; false where the window around the player already has one in sight. */
  download?: boolean
  /** The player itself, for whoever needs it (to take a frame). */
  videoRef?: MutableRefObject<HTMLVideoElement | null>
}) {
  const lightable = light ?? /[?&]inline=1(&|#|$)/.test(src)
  const ref = useRef<HTMLVideoElement | null>(null)
  const setRef = useCallback((el: HTMLVideoElement | null) => { ref.current = el; if (videoRef) videoRef.current = el }, [videoRef])
  // Which one plays: the light copy or the video itself.
  const [quality, setQuality] = useState<'light' | 'full'>(lightable ? 'light' : 'full')
  // What is known of the light copy: nothing yet, it plays, it is being made, there is none.
  const [lightIs, setLightIs] = useState<'unknown' | 'ok' | 'wait' | 'none'>('unknown')
  // The person picked the video itself: it is not moved to the light copy behind their back.
  const chose = useRef(false)
  const addr = quality === 'light' ? lightOf(src) : src
  // 'direct': as it arrives. 'fetching': being fetched in parts. 'held': playing the copy held here.
  const [mode, setMode] = useState<'direct' | 'fetching' | 'held'>(() => (kept.has(addr) ? 'held' : 'direct'))
  const [copy, setCopy] = useState<Blob | null>(() => kept.get(addr) ?? null)
  const [held, setHeld] = useState<string | null>(null)
  const [got, setGot] = useState<{ bytes: number; total: number | null; rate: number }>({ bytes: 0, total: null, rate: 0 })
  const [box, setBox] = useState<CSSProperties | undefined>(undefined)
  const resume = useRef<{ at: number; play: boolean } | null>(null)
  const gaveUp = useRef(false)
  const shownSrc = useRef(src)
  const shown = useRef(addr)
  const now = useRef({ mode, quality, lightIs })
  now.current = { mode, quality, lightIs }
  // The video itself would not play here (a kind this browser does not know, or the connection went).
  const [fullBad, setFullBad] = useState(false)
  // How often the light copy, though it is there, would not play.
  const lightFell = useRef(0)
  // The person asked for the video itself and it would not play: said for a moment, over the light copy.
  const [noFull, setNoFull] = useState(false)
  useEffect(() => {
    if (!noFull) return
    const t = window.setTimeout(() => setNoFull(false), 5000)
    return () => window.clearTimeout(t)
  }, [noFull])
  // A right click while the light copy plays: where to save the video from, said for a moment.
  const [saveHint, setSaveHint] = useState(false)
  useEffect(() => {
    if (!saveHint) return
    const t = window.setTimeout(() => setSaveHint(false), 5000)
    return () => window.clearTimeout(t)
  }, [saveHint])

  // Another video: start over.
  useEffect(() => {
    if (shownSrc.current === src) return
    shownSrc.current = src
    chose.current = false; resume.current = null; lightFell.current = 0; setFullBad(false)
    setQuality(lightable ? 'light' : 'full'); setLightIs('unknown')
  }, [src, lightable])
  // Another address (another video, or its other quality): what is held of it, if anything.
  useEffect(() => {
    if (shown.current === addr) return
    shown.current = addr
    const has = kept.get(addr)
    setCopy(has ?? null); setMode(has ? 'held' : 'direct'); setBox(undefined); gaveUp.current = false
  }, [addr])
  // The address of the copy held here lives as long as the copy is shown.
  useEffect(() => {
    if (!copy) { setHeld(null); return }
    const url = URL.createObjectURL(copy)
    setHeld(url)
    return () => URL.revokeObjectURL(url)
  }, [copy])

  /** Remember where it is and whether it plays, for what plays next (a place not gone back to yet is kept). */
  const remember = () => {
    const v = ref.current
    if (v && now.current.mode !== 'fetching' && !resume.current && (v.currentTime > 0 || !v.paused)) resume.current = { at: v.currentTime, play: !v.paused }
  }
  /** Play the other quality from where this one is. */
  const go = (q: 'light' | 'full') => { remember(); setMode('direct'); setQuality(q) }
  const pick = (q: 'light' | 'full') => {
    if (q === quality) return
    chose.current = q === 'full'
    if (q === 'full') setFullBad(false)
    go(q)
  }

  // The light copy is being made: ask again until it is there, then move to it where this one is.
  useEffect(() => {
    if (lightIs !== 'wait' || quality !== 'full') return
    let off = false, tries = 0
    const clock = window.setInterval(() => {
      if (document.hidden) return
      if (++tries > ASK_TIMES) { setLightIs('none'); return }
      void askLight(lightOf(src)).then((s) => {
        if (off || s === 'wait') return
        setLightIs(s)
        if (s !== 'ok' || chose.current || now.current.mode === 'held') return
        const v = ref.current
        // Going well as it is (far ahead of where it plays): left alone; the switch in the corner is there.
        if (v && now.current.mode === 'direct' && !v.error && !v.paused && v.readyState >= 3 && ahead(v) > 20) return
        go('light')
      })
    }, ASK_EVERY)
    return () => { off = true; window.clearInterval(clock) }
  }, [lightIs, quality, src]) // eslint-disable-line react-hooks/exhaustive-deps

  // The video itself would not play: the light copy does when there is one; said so only when there is none to wait for.
  useEffect(() => {
    if (!fullBad || quality !== 'full') return
    if (lightIs === 'ok' && lightFell.current < 2) { if (chose.current) setNoFull(true); chose.current = false; go('light') } else if (lightIs === 'ok' || lightIs === 'none' || !lightable) onError?.()
  }, [fullBad, quality, lightIs, lightable]) // eslint-disable-line react-hooks/exhaustive-deps

  // Asked to play at once: it is started here (not by the browser's own autoplay), so "playing" is true from the start
  // and false when the browser will not start a video by itself.
  useEffect(() => {
    const v = ref.current
    if (v && (resume.current ? resume.current.play : autoPlay) && (mode === 'direct' || (mode === 'held' && held))) void v.play().catch(() => undefined)
  }, [autoPlay, addr, mode, held])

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
      // The light copy is there: that is what keeps up (unless the person asked for the video itself).
      if (now.current.quality === 'full' && now.current.lightIs === 'ok' && !chose.current && lightFell.current < 2) { go('light'); return }
      resume.current = { at: resume.current?.at ?? v.currentTime, play: true }
      if (v.clientWidth > 0 && v.clientHeight > 0) setBox({ width: v.clientWidth, height: v.clientHeight })
      setMode('fetching')
    }, 1000)
    return () => window.clearInterval(clock)
  }, [mode, addr]) // eslint-disable-line react-hooks/exhaustive-deps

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
    fetchInParts(addr, { signal: stop.signal, most: MOST, onStart: (m) => { total = m.total }, onBytes: (n) => { bytes = Math.max(0, bytes + n) } })
      .then((f) => { if (stop.signal.aborted) return; keep(addr, f.blob); setCopy(f.blob); setMode('held') })
      // Too big to hold, or it could not be fetched this way: back to playing it as it arrives.
      .catch(() => { if (!stop.signal.aborted) back() })
      .finally(() => window.clearInterval(clock))
    return () => { stop.abort(); window.clearInterval(clock) }
  }, [mode, addr])

  // Back where it was.
  const onMeta = () => {
    const v = ref.current, r = resume.current
    if (!v || !r || mode === 'fetching') return
    resume.current = null
    if (r.at > 0 && Number.isFinite(v.duration) && r.at < v.duration) v.currentTime = r.at
    if (r.play) void v.play().catch(() => undefined)
    setBox(undefined)
  }
  const onLoaded = () => {
    if (quality === 'light' && mode !== 'fetching') setLightIs('ok')
    onMeta()
  }

  const part = got.total ? Math.min(1, got.bytes / got.total) : 0
  const left = got.total && got.rate > 0 ? Math.ceil((got.total - got.bytes) / got.rate) : null
  return (
    <>
      <video
        ref={setRef}
        data-quality={quality}
        {...rest}
        src={mode === 'held' ? held ?? undefined : mode === 'fetching' ? undefined : addr}
        controls={mode !== 'fetching'}
        controlsList="nodownload"
        onContextMenu={(e) => { if (quality === 'light') { e.preventDefault(); setSaveHint(true) } }}
        playsInline
        onLoadedMetadata={onLoaded}
        onError={() => {
          const v = ref.current
          if (!v?.error) return
          if (mode === 'held') {
            // The copy held here would not play (a kind this browser only plays from the server): back to playing it as
            // it arrives, where a video that cannot be played at all is said so.
            kept.delete(addr); setCopy(null); gaveUp.current = true; resume.current ??= { at: 0, play: true }; setMode('direct')
          } else if (mode === 'direct' && quality === 'light') {
            // No light copy (yet), or the connection went: the video itself plays, from here, while the server is asked.
            // The copy is there after all: back to it (once; a second time it is the copy that does not play here).
            const of = src, dropped = v.error.code === MediaError.MEDIA_ERR_NETWORK
            remember()
            setLightIs('unknown'); setFullBad(false); setQuality('full')
            void askLight(lightOf(of)).then((s) => {
              if (shownSrc.current !== of) return
              setLightIs(s)
              if (s === 'ok' && (dropped || ++lightFell.current < 2) && !chose.current) go('light')
            })
          } else if (mode === 'direct') { remember(); setFullBad(true) }
        }}
        className={className}
        style={mode === 'fetching' ? box : undefined}
        aria-label={label}
      />
      {mode !== 'fetching' && (download || (lightable && lightIs === 'ok')) && (
        <div className="keep-palette absolute left-2 top-2 z-10 flex items-center gap-1 text-[11px] font-medium text-white/80 opacity-80 transition-opacity hover:opacity-100 focus-within:opacity-100">
          {lightable && lightIs === 'ok' && (
            <div role="group" aria-label="Video quality" className="flex gap-0.5 rounded-full bg-slate-900/75 p-0.5 shadow-xs">
              {(['light', 'full'] as const).map((q) => (
                <button key={q} type="button" aria-pressed={quality === q} onClick={() => pick(q)}
                  title={q === 'light' ? 'A light copy of the video: it plays without stopping. The video itself is not changed.' : 'The video as it was uploaded. It may stop to load on a slow connection.'}
                  className={cn('rounded-full px-2 py-0.5', quality === q ? 'bg-white text-slate-900' : 'hover:text-white')}>{q === 'light' ? 'Light' : 'Full'}</button>
              ))}
            </div>
          )}
          {download && <button type="button" onClick={() => void saveFile(originalOf(src), label)} title="Download the video as it was uploaded, in its full quality"
            className="flex items-center gap-1 rounded-full bg-slate-900/75 px-2 py-1 shadow-xs hover:text-white"><Download size={12} /> Download</button>}
        </div>
      )}
      {fullBad && quality === 'full' && mode === 'direct' && (lightIs === 'wait' || lightIs === 'unknown') && lightable && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <p role="status" className="keep-palette max-w-xs rounded-card bg-slate-900/90 px-4 py-3 text-center text-body-sm text-white shadow-overlay">Getting a copy ready that plays here…</p>
        </div>
      )}
      {noFull && quality === 'light' && (
        <p role="status" className="keep-palette pointer-events-none absolute left-2 top-10 z-10 max-w-xs rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-[11.5px] text-white shadow-xs">The full video would not play here. This is the light copy.</p>
      )}
      {saveHint && quality === 'light' && mode !== 'fetching' && !noFull && (
        <p role="status" className="keep-palette pointer-events-none absolute left-2 top-10 z-10 max-w-xs rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-[11.5px] text-white shadow-xs">To save this video press Download: it gives the video in its full quality.</p>
      )}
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

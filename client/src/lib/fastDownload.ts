import { oneOfFour as lane } from './pieces'
import { isNativeApp } from '../mobile/native'

/**
 * Fetching a file faster. A browser saves a file, and plays a video, over one connection, and on the live site several
 * connections together carry more than one (six at once each came as fast as one alone, 22 Dec 2026; uploads measured
 * four times faster on four, 21 Dec). So a file is fetched as parts of up to 4 MB, four at a time (each asks the server for
 * its own bytes), put together here and handed to the browser to save, or to the video player to play. These share
 * their four connections with uploads (lib/pieces.ts), and take them one part at a time, so an upload or another
 * download started meanwhile gets its turn. A file that cannot be had this way is left to the browser's own download.
 */

const PART = 4 * 1024 * 1024
/** A part is not made smaller than this. */
const SMALLEST = 256 * 1024
/** The first piece asked for: small, so what the file is comes back at once. */
const START = 256 * 1024
/** Bigger than this is left to the browser (the whole file is held here until it is saved). */
const MOST = 400 * 1024 * 1024
/** Waits before a part is asked again (ms): a connection that drops for a quarter of a minute is ridden out. */
const AGAIN = [1000, 2000, 4000, 8000]

export interface Download {
  id: number
  name: string
  /** Bytes in all (null until the first answer). */
  total: number | null
  got: number
  /** Bytes a second, over the last moments. */
  rate: number
  state: 'going' | 'saved' | 'failed'
  error?: string
}

let jobs: Download[] = []
let nextId = 1
const watchers = new Set<() => void>()
const stops = new Map<number, AbortController>()
const again = new Map<number, () => void>()
let pending = 0

function tell(): void {
  if (pending) return
  pending = window.setTimeout(() => { pending = 0; jobs = jobs.map((j) => ({ ...j })); watchers.forEach((w) => w()) }, 120)
}
export function watchDownloads(fn: () => void): () => void { watchers.add(fn); return () => { watchers.delete(fn) } }
export function downloads(): Download[] { return jobs }

function drop(id: number): void { jobs = jobs.filter((j) => j.id !== id); stops.delete(id); again.delete(id); watchers.forEach((w) => w()) }
/** Stop one that is on its way, or take a finished or failed one off the list. */
export function closeDownload(id: number): void { stops.get(id)?.abort(); drop(id) }
/** Start a failed one again. */
export function retryDownload(id: number): void { const go = again.get(id); drop(id); go?.() }

/** The server said no (or failed): told to the person. */
export class Refused extends Error {
  constructor(public status: number, message = 'Refused') { super(message) }
}
/** Larger than may be held here. */
export class TooBig extends Error {}
/** This file cannot be had in parts (the server gives none of it, or it changed on the way): the browser's own download takes it. */
export class NotInParts extends Error {}


/** The name the server gives the file ("Content-Disposition"). */
export function nameIn(header: string | null): string | null {
  if (!header) return null
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)
  if (star) { try { return decodeURIComponent(star[1].trim()) } catch { /* the plain name below */ } }
  const plain = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(header) ?? /filename\s*=\s*([^;]+)/i.exec(header)
  return plain ? plain[1].replace(/\\(.)/g, '$1').trim() || null : null
}

/** "bytes 0-99/1234" → where the part starts and how long the whole file is. */
export function rangeIn(header: string | null): { from: number; to: number; total: number } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec((header ?? '').trim())
  return m ? { from: Number(m[1]), to: Number(m[2]), total: Number(m[3]) } : null
}

/** Read an answer to its end, saying how many bytes came each time. */
async function take(res: Response, came: (n: number) => void): Promise<Blob> {
  if (!res.body) { const b = await res.blob(); came(b.size); return b }
  const reader = res.body.getReader()
  const chunks: BlobPart[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    came(value.length)
  }
  return new Blob(chunks)
}

async function refusal(res: Response): Promise<Refused> {
  let message = res.status === 404 ? 'The file is not there any more' : res.status === 401 ? 'Sign in again to download' : `The server answered ${res.status}`
  try { const j = await res.clone().json() as { error?: string }; if (j?.error) message = j.error } catch { /* not JSON */ }
  return new Refused(res.status, message)
}

/**
 * The browser's own download: one connection, its own progress. In a browser it is started as a download, so a
 * connection that is down does not take the person off the page; in the phone app the address is opened, which the
 * app hands to the phone's downloads.
 */
export function browserDownload(href: string): void {
  if (isNativeApp()) { window.location.assign(href); return }
  const a = document.createElement('a')
  a.href = href
  a.download = ''
  a.dataset.plain = '1' // not taken by watchFileLinks again
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

const onPhoneApple = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
/** Where a file put together here can be saved: not in the phone app (it saves web addresses only) nor on an iPhone or iPad. */
const canSaveHere = () => !isNativeApp() && !onPhoneApple() && typeof ReadableStream !== 'undefined'

const FILE_PATH = /\/(download|file)$|\/chat\/files\/[^/]+$/
/** A link that saves a stored file (not one that shows it in the page). */
export function isFileLink(href: string): boolean {
  try {
    const u = new URL(href, window.location.href)
    return u.origin === window.location.origin && u.pathname.startsWith('/api/') && FILE_PATH.test(u.pathname) && u.searchParams.get('inline') !== '1'
  } catch { return false }
}

/** The address that saves a stored file as it was uploaded, from the one that shows it in the page (its light copy too). */
export function originalOf(shown: string): string {
  const u = new URL(shown, window.location.href)
  for (const k of ['inline', 'light', 'v', 'w', 'frame']) u.searchParams.delete(k)
  u.hash = ''
  return u.href
}

export interface Fetched { blob: Blob; name: string | null; total: number }

/**
 * The whole file at `href`, fetched as a small start and then parts of up to 4 MB, four at a time, and put together. `onBytes` is told how many
 * bytes came (less than nothing when a part is asked again). Throws TooBig when the file is larger than `most`,
 * NotInParts when it cannot be had this way, Refused when the server says no.
 */
export async function fetchInParts(href: string, o: {
  signal?: AbortSignal
  most?: number
  /** What the put-together file is said to be; by default what the server says. */
  type?: string
  onStart?: (m: { name: string | null; total: number | null }) => void
  onBytes?: (n: number) => void
}): Promise<Fetched> {
  const most = o.most ?? MOST
  const stop = new AbortController()
  const outer = o.signal
  const onOuter = () => stop.abort()
  if (outer?.aborted) stop.abort()
  outer?.addEventListener('abort', onOuter)
  const came = (n: number) => o.onBytes?.(n)
  // The file as it was at the first answer: a part of another file (replaced meanwhile) is never mixed in.
  let asOf: string | null = null
  const ask = (from: number, to: number) => fetch(href, {
    credentials: 'include', cache: 'no-store', signal: stop.signal,
    headers: asOf ? { Range: `bytes=${from}-${to}`, 'If-Range': asOf } : { Range: `bytes=${from}-${to}` },
  })
  const final = (e: unknown, tries: number) => stop.signal.aborted || e instanceof TooBig || e instanceof NotInParts || (e instanceof Refused && e.status < 500) || tries >= AGAIN.length

  type Meta = { name: string | null; total: number | null; ranged: boolean; type: string }
  let meta: Meta | null = null

  /** A wait that ends at once when the fetch is stopped. */
  const pause = (ms: number) => new Promise<void>((done, fail) => {
    const end = () => { window.clearTimeout(t); fail(new DOMException('Stopped', 'AbortError')) }
    const t = window.setTimeout(() => { stop.signal.removeEventListener('abort', end); done() }, ms)
    if (stop.signal.aborted) end(); else stop.signal.addEventListener('abort', end, { once: true })
  })
  /**
   * One request in one of the four places, asked again when the network (or a busy server) fails it. The place is
   * given back between tries, so a part that waits to be asked again holds up nobody else.
   */
  const patiently = async <T>(once: () => Promise<T>): Promise<T> => {
    for (let tries = 0; ; tries++) {
      try {
        return await lane(async () => {
          if (stop.signal.aborted) throw new DOMException('Stopped', 'AbortError')
          return once()
        })
      } catch (e) {
        if (final(e, tries)) throw e
        await pause(AGAIN[tries])
      }
    }
  }

  /** One part after the start. */
  const part = async (from: number, to: number, total: number): Promise<Blob> => {
    let added = 0
    try {
      const res = await ask(from, to)
      if (res.status === 200 || res.status === 416) throw new NotInParts('The file changed while it was downloading')
      if (res.status !== 206) throw await refusal(res)
      const r = rangeIn(res.headers.get('Content-Range'))
      if (!r || r.from !== from || r.total !== total) throw new NotInParts('The file changed while it was downloading')
      const blob = await take(res, (n) => { added += n; came(n) })
      if (blob.size !== to - from + 1) throw new Error('A part came short')
      return blob
    } catch (e) { came(-added); throw e }
  }

  /**
   * The start of the file: a small piece, so the answer that says how long the file is, what it is called and what
   * it is comes quickly and the four places are at work from the first second.
   */
  const first = async (): Promise<Blob> => {
    let added = 0
    try {
      const res = await ask(0, START - 1)
      // An empty file has no first bytes to give (416).
      if (res.status === 416) throw new NotInParts('Nothing to give in parts')
      if (!res.ok) throw await refusal(res)
      const r = res.status === 206 ? rangeIn(res.headers.get('Content-Range')) : null
      // A part whose place cannot be read (the header is hidden from the page) must not pass for the whole file.
      if (res.status === 206 && (!r || r.from !== 0)) throw new NotInParts('The part does not say where it belongs')
      const total = r ? r.total : Number(res.headers.get('Content-Length')) || null
      if (meta) {
        if (meta.ranged !== !!r || (r && r.total !== meta.total)) throw new NotInParts('The file changed while it was downloading')
      } else {
        meta = { name: nameIn(res.headers.get('Content-Disposition')), total, ranged: !!r, type: o.type ?? res.headers.get('Content-Type') ?? 'application/octet-stream' }
        asOf = r ? res.headers.get('Last-Modified') : null
        o.onStart?.({ name: meta.name, total })
      }
      if (total != null && total > most) throw new TooBig()
      const blob = await take(res, (n) => { added += n; came(n) })
      if (r && blob.size !== r.to + 1) throw new Error('A part came short')
      if (blob.size > most) throw new TooBig()
      return blob
    } catch (e) { came(-added); throw e }
  }

  try {
    const head = await patiently(first)
    const m = meta as Meta | null
    if (!m) throw new Error('Nothing came')
    // The server sent the whole file in one answer (it does not give parts of this one).
    if (!m.ranged) return { blob: new Blob([head], { type: m.type }), name: m.name, total: head.size }
    const total = m.total!
    // What is left after the start, in parts of 4 MB at most, shared out evenly: with parts of a fixed size a photo of
    // 6 MB kept only two of the four connections busy and took three times as long (24 Dec 2026).
    const rest = Math.max(0, total - head.size)
    const size = Math.max(SMALLEST, Math.ceil(rest / (4 * Math.max(1, Math.ceil(rest / (4 * PART))))))
    const count = Math.ceil(rest / size)
    const parts: Blob[] = [head]
    // Up to four hands each take the next part, one at a time, so whoever else waits for a connection gets a turn.
    let next = 0
    const hand = async () => {
      while (next < count) {
        const i = next++
        const from = head.size + i * size
        parts[i + 1] = await patiently(() => part(from, Math.min(total, from + size) - 1, total))
      }
    }
    const hands = Array.from({ length: Math.min(4, count) }, hand)
    // The first failure stops the others.
    hands.forEach((p) => p.catch(() => stop.abort()))
    await Promise.all(hands)
    const blob = new Blob(parts, { type: m.type })
    if (blob.size !== total) throw new Error('The file came incomplete')
    return { blob, name: m.name, total }
  } catch (e) {
    stop.abort()
    throw e
  } finally {
    outer?.removeEventListener('abort', onOuter)
  }
}

/** Save the file at `href`: in parts, four at a time, with its progress on the screen. */
export async function saveFile(href: string, hint?: string): Promise<void> {
  if (!canSaveHere()) { browserDownload(href); return }
  const id = nextId++
  const stop = new AbortController()
  const job: Download = { id, name: hint || 'Download', total: null, got: 0, rate: 0, state: 'going' }
  const mine = () => jobs.find((j) => j.id === id)
  const set = (p: Partial<Download>) => { const j = mine(); if (j) { Object.assign(j, p); tell() } }
  jobs = [...jobs, job]
  stops.set(id, stop)
  watchers.forEach((w) => w())
  // Speed: what came in the last second or so.
  let seenAt = Date.now(), seenGot = 0
  const clock = window.setInterval(() => {
    const j = mine(); if (!j) return
    const now = Date.now(), dt = (now - seenAt) / 1000
    if (dt >= 0.9) { set({ rate: Math.max(0, (j.got - seenGot) / dt) }); seenAt = now; seenGot = j.got }
  }, 500)
  try {
    const f = await fetchInParts(href, {
      signal: stop.signal,
      type: 'application/octet-stream',
      onStart: (m) => set({ name: m.name || hint || 'download', total: m.total }),
      onBytes: (n) => { const j = mine(); if (j) { j.got = Math.max(0, j.got + n); tell() } },
    })
    if (!mine()) return // stopped by the person while the last part came
    const url = URL.createObjectURL(f.blob)
    const a = document.createElement('a')
    a.href = url
    a.download = f.name || hint || 'download'
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000)
    set({ state: 'saved', total: f.total, got: f.total, rate: 0 })
    window.setTimeout(() => { if (mine()?.state === 'saved') drop(id) }, 5000)
  } catch (e) {
    if (!mine()) return // stopped by the person: taken off the list already
    if (e instanceof TooBig || e instanceof NotInParts) { drop(id); browserDownload(href); return }
    // The server said no, or the connection stayed down: said here, with a way to try again. The page is never left.
    again.set(id, () => { void saveFile(href, hint) })
    set({ state: 'failed', rate: 0, error: e instanceof Refused ? e.message : 'The connection dropped before it was all here' })
  } finally {
    window.clearInterval(clock)
    stops.delete(id)
  }
}

/** Every link in the app that saves a stored file goes through saveFile (a new tab, or a key held, is left alone). */
export function watchFileLinks(): () => void {
  const on = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!a || a.dataset.plain || !canSaveHere() || !isFileLink(a.href)) return
    e.preventDefault()
    void saveFile(a.href, a.getAttribute('download') || undefined)
  }
  document.addEventListener('click', on)
  return () => document.removeEventListener('click', on)
}

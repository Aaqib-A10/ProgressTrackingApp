import { ApiError } from './api'

/**
 * Sending and fetching files faster. Each connection to the live site carries about 200 KB/s (measured 19 Dec 2026),
 * but four connections at once carry four times that. So a big file goes up as pieces sent a few at a time (each says
 * where it belongs: `at`, its first byte), and several files go up side by side.
 */

/** Files bigger than this go in pieces, several at once; smaller ones in one request. */
export const PIECES_FROM = 2 * 1024 * 1024
/** How many pieces (or files) are on their way at the same time. */
export const AT_ONCE = 4

/** The size of each piece: never more than the server takes, and small enough that even a 3 MB file is sent in parallel. */
export function pieceSizeFor(size: number, serverPiece: number): number {
  return Math.max(256 * 1024, Math.min(serverPiece, Math.max(1024 * 1024, Math.ceil(size / AT_ONCE))))
}

/** A failure worth trying the same piece again for (the network, a busy server), not a refusal. */
function retryable(e: unknown): boolean {
  // "Send smaller pieces" (chat, after a 413) is a decision for the caller, not a passing failure.
  if ((e as { smaller?: boolean } | null)?.smaller) return false
  return !(e instanceof ApiError) || e.status >= 500 || e.status === 408 || e.status === 429
}

// All pieces of every file share AT_ONCE requests: the live site speaks HTTP/1.1, where a browser keeps six connections
// to it, so three files of four lanes each would leave the rest of the app waiting behind them.
let inFlight = 0
const queue: (() => void)[] = []
export async function oneOfFour<T>(send: () => Promise<T>): Promise<T> {
  if (inFlight >= AT_ONCE) await new Promise<void>((go) => queue.push(go))
  inFlight++
  try { return await send() } finally { inFlight--; queue.shift()?.() }
}

/**
 * Sends `file` in pieces of `pieceSize`, `atOnce` at a time. A piece that fails for the network is sent again up to
 * three more times; any other failure stops the rest. Reports 0..1 as pieces arrive.
 */
export async function sendInPieces(o: {
  file: Blob
  pieceSize: number
  /** Sends one piece; `onBytes` (when the sender can tell) says how much of it has gone so far. */
  send: (at: number, index: number, piece: Blob, onBytes: (sent: number) => void) => Promise<unknown>
  onProgress?: (p: number) => void
  cancelled?: () => boolean
  atOnce?: number
}): Promise<void> {
  const count = Math.max(1, Math.ceil(o.file.size / o.pieceSize))
  let next = 0
  let sent = 0
  let failed: unknown = null
  // What has gone of the pieces still on their way, so the bar moves while they go (told at most once a percent).
  const going = new Map<number, number>()
  let told = -1
  const tell = () => {
    let p = sent
    for (const b of going.values()) p += b
    // Never back: a piece that failed after it had gone is sent again without the bar falling.
    const share = Math.max(told / 100, Math.min(1, p / Math.max(1, o.file.size)))
    if (Math.floor(share * 100) === told && share < 1) return
    told = Math.floor(share * 100)
    o.onProgress?.(share)
  }
  o.onProgress?.(0)
  const lane = async () => {
    while (!failed && next < count) {
      if (o.cancelled?.()) { failed = new Error('cancelled'); return }
      const index = next++
      const at = index * o.pieceSize
      const piece = o.file.slice(at, Math.min(o.file.size, at + o.pieceSize))
      for (let attempt = 1; ; attempt++) {
        try { await oneOfFour(() => o.send(at, index, piece, (b) => { going.set(index, Math.min(b, piece.size)); tell() })); going.delete(index); break } catch (e) {
          going.delete(index)
          if (o.cancelled?.()) { failed = new Error('cancelled'); return }
          if (!retryable(e) || attempt >= 4) { failed ??= e; return }
          await new Promise((ok) => setTimeout(ok, 1500 * attempt))
        }
      }
      sent += piece.size
      tell()
    }
  }
  await Promise.all(Array.from({ length: Math.min(o.atOnce ?? AT_ONCE, count) }, lane))
  if (failed) throw failed
}

/** Runs `fn` on each item, `atOnce` at a time; the results come back in the items' order. */
export async function eachAtOnce<T, R>(items: T[], atOnce: number, fn: (item: T, i: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length)
  let next = 0
  const lane = async () => {
    while (next < items.length) {
      const i = next++
      try { out[i] = { status: 'fulfilled', value: await fn(items[i], i) } } catch (reason) { out[i] = { status: 'rejected', reason } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, lane))
  return out
}

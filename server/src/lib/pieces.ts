import fs from 'node:fs/promises'
import { HttpError } from './pm/access'

/**
 * A file sent in pieces (project Files, chat, social posts). Each connection to the site is slow on its own (about
 * 200 KB/s measured on 19 Dec 2026) but several at once add up, so the app sends a few pieces at the same time: a piece
 * says where it belongs in the file (`?at=` byte offset) and is written there, in whatever order the pieces arrive.
 * A piece without `at` is the older way (one after another, in order), kept for pages loaded before this change.
 */
export interface PieceUpload {
  size: number
  received: number
  pieces: number
  tmp: string
  lastAt: number
  /** Pieces placed by offset: start -> length. */
  placed?: Map<number, number>
}

/** Takes one piece of `u` (the request's raw body), placed by `?at=` or appended in order by `?index=`. */
export async function takePiece(u: PieceUpload, query: Record<string, unknown>, body: unknown): Promise<number> {
  const buf = body as Buffer
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'Empty piece')
  u.lastAt = Date.now()
  if (query.at !== undefined) {
    const at = Number(query.at)
    if (!Number.isSafeInteger(at) || at < 0 || at + buf.length > u.size) throw new HttpError(400, 'That piece is outside the file')
    if (u.pieces > 0) throw new HttpError(409, 'This upload is being sent in order')
    const placed = (u.placed ??= new Map())
    const had = placed.get(at)
    if (had === buf.length) return u.received // the same piece sent again
    if (had !== undefined) throw new HttpError(409, 'A different piece was already sent for that place')
    // A piece that runs into one already here would leave the upload unable to finish: refused now, not at the end.
    for (const [s, l] of placed) if (at < s + l && s < at + buf.length) throw new HttpError(409, 'That piece overlaps one already sent')
    if (u.received + buf.length > u.size) throw new HttpError(400, 'More data than the file size')
    // Kept before the write, so the same piece arriving twice at once is written once and counted once.
    placed.set(at, buf.length)
    u.received += buf.length
    try {
      const fh = await fs.open(u.tmp, 'r+')
      try { await fh.write(buf, 0, buf.length, at) } finally { await fh.close() }
    } catch (e) {
      placed.delete(at)
      u.received -= buf.length
      throw e
    }
    return u.received
  }
  const index = Number(query.index)
  if (u.placed?.size) throw new HttpError(409, 'This upload is being sent by place')
  if (index < u.pieces) return u.received // a retry of a piece we already have
  if (index !== u.pieces) throw new HttpError(409, `Expected piece ${u.pieces}`)
  if (u.received + buf.length > u.size) throw new HttpError(400, 'More data than the file size')
  await fs.appendFile(u.tmp, buf)
  u.pieces++
  u.received += buf.length
  return u.received
}

/**
 * A person may have ten unfinished files at once. Photos of the chat go up before Send (24 Dec 2026), so a page that was
 * closed can leave some here; when all ten places are taken, the one that has been quiet the longest makes room: one
 * that is all here but was not sent for half a minute (the app sends it again if it is still wanted), or one that got
 * nothing for five minutes. Null when all of them are really on their way.
 */
export function leftBehind<T extends PieceUpload>(mine: T[], now: number): T | null {
  const old = mine.filter((u) => now - u.lastAt > (u.received === u.size ? 30_000 : 5 * 60_000))
  return old.sort((a, b) => a.lastAt - b.lastAt)[0] ?? null
}

/** Every byte of the file arrived, once: in order, or as pieces that fit together with no gap and no overlap. */
export function piecesComplete(u: PieceUpload): boolean {
  if (u.received !== u.size) return false
  if (!u.placed?.size) return true
  let next = 0
  for (const [at, len] of [...u.placed.entries()].sort((a, b) => a[0] - b[0])) {
    if (at !== next) return false
    next += len
  }
  return next === u.size
}

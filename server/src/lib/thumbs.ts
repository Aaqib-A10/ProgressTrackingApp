import fs from 'node:fs/promises'
import path from 'node:path'
import { contentDisposition } from './contentDisposition'
import { LIGHT, LIGHT_TMP, NO_LIGHT } from './videoLight'

/**
 * Small copies of pictures for lists and grids (a post's cover on the board, a comment's picture, a chat picture).
 * Each connection to the live site carries about 200 KB/s (19 Dec 2026), so a 4 MB photo shown 40 pixels wide took
 * 20 seconds; its copy 480 pixels wide is a few dozen KB. A copy is made once, the first time it is asked for, and kept
 * next to the picture (`<stored name>.w480.webp`); the picture itself is never changed. Anything that cannot be made
 * smaller (not a picture, a broken file) is sent as it is.
 */
export const THUMB_WIDTHS = [160, 480, 960] as const
const PICTURE = /\.(png|jpe?g|webp|avif|tiff?|bmp)$/i
/** Pictures larger than this (pixels) are sent as they are rather than decoded (a decoding bomb). */
const MAX_PIXELS = 80_000_000

/** The width asked for with `?w=` when it is one we make, else null. */
export function thumbWidth(query: Record<string, unknown>): number | null {
  const w = Number(query.w)
  return (THUMB_WIDTHS as readonly number[]).includes(w) ? w : null
}

type Sharp = typeof import("sharp").default
let loaded: Promise<Sharp | null> | null = null
/** sharp is loaded on first use (it is already installed with the search model's packages). */
function sharpLib(): Promise<Sharp | null> {
  loaded ??= import('sharp').then((m) => {
    const s = ((m as unknown as { default?: Sharp }).default ?? m) as Sharp
    s.cache(false)
    s.concurrency(2)
    return s
  }).catch(() => null)
  return loaded
}

const making = new Map<string, Promise<string | null>>()
// At most two copies are made at once: sharp works on Node's four shared background threads, which every file read and
// write of every request also waits for, so a board of new pictures must not take them all (second read, 19 Dec 2026).
let working = 0
const waiting: (() => void)[] = []
async function turn<T>(job: () => Promise<T>): Promise<T> {
  if (working >= 2) await new Promise<void>((go) => waiting.push(go))
  working++
  try { return await job() } finally { working--; waiting.shift()?.() }
}

/** The path of a smaller copy of the picture at `full` (made now if needed), or null to send the picture itself. */
export async function thumbOf(full: string, name: string, width: number): Promise<string | null> {
  if (!PICTURE.test(name) && !PICTURE.test(full)) return null
  const out = `${full}.w${width}.webp`
  try { await fs.access(out); return out } catch { /* not made yet */ }
  const busy = making.get(out)
  if (busy) return busy
  const job = turn(async () => {
    const sharp = await sharpLib()
    if (!sharp) return null
    const tmp = `${out}.${process.pid}.${Date.now()}.tmp`
    try {
      // Only real still pictures, whatever the file is called (an SVG or a PDF named .png is sent as it is). A GIF is
      // sent as it is too, so it keeps moving.
      const meta = await sharp(full, { limitInputPixels: MAX_PIXELS, failOn: 'none' }).metadata()
      if (!['jpeg', 'png', 'webp', 'avif', 'heif', 'tiff'].includes(String(meta.format)) || (meta.pages ?? 1) > 1) return null
      await sharp(full, { limitInputPixels: MAX_PIXELS, failOn: 'none', animated: false })
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: 74 })
        .toFile(tmp)
      await fs.rename(tmp, out)
      return out
    } catch {
      await fs.rm(tmp, { force: true }).catch(() => undefined)
      return null
    }
  })
  making.set(out, job)
  try { return await job } finally { making.delete(out) }
}

/** The small copies of a stored picture are thrown away with it. */
export async function removeThumbs(full: string): Promise<void> {
  await Promise.all(THUMB_WIDTHS.map((w) => fs.rm(`${full}.w${w}.webp`, { force: true }).catch(() => undefined)))
  // A video's light copy (lib/videoLight.ts) goes with it too.
  await Promise.all([LIGHT, LIGHT_TMP, NO_LIGHT].map((x) => fs.rm(full + x, { force: true }).catch(() => undefined)))
}

/**
 * Sends the small copy when `?w=` asks for one and one can be made; true when it was sent. The copy goes out as a
 * webp picture, kept by the browser like the picture it stands for (`cache`).
 */
export async function sendThumb(query: Record<string, unknown>, res: import('express').Response, full: string, name: string, cache: string): Promise<boolean> {
  const w = thumbWidth(query)
  if (!w) return false
  const thumb = await thumbOf(full, name, w)
  if (!thumb) return false
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', cache)
  res.setHeader('Content-Type', 'image/webp')
  // Whatever saves the copy all the same (a picture dragged out of the page) gets a name that says what it is.
  res.setHeader('Content-Disposition', contentDisposition('inline', `${path.basename(name, path.extname(name))} (small copy for viewing).webp`))
  await new Promise<void>((done) => res.sendFile(path.resolve(thumb), (err) => { if (err && !res.headersSent) res.status(404).end(); done() }))
  return true
}

import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Response } from 'express'
import { contentDisposition } from './contentDisposition'

/**
 * A light copy of a video, for looking at it in the page. A video as it comes from the editor is often 8 to 10 Mbit a
 * second (a minute is 70 MB and more), more than a connection to the live site carries, so its player ran dry again
 * and again (22 Dec 2026). The light copy is the same video 540 pixels on its short side at about 1 Mbit a second
 * (a minute is about 7 MB), made once by ffmpeg and kept next to the video (`<stored name>.light.mp4`). The video
 * itself is never changed: downloads, what goes out to the networks and "Full quality" in the player use it as it is.
 *
 * ffmpeg comes with the optional package `ffmpeg-static`, or from FFMPEG_PATH; without it nothing is made and every
 * video plays as before.
 */
export const LIGHT = '.light.mp4'
/** Marks a video no light copy is made of (it failed, or the copy would not be clearly smaller). */
export const NO_LIGHT = '.light.no'
/** The copy while it is being made: always this name, so one left by a restart is written over, and goes with the video. */
export const LIGHT_TMP = '.light.tmp'
/** The kinds a copy is made of, each read as the one container it is, so a file that only carries the name (a playlist that points at other files) is not followed. */
const KINDS: Record<string, string> = { mp4: 'mov', m4v: 'mov', mov: 'mov', webm: 'matroska' }
/** Smaller videos play as they are. */
const SMALLEST = 4 * 1024 * 1024
/** A copy that takes longer than this is given up. */
const LONGEST_MS = 20 * 60 * 1000
/** After a failure that may pass (no memory, a full disk, a restart) it is tried again, but not before this long. */
const AGAIN_MS = 10 * 60 * 1000

const kindOf = (name: string) => KINDS[path.extname(name).replace('.', '').toLowerCase()]

let program: Promise<string | null> | null = null
/** Where ffmpeg is, or null. */
export function ffmpeg(): Promise<string | null> {
  program ??= (async () => {
    const found: string[] = []
    const own = process.env.FFMPEG_PATH?.trim()
    if (own) found.push(own)
    try {
      // Not a fixed name: the package is optional and may not be installed.
      const name = 'ffmpeg-static'
      const m = (await import(name)) as { default?: unknown }
      if (typeof m.default === 'string') found.push(m.default)
    } catch { /* not installed */ }
    // One that is there but cannot run here counts as not there.
    for (const p of found) if ((await run(p, ['-version'], 15_000)).ok) return p
    return null
  })()
  return program
}

const making = new Map<string, Promise<void>>()
// One at a time, on two threads and at low priority: a copy must never slow the app down for everyone.
let line: Promise<void> = Promise.resolve()

/** `own`: it is about the video: ffmpeg itself ended with an error, or was not done in time (not killed, not impossible to start). */
function run(bin: string, args: string[], longest = LONGEST_MS): Promise<{ ok: boolean; own: boolean; said: string }> {
  return new Promise((done) => {
    let said = ''
    let over = false
    let child: ReturnType<typeof spawn>
    try { child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }) } catch (e) { done({ ok: false, own: false, said: String(e) }); return }
    const end = (ok: boolean, own = false) => { if (over) return; over = true; clearTimeout(clock); process.removeListener('exit', kill); done({ ok, own, said }) }
    const kill = () => { try { child.kill('SIGKILL') } catch { /* gone */ } }
    const clock = setTimeout(() => { said += ' (took too long)'; kill(); end(false, true) }, longest)
    process.once('exit', kill)
    try { if (child.pid) os.setPriority(child.pid, 10) } catch { /* as it is */ }
    child.stderr?.on('data', (d: Buffer) => { said = (said + d.toString('utf8')).slice(-6000) })
    child.on('error', (e) => { said += ` ${e.message}`; end(false) })
    child.on('close', (code) => end(code === 0, code !== null && code !== 0 && code !== 255)) // 255: told to stop
  })
}
/** Errors ffmpeg ends with that say nothing about the video. */
const PASSING = /No space left|Cannot allocate|Out of memory|Too many open files|Input\/output error|Permission denied|Resource temporarily/i
/** Videos to leave alone until then, after a failure that may pass. */
const later = new Map<string, number>()

async function make(bin: string, full: string, out: string, kind: string): Promise<void> {
  let size: number
  try { size = (await fs.stat(full)).size } catch { return }
  const tmp = full + LIGHT_TMP
  // A new file, never one that a converter left over from before a restart may still be writing to.
  await fs.rm(tmp, { force: true }).catch(() => undefined)
  const { ok, own, said } = await run(bin, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    // Only this file, read as the container its name says.
    '-protocol_whitelist', 'file', '-f', kind, '-threads', '2', '-i', full,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '-1',
    // 540 pixels on the short side, never larger than it is, both sides even.
    '-vf', "scale='if(gt(iw,ih),-2,trunc(min(540,iw)/2)*2)':'if(gt(iw,ih),trunc(min(540,ih)/2)*2,-2)'",
    // Its own frames as they are: a recording made in a browser says "1000 a second", and would be filled up to that.
    '-fps_mode', 'vfr',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-maxrate', '900k', '-bufsize', '1800k', '-pix_fmt', 'yuv420p', '-g', '60',
    '-c:a', 'aac', '-b:a', '64k', '-ac', '2',
    // What the player needs first is at the front, so it starts at once and can jump anywhere.
    '-movflags', '+faststart', '-threads', '2', '-f', 'mp4', tmp,
  ])
  const gone = await fs.access(full).then(() => false, () => true)
  const made = ok && !gone ? await fs.stat(tmp).then((s) => s.size, () => 0) : 0
  // Kept only when it is clearly lighter than the video itself.
  let moved = true
  if (made > 0 && made < size * 0.7) {
    try { await fs.rename(tmp, out); return } catch { moved = false }
  }
  await fs.rm(tmp, { force: true }).catch(() => undefined)
  if (gone) return
  if (!ok) console.warn(`[video] no light copy of ${path.basename(full)}: ${said.trim().slice(-300) || 'ffmpeg failed'}`)
  // Marked for good only when it is the video that cannot be done, or is light as it is; anything else may pass.
  if (moved && (ok ? made > 0 : own && !PASSING.test(said))) { await fs.writeFile(full + NO_LIGHT, '').catch(() => undefined); return }
  if (later.size > 1000) later.clear()
  later.set(full, Date.now() + AGAIN_MS)
}

/**
 * The light copy of the video at `full`: its path when it is there, 'making' while it is being made (it is started
 * now if nobody has yet), null when there is none to wait for (not a video, a small one, no ffmpeg, it failed).
 */
export async function lightOf(full: string, name: string): Promise<string | 'making' | null> {
  const kind = kindOf(name)
  if (!kind) return null
  const out = full + LIGHT
  if (making.has(out)) return 'making'
  try { await fs.access(out); return out } catch { /* not made yet */ }
  try { await fs.access(full + NO_LIGHT); return null } catch { /* not refused */ }
  if ((later.get(full) ?? 0) > Date.now()) return null
  let size: number
  try { size = (await fs.stat(full)).size } catch { return null }
  if (size < SMALLEST) return null
  const bin = await ffmpeg()
  if (!bin) return null
  if (making.has(out)) return 'making'
  line = line.then(() => make(bin, full, out, kind)).catch(() => undefined)
  making.set(out, line.finally(() => { making.delete(out) }))
  return 'making'
}

/** Start the light copy of a video that has just arrived, so it is there when someone looks at it. */
export function warmLight(full: string, name: string): void {
  const p: Promise<unknown> = lightOf(full, name).catch(() => undefined).finally(() => { starting.delete(p) })
  starting.add(p)
}
/** Copies asked for by warmLight that are not in `making` yet. */
const starting = new Set<Promise<unknown>>()

let framing: Promise<unknown> = Promise.resolve()
let framesWaiting = 0
/**
 * One frame of the video at `full`, `at` seconds in, as a JPEG of at most 1920 pixels: a cover picked while the light
 * copy plays is taken from the video itself, here, where it is on the disk (in the page a large part of the video
 * would have to be fetched for it). Null when it cannot be had.
 */
export async function frameOf(full: string, name: string, at: number): Promise<Buffer | null> {
  const kind = kindOf(name)
  const bin = kind ? await ffmpeg() : null
  if (!kind || !bin || !Number.isFinite(at) || at < 0 || framesWaiting >= 10) return null
  framesWaiting++
  const job = framing.then(async () => {
    const tmp = path.join(os.tmpdir(), `metriq-frame-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`)
    const file = ['-protocol_whitelist', 'file', '-f', kind, '-threads', '2']
    try {
      // What the video is (ffmpeg says so and ends, as it is given nothing to make).
      const { said } = await run(bin, ['-hide_banner', '-nostdin', ...file, '-i', full], 15_000)
      // The bright colours of an HDR video (phones make them) are brought to what a JPEG can show.
      const sdr = /arib-std-b67|smpte2084/.test(said) ? ',zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p' : ''
      // The frame that shows at `at` is the last one that began by then: the two seconds before it are gone through
      // and each frame written over the one before (at the very end, that is the last frame of the video).
      // Nothing new in those two seconds (a slide, a recording of a still screen): the thirty before it.
      for (const back of [2, 30]) {
        const from = Math.max(0, at - back)
        const { ok } = await run(bin, [
          '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
          ...file, '-ss', from.toFixed(3), '-t', (at - from + 0.5).toFixed(3), '-i', full,
          '-map', '0:v:0', '-fps_mode', 'passthrough', '-vf', `trim=end=${(at - from + 0.001).toFixed(3)},scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease${sdr}`,
          '-q:v', '2', '-threads', '2', '-f', 'image2', '-update', '1', tmp,
        ], 20_000)
        const buf = ok ? await fs.readFile(tmp).catch(() => null) : null
        if (buf?.length) return buf
        if (!ok || from === 0) break
      }
      return null
    } finally { await fs.rm(tmp, { force: true }).catch(() => undefined) }
  }).finally(() => { framesWaiting-- })
  framing = job.catch(() => undefined)
  return job
}

/** Wait for the copies being made (tests). */
export const lightsDone = async (): Promise<void> => { while (starting.size || making.size) await Promise.all([...starting, ...making.values()]) }

/**
 * Answer a request for the light copy (`?inline=1&light=1`). True when it was answered: the copy itself (in parts,
 * like any video), 409 while it is being made, 404 when there is none; the page then plays the video itself. False
 * when the light copy was not asked for.
 */
export async function sendLight(query: Record<string, unknown>, res: Response, full: string, name: string, keep: string): Promise<boolean> {
  if (query.light !== '1' || query.inline !== '1') return false
  const at = await lightOf(full, name)
  if (at === 'making' || at === null) {
    res.setHeader('Cache-Control', 'private, no-store')
    if (at) res.setHeader('Retry-After', '5')
    res.status(at ? 409 : 404).json({ error: at ? 'The light copy of this video is being made' : 'This video has no light copy' })
    return true
  }
  res.setHeader('Content-Type', 'video/mp4')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', keep)
  // Whatever saves this answer all the same (a download program that takes what plays) gets a name that says what it is.
  res.setHeader('Content-Disposition', contentDisposition('inline', `${path.basename(name, path.extname(name))} (small copy for viewing).mp4`))
  await new Promise<void>((done) => res.sendFile(at, (err) => { if (err && !res.headersSent) res.status(404).end(); done() }))
  return true
}

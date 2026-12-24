/**
 * A photo picked for a chat starts going up at once, while the person still writes something under it, so pressing Send
 * has little or nothing left to wait for. That is what lets chat send photos exactly as they are (24 Dec 2026): until
 * then a photo was made smaller first to be quick, and nobody could get the real one back.
 *
 * Nothing is posted before Send. A photo taken off again, a chat that is left or a page that is closed stops its upload,
 * and the server throws away what had arrived. When it fails on the way, it is simply sent the usual way on Send.
 */

export interface Upload<T> { done: Promise<T>; cancel: () => void }
/** Sends a file; what is written under it comes later (the promise), once Send is pressed. */
export type Sender<T> = (file: File, caption: Promise<string>, onProgress: (p: number) => void) => Upload<T>

/** Only photos up to this size start early. */
const MOST = 40 * 1024 * 1024
/** How many of one chat are on their way before Send (the server takes ten unfinished files of a person at once). */
const AT_MOST = 6

export interface Early<T> {
  /** Send is pressed: the rest goes, then it is posted with `caption`. */
  send: (caption: string, onProgress: (p: number) => void) => Upload<T>
  cancel: () => void
  failed: boolean
}

export class EarlyUploads<T> {
  private going = new Map<string, Early<T>>()
  /** The chat was left: nothing is kept any more. */
  private over = false
  constructor(private sender: Sender<T>) {}

  /** The photos waiting for Send: new ones start, those that are not waiting any more stop. */
  keep(waiting: { key: string; file: File }[]): void {
    this.over = false
    const keys = new Set(waiting.map((w) => w.key))
    for (const [key, g] of [...this.going]) if (!keys.has(key)) { this.going.delete(key); g.cancel() }
    for (const { key, file } of waiting) {
      if (this.going.size >= AT_MOST) return
      if (!this.going.has(key) && file.size <= MOST) this.going.set(key, this.start(file))
    }
  }

  /** The upload of this one, handed over to whoever sends it; null when it has none (or it failed): send it the usual way. */
  take(key: string): Early<T> | null {
    const g = this.going.get(key)
    this.going.delete(key)
    return g && !g.failed ? g : null
  }

  /** One that was taken but not sent after all (one before it failed): what is up already stays for the next Send. */
  back(key: string, g: Early<T>): void {
    if (this.over || g.failed) g.cancel()
    else this.going.set(key, g)
  }

  stopAll(): void { this.keep([]); this.over = true }

  private start(file: File): Early<T> {
    let say: (caption: string) => void = () => undefined
    const caption = new Promise<string>((ok) => { say = ok })
    let progress = 0
    let tell: ((p: number) => void) | null = null
    const up = this.sender(file, caption, (p) => { progress = p; tell?.(p) })
    const g: Early<T> = {
      failed: false,
      send: (text, onProgress) => { tell = onProgress; onProgress(progress); say(text); return up },
      cancel: up.cancel,
    }
    up.done.catch(() => { g.failed = true })
    return g
  }
}

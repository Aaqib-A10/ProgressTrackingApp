import path from 'node:path'
import { beforeAll, describe, it, expect, vi } from 'vitest'
import { leftBehind } from '../lib/pieces'

// Photos picked for a chat go up before Send is pressed (client/src/lib/earlyUploads.ts), and a small copy on a page
// knows the address of the picture itself (client/src/lib/pictureAddress.ts).

interface Upload<T> { done: Promise<T>; cancel: () => void }
type Sender<T> = (file: File, caption: Promise<string>, onProgress: (p: number) => void) => Upload<T>
interface Early {
  keep: (waiting: { key: string; file: File }[]) => void
  take: (key: string) => { send: (caption: string, onProgress: (p: number) => void) => Upload<string>; cancel: () => void } | null
  back: (key: string, g: { cancel: () => void }) => void
  stopAll: () => void
}
let EarlyUploads: new (sender: Sender<string>) => Early
let fullPictureOf: (src: string, base: string) => string | null
beforeAll(async () => {
  const lib = path.resolve(__dirname, '../../../client/src/lib')
  EarlyUploads = ((await import(path.join(lib, 'earlyUploads.ts'))) as { EarlyUploads: typeof EarlyUploads }).EarlyUploads
  fullPictureOf = ((await import(path.join(lib, 'pictureAddress.ts'))) as { fullPictureOf: typeof fullPictureOf }).fullPictureOf
})

const photo = (name: string, size = 3 * 1024 * 1024) => ({ name, size }) as File
/** A sender that posts once the caption is there, and says what it was asked to do. */
function pretend() {
  const log: string[] = []
  const bars: ((p: number) => void)[] = []
  const fails = new Map<string, Error>()
  const sender = (file: File, caption: Promise<string>, onProgress: (p: number) => void) => {
    log.push(`start ${file.name}`)
    bars.push(onProgress)
    let no: (e: Error) => void = () => undefined
    const stopped = new Promise<never>((_, bad) => { no = bad })
    const done = (async () => {
      const f = fails.get(file.name)
      if (f) throw f
      const words = await Promise.race([caption, stopped])
      log.push(`post ${file.name} "${words}"`)
      return `${file.name}:${words}`
    })()
    return { done, cancel: () => { log.push(`stop ${file.name}`); no(new Error('cancelled')) } }
  }
  return { log, bars, fails, sender }
}

describe('photos that go up before Send', () => {
  it('start when picked, once, and are posted only when Send is pressed, with what was written', async () => {
    const p = pretend()
    const early = new EarlyUploads(p.sender)
    early.keep([{ key: 'a', file: photo('a.jpg') }])
    early.keep([{ key: 'a', file: photo('a.jpg') }, { key: 'b', file: photo('b.jpg') }])
    expect(p.log).toEqual(['start a.jpg', 'start b.jpg'])
    p.bars[0](0.4)
    const bar = vi.fn()
    const up = early.take('a')!.send('On site', bar)
    expect(bar).toHaveBeenLastCalledWith(0.4) // how far it already is
    p.bars[0](0.9)
    expect(bar).toHaveBeenLastCalledWith(0.9)
    expect(await up.done).toBe('a.jpg:On site')
    expect(p.log).toEqual(['start a.jpg', 'start b.jpg', 'post a.jpg "On site"'])
    expect(early.take('a')).toBeNull() // handed over: not twice
  })

  it('stop when taken off or when the chat is left, but not once they were handed over', () => {
    const p = pretend()
    const early = new EarlyUploads(p.sender)
    early.keep(['a', 'b', 'c'].map((k) => ({ key: k, file: photo(`${k}.jpg`) })))
    early.keep([{ key: 'b', file: photo('b.jpg') }, { key: 'c', file: photo('c.jpg') }])
    expect(p.log.filter((x) => x.startsWith('stop'))).toEqual(['stop a.jpg'])
    early.take('b')
    early.stopAll()
    expect(p.log.filter((x) => x.startsWith('stop'))).toEqual(['stop a.jpg', 'stop c.jpg'])
  })

  it('one that failed on the way is not offered: it is sent the usual way', async () => {
    const p = pretend()
    p.fails.set('a.jpg', new Error('offline'))
    const early = new EarlyUploads(p.sender)
    early.keep([{ key: 'a', file: photo('a.jpg') }])
    await new Promise((ok) => setTimeout(ok, 5))
    expect(early.take('a')).toBeNull()
  })

  it('one taken but not sent (one before it failed) stays up for the next Send, unless the chat was left meanwhile', async () => {
    const p = pretend()
    const early = new EarlyUploads(p.sender)
    const both = ['a', 'b'].map((k) => ({ key: k, file: photo(`${k}.jpg`) }))
    early.keep(both)
    const a = early.take('a')!, b = early.take('b')!
    early.back('b', b)
    early.keep([both[1]])
    expect(p.log).toEqual(['start a.jpg', 'start b.jpg']) // not started again, not stopped
    expect(await early.take('b')!.send('', () => undefined).done).toBe('b.jpg:')
    early.stopAll()
    early.back('a', a)
    expect(p.log.at(-1)).toBe('stop a.jpg')
    expect(early.take('a')).toBeNull()
  })

  it('six at most, and nothing very large', () => {
    const p = pretend()
    const early = new EarlyUploads(p.sender)
    early.keep([{ key: 'big', file: photo('big.png', 60 * 1024 * 1024) }, ...Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, file: photo(`${i}.jpg`) }))])
    expect(p.log).toEqual(['0', '1', '2', '3', '4', '5'].map((n) => `start ${n}.jpg`))
  })
})

describe('the picture behind a small copy', () => {
  const page = 'https://app.example.com/app/chat'
  it('has the same address without its width; everything else is left alone', () => {
    expect(fullPictureOf('/api/chat/files/m1?inline=1&w=960', page)).toBe('https://app.example.com/api/chat/files/m1?inline=1')
    expect(fullPictureOf('/api/social/assets/a/file?inline=1&v=51&w=480', page)).toBe('https://app.example.com/api/social/assets/a/file?inline=1&v=51')
    for (const src of ['/api/chat/files/m1?inline=1', '/api/avatars/user/u1?v=3', '/api/x?w=480', 'https://other.example.com/api/a?inline=1&w=480', 'blob:https://app.example.com/1', 'data:image/png;base64,AA', '', '/assets/a.webp?inline=1&w=1']) expect(fullPictureOf(src, page), src).toBeNull()
  })
})

describe('unfinished files of a person, when all ten places are taken', () => {
  const now = 1_800_000_000_000
  const up = (id: string, quietSeconds: number, received: number) => ({ id, size: 100, received, pieces: 0, tmp: '', lastAt: now - quietSeconds * 1000 })
  it('the one quiet the longest makes room, never one that is on its way', () => {
    expect(leftBehind([up('going', 60, 40), up('just here', 5, 100)], now)).toBeNull()
    expect(leftBehind([up('going', 60, 40), up('waits', 31, 100)], now)?.id).toBe('waits')
    expect(leftBehind([up('waits', 200, 100), up('dead', 301, 40), up('waits longer', 900, 100)], now)?.id).toBe('waits longer')
  })
})

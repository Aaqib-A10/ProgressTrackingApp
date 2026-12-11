import path from 'node:path'
import { signText, signedBy } from '../auth'
import { FILES_DIR, extOf } from '../pm/files'
import { APP_URL } from './connect'

/**
 * A post's files, as the networks need them: the size of a picture read from its own first bytes (so a wrong
 * size cannot be claimed), and an address a network can fetch a file from without signing in. That address is
 * signed, names one file, and stops working after a day.
 */

export const MEDIA_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  pdf: 'application/pdf',
}
/** The type a file is served and sent as: by its ending, never by what the uploader claimed. */
export const mediaType = (name: string): string | null => MEDIA_TYPES[extOf(name)] ?? null

const HOURS = 24

export function mediaUrl(asset: { id: string; name: string }, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + HOURS * 3600
  const file = `media.${extOf(asset.name) || 'bin'}`
  return `${APP_URL()}/api/social/media/${asset.id}/${exp}/${signText('social-media', `${asset.id}.${exp}`)}/${file}`
}

export function mediaOpen(id: string, exp: string, sig: string, now = Date.now()): boolean {
  const until = Number(exp)
  return Number.isInteger(until) && until * 1000 > now && signedBy('social-media', `${id}.${exp}`, sig)
}

export const storedPath = (storedName: string): string => path.join(FILES_DIR, storedName)

/** Width and height of a JPEG, PNG, GIF or WebP from its bytes; null when it is none of them or cut short. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  try {
    if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
    if (b.length >= 10 && b.toString('ascii', 0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
    if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const kind = b.toString('ascii', 12, 16)
      if (kind === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) }
      if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
      if (kind === 'VP8L') { const n = b.readUInt32LE(21); return { width: 1 + (n & 0x3fff), height: 1 + ((n >> 14) & 0x3fff) } }
      return null
    }
    if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue }
        const marker = b[i + 1]
        if (marker === 0xff) { i++; continue }
        // The frame headers (SOF0..SOF15, without the tables DHT, JPG and DAC) hold the size.
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          const height = b.readUInt16BE(i + 5), width = b.readUInt16BE(i + 7)
          // A picture taken sideways says so in its EXIF; the browser measures those, so this stays the stored size.
          return width && height ? { width, height } : null
        }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue }
        i += 2 + b.readUInt16BE(i + 2)
      }
    }
  } catch { /* cut short */ }
  return null
}

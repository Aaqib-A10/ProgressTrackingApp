import { z } from 'zod'
import { NETWORKS } from './out'
import type { TargetOptions } from './net/types'
import { expand, unknownVars } from './suite'

/**
 * What each network takes, in one place: the kinds of post an account can get, the shapes a picture can be cut
 * to, and the check that says, before a post is scheduled, what a network would refuse and how to put it right.
 * Nothing here talks to a network or to the database, so every rule is tested as it is written.
 * Limits as the networks' own documents had them in December 2026.
 */

// ---------- kinds of post ----------

export interface Kind { key: string; label: string; hint: string }

const POST: Kind = { key: 'POST', label: 'Post', hint: 'Words, a link, one picture or several' }
export const KINDS: Record<string, Kind[]> = {
  INSTAGRAM: [
    { key: 'POST', label: 'Post', hint: 'One picture or a carousel of up to 10 (20 when it is posted by hand). A single video goes out as a reel.' },
    { key: 'REEL', label: 'Reel', hint: 'One upright video (9:16), 3 seconds to 15 minutes' },
    { key: 'STORY', label: 'Story', hint: 'One picture or a video up to 60 seconds, gone after a day' },
  ],
  FACEBOOK: [
    { key: 'POST', label: 'Post', hint: 'Words, a link, pictures or one video' },
    { key: 'REEL', label: 'Reel', hint: 'One upright video (9:16), 3 to 90 seconds' },
    { key: 'STORY', label: 'Story', hint: 'Posted by hand: Metriq reminds you at the time' },
  ],
  LINKEDIN: [
    { key: 'POST', label: 'Post', hint: 'Words, a link, up to 20 pictures or one video' },
    { key: 'DOCUMENT', label: 'Document', hint: 'A PDF, Word or PowerPoint file people page through' },
  ],
  YOUTUBE: [
    { key: 'VIDEO', label: 'Video', hint: 'A video with its title, description, tags and thumbnail' },
    { key: 'SHORT', label: 'Short', hint: 'An upright or square video up to 3 minutes' },
  ],
  TIKTOK: [{ key: 'VIDEO', label: 'Video', hint: 'Posted by hand: Metriq reminds you at the time' }, { key: 'PHOTOS', label: 'Photos', hint: 'Posted by hand' }],
  X: [POST],
}
export const kindsFor = (platform: string): Kind[] => KINDS[platform] ?? [POST]

/** The kind an account gets when nobody chose: from the post's own format. */
export function defaultKind(platform: string, format: string): string {
  const keys = kindsFor(platform).map((k) => k.key)
  if (format === 'REEL' && keys.includes('REEL')) return 'REEL'
  if (format === 'STORY' && keys.includes('STORY')) return 'STORY'
  if (platform === 'YOUTUBE') return format === 'REEL' || format === 'STORY' ? 'SHORT' : 'VIDEO'
  return keys[0]
}

// ---------- shapes ----------

export interface Shape { key: string; label: string; ratio: number; goodFor: string }
/** The shapes a picture or a cover can be cut to (width : height). "Original" is always offered beside them. */
export const SHAPES: Shape[] = [
  { key: '1:1', label: 'Square 1:1', ratio: 1, goodFor: 'Instagram, Facebook, LinkedIn' },
  { key: '4:5', label: 'Portrait 4:5', ratio: 4 / 5, goodFor: 'Instagram and Facebook feed (takes the most room)' },
  { key: '1.91:1', label: 'Landscape 1.91:1', ratio: 1.91, goodFor: 'Links, LinkedIn, Facebook' },
  { key: '16:9', label: 'Wide 16:9', ratio: 16 / 9, goodFor: 'YouTube thumbnail, X, video' },
  { key: '9:16', label: 'Upright 9:16', ratio: 9 / 16, goodFor: 'Reels, Stories, Shorts, TikTok, covers' },
  { key: '2:3', label: 'Tall 2:3', ratio: 2 / 3, goodFor: 'Pinterest' },
]

// ---------- what an account gets of its own ----------

const words = (max: number) => z.string().trim().max(max)
export const optionsSchema = z.object({
  kind: z.string().max(20),
  title: words(200).nullable(),
  link: z.string().trim().max(1000).regex(/^https?:\/\/\S+$/i, 'A link starts with http:// or https://').nullable(),
  shareToFeed: z.boolean(),
  collaborators: z.array(words(60).transform((v) => v.replace(/^@/, ''))).max(3, 'Instagram takes 3 collaborators at most'),
  privacy: z.enum(['public', 'unlisted', 'private']),
  tags: z.array(words(100)).max(60),
  category: z.string().max(10).nullable(),
  madeForKids: z.boolean(),
  notifySubscribers: z.boolean(),
  coverAtMs: z.number().int().min(0).max(24 * 3600_000).nullable(),
}).partial().strict()

export function readOptions(raw: unknown): TargetOptions {
  const r = optionsSchema.safeParse(raw ?? {})
  return r.success ? (r.data as TargetOptions) : {}
}

// ---------- the check ----------

export interface RuleFile { id: string; name: string; mime: string; size: number; width: number | null; height: number | null; durationMs: number | null }
export interface RulePost {
  title: string; format: string; caption: string; hashtags: string; link: string | null; files: RuleFile[]; cover: RuleFile | null
  /** The project's variables: a caption names one as {{name}} and goes out with its value (lib/social/suite.ts). */
  vars?: Record<string, string>
}
export interface RuleTarget { accountId: string; platform: string; caption: string | null; options: TargetOptions; connected: boolean; auto: boolean }

export interface Problem {
  accountId: string
  platform: string
  /** Where on the post it is put right. */
  field: 'account' | 'caption' | 'media' | 'cover' | 'title' | 'kind' | 'options'
  /** The file it is about, when it is about one. */
  fileId?: string
  message: string
  /** The network would refuse it (the post cannot be scheduled for this account), or only worth knowing. */
  stops: boolean
  /** What one press does about it: turn the picture into a JPEG, or cut it to a shape. */
  fix?: { do: 'JPEG' } | { do: 'CROP'; shape: string }
}

const MB = 1024 * 1024
export const isVideo = (f: { mime: string; name: string }) => /^video\//.test(f.mime) || /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(f.name)
export const isImage = (f: { mime: string; name: string }) => /^image\//.test(f.mime) || /\.(png|jpe?g|gif|webp)$/i.test(f.name)
const isJpeg = (f: { mime: string; name: string }) => /^image\/jpe?g$/.test(f.mime) || /\.jpe?g$/i.test(f.name)
const isDocument = (f: { mime: string; name: string }) => /\.(pdf|docx?|pptx?)$/i.test(f.name)
const ratioOf = (f: RuleFile): number | null => (f.width && f.height ? f.width / f.height : null)
const seconds = (f: RuleFile): number | null => (f.durationMs == null ? null : f.durationMs / 1000)
const shapeName = (r: number): string => {
  const near = SHAPES.find((s) => Math.abs(s.ratio - r) < 0.02)
  return near ? near.key : r >= 1 ? `${r.toFixed(2)}:1` : `1:${(1 / r).toFixed(2)}`
}
const length = (s: string): number => [...s].length

/** The words that go out to an account: its own caption or the post's, then the hashtags, with the project's variables filled in. */
export function textFor(post: Pick<RulePost, 'caption' | 'hashtags' | 'vars'>, t: Pick<RuleTarget, 'caption'>): string {
  const caption = expand(t.caption ?? post.caption ?? '', post.vars).trim()
  const tags = expand(post.hashtags ?? '', post.vars).trim()
  return [caption, tags].filter(Boolean).join('\n\n')
}

/** Can Metriq send this kind of post to this kind of account itself? (The networks it signs in to, and what their API takes.) */
export const AUTO_KINDS: Record<string, string[]> = { FACEBOOK: ['POST', 'REEL'], INSTAGRAM: ['POST', 'REEL', 'STORY'], LINKEDIN: ['POST', 'DOCUMENT'], YOUTUBE: ['VIDEO', 'SHORT'] }
export const canAuto = (platform: string, kind: string): boolean => (AUTO_KINDS[platform] ?? []).includes(kind)

export function kindOf(post: Pick<RulePost, 'format'>, t: Pick<RuleTarget, 'platform' | 'options'>): string {
  const asked = t.options.kind
  return asked && kindsFor(t.platform).some((k) => k.key === asked) ? asked : defaultKind(t.platform, post.format)
}

/** Everything a network would refuse, or that is worth knowing, about one account of a post. */
export function checkTarget(post: RulePost, t: RuleTarget): Problem[] {
  const out: Problem[] = []
  const label = NETWORKS[t.platform]?.label ?? 'This network'
  const kind = kindOf(post, t)
  // Only what Metriq sends itself can be refused at the time; for a post made by hand the same things are worth knowing.
  const sends = t.auto && canAuto(t.platform, kind)
  const say = (field: Problem['field'], message: string, more: Partial<Problem> = {}, hard = true) => out.push({ accountId: t.accountId, platform: t.platform, field, message, stops: hard && sends, ...more })
  const note = (field: Problem['field'], message: string, more: Partial<Problem> = {}) => say(field, message, more, false)

  if (t.auto && !t.connected) out.push({ accountId: t.accountId, platform: t.platform, field: 'account', message: `This ${label} account is not connected: connect it in the project's settings, or post it yourself`, stops: true })
  if (t.auto && t.connected && !canAuto(t.platform, kind)) out.push({ accountId: t.accountId, platform: t.platform, field: 'kind', message: `${label} does not let Metriq post a ${kindsFor(t.platform).find((k) => k.key === kind)?.label.toLowerCase() ?? 'post of this kind'}: post it yourself, Metriq reminds you at the time`, stops: true })

  const text = textFor(post, t)
  const unknown = unknownVars(text, post.vars)
  if (unknown.length) note('caption', `The caption names ${unknown.map((n) => `{{${n}}}`).join(', ')}, which ${unknown.length === 1 ? 'is not a variable' : 'are not variables'} of this project: it would go out as typed`)
  const limit = NETWORKS[t.platform]?.caption ?? null
  if (limit && length(text) > limit) say('caption', `${label} takes ${limit.toLocaleString('en')} characters; this is ${length(text).toLocaleString('en')}`)

  const files = post.files
  const videos = files.filter(isVideo)
  const pictures = files.filter((f) => isImage(f) && !isVideo(f))
  const one = files[0]

  const shape = (f: RuleFile, min: number, max: number, takes: string, cut: string, hard = true) => {
    const r = ratioOf(f)
    if (r == null || (r >= min - 0.01 && r <= max + 0.01)) return
    say('media', `${f.name} is ${shapeName(r)}; ${takes}`, { fileId: f.id, fix: { do: 'CROP', shape: cut } }, hard)
  }
  const lasts = (f: RuleFile, min: number, max: number, what: string) => {
    const s = seconds(f)
    if (s == null) return
    if (s < min) say('media', `${f.name} lasts ${s.toFixed(1)} s; ${what} is at least ${min} s`, { fileId: f.id })
    else if (s > max) say('media', `${f.name} lasts ${Math.round(s)} s; ${what} is ${max >= 120 ? `${Math.round(max / 60)} minutes` : `${max} s`} at most`, { fileId: f.id })
  }
  const upright = (f: RuleFile, what: string) => {
    const r = ratioOf(f)
    if (r != null && Math.abs(r - 9 / 16) > 0.03) note('media', `${f.name} is ${shapeName(r)}; ${what} fills the screen at 9:16`, { fileId: f.id })
  }

  if (t.platform === 'INSTAGRAM') {
    if (!files.length) say('media', 'Instagram needs a picture or a video')
    if ((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > 30) say('caption', 'Instagram takes 30 hashtags at most')
    for (const f of pictures) {
      if (!isJpeg(f)) say('media', `${f.name} is not a JPEG; Instagram takes JPEG pictures only`, { fileId: f.id, fix: { do: 'JPEG' } })
      if (f.size > 8 * MB) say('media', `${f.name} is ${(f.size / MB).toFixed(1)} MB; Instagram takes pictures up to 8 MB`, { fileId: f.id, fix: { do: 'JPEG' } })
    }
    for (const f of files) if (!isImage(f) && !isVideo(f)) say('media', `${f.name} is neither a picture nor a video`, { fileId: f.id })
    if (kind === 'REEL') {
      if (videos.length !== 1 || files.length !== 1) say('media', 'A reel is one video and nothing else')
      else { lasts(videos[0], 3, 15 * 60, 'a reel'); upright(videos[0], 'a reel') }
    } else if (kind === 'STORY') {
      if (files.length !== 1) say('media', 'A story is one picture or one video')
      else if (isVideo(one)) { lasts(one, 1, 60, 'a story video'); upright(one, 'a story') }
      else upright(one, 'a story')
    } else {
      if (files.length > 20) say('media', `Instagram takes 20 pictures and videos in a carousel; this post has ${files.length}`)
      else if (files.length > 10 && sends) say('media', `Instagram takes 10 pictures and videos in a carousel from Metriq (20 when it is posted by hand); this post has ${files.length}`)
      if (files.length === 1 && videos.length === 1) { note('kind', 'A single video goes out on Instagram as a reel'); lasts(one, 3, 15 * 60, 'a reel') }
      for (const f of pictures) shape(f, 4 / 5, 1.91, 'Instagram takes pictures from 4:5 to 1.91:1', (ratioOf(f) ?? 1) < 1 ? '4:5' : '1.91:1')
      if (files.length > 1) {
        const first = ratioOf(one)
        const other = first == null ? undefined : files.slice(1).find((f) => { const r = ratioOf(f); return r != null && Math.abs(r - first) > 0.02 })
        if (other) note('media', `Instagram cuts every picture of a carousel to the shape of the first one (${shapeName(first!)}); ${other.name} is ${shapeName(ratioOf(other)!)}`, { fileId: other.id, ...(isImage(other) ? { fix: { do: 'CROP' as const, shape: shapeName(first!) } } : {}) })
      }
    }
    if ((t.options.collaborators?.length ?? 0) > 3) say('options', 'Instagram takes 3 collaborators at most')
  }

  if (t.platform === 'FACEBOOK') {
    for (const f of files) if (!isImage(f) && !isVideo(f)) say('media', `${f.name} is neither a picture nor a video`, { fileId: f.id })
    if (kind === 'REEL') {
      if (videos.length !== 1 || files.length !== 1) say('media', 'A reel is one video and nothing else')
      else { lasts(videos[0], 3, 90, 'a Facebook reel'); upright(videos[0], 'a reel') }
    } else if (kind === 'POST') {
      if (!files.length && !text.trim() && !(t.options.link ?? post.link)) say('caption', 'There is nothing to post: no words, no link and no file')
      if (videos.length && files.length > 1) say('media', 'Facebook takes pictures or one video in a post, not both')
    }
  }

  if (t.platform === 'LINKEDIN') {
    if (kind === 'DOCUMENT') {
      const docs = files.filter(isDocument)
      if (docs.length !== 1 || files.length !== 1) say('media', 'A document post is one PDF, Word or PowerPoint file')
      else if (docs[0].size > 100 * MB) say('media', `${docs[0].name} is ${(docs[0].size / MB).toFixed(0)} MB; LinkedIn takes documents up to 100 MB`, { fileId: docs[0].id })
      if (!(t.options.title ?? post.title).trim()) say('title', 'A document needs a title')
    } else {
      if (!files.length && !text.trim() && !(t.options.link ?? post.link)) say('caption', 'There is nothing to post: no words, no link and no file')
      if (videos.length && files.length > 1) say('media', 'LinkedIn takes pictures or one video in a post, not both')
      if (pictures.length > 20) say('media', `LinkedIn takes 20 pictures in a post; this one has ${pictures.length}`)
      for (const f of files) if (!isImage(f) && !isVideo(f)) say('media', `${f.name} is neither a picture nor a video: pick "Document" for a PDF`, { fileId: f.id })
      if (videos.length === 1) { lasts(videos[0], 3, 30 * 60, 'a LinkedIn video'); if (videos[0].size > 500 * MB) say('media', 'LinkedIn takes videos up to 500 MB', { fileId: videos[0].id }) }
    }
  }

  if (t.platform === 'YOUTUBE') {
    if (videos.length !== 1) say('media', files.length ? 'YouTube takes one video' : 'YouTube needs a video')
    const title = (t.options.title ?? post.title).trim()
    if (!title) say('title', 'YouTube needs a title')
    else if (length(title) > 100) say('title', `YouTube takes 100 characters in a title; this is ${length(title)}`)
    if (/[<>]/.test(title)) say('title', 'YouTube does not take < or > in a title')
    if ((t.options.tags ?? []).join(',').length > 500) say('options', 'YouTube takes 500 characters of tags in all')
    if (kind === 'SHORT' && videos.length === 1) {
      lasts(videos[0], 1, 180, 'a Short')
      const r = ratioOf(videos[0])
      if (r != null && r > 1.01) say('media', `${videos[0].name} is ${shapeName(r)}; a Short is upright or square`, { fileId: videos[0].id })
    }
    if (post.cover && !isImage(post.cover)) say('cover', 'The thumbnail has to be a picture')
    if (post.cover && post.cover.size > 2 * MB) say('cover', `The thumbnail is ${(post.cover.size / MB).toFixed(1)} MB; YouTube takes thumbnails up to 2 MB`, { fileId: post.cover.id, fix: { do: 'JPEG' } })
    if (length(text) <= 5000 && Buffer.byteLength(text, 'utf8') > 5000) say('caption', `YouTube takes 5,000 bytes in a description; with these letters this is ${Buffer.byteLength(text, 'utf8').toLocaleString('en')}`)
    if (post.cover) shape(post.cover, 16 / 9, 16 / 9, 'a YouTube thumbnail is 16:9', '16:9', false)
  }

  return out
}

export const stops = (list: Problem[]): Problem[] => list.filter((p) => p.stops)

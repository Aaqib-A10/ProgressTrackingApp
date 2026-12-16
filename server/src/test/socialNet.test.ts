import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { checkTarget, stops, kindOf, defaultKind, canAuto, textFor, type RuleFile, type RulePost, type RuleTarget } from '../lib/social/rules'
import { imageSize, mediaType, mediaUrl, mediaOpen } from '../lib/social/media'
import { makeState, namesProject, readState, sameAccount } from '../lib/social/connect'
import { sumPosts, rateOf, interactionsOf, bestTimes, csvCell } from '../lib/social/analytics'
import { address } from '../lib/social/sync'
import { call, setNetFetch, NetError, type NetFetch } from '../lib/social/net/http'
import { linkedin, plainText } from '../lib/social/net/linkedin'
import { youtube } from '../lib/social/net/youtube'
import { meta, metaError } from '../lib/social/net/meta'
import type { PublishJob, PublishMedia } from '../lib/social/net/types'
import type { SocialMe } from '../lib/social/access'

// The connected Social workspace, the parts that need no database: what a network would refuse about a post
// before it is scheduled, the size of a picture read from its bytes, the signed address a network fetches a
// file from, the state of a sign-in, how posts are added up, and what Metriq says to LinkedIn and YouTube
// (answered here by a pretend network; the YouTube upload goes through a real local server to count its bytes).

// ---------- what a network would refuse ----------

const MB = 1024 * 1024
const file = (over: Partial<RuleFile> = {}): RuleFile => ({ id: 'f1', name: 'square.jpg', mime: 'image/jpeg', size: 300_000, width: 1080, height: 1080, durationMs: null, ...over })
const video = (over: Partial<RuleFile> = {}): RuleFile => file({ id: 'v1', name: 'clip.mp4', mime: 'video/mp4', size: 20 * MB, width: 1080, height: 1920, durationMs: 20_000, ...over })
const post = (over: Partial<RulePost> = {}): RulePost => ({ title: 'A post', format: 'IMAGE', caption: 'Words', hashtags: '', link: null, files: [file()], cover: null, ...over })
const target = (platform: string, over: Partial<RuleTarget> = {}): RuleTarget => ({ accountId: 'a1', platform, caption: null, options: {}, connected: true, auto: true, ...over })
const said = (p: RulePost, t: RuleTarget) => checkTarget(p, t).map((x) => x.message)
const refused = (p: RulePost, t: RuleTarget) => stops(checkTarget(p, t)).map((x) => x.message)

describe('what a network would refuse about a post', () => {
  it('a post that fits is refused nothing', () => {
    for (const platform of ['INSTAGRAM', 'FACEBOOK', 'LINKEDIN']) expect(checkTarget(post(), target(platform))).toEqual([])
    expect(checkTarget(post({ format: 'VIDEO', files: [video({ width: 1920, height: 1080, durationMs: 600_000 })] }), target('YOUTUBE'))).toEqual([])
  })

  it('Instagram: a picture or a video is needed, pictures are JPEG up to 8 MB, from 4:5 to 1.91:1', () => {
    expect(refused(post({ files: [] }), target('INSTAGRAM'))).toEqual(['Instagram needs a picture or a video'])
    const png = checkTarget(post({ files: [file({ name: 'wide.png', mime: 'image/png', width: 1200, height: 630 })] }), target('INSTAGRAM'))
    expect(png).toEqual([expect.objectContaining({ field: 'media', fileId: 'f1', stops: true, fix: { do: 'JPEG' }, message: 'wide.png is not a JPEG; Instagram takes JPEG pictures only' })])
    expect(refused(post({ files: [file({ size: 9 * MB })] }), target('INSTAGRAM'))).toEqual(['square.jpg is 9.0 MB; Instagram takes pictures up to 8 MB'])
    const tall = checkTarget(post({ files: [file({ name: 'tall.jpg', width: 1080, height: 1920 })] }), target('INSTAGRAM'))
    expect(tall).toEqual([expect.objectContaining({ stops: true, fix: { do: 'CROP', shape: '4:5' }, message: 'tall.jpg is 9:16; Instagram takes pictures from 4:5 to 1.91:1' })])
    const wide = checkTarget(post({ files: [file({ name: 'banner.jpg', width: 3000, height: 1000 })] }), target('INSTAGRAM'))
    expect(wide[0]).toMatchObject({ stops: true, fix: { do: 'CROP', shape: '1.91:1' } })
    // A size nobody measured is not guessed at.
    expect(checkTarget(post({ files: [file({ width: null, height: null })] }), target('INSTAGRAM'))).toEqual([])
    expect(refused(post({ files: [file({ id: 'd', name: 'brief.pdf', mime: 'application/pdf' })] }), target('INSTAGRAM'))).toEqual(['brief.pdf is neither a picture nor a video'])
  })

  it('Instagram: the words with the hashtags, 2,200 characters and 30 hashtags; an own caption counts instead of the post\'s', () => {
    expect(refused(post({ caption: 'x'.repeat(2195), hashtags: '#recycling' }), target('INSTAGRAM'))).toEqual(['Instagram takes 2,200 characters; this is 2,207'])
    expect(refused(post({ caption: 'x'.repeat(2195), hashtags: '#recycling' }), target('INSTAGRAM', { caption: 'Short' }))).toEqual([])
    const tags = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ')
    expect(refused(post({ hashtags: tags }), target('INSTAGRAM'))).toEqual(['Instagram takes 30 hashtags at most'])
    expect(textFor({ caption: ' Post words ', hashtags: '#a #b' }, { caption: null })).toBe('Post words\n\n#a #b')
    expect(textFor({ caption: 'Post words', hashtags: '' }, { caption: 'Own words' })).toBe('Own words')
    // An emoji is one character, as the networks count it.
    expect(refused(post({ caption: '😀'.repeat(2200) }), target('INSTAGRAM'))).toEqual([])
  })

  it('a reel is one upright video of 3 seconds to 15 minutes (90 seconds on Facebook); a story is one file', () => {
    const reel = (files: RuleFile[], platform = 'INSTAGRAM') => checkTarget(post({ format: 'REEL', files }), target(platform, { options: { kind: 'REEL' } }))
    expect(reel([video()])).toEqual([])
    expect(reel([video({ durationMs: 2000 })]).map((p) => [p.message, p.stops])).toEqual([['clip.mp4 lasts 2.0 s; a reel is at least 3 s', true]])
    expect(reel([video({ durationMs: 16 * 60_000 })])[0].message).toBe('clip.mp4 lasts 960 s; a reel is 15 minutes at most')
    expect(reel([video({ durationMs: 120_000 })], 'FACEBOOK')[0]).toMatchObject({ stops: true, message: 'clip.mp4 lasts 120 s; a Facebook reel is 90 s at most' })
    expect(reel([video(), file()]).map((p) => p.message)).toContain('A reel is one video and nothing else')
    // Lying on its side it still goes out: worth knowing, not refused.
    expect(reel([video({ width: 1920, height: 1080 })])).toEqual([expect.objectContaining({ stops: false, message: 'clip.mp4 is 16:9; a reel fills the screen at 9:16' })])
    const story = (files: RuleFile[]) => refused(post({ format: 'STORY', files }), target('INSTAGRAM', { options: { kind: 'STORY' } }))
    expect(story([file(), file({ id: 'f2' })])).toEqual(['A story is one picture or one video'])
    expect(story([video({ durationMs: 61_000 })])).toEqual(['clip.mp4 lasts 61 s; a story video is 60 s at most'])
    expect(story([file({ width: 1080, height: 1920 })])).toEqual([])
  })

  it('a carousel is cut to its first picture, and a single video on Instagram goes out as a reel', () => {
    const mixed = checkTarget(post({ format: 'CAROUSEL', files: [file(), file({ id: 'f2', name: 'second.jpg', width: 1080, height: 1350 })] }), target('INSTAGRAM'))
    expect(mixed).toEqual([expect.objectContaining({ stops: false, fileId: 'f2', fix: { do: 'CROP', shape: '1:1' } })])
    expect(refused(post({ files: Array.from({ length: 21 }, (_, i) => file({ id: `f${i}` })) }), target('INSTAGRAM'))).toEqual(['Instagram takes 20 pictures and videos in a carousel; this post has 21'])
    expect(said(post({ format: 'VIDEO', files: [video()] }), target('INSTAGRAM'))).toEqual(['A single video goes out on Instagram as a reel'])
    // Ten is what Instagram takes from another program; its own app takes twenty, so a person may post up to that.
    const eleven = post({ files: Array.from({ length: 11 }, (_, i) => file({ id: `f${i}` })) })
    expect(refused(eleven, target('INSTAGRAM'))).toEqual(['Instagram takes 10 pictures and videos in a carousel from Metriq (20 when it is posted by hand); this post has 11'])
    expect(said(eleven, target('INSTAGRAM', { auto: false }))).toEqual([])
    expect(refused(post({ files: Array.from({ length: 10 }, (_, i) => file({ id: `f${i}` })) }), target('INSTAGRAM'))).toEqual([])
    // A video of another shape is said, and no cut is offered for it: only a picture can be cut here.
    const withVideo = checkTarget(post({ format: 'CAROUSEL', files: [file(), video({ id: 'v2' })] }), target('INSTAGRAM'))
    expect(withVideo.filter((p) => p.fileId === 'v2').map((p) => [p.stops, p.fix])).toEqual([[false, undefined]])
  })

  it('Facebook takes 63,206 characters; a YouTube description is counted in bytes', () => {
    expect(refused(post({ caption: 'x'.repeat(20_000) }), target('FACEBOOK'))).toEqual([])
    expect(refused(post({ caption: 'x'.repeat(63_207) }), target('FACEBOOK'))).toEqual(['Facebook takes 63,206 characters; this is 63,207'])
    const yt = (caption: string) => refused(post({ format: 'VIDEO', caption, files: [video({ width: 1920, height: 1080 })] }), target('YOUTUBE'))
    expect(yt('x'.repeat(5000))).toEqual([])
    expect(yt('😀'.repeat(2000))).toEqual(['YouTube takes 5,000 bytes in a description; with these letters this is 8,000'])
  })

  it('Facebook and LinkedIn: something to post, pictures or one video; a LinkedIn document is one file with a title', () => {
    for (const platform of ['FACEBOOK', 'LINKEDIN']) {
      expect(refused(post({ caption: '', files: [] }), target(platform))).toEqual(['There is nothing to post: no words, no link and no file'])
      expect(refused(post({ caption: '', files: [], link: 'https://rti.example/news' }), target(platform))).toEqual([])
      expect(refused(post({ files: [video(), file()] }), target(platform))[0]).toMatch(/pictures or one video in a post, not both/)
    }
    expect(refused(post({ files: [file({ name: 'deck.pdf', mime: 'application/pdf' })] }), target('LINKEDIN'))).toEqual(['deck.pdf is neither a picture nor a video: pick "Document" for a PDF'])
    const doc = (p: Partial<RulePost>, options = {}) => refused(post({ format: 'DOCUMENT', ...p }), target('LINKEDIN', { options: { kind: 'DOCUMENT', ...options } }))
    expect(doc({ files: [file({ name: 'deck.pdf', mime: 'application/pdf' })] })).toEqual([])
    expect(doc({ files: [file()] })).toEqual(['A document post is one PDF, Word or PowerPoint file'])
    expect(doc({ title: ' ', files: [file({ name: 'deck.pptx', mime: 'application/octet-stream' })] })).toEqual(['A document needs a title'])
    expect(doc({ files: [file({ name: 'deck.pdf', mime: 'application/pdf', size: 101 * MB })] })).toEqual(['deck.pdf is 101 MB; LinkedIn takes documents up to 100 MB'])
    expect(refused(post({ files: Array.from({ length: 21 }, (_, i) => file({ id: `f${i}` })) }), target('LINKEDIN'))).toEqual(['LinkedIn takes 20 pictures in a post; this one has 21'])
  })

  it('YouTube: one video with a title of up to 100 characters; a Short is upright or square, 3 minutes at most', () => {
    const yt = (p: Partial<RulePost>, options = {}) => checkTarget(post({ format: 'VIDEO', files: [video({ width: 1920, height: 1080 })], ...p }), target('YOUTUBE', { options }))
    expect(stops(yt({ files: [] })).map((p) => p.message)).toEqual(['YouTube needs a video'])
    expect(stops(yt({ files: [file()] })).map((p) => p.message)).toEqual(['YouTube takes one video'])
    expect(stops(yt({ title: '' })).map((p) => p.message)).toEqual(['YouTube needs a title'])
    expect(stops(yt({}, { title: 'x'.repeat(101) })).map((p) => p.message)).toEqual(['YouTube takes 100 characters in a title; this is 101'])
    expect(stops(yt({}, { title: 'A <b>bold</b> title' })).map((p) => p.message)).toEqual(['YouTube does not take < or > in a title'])
    expect(stops(yt({}, { tags: Array.from({ length: 60 }, (_, i) => `recycling-${i}`) })).map((p) => p.message)).toEqual(['YouTube takes 500 characters of tags in all'])
    expect(stops(yt({}, { kind: 'SHORT' })).map((p) => p.message)).toEqual(['clip.mp4 is 16:9; a Short is upright or square'])
    expect(stops(yt({ files: [video({ durationMs: 200_000 })] }, { kind: 'SHORT' })).map((p) => p.message)).toEqual(['clip.mp4 lasts 200 s; a Short is 3 minutes at most'])
    // The thumbnail: a picture of up to 2 MB (YouTube refuses a larger one), best at 16:9 (said, not refused).
    const thumb = yt({ cover: file({ id: 'c', name: 'thumb.jpg', width: 1080, height: 1080, size: 3 * MB }) })
    expect(thumb.map((p) => [p.field, p.stops, p.fix])).toEqual([['cover', true, { do: 'JPEG' }], ['media', false, { do: 'CROP', shape: '16:9' }]])
    expect(thumb[0].message).toBe('The thumbnail is 3.0 MB; YouTube takes thumbnails up to 2 MB')
    expect(stops(yt({ cover: file({ id: 'c', name: 'thumb.pdf', mime: 'application/pdf', width: null, height: null }) })).map((p) => p.message)).toEqual(['The thumbnail has to be a picture'])
  })

  it('what a person posts is never refused, only said; what Metriq cannot post itself is said so', () => {
    const png = post({ files: [file({ name: 'wide.png', mime: 'image/png' })] })
    const byHand = checkTarget(png, target('INSTAGRAM', { auto: false }))
    expect(byHand).toHaveLength(1)
    expect(byHand[0].stops).toBe(false)
    expect(refused(post(), target('INSTAGRAM', { connected: false }))).toEqual(["This Instagram account is not connected: connect it in the project's settings, or post it yourself"])
    expect(refused(post({ format: 'STORY' }), target('FACEBOOK', { options: { kind: 'STORY' } }))).toEqual(['Facebook does not let Metriq post a story: post it yourself, Metriq reminds you at the time'])
    // X, TikTok and the rest are always by hand: nothing about them stops a schedule.
    expect(stops(checkTarget(post({ caption: 'x'.repeat(300) }), target('X', { auto: false, connected: false })))).toEqual([])
    expect(said(post({ caption: 'x'.repeat(300) }), target('X', { auto: false, connected: false }))).toEqual(['X takes 280 characters; this is 300'])
    expect([canAuto('INSTAGRAM', 'STORY'), canAuto('FACEBOOK', 'STORY'), canAuto('X', 'POST'), canAuto('YOUTUBE', 'SHORT'), canAuto('LINKEDIN', 'DOCUMENT')]).toEqual([true, false, false, true, true])
  })

  it('the kind an account gets: the one chosen if its network has it, otherwise from the post', () => {
    expect(defaultKind('INSTAGRAM', 'REEL')).toBe('REEL')
    expect(defaultKind('INSTAGRAM', 'IMAGE')).toBe('POST')
    expect(defaultKind('LINKEDIN', 'REEL')).toBe('POST')
    expect(defaultKind('YOUTUBE', 'REEL')).toBe('SHORT')
    expect(defaultKind('YOUTUBE', 'VIDEO')).toBe('VIDEO')
    expect(kindOf({ format: 'IMAGE' }, { platform: 'INSTAGRAM', options: { kind: 'STORY' } })).toBe('STORY')
    expect(kindOf({ format: 'IMAGE' }, { platform: 'LINKEDIN', options: { kind: 'STORY' } })).toBe('POST')
  })
})

// ---------- a post's files ----------

function jpeg(width: number, height: number, sof = 0xc0): Buffer {
  const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x22]), Buffer.alloc(32, 0xc0)]) // a header whose bytes look like frame markers
  const frame = Buffer.from([0xff, sof, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), exif, frame, Buffer.alloc(40)])
}

describe('the files of a post', () => {
  it('the size of a picture is read from its own bytes', () => {
    const png = Buffer.alloc(40); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(1200, 16); png.writeUInt32BE(630, 20)
    expect(imageSize(png)).toEqual({ width: 1200, height: 630 })
    const gif = Buffer.alloc(20); gif.write('GIF89a', 0, 'ascii'); gif.writeUInt16LE(480, 6); gif.writeUInt16LE(270, 8)
    expect(imageSize(gif)).toEqual({ width: 480, height: 270 })
    expect(imageSize(jpeg(1080, 1350))).toEqual({ width: 1080, height: 1350 })
    expect(imageSize(jpeg(4000, 3000, 0xc2))).toEqual({ width: 4000, height: 3000 }) // progressive
    const webp = Buffer.alloc(40); webp.write('RIFF', 0, 'ascii'); webp.write('WEBP', 8, 'ascii'); webp.write('VP8X', 12, 'ascii'); webp.writeUIntLE(1919, 24, 3); webp.writeUIntLE(1079, 27, 3)
    expect(imageSize(webp)).toEqual({ width: 1920, height: 1080 })
    // Not a picture, or cut short: no size, and no error.
    expect(imageSize(Buffer.from('<script>alert(1)</script>'))).toBeNull()
    expect(imageSize(jpeg(1080, 1080).subarray(0, 30))).toBeNull()
    expect(imageSize(Buffer.alloc(0))).toBeNull()
  })

  it('the type of a file is told by its ending, never by what the uploader says', () => {
    expect([mediaType('Photo.JPG'), mediaType('clip.mov'), mediaType('reel.mp4'), mediaType('deck.pdf')]).toEqual(['image/jpeg', 'video/quicktime', 'video/mp4', 'application/pdf'])
    expect([mediaType('page.html'), mediaType('script.svg'), mediaType('noending')]).toEqual([null, null, null])
  })

  it('the address a network fetches a file from is signed, names one file and ends after a day', () => {
    const now = Date.UTC(2026, 11, 1, 9, 0, 0)
    const url = new URL(mediaUrl({ id: 'asset-1', name: 'Cover Picture.JPG' }, now))
    const [, , , , id, exp, sig, name] = url.pathname.split('/')
    expect([id, name]).toEqual(['asset-1', 'media.jpg'])
    expect(Number(exp) * 1000).toBe(now + 24 * 3600_000)
    expect(mediaOpen(id, exp, sig, now)).toBe(true)
    expect(mediaOpen(id, exp, sig, now + 23 * 3600_000)).toBe(true)
    expect(mediaOpen(id, exp, sig, now + 25 * 3600_000)).toBe(false)
    expect(mediaOpen('asset-2', exp, sig, now)).toBe(false)
    expect(mediaOpen(id, String(Number(exp) + 3600), sig, now)).toBe(false)
    expect(mediaOpen(id, exp, `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`, now)).toBe(false)
    expect(mediaOpen(id, '1e99', sig, now)).toBe(false)
    expect(mediaOpen(id, exp, '', now)).toBe(false)
  })
})

// ---------- a sign-in ----------

const me: SocialMe = { id: 'user-1', role: 'MEMBER', companyId: 'company-1', lead: false, canCreate: true, marketingDeptId: 'dept-1' }

describe('the state of a sign-in', () => {
  afterEach(() => vi.useRealTimers())

  it('comes back as it was made, only with the cookie of the browser that started it, and only for ten minutes', () => {
    const { state, nonce } = makeState(me, 'brand-1', 'META')
    expect(readState(state, nonce)).toMatchObject({ userId: 'user-1', companyId: 'company-1', brandId: 'brand-1', network: 'META' })
    expect(readState(state, undefined)).toBeNull()
    expect(readState(state, 'x'.repeat(nonce.length))).toBeNull()
    expect(readState(state, makeState(me, 'brand-1', 'META').nonce)).toBeNull()
    // Changed on the way: another project, another person.
    const [body, sig] = state.split('.')
    const other = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), brandId: 'brand-2' })).toString('base64url')
    expect(readState(`${other}.${sig}`, nonce)).toBeNull()
    expect(readState(body, nonce)).toBeNull()
    expect(readState('', nonce)).toBeNull()
    expect(readState(undefined, nonce)).toBeNull()
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 11 * 60_000)
    expect(readState(state, nonce)).toBeNull()
  })

  it('an account of a project is matched to its page by its name or its link, however it was typed', () => {
    const page = { externalId: '1234567', name: 'RTI Recycling', handle: 'rti', url: 'https://www.facebook.com/rti' }
    expect(sameAccount({ handle: '@RTI', url: null }, page)).toBe(true)
    expect(sameAccount({ handle: ' rti recycling ', url: null }, page)).toBe(true)
    expect(sameAccount({ handle: 'Our page', url: 'http://facebook.com/rti/' }, page)).toBe(true)
    expect(sameAccount({ handle: 'Our page', url: 'https://m.facebook.com/rti?ref=bookmarks#top' }, page)).toBe(true)
    expect(sameAccount({ handle: null, url: 'https://www.facebook.com/profile.php?id=1234567' }, page)).toBe(true)
    expect(sameAccount({ handle: null, url: 'https://www.linkedin.com/company/rti/about/' }, { ...page, url: 'https://www.linkedin.com/company/rti/' })).toBe(true)
    expect(sameAccount({ handle: '1234567', url: null }, page)).toBe(true)
    // Another page, or nothing to go by.
    expect(sameAccount({ handle: '@rti_official', url: 'https://www.facebook.com/rti.official' }, page)).toBe(false)
    expect(sameAccount({ handle: null, url: 'https://www.facebook.com/profile.php?id=12345678' }, page)).toBe(false)
    expect(sameAccount({ handle: null, url: null }, page)).toBe(false)
    expect(sameAccount({ handle: '', url: '' }, page)).toBe(false)
  })
})

// ---------- the same post, however its link was copied ----------

describe('the address of a post', () => {
  it('a YouTube video is one video as watch?v=, youtu.be and shorts; two videos are two', () => {
    const forms = ['https://www.youtube.com/watch?v=AbC_123-xyZ&t=10s', 'https://youtu.be/AbC_123-xyZ?si=share', 'youtube.com/shorts/AbC_123-xyZ', 'https://m.youtube.com/watch?feature=share&v=AbC_123-xyZ']
    expect(new Set(forms.map(address))).toEqual(new Set(['youtube.com/watch?v=abc_123-xyz']))
    expect(address('https://www.youtube.com/watch?v=other')).not.toBe(address('https://www.youtube.com/watch?v=AbC_123-xyZ'))
  })
  it('an Instagram post is the same under /p/, /reel/ and /reels/, with or without what a share adds', () => {
    const forms = ['https://www.instagram.com/reel/Cxy12_-a/?igsh=abc', 'https://instagram.com/p/Cxy12_-a', 'https://www.instagram.com/rti/reels/Cxy12_-a/', 'http://www.instagram.com/p/Cxy12_-a/#comments']
    expect(new Set(forms.map(address))).toEqual(new Set(['instagram.com/p/cxy12_-a']))
  })
  it('a Facebook post named in the query stays apart from the next one; what a share adds is left out', () => {
    expect(address('https://www.facebook.com/permalink.php?story_fbid=111&id=222')).toBe('facebook.com/permalink.php?story_fbid=111&id=222')
    expect(address('https://www.facebook.com/permalink.php?story_fbid=333&id=222')).not.toBe(address('https://www.facebook.com/permalink.php?story_fbid=111&id=222'))
    expect(address('https://m.facebook.com/rti/posts/500/?ref=share&mibextid=x')).toBe(address('https://www.facebook.com/rti/posts/500'))
    expect(address('https://www.linkedin.com/feed/update/urn:li:share:70/?utm_source=share')).toBe('linkedin.com/feed/update/urn:li:share:70')
    expect(address('  ')).toBe('')
    expect(address(null)).toBe('')
  })
})

describe('a cell of a CSV', () => {
  it('a number stays a number, also a negative one; text a spreadsheet would run as a formula does not run', () => {
    expect(csvCell(-12)).toBe('-12')
    expect(csvCell(0)).toBe('0')
    expect(csvCell(4.5)).toBe('4.5')
    expect(csvCell(null)).toBe('')
    expect(csvCell(Number.NaN)).toBe('')
    expect(csvCell('RTI Recycling')).toBe('RTI Recycling')
    expect(csvCell('a, "b" c')).toBe('"a, ""b"" c"')
    expect(csvCell('=SUM(A1:A9)')).toBe('"\'=SUM(A1:A9)"')
    expect(csvCell('-12 followers')).toBe('"\'-12 followers"')
    expect(csvCell('@rti')).toBe('"\'@rti"')
    // A percentage that went down comes as text: it is a number, not a formula.
    expect(csvCell('-1.25')).toBe('-1.25')
    expect(csvCell('-3')).toBe('-3')
    expect(csvCell('-1.25+2')).toBe('"\'-1.25+2"')
  })
})

// ---------- posts added up ----------

describe('posts added up', () => {
  it('interactions are likes, comments, shares and saves; nothing known is not zero', () => {
    expect(interactionsOf({})).toBeNull()
    expect(interactionsOf({ likes: 0 })).toBe(0)
    expect(interactionsOf({ likes: 10, comments: 2, shares: null, saves: 3, clicks: 50, views: 900 })).toBe(15)
    expect(rateOf({ likes: 10, reach: 200, views: 900 })).toEqual({ rate: 0.05, of: 'reach' })
    expect(rateOf({ likes: 9, views: 900 })).toEqual({ rate: 0.01, of: 'views' })
    expect(rateOf({ likes: 9 })).toEqual({ rate: null, of: null })
    expect(rateOf({ reach: 500 })).toEqual({ rate: null, of: null })
    expect(rateOf({ likes: 5, reach: 0, views: 0 })).toEqual({ rate: null, of: null })
  })

  it('the rate of many posts divides their totals: a post ten people saw does not weigh like one ten thousand saw', () => {
    const sum = sumPosts([{ reach: 10_000, likes: 100 }, { reach: 10, likes: 5 }, { likes: 40 }, { reach: 300 }])
    expect(sum).toMatchObject({ posts: 4, reach: 10_310, likes: 145, comments: null, interactions: 145, rateOf: 'reach' })
    expect(sum.rate).toBeCloseTo(105 / 10_010, 9) // the post with no base and the one with no interactions stay out of the rate
    expect(sumPosts([{ views: 1000, likes: 10 }, { views: 3000, comments: 30 }, { reach: 100, likes: 1 }])).toMatchObject({ rateOf: 'views', views: 4000, reach: 100, interactions: 41 })
    expect(sumPosts([])).toEqual({ posts: 0, reach: null, views: null, likes: null, comments: null, shares: null, saves: null, clicks: null, interactions: null, rate: null, rateOf: null })
  })

  it('the best hours are the account\'s own, in the company\'s time, and an hour with one post proves nothing', () => {
    const posts = [
      { postedAt: '2026-11-02T05:10:00Z', interactions: 10 }, // Monday 10:10 in Karachi
      { postedAt: '2026-11-09T05:50:00Z', interactions: 30 }, // Monday 10:50
      { postedAt: '2026-11-04T13:00:00Z', interactions: 500 }, // Wednesday 18:00, once
      { postedAt: '2026-11-06T19:30:00Z', interactions: 8 }, // Saturday 00:30
      { postedAt: '2026-11-13T19:05:00Z', interactions: 4 }, // Saturday 00:05
      { postedAt: '2026-11-13T19:15:00Z', interactions: null },
      { postedAt: 'not a time', interactions: 9 },
    ]
    expect(bestTimes(posts, 'Asia/Karachi')).toEqual([{ weekday: 1, hour: 10, posts: 2, interactions: 20 }, { weekday: 6, hour: 0, posts: 2, interactions: 6 }])
    expect(bestTimes(posts, 'UTC')[0]).toEqual({ weekday: 1, hour: 5, posts: 2, interactions: 20 })
    expect(bestTimes(posts.slice(0, 1), 'Asia/Karachi')).toEqual([])
  })
})

// ---------- what Metriq says to the networks ----------

interface Said { method: string; url: URL; headers: Record<string, string>; json: any; body: unknown } // eslint-disable-line @typescript-eslint/no-explicit-any
let calls: Said[] = []
type Answer = { status?: number; json?: unknown; headers?: Record<string, string> } | undefined

/** Answer in place of the network: `answer` gets each call and gives what the network says (nothing = 404). */
function pretend(answer: (c: Said) => Answer | Promise<Answer>): void {
  calls = []
  const f: NetFetch = async (url, init) => {
    const body = init?.body
    let json: unknown = null
    if (typeof body === 'string') { try { json = JSON.parse(body) } catch { json = null } }
    const c: Said = { method: (init?.method ?? 'GET').toUpperCase(), url: new URL(url), headers: (init?.headers ?? {}) as Record<string, string>, json, body }
    calls.push(c)
    const a = await answer(c)
    if (!a) return new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
    return new Response(a.json === undefined ? '' : JSON.stringify(a.json), { status: a.status ?? 200, headers: a.headers })
  }
  setNetFetch(f)
}
const error = async (p: Promise<unknown>): Promise<NetError> => { try { await p } catch (e) { return e as NetError } throw new Error('It did not fail') }
/** The keys of a developer app, as a company enters them (lib/social/apps.ts hands them to the network). */
const APP = { id: 'the-app-id', secret: 'the-app-secret' }

let dir = ''
const onDisk = async (name: string, bytes: Buffer, over: Partial<PublishMedia> = {}): Promise<PublishMedia> => {
  const p = path.join(dir, name)
  await fs.writeFile(p, bytes)
  return { url: `https://metriq.example/api/social/media/${name}`, path: p, name, mime: name.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', size: bytes.length, width: 1080, height: 1080, durationMs: null, altText: null, video: name.endsWith('.mp4'), ...over }
}
const job = (over: Partial<PublishJob> = {}): PublishJob => ({ kind: 'POST', text: 'Words', link: null, title: null, media: [], cover: null, firstComment: null, options: {}, step: null, ...over })

beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'metriq-social-')) })
afterAll(async () => { setNetFetch(null); await fs.rm(dir, { recursive: true, force: true }) })
afterEach(() => setNetFetch(null))

describe('the answers of a network', () => {
  it('Meta: which answers mean sign in again, which mean try later, and which leave nobody sure', () => {
    const of = (status: number, json: unknown) => metaError({ status, ok: false, headers: new Headers(), json, text: '' })
    expect(of(400, { error: { message: 'Error validating access token', code: 190, error_subcode: 460 } })).toMatchObject({ reconnect: true, again: false, unsure: false, code: '190/460' })
    // A permission that is missing, for this page or this one thing: the sign-in itself is good, so the other
    // accounts on it go on being read. The words say what to do.
    const lacks = of(403, { error: { message: '(#200) Requires pages_manage_posts.', code: 200 } })
    expect(lacks).toMatchObject({ reconnect: false, again: false, unsure: false })
    expect(lacks.message).toBe('(#200) Requires pages_manage_posts. The sign-in is not allowed to do this: someone with full control of the page signs in again and allows everything Metriq asks for.')
    expect(of(400, { error: { message: '(#10) Application does not have permission for this action', code: 10 } })).toMatchObject({ reconnect: false })
    expect(of(401, { error: { message: 'The session has been invalidated', code: 102 } })).toMatchObject({ reconnect: true })
    expect(of(400, { error: { message: 'Application request limit reached', code: 4 } })).toMatchObject({ reconnect: false, again: true, unsure: false })
    expect(of(500, { error: { message: 'An unknown error occurred', code: 1 } })).toMatchObject({ again: true, unsure: true })
    expect(of(502, {})).toMatchObject({ again: true, unsure: true, message: 'Meta answered 502' })
    // The words meant for people win over the technical ones.
    expect(of(400, { error: { message: 'Invalid parameter', error_user_msg: 'The image is too   small.\nPick a bigger one.', code: 100 } })).toMatchObject({ message: 'The image is too small. Pick a bigger one.', reconnect: false, again: false, unsure: false })
  })

  it('Meta: the sign-in asks with the keys it is given, by a list of permissions or by a configuration; wrong keys are told before anyone signs in', async () => {
    const keys = { id: '123456789012345', secret: 'right-secret-of-the-app' }
    const plain = new URL(meta.authUrl(keys, 'the-state', 'https://metriq.example/cb'))
    expect(plain.origin + plain.pathname).toMatch(/^https:\/\/www\.facebook\.com\/v[\d.]+\/dialog\/oauth$/)
    expect(Object.fromEntries(plain.searchParams)).toMatchObject({ client_id: '123456789012345', state: 'the-state', response_type: 'code', redirect_uri: 'https://metriq.example/cb' })
    expect(plain.searchParams.get('scope')!.split(',')).toEqual(meta.scopes)
    expect(plain.searchParams.has('config_id')).toBe(false)
    // The secret is never in an address a browser is sent to.
    expect(plain.toString()).not.toContain('right-secret')
    // An app with "Facebook Login for Business" names its configuration, and no list of permissions with it.
    const business = new URL(meta.authUrl({ ...keys, configId: '998877665544' }, 'the-state', 'https://metriq.example/cb'))
    expect(Object.fromEntries(business.searchParams)).toMatchObject({ client_id: '123456789012345', config_id: '998877665544', response_type: 'code', state: 'the-state' })
    expect(business.searchParams.has('scope')).toBe(false)
    expect(business.toString()).not.toContain('right-secret')

    pretend((c) => (c.url.searchParams.get('client_secret') === keys.secret
      ? { json: { access_token: 'an-app-key', token_type: 'bearer' } }
      : { status: 400, json: { error: { message: 'Error validating client secret.', type: 'OAuthException', code: 1 } } }))
    await meta.check!(keys)
    expect(calls[0].url.pathname).toMatch(/\/oauth\/access_token$/)
    expect(Object.fromEntries(calls[0].url.searchParams)).toMatchObject({ client_id: '123456789012345', grant_type: 'client_credentials' })
    const no = await error(meta.check!({ id: '123456789012345', secret: 'a-wrong-secret' }))
    expect(no).toMatchObject({ name: 'NetError', status: 400, message: 'Error validating client secret.' })
    expect(no.message).not.toContain('a-wrong-secret')
    // "Too many calls for now" says nothing about the keys: no answer, not a no.
    pretend(() => ({ status: 400, json: { error: { message: 'Application request limit reached', type: 'OAuthException', code: 4 } } }))
    expect(await error(meta.check!(keys))).toMatchObject({ status: 0, again: true })

    // What an id of each network looks like: a secret pasted in its place is told at once.
    expect(meta.idShape.test('123456789012345')).toBe(true)
    expect(meta.idShape.test('3f2a9c1b77aa41d0b3c2e1f09a8b7c6d')).toBe(false)
    expect(youtube.idShape.test('1234567890-ab12cd34.apps.googleusercontent.com')).toBe(true)
    expect(youtube.idShape.test('GOCSPX-abcdefgh')).toBe(false)
    expect(linkedin.idShape.test('86abcd12efgh34')).toBe(true)
    expect(linkedin.idShape.test('two words')).toBe(false)
  })

  it('a network that cannot be reached is worth another try; one that did not answer in time may have done the work', async () => {
    setNetFetch((url, init) => fetch(url, init as RequestInit))
    const silent = http.createServer(() => { /* never answers */ })
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r))
    const port = (silent.address() as AddressInfo).port
    try {
      const late = await error(call(`http://127.0.0.1:${port}/post`, { method: 'POST', json: { a: 1 }, timeoutMs: 150 }))
      expect(late).toMatchObject({ name: 'NetError', message: 'The network did not answer in time', again: true, unsure: true })
    } finally { silent.closeAllConnections(); await new Promise((r) => silent.close(r)) }
    // Nobody listens there any more: the request never left.
    const shut = await error(call(`http://127.0.0.1:${port}/post`, { method: 'POST', json: { a: 1 }, timeoutMs: 5000 }))
    expect(shut).toMatchObject({ message: 'The network could not be reached', again: true, unsure: false })
    // Neither says where it was calling, or with which key.
    expect(`${late_message(shut)}`).not.toMatch(/127\.0\.0\.1|access_token/)
  })

  it('a question that got no answer posted nothing: it is asked again, and nobody has to look at the account', async () => {
    setNetFetch((url, init) => fetch(url, init as RequestInit))
    const silent = http.createServer(() => { /* never answers */ })
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r))
    const port = (silent.address() as AddressInfo).port
    try {
      const asked = await error(call(`http://127.0.0.1:${port}/followers`, { query: { fields: 'count' }, timeoutMs: 150 }))
      expect(asked).toMatchObject({ message: 'The network did not answer in time', again: true, unsure: false })
    } finally { silent.closeAllConnections(); await new Promise((r) => silent.close(r)) }
  })
})
const late_message = (e: NetError) => `${e.message} ${e.stack ?? ''}`.split('\n')[0]

describe('LinkedIn', () => {
  const page = { platform: 'LINKEDIN' as const, externalId: '77', token: 'li-key' }

  it('words go out as typed: what LinkedIn reads as markup is escaped', () => {
    expect(plainText('Hello (world) @you #tag_1 [50% off] 2*3 <b> a|b {x} ~ c\\d')).toBe('Hello \\(world\\) \\@you #tag\\_1 \\[50% off\\] 2\\*3 \\<b\\> a\\|b \\{x\\} \\~ c\\\\d')
    expect(plainText('Plain words, with a comma. And #hashtags!')).toBe('Plain words, with a comma. And #hashtags!')
  })

  it('the pages a sign-in runs, with their followers', async () => {
    pretend((c) => {
      if (c.url.pathname === '/rest/organizationAcls') return { json: { elements: [{ organization: 'urn:li:organization:77', roleAssignee: 'urn:li:person:abc', role: 'ADMINISTRATOR' }, { organization: 'urn:li:organization:88', roleAssignee: 'urn:li:person:abc' }] } }
      if (c.url.pathname === '/rest/organizations/77') return { json: { localizedName: 'RTI Recycling', vanityName: 'rti' } }
      if (c.url.pathname === '/rest/networkSizes/urn%3Ali%3Aorganization%3A77') return { json: { firstDegreeSize: 480 } }
      return undefined // the second page's name and count are refused
    })
    expect(await linkedin.accounts('li-key')).toEqual([
      { platform: 'LINKEDIN', externalId: '77', name: 'RTI Recycling', handle: 'rti', url: 'https://www.linkedin.com/company/rti/', picture: null, followers: 480, token: null },
      { platform: 'LINKEDIN', externalId: '88', name: 'Company 88', handle: null, url: 'https://www.linkedin.com/company/88/', picture: null, followers: null, token: null },
    ])
    expect(calls[0].url.searchParams.get('role')).toBe('ADMINISTRATOR')
    for (const c of calls) expect(c.headers).toMatchObject({ Authorization: 'Bearer li-key', 'LinkedIn-Version': '202611', 'X-Restli-Protocol-Version': '2.0.0' })
    expect(await linkedin.counts(page)).toEqual({ followers: 480, reach: null, views: null, engagements: null, clicks: null })
  })

  it('the posts of a page with their numbers, the old ones and the drafts left out', async () => {
    const day = 86_400_000
    pretend((c) => {
      if (c.url.pathname === '/rest/posts') return { json: { elements: [
        { id: 'urn:li:share:1', publishedAt: Date.now() - day, commentary: 'A picture post', content: { media: { id: 'urn:li:image:5' } } },
        { id: 'urn:li:ugcPost:2', publishedAt: Date.now() - 2 * day, commentary: 'A video', content: { media: { id: 'urn:li:video:6' } } },
        { id: 'urn:li:share:3', publishedAt: Date.now() - 200 * day, commentary: 'Long ago' },
        { id: 'urn:li:share:4', createdAt: Date.now() - day, lifecycleState: 'DRAFT' },
      ] } }
      if (c.url.pathname === '/rest/organizationalEntityShareStatistics') {
        if (c.url.search.includes('shares=List(urn%3Ali%3Ashare%3A1)')) return { json: { elements: [{ share: 'urn:li:share:1', totalShareStatistics: { uniqueImpressionsCount: 900, impressionCount: 1200, likeCount: 30, commentCount: 4, shareCount: 2, clickCount: 11 } }] } }
        if (c.url.search.includes('ugcPosts=List(urn%3Ali%3AugcPost%3A2)')) return { json: { elements: [{ ugcPost: 'urn:li:ugcPost:2', totalShareStatistics: { uniqueImpressionsCount: 300, impressionCount: 350, likeCount: 9, commentCount: 0, shareCount: 0, clickCount: 1 } }] } }
      }
      return undefined
    })
    const got = await linkedin.posts(page, new Date(Date.now() - 90 * day))
    expect(got.map((p) => [p.externalId, p.kind, p.reach, p.views, p.likes, p.comments, p.shares, p.saves, p.clicks])).toEqual([
      ['urn:li:share:1', 'PHOTO', 900, 1200, 30, 4, 2, null, 11],
      ['urn:li:ugcPost:2', 'VIDEO', 300, 350, 9, 0, 0, null, 1],
    ])
    expect(got[0]).toMatchObject({ url: 'https://www.linkedin.com/feed/update/urn:li:share:1/', text: 'A picture post' })
    expect(calls[0].url.searchParams.get('author')).toBe('urn:li:organization:77')
  })

  it('a post with a picture: the file is uploaded, the post names it, the first comment follows', async () => {
    const picture = await onDisk('li.jpg', Buffer.from('the bytes of a picture'), { altText: 'A forklift' })
    pretend((c) => {
      if (c.url.pathname === '/rest/images' && c.url.searchParams.get('action') === 'initializeUpload') return { json: { value: { uploadUrl: 'https://upload.linkedin.example/put/1', image: 'urn:li:image:9' } } }
      if (c.url.host === 'upload.linkedin.example') return { status: 201 }
      if (c.url.pathname === '/rest/posts' && c.method === 'POST') return { status: 201, headers: { 'x-restli-id': 'urn:li:share:55' } }
      if (c.url.pathname === '/rest/socialActions/urn%3Ali%3Ashare%3A55/comments') return { status: 201, json: {} }
      return undefined
    })
    const r = await linkedin.publish(page, job({ text: 'New site (open now)\n\n#rti', media: [picture], firstComment: 'Details in the link' }))
    expect(r).toEqual({ done: true, externalId: 'urn:li:share:55', url: 'https://www.linkedin.com/feed/update/urn:li:share:55/', commentError: null })
    expect(calls.map((c) => `${c.method} ${c.url.host}${c.url.pathname}`)).toEqual(['POST api.linkedin.com/rest/images', 'PUT upload.linkedin.example/put/1', 'POST api.linkedin.com/rest/posts', 'POST api.linkedin.com/rest/socialActions/urn%3Ali%3Ashare%3A55/comments'])
    expect(calls[0].json).toEqual({ initializeUploadRequest: { owner: 'urn:li:organization:77' } })
    expect(Buffer.from(calls[1].body as Buffer).toString()).toBe('the bytes of a picture')
    expect(calls[2].json).toMatchObject({ author: 'urn:li:organization:77', commentary: 'New site \\(open now\\)\n\n#rti', visibility: 'PUBLIC', lifecycleState: 'PUBLISHED', content: { media: { id: 'urn:li:image:9', altText: 'A forklift' } } })
    expect(calls[3].json).toEqual({ actor: 'urn:li:organization:77', object: 'urn:li:share:55', message: { text: 'Details in the link' } })
  })

  it('several pictures, a link, and words alone each go out as their own kind of post', async () => {
    const a = await onDisk('a.jpg', Buffer.from('a')), b = await onDisk('b.jpg', Buffer.from('b'))
    let n = 0
    const answer = (c: Said): Answer => {
      if (c.url.pathname === '/rest/images') return { json: { value: { uploadUrl: `https://upload.linkedin.example/put/${++n}`, image: `urn:li:image:${n}` } } }
      if (c.url.host === 'upload.linkedin.example') return { status: 201 }
      if (c.url.pathname === '/rest/posts') return { status: 201, headers: { 'x-restli-id': 'urn:li:share:60' } }
      return undefined
    }
    pretend(answer)
    await linkedin.publish(page, job({ media: [a, b] }))
    expect(calls[calls.length - 1].json.content).toEqual({ multiImage: { images: [{ id: 'urn:li:image:1' }, { id: 'urn:li:image:2' }] } })
    pretend(answer)
    await linkedin.publish(page, job({ link: 'https://rti.example/news', title: 'Our news' }))
    expect(calls).toHaveLength(1)
    expect(calls[0].json.content).toEqual({ article: { source: 'https://rti.example/news', title: 'Our news' } })
    pretend(answer)
    await linkedin.publish(page, job())
    expect(calls[0].json.content).toBeUndefined()
    expect((await error(linkedin.publish(page, job({ text: '  ' })))).message).toBe('There is nothing to post: no words, no link and no file')
  })

  it('the post is out even when its first comment is refused; a key LinkedIn no longer takes means sign in again', async () => {
    pretend((c) => {
      if (c.url.pathname === '/rest/posts') return { status: 201, headers: { 'x-restli-id': 'urn:li:share:70' } }
      return { status: 422, json: { message: 'Comments are off for this post' } }
    })
    expect(await linkedin.publish(page, job({ firstComment: 'First!' }))).toMatchObject({ done: true, externalId: 'urn:li:share:70', commentError: 'Comments are off for this post' })
    pretend(() => ({ status: 401, json: { message: 'The token used in the request has expired', serviceErrorCode: 65601 } }))
    expect(await error(linkedin.counts(page))).toMatchObject({ reconnect: true, again: false, status: 401, message: 'The token used in the request has expired' })
    // Not an admin of this page, or the app has no access yet: that is about this page, not about the sign-in.
    pretend(() => ({ status: 403, json: { message: 'Not enough permissions to access: partnerApiPostsExternal.CREATE.', serviceErrorCode: 100 } }))
    const refusedHere = await error(linkedin.publish(page, job()))
    expect(refusedHere).toMatchObject({ reconnect: false, again: false, status: 403 })
    expect(refusedHere.message).toMatch(/^Not enough permissions to access: partnerApiPostsExternal\.CREATE\. LinkedIn does not allow this for the page/)
    pretend(() => ({ status: 429, json: { message: 'Resource level throttle limit reached' } }))
    expect(await error(linkedin.publish(page, job()))).toMatchObject({ reconnect: false, again: true, unsure: false })
    pretend(() => ({ status: 503, json: {} }))
    expect(await error(linkedin.publish(page, job()))).toMatchObject({ again: true, unsure: true })
    // The same answer to a question (the follower count): nothing was posted, so nobody has to look at the page.
    expect(await error(linkedin.counts(page))).toMatchObject({ again: true, unsure: false })
    // LinkedIn took it and did not say which post it is: sending it again could post it twice.
    pretend(() => ({ status: 201, json: {} }))
    expect((await error(linkedin.publish(page, job()))).message).toMatch(/look at the page before sending again/)
  })

  it('the sign-in is told by the pages it administers, and one that administers none is refused', async () => {
    pretend((c) => {
      if (c.url.pathname === '/oauth/v2/accessToken') return { json: { access_token: 'li-key', expires_in: 5184000, scope: 'r_organization_social,w_organization_social,rw_organization_admin' } }
      if (c.url.pathname === '/rest/organizationAcls') return { json: { elements: [{ organization: 'urn:li:organization:77', roleAssignee: 'urn:li:person:abc' }] } }
      return undefined
    })
    const s = await linkedin.signIn(APP, 'the-code', 'https://metriq.example/api/social/connect/linkedin/callback')
    expect(s).toMatchObject({ token: 'li-key', refresh: null, userId: 'urn:li:person:abc' })
    expect(s.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 86_400_000)
    expect(Object.fromEntries(calls[0].body as URLSearchParams)).toMatchObject({ grant_type: 'authorization_code', code: 'the-code', redirect_uri: 'https://metriq.example/api/social/connect/linkedin/callback', client_id: 'the-app-id', client_secret: 'the-app-secret' })
    pretend((c) => (c.url.pathname === '/oauth/v2/accessToken' ? { json: { access_token: 'li-key' } } : { json: { elements: [] } }))
    expect((await error(linkedin.signIn(APP, 'the-code', 'https://metriq.example/cb'))).message).toBe('This LinkedIn sign-in is not an administrator of any company page')
    const url = new URL(linkedin.authUrl(APP, 'the-state', 'https://metriq.example/cb'))
    expect(url.origin + url.pathname).toBe('https://www.linkedin.com/oauth/v2/authorization')
    expect(url.toString()).not.toContain('the-app-secret')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: 'code', client_id: 'the-app-id', state: 'the-state', redirect_uri: 'https://metriq.example/cb', scope: 'r_organization_social w_organization_social rw_organization_admin' })
  })
})

describe('YouTube', () => {
  const channel = { platform: 'YOUTUBE' as const, externalId: 'UC1', token: 'yt-key' }

  it('the channels of a sign-in; a channel that hides its subscribers has no count', async () => {
    pretend((c) => (c.url.pathname === '/youtube/v3/channels' ? { json: { items: [
      { id: 'UC1', snippet: { title: 'RTI TV', customUrl: '@rtitv', thumbnails: { default: { url: 'https://yt.example/p.jpg' } } }, statistics: { subscriberCount: '1230' } },
      { id: 'UC2', snippet: { title: 'Hidden' }, statistics: { subscriberCount: '5', hiddenSubscriberCount: true } },
    ] } } : undefined))
    expect(await youtube.accounts('yt-key')).toEqual([
      { platform: 'YOUTUBE', externalId: 'UC1', name: 'RTI TV', handle: '@rtitv', url: 'https://www.youtube.com/@rtitv', picture: 'https://yt.example/p.jpg', followers: 1230, token: null },
      { platform: 'YOUTUBE', externalId: 'UC2', name: 'Hidden', handle: null, url: 'https://www.youtube.com/channel/UC2', picture: null, followers: null, token: null },
    ])
    expect(calls[0].headers.Authorization).toBe('Bearer yt-key')
    expect(calls[0].url.searchParams.get('mine')).toBe('true')
    expect(await youtube.counts(channel)).toMatchObject({ followers: 1230 })
    pretend(() => ({ json: { items: [{ id: 'UC1', statistics: { subscriberCount: '5', hiddenSubscriberCount: true } }] } }))
    expect((await error(youtube.counts(channel))).message).toBe('This channel hides its subscriber count')
    pretend(() => ({ json: { items: [] } }))
    expect(await error(youtube.counts(channel))).toMatchObject({ reconnect: true })
  })

  it('the videos of a channel with their numbers; up to three minutes is a Short', async () => {
    const day = 86_400_000
    const at = (n: number) => new Date(Date.now() - n * day).toISOString()
    pretend((c) => {
      if (c.url.pathname === '/youtube/v3/channels') return { json: { items: [{ id: 'UC1', contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] } }
      if (c.url.pathname === '/youtube/v3/playlistItems') return { json: { items: [{ contentDetails: { videoId: 'v1', videoPublishedAt: at(2) } }, { contentDetails: { videoId: 'v2', videoPublishedAt: at(5) } }, { contentDetails: { videoId: 'old', videoPublishedAt: at(300) } }] } }
      if (c.url.pathname === '/youtube/v3/videos') return { json: { items: [
        { id: 'v1', snippet: { title: 'How we shred drives', publishedAt: at(2), thumbnails: { medium: { url: 'https://yt.example/v1.jpg' } } }, statistics: { viewCount: '4210', likeCount: '88', commentCount: '7' }, contentDetails: { duration: 'PT12M5S' } },
        { id: 'v2', snippet: { title: 'In 45 seconds', publishedAt: at(5) }, statistics: { viewCount: '900' }, contentDetails: { duration: 'PT45S' } },
      ] } }
      return undefined
    })
    const got = await youtube.posts(channel, new Date(Date.now() - 90 * day))
    expect(got.map((p) => [p.externalId, p.kind, p.views, p.likes, p.comments, p.reach, p.shares])).toEqual([['v1', 'VIDEO', 4210, 88, 7, null, null], ['v2', 'SHORT', 900, null, null, null, null]])
    expect(got[0]).toMatchObject({ url: 'https://www.youtube.com/watch?v=v1', text: 'How we shred drives', thumbUrl: 'https://yt.example/v1.jpg' })
    expect(calls[1].url.searchParams.get('playlistId')).toBe('UU1')
    expect(calls[2].url.searchParams.get('id')).toBe('v1,v2')
  })

  it('a video goes up whole, byte for byte, with its title, privacy, tags and thumbnail', async () => {
    const bytes = Buffer.alloc(3 * 1024 * 1024 + 17)
    for (let i = 0; i < bytes.length; i += 4099) bytes[i] = i % 251
    const film = await onDisk('film.mp4', bytes, { width: 1920, height: 1080 })
    const thumb = await onDisk('thumb.jpg', Buffer.from('a thumbnail'))
    // The upload itself goes to a real server on this computer, through the real fetch, so what arrives is what is counted.
    const got: { length: string | undefined; type: string | undefined; key: string | undefined; bytes: Buffer }[] = []
    const server = http.createServer((req, res) => {
      const parts: Buffer[] = []
      req.on('data', (d: Buffer) => parts.push(d))
      req.on('end', () => {
        got.push({ length: req.headers['content-length'], type: req.headers['content-type'], key: req.headers.authorization, bytes: Buffer.concat(parts) })
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: 'vid9' }))
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const session = `http://127.0.0.1:${(server.address() as AddressInfo).port}/session/1`
    try {
      calls = []
      setNetFetch(async (url, init) => {
        const u = new URL(url)
        if (u.host.startsWith('127.0.0.1')) return fetch(url, init as RequestInit)
        calls.push({ method: (init?.method ?? 'GET').toUpperCase(), url: u, headers: (init?.headers ?? {}) as Record<string, string>, json: typeof init?.body === 'string' ? JSON.parse(init.body) : null, body: init?.body })
        if (u.pathname === '/upload/youtube/v3/videos') return new Response('', { status: 200, headers: { location: session } })
        if (u.pathname === '/upload/youtube/v3/thumbnails/set') return new Response('{}', { status: 200 })
        return new Response('{}', { status: 404 })
      })
      const r = await youtube.publish(channel, job({
        kind: 'VIDEO', title: `How we <shred> drives ${'x'.repeat(120)}`, text: 'A look inside the plant.\n\n#recycling', media: [film], cover: thumb,
        options: { privacy: 'unlisted', tags: ['recycling', 'itad'], madeForKids: false, notifySubscribers: false },
      }))
      expect(r).toEqual({ done: true, externalId: 'vid9', url: 'https://www.youtube.com/watch?v=vid9', commentError: null, coverError: null })
      expect(got).toHaveLength(1)
      expect(got[0]).toMatchObject({ length: String(bytes.length), type: 'video/mp4', key: 'Bearer yt-key' })
      expect(got[0].bytes.equals(bytes)).toBe(true)
      const start = calls[0]
      expect(Object.fromEntries(start.url.searchParams)).toEqual({ uploadType: 'resumable', part: 'snippet,status', notifySubscribers: 'false' })
      expect(start.headers).toMatchObject({ Authorization: 'Bearer yt-key', 'X-Upload-Content-Length': String(bytes.length), 'X-Upload-Content-Type': 'video/mp4' })
      expect(start.json.snippet.title).toHaveLength(100)
      expect(start.json.snippet.title.startsWith('How we shred drives')).toBe(true)
      expect(start.json).toMatchObject({ snippet: { description: 'A look inside the plant.\n\n#recycling', tags: ['recycling', 'itad'], categoryId: '22' }, status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false } })
      const cover = calls[1]
      expect(cover.url.pathname).toBe('/upload/youtube/v3/thumbnails/set')
      expect(cover.url.searchParams.get('videoId')).toBe('vid9')
      expect(Buffer.from(cover.body as Buffer).toString()).toBe('a thumbnail')

      // A Short gets its own address, public unless told otherwise, and subscribers are told unless told otherwise.
      const short = await youtube.publish(channel, job({ kind: 'SHORT', text: 'In 45 seconds\nMore words', media: [film] }))
      expect(short).toMatchObject({ url: 'https://www.youtube.com/shorts/vid9' })
      const second = calls[calls.length - 1]
      expect(second.json).toMatchObject({ snippet: { title: 'In 45 seconds' }, status: { privacyStatus: 'public' } })
      expect(second.url.searchParams.get('notifySubscribers')).toBe('true')

      // A thumbnail YouTube refuses (the channel is not verified): the video is up all the same, and the reason comes back.
      setNetFetch(async (url, init) => {
        const u = new URL(url)
        if (u.host.startsWith('127.0.0.1')) return fetch(url, init as RequestInit)
        if (u.pathname === '/upload/youtube/v3/videos') return new Response('', { status: 200, headers: { location: session } })
        return new Response(JSON.stringify({ error: { code: 403, message: "The authenticated user doesn't have permissions to upload and set custom video thumbnails.", errors: [{ reason: 'forbidden' }] } }), { status: 403, headers: { 'Content-Type': 'application/json' } })
      })
      const noThumb = await youtube.publish(channel, job({ kind: 'VIDEO', title: 'With a thumbnail', text: 'Words', media: [film], cover: thumb }))
      expect(noThumb).toMatchObject({ done: true, externalId: 'vid9', coverError: "The authenticated user doesn't have permissions to upload and set custom video thumbnails." })
      // The description is cut at 5,000 bytes, on a whole letter.
      const sent: { json?: { snippet: { description: string } } } = {}
      setNetFetch(async (url, init) => {
        const u = new URL(url)
        if (u.host.startsWith('127.0.0.1')) return fetch(url, init as RequestInit)
        if (u.pathname === '/upload/youtube/v3/videos') { sent.json = JSON.parse(String(init?.body)); return new Response('', { status: 200, headers: { location: session } }) }
        return new Response('{}', { status: 200 })
      })
      await youtube.publish(channel, job({ kind: 'VIDEO', title: 'Long words', text: `ab${'😀'.repeat(2000)}`, media: [film] }))
      expect(sent.json!.snippet.description).toBe(`ab${'😀'.repeat(1249)}`)
      expect(Buffer.byteLength(sent.json!.snippet.description, 'utf8')).toBe(4998)
    } finally { await new Promise((r) => server.close(r)) }
  })

  it('what YouTube refuses is said in its words: the limit of the day, a sign-in that ended, its own fault', async () => {
    const film = await onDisk('small.mp4', Buffer.from('a film'))
    expect((await error(youtube.publish(channel, job({ kind: 'VIDEO', media: [] })))).message).toBe('YouTube needs a video')
    pretend(() => ({ status: 403, json: { error: { code: 403, message: 'The request cannot be completed because you have exceeded your quota.', errors: [{ reason: 'quotaExceeded' }] } } }))
    const full = await error(youtube.publish(channel, job({ kind: 'VIDEO', title: 'A film', media: [film] })))
    expect(full).toMatchObject({ again: false, reconnect: false, unsure: false, code: 'quotaExceeded' })
    expect(full.message).toMatch(/exceeded your quota\. \(YouTube's limit for today is used up/)
    pretend(() => ({ status: 401, json: { error: { code: 401, message: 'Invalid Credentials', errors: [{ reason: 'authError' }] } } }))
    expect(await error(youtube.counts(channel))).toMatchObject({ reconnect: true, message: 'Invalid Credentials' })
    pretend(() => ({ status: 503, json: { error: { code: 503, message: 'Backend Error', errors: [{ reason: 'backendError' }] } } }))
    expect(await error(youtube.publish(channel, job({ kind: 'VIDEO', title: 'A film', media: [film] })))).toMatchObject({ again: true, unsure: true })
    // The upload was opened but YouTube gave no address for it.
    pretend(() => ({ status: 200, json: {} }))
    expect((await error(youtube.publish(channel, job({ kind: 'VIDEO', title: 'A film', media: [film] })))).message).toBe('YouTube did not open an upload')
  })

  it('the sign-in asks Google for a lasting key, and a fresh one is got from it', async () => {
    const url = new URL(youtube.authUrl(APP, 'the-state', 'https://metriq.example/cb'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.toString()).not.toContain('the-app-secret')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: 'the-app-id', access_type: 'offline', prompt: 'consent', response_type: 'code', state: 'the-state' })
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly')
    pretend((c) => {
      if (c.url.host === 'oauth2.googleapis.com') return { json: { access_token: 'yt-key', refresh_token: 'yt-lasting', expires_in: 3599, scope: 'a b' } }
      return { json: { items: [{ id: 'UC1', snippet: { title: 'RTI TV' } }] } }
    })
    const s = await youtube.signIn(APP, 'the-code', 'https://metriq.example/cb')
    expect(s).toMatchObject({ token: 'yt-key', refresh: 'yt-lasting', userId: 'UC1', userName: 'RTI TV' })
    pretend((c) => (c.url.host === 'oauth2.googleapis.com' ? { json: { access_token: 'yt-key' } } : { json: { items: [{ id: 'UC1' }] } }))
    expect((await error(youtube.signIn(APP, 'the-code', 'https://metriq.example/cb'))).message).toMatch(/did not give a lasting key/)
    pretend((c) => (c.url.host === 'oauth2.googleapis.com' ? { json: { access_token: 'yt-key', refresh_token: 'r' } } : { json: { items: [] } }))
    expect((await error(youtube.signIn(APP, 'the-code', 'https://metriq.example/cb'))).message).toBe('This Google sign-in has no YouTube channel')

    pretend(() => ({ json: { access_token: 'yt-key-2', expires_in: 3599 } }))
    const fresh = await youtube.renew!(APP, 'yt-lasting')
    expect(fresh).toMatchObject({ token: 'yt-key-2', refresh: 'yt-lasting' })
    expect(Object.fromEntries(calls[0].body as URLSearchParams)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'yt-lasting', client_id: 'the-app-id', client_secret: 'the-app-secret' })
    // The app's secret is wrong: that is not the person's sign-in ending, so nobody is told to sign in again.
    pretend(() => ({ status: 401, json: { error: 'invalid_client', error_description: 'Unauthorized' } }))
    const keysRefused = await error(youtube.renew!(APP, 'yt-lasting'))
    expect(keysRefused).toMatchObject({ reconnect: false, code: 'invalid_client' })
    expect(keysRefused.message).toMatch(/Google does not take the app keys/)
    expect(keysRefused.message).not.toContain('the-app-secret')
    pretend(() => ({ status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } }))
    expect(await error(linkedin.renew!(APP, 'li-lasting'))).toMatchObject({ reconnect: false, code: 'invalid_client' })
    pretend(() => ({ status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } }))
    expect(await error(youtube.renew!(APP, 'yt-lasting'))).toMatchObject({ reconnect: true, message: 'Token has been expired or revoked.' })
  })
})

describe('which project a page belongs to', () => {
  const page = (name: string, handle: string | null = null) => ({ name, handle })
  it('a page carries the name of its brand: it starts with it, or holds a long one', () => {
    expect(namesProject(page('PC Mart Official'), 'PC MART')).toBe(true)
    expect(namesProject(page('Shop', '@pcmart_us'), 'PC MART')).toBe(true)
    expect(namesProject(page('Recycle Technologies LLC'), 'Recycle Technologies')).toBe(true)
    expect(namesProject(page('Welcome to Minnesota Computers'), 'Minnesota Computers')).toBe(true)
    expect(namesProject(page('RTI Recycling'), 'RTI')).toBe(true)
  })
  it('a part of a name, or a short name inside another word, is not the brand', () => {
    expect(namesProject(page('Computers'), 'Minnesota Computers')).toBe(false)
    expect(namesProject(page('Technologies'), 'Recycle Technologies')).toBe(false)
    expect(namesProject(page('Artisan Co'), 'RTI')).toBe(false)
    expect(namesProject(page('Mart'), 'PC MART')).toBe(false)
    expect(namesProject(page('Anything'), 'AB')).toBe(false)
  })
})

import type { ProfilePlatform } from '@prisma/client'

export type NetKey = 'META' | 'LINKEDIN' | 'YOUTUBE'

/** What a sign-in gives back. */
export interface NetSignIn {
  token: string
  refresh: string | null
  expiresAt: Date | null
  scopes: string | null
  /** Who signed in, as the network knows them. */
  userId: string
  userName: string
}

/** A page, profile or channel the signed-in person runs. */
export interface NetAccount {
  platform: ProfilePlatform
  externalId: string
  name: string
  handle: string | null
  url: string | null
  picture: string | null
  followers: number | null
  /** Its own key, where the network gives one per page (Facebook; Instagram uses its page's). */
  token: string | null
}

/** A connected account, with the key to use for it. `handle`: its user name, where telling its own comments from other people's needs it. */
export interface Linked { platform: ProfilePlatform; externalId: string; token: string; handle?: string | null }

/** A comment under one of the account's posts. */
export interface NetComment {
  externalId: string
  postExternalId: string
  postUrl: string | null
  postText: string | null
  /** The comment it answers, when it is an answer. */
  parentExternalId: string | null
  authorName: string
  authorExternalId: string | null
  /** Written by the account itself. */
  mine: boolean
  text: string
  postedAt: Date
  likes: number | null
}

export interface NetCounts {
  followers: number
  /** Of the day before, where the network gives it. */
  reach: number | null
  views: number | null
  engagements: number | null
  clicks: number | null
}

export interface NetPost {
  externalId: string
  url: string | null
  text: string | null
  /** POST | PHOTO | CAROUSEL | VIDEO | REEL | STORY | SHORT | LINK */
  kind: string
  thumbUrl: string | null
  postedAt: Date
  reach: number | null
  views: number | null
  likes: number | null
  comments: number | null
  shares: number | null
  saves: number | null
  clicks: number | null
}

export interface PublishMedia {
  /** Where the network fetches the file from (a signed address of Metriq, open for a day). */
  url: string
  /** The file on Metriq's disk, for the networks that want the bytes. */
  path: string
  name: string
  mime: string
  size: number
  width: number | null
  height: number | null
  durationMs: number | null
  altText: string | null
  video: boolean
}

/** What one account gets that the others do not (kept on the post's target; lib/social/rules.ts checks it). */
export interface TargetOptions {
  /** POST | REEL | STORY | VIDEO | SHORT | DOCUMENT */
  kind?: string
  title?: string | null
  link?: string | null
  /** Instagram reel: also on the profile grid. */
  shareToFeed?: boolean
  /** Instagram: up to 3 user names invited as collaborators. */
  collaborators?: string[]
  /** YouTube */
  privacy?: 'public' | 'unlisted' | 'private'
  tags?: string[]
  category?: string | null
  madeForKids?: boolean
  notifySubscribers?: boolean
  /** A frame of the video as its cover, when no picture was given (milliseconds from the start). */
  coverAtMs?: number | null
}

export interface PublishJob {
  kind: string
  /** Caption and hashtags, as they go out. */
  text: string
  link: string | null
  title: string | null
  media: PublishMedia[]
  cover: PublishMedia | null
  firstComment: string | null
  options: TargetOptions
  /** Where a publish that takes more than one go stands (given back as it was returned). */
  step: Record<string, unknown> | null
}

export type PublishResult =
  | { done: true; externalId: string; url: string | null; /** The post is out but its first comment was refused. */ commentError?: string | null; /** The post is out but its cover or thumbnail was refused. */ coverError?: string | null }
  | { done: false; step: Record<string, unknown>; retryInMs: number }

/**
 * The keys of a network's developer app. Whose they are is decided in lib/social/apps.ts: the company's own,
 * typed in Metriq, or the ones in the server's .env.
 */
export interface NetApp {
  id: string
  secret: string
  /**
   * Meta: the id of a "Facebook Login for Business" configuration. An app with that kind of login signs in with
   * a configuration (which holds the permissions) and not with a list of permissions.
   */
  configId?: string | null
}

export interface Net {
  key: NetKey
  label: string
  /** The kinds of account it connects. */
  platforms: ProfilePlatform[]
  /** The lines the server's .env can hold for it (names only). */
  env: string[]
  /** The app keys in the server's .env, when both lines are there. */
  serverApp(): NetApp | null
  /** What the network calls the two keys in its developer app. */
  keyNames: { id: string; secret: string }
  /** What an app id of this network looks like, and what is said when something else is typed. */
  idShape: RegExp
  idWords: string
  /** The permissions the sign-in asks for. */
  scopes: string[]
  authUrl(app: NetApp, state: string, redirectUri: string): string
  signIn(app: NetApp, code: string, redirectUri: string): Promise<NetSignIn>
  /** Ask the network whether it knows this id with this secret; throws NetError when it says no. Only where the network has such a question. */
  check?(app: NetApp): Promise<void>
  /** A fresh key from the long-lived one, where the network works that way. */
  renew?(app: NetApp, refresh: string): Promise<{ token: string; refresh: string | null; expiresAt: Date | null }>
  accounts(token: string): Promise<NetAccount[]>
  counts(a: Linked): Promise<NetCounts>
  posts(a: Linked, since: Date): Promise<NetPost[]>
  /** The kinds of post Metriq can send to this kind of account itself. */
  kinds(platform: ProfilePlatform): string[]
  publish(a: Linked, job: PublishJob): Promise<PublishResult>
  /** The comments under the account's posts since a day, where the network lets Metriq read them (lib/social/engage.ts). */
  comments?(a: Linked, since: Date): Promise<NetComment[]>
  /** Answer a comment as the account. Gives the network's id of the answer. */
  reply?(a: Linked, comment: { externalId: string; postExternalId: string }, text: string): Promise<{ externalId: string }>
}

export const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : null
}

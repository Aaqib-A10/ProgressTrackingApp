import { api } from './api'
import { apiBase } from './session'

/**
 * The Social workspace (/api/social): social projects, their posts from the writer to the designer to
 * the approver and out, the follower counts typed in for each account, and the two reports (growth,
 * work). The shapes are the server's (server/src/lib/social/out.ts and read.ts).
 */

export const STAGES = ['DRAFT', 'DESIGN', 'REVIEW', 'CHANGES', 'APPROVED', 'SCHEDULED', 'PUBLISHED'] as const
export type Stage = (typeof STAGES)[number]
export const FORMATS = ['IMAGE', 'CAROUSEL', 'VIDEO', 'REEL', 'STORY', 'TEXT', 'LINK'] as const
export type Format = (typeof FORMATS)[number]
export type Step = 'BRIEF' | 'READY' | 'SUBMIT' | 'APPROVE' | 'CHANGES' | 'SCHEDULE' | 'PUBLISH' | 'REOPEN'
export type SocialRole = 'MANAGER' | 'MEMBER' | 'VIEWER'
export type SocialJob = 'SOCIAL' | 'DESIGN' | 'REVIEW'
export const PLATFORMS = ['INSTAGRAM', 'FACEBOOK', 'LINKEDIN', 'X', 'TIKTOK', 'YOUTUBE', 'REDDIT', 'GOOGLE_BUSINESS', 'OTHER'] as const
export type Platform = (typeof PLATFORMS)[number]
export const PILLAR_COLORS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'teal'] as const
export const PROJECT_TONES = ['indigo', 'sky', 'emerald', 'amber', 'rose', 'violet'] as const

export interface Person { id: string; name: string }
export interface ProjectRef { id: string; slug: string; name: string; color: string | null }
export interface AccountRef { id: string; platform: string; handle: string | null }
/** WAITING: goes out at its time. SENDING: going out now. SENT: out. FAILED: the network refused it. null: a person posts it. */
export type SendState = 'WAITING' | 'SENDING' | 'SENT' | 'FAILED' | null
export interface Pillar { id: string; name: string; color: string }

export interface GrowthTotal {
  net: number | null
  startFollowers: number
  rate: number | null
  followers: number
  reach: number | null
  views: number | null
  engagements: number | null
  clicks: number | null
  engagementRate: number | null
  accounts: number
  compared: number
  uncounted: number
}
export interface Count { date: string; followers: number }
export interface Growth {
  start: Count | null
  end: Count | null
  net: number | null
  rate: number | null
  sinceFirst: boolean
  reach: number | null
  views: number | null
  engagements: number | null
  clicks: number | null
  engagementRate: number | null
  entries: number
  latest: Count | null
}

export interface PostCard {
  id: string
  project: ProjectRef
  title: string
  format: Format
  stage: Stage
  preview: string
  pillar: Pillar | null
  accounts: (AccountRef & { live: boolean; auto?: boolean; state?: SendState })[]
  /** An account Metriq was to post did not go out. */
  sendFailed?: boolean
  owner: Person | null
  designer: Person | null
  designDueAt: string | null
  designReadyAt: string | null
  round: number
  reviewer: Person | null
  sentAt: string | null
  approvedBy: Person | null
  approvedAt: string | null
  changedAfterApproval: boolean
  changesNote: string | null
  scheduledAt: string | null
  publishedAt: string | null
  position: number
  /** The id of the first picture of the latest round (shown on the card). */
  cover: string | null
  assetCount: number
  comments: number
  /** The numbers typed for the published post, added over its accounts (null: none typed yet). */
  results: Record<'reach' | 'views' | 'likes' | 'comments' | 'shares' | 'saves' | 'clicks', number | null> | null
  archived: boolean
  createdAt: string
  updatedAt: string
  steps: Step[]
  canEdit: boolean
}

export interface PostTarget {
  id: string
  profileId: string
  platform: string
  handle: string | null
  url: string | null
  caption: string | null
  publishedUrl: string | null
  reach: number | null
  views: number | null
  likes: number | null
  comments: number | null
  shares: number | null
  saves: number | null
  clicks: number | null
  metricsAt: string | null
  /** Who the numbers come from: read by Metriq from the network, or typed by a person. */
  metricsBy: 'NETWORK' | 'PERSON' | null
  /** What this account gets of its own, the kind of post it goes out as, and who posts it. */
  options: TargetOptions
  kind: string
  kinds: Kind[]
  connected: boolean
  name: string | null
  /** Metriq can post this kind of post to this account itself. */
  canAuto: boolean
  /** Metriq posts it at the time (true), or a person does (false). */
  auto: boolean
  state: SendState
  error: string | null
  sentAt: string | null
  attempts: number
}
export interface Kind { key: string; label: string; hint: string }
export interface Shape { key: string; label: string; ratio: number; goodFor: string }
export interface TargetOptions {
  kind?: string
  title?: string | null
  link?: string | null
  shareToFeed?: boolean
  collaborators?: string[]
  privacy?: 'public' | 'unlisted' | 'private'
  tags?: string[]
  category?: string | null
  madeForKids?: boolean
  notifySubscribers?: boolean
  coverAtMs?: number | null
}
export interface Problem {
  accountId: string
  platform: string
  field: 'account' | 'caption' | 'media' | 'cover' | 'title' | 'kind' | 'options'
  fileId?: string
  message: string
  /** The network would refuse it: the post cannot be scheduled for this account until it is put right. */
  stops: boolean
  fix?: { do: 'JPEG' } | { do: 'CROP'; shape: string }
}
export interface PostAsset {
  id: string; round: number; position: number; name: string; url: string | null; file: boolean; mimeType: string | null; size: number; uploadedBy: Person; createdAt: string
  /** MEDIA: goes out with the post. COVER: the cover or thumbnail of its video. */
  role: 'MEDIA' | 'COVER'
  width: number | null
  height: number | null
  durationMs: number | null
  altText: string | null
  /** What was done to it ("4:5", "jpeg"); `cropped` says the file as it was uploaded can be brought back. */
  crop: string | null
  cropped: boolean
}
/** A file sent with a comment (a screenshot, a document). */
export interface CommentFile { id: string; name: string; mimeType: string | null; size: number; width: number | null; height: number | null }
export interface PostComment { id: string; author: Person; body: string; mentions: string[]; createdAt: string; files: CommentFile[]; /** Files of the creative the comment points at. */ assetIds: string[] }
export interface PostEvent { id: string; type: string; actor: Person; subject: Person | null; note: string | null; at: string }

export interface PostDetail extends PostCard {
  caption: string | null
  hashtags: string | null
  firstComment: string | null
  link: string | null
  brief: string | null
  briefSize: string | null
  briefLink: string | null
  createdBy: Person
  targets: PostTarget[]
  assets: PostAsset[]
  thread: PostComment[]
  history: PostEvent[]
  problems: Problem[]
  shapes: Shape[]
  /** The project's variables by name (lower case): {{name}} in a caption goes out as its text. */
  vars: Record<string, string>
  estimateMinutes: number | null
  remainingMinutes: number | null
}

export interface ProjectCard extends ProjectRef {
  about: string | null
  website: string | null
  archived: boolean
  role: SocialRole | null
  accounts: AccountRef[]
  team: Person[]
  teamCount: number
  stages: Record<Stage, number>
  open: number
  waiting: number
  growth: GrowthTotal
  next: { id: string; title: string; at: string | null; stage: Stage } | null
}
export interface Overview {
  projects: ProjectCard[]
  queue: PostCard[]
  total: GrowthTotal
  period: { from: string; to: string; days: number }
  me: { id: string; lead: boolean; canCreate: boolean }
}

export interface Member { id: string; name: string; department: string | null; role: SocialRole; job: SocialJob }
/** How an account is tied to its network (never a key). */
export interface AccountLink {
  /** The network Metriq signs in to for this kind of account; null when it does not connect to it. `ready`: its app keys are there. */
  network: { key: string; label: string; ready: boolean } | null
  connected: boolean
  name: string | null
  since: string | null
  syncedAt: string | null
  error: string | null
  /** The sign-in ran out: someone has to sign in again. */
  reconnect: boolean
  expiresAt: string | null
}
export interface Account { id: string; platform: string; handle: string | null; url: string | null; status: string; link: AccountLink }
export interface Network { label: string; caption: number | null; hashtags: number | null; /** The kinds of post an account of this network can get, and the ones Metriq can post itself. */ kinds: Kind[]; auto: string[] }
export interface Project extends ProjectRef {
  about: string | null
  website: string | null
  archived: boolean
  me: { id: string; role: SocialRole | null; job: SocialJob | null; manages: boolean; works: boolean; lead: boolean }
  members: Member[]
  approvers: { id: string; name: string; job: string; role: string }[]
  accounts: Account[]
  pillars: (Pillar & { posts: number })[]
  stages: Record<Stage, number>
  networks: Record<string, Network>
  /** The company's two switches: accounts can be connected, and Metriq may post. */
  connect: boolean
  publish: boolean
}

export interface AccountGrowth {
  id: string
  platform: string
  handle: string | null
  url: string | null
  status: string
  project: ProjectRef
  growth: Growth
  beforeNet: number | null
  daysSince: number | null
  stale: boolean
}
export interface GrowthReport {
  period: { from: string; to: string; days: number }
  before: { from: string; to: string }
  accounts: AccountGrowth[]
  projects: (ProjectRef & { canEnter: boolean; total: GrowthTotal; beforeNet: number | null })[]
  total: GrowthTotal
  beforeNet: number | null
  series: { bucket: 'day' | 'week' | 'month'; points: { start: string; label: string; gained: number }[] }
}
export interface StatRow { id: string; date: string; followers: number; gained: number | null; reach: number | null; views: number | null; engagements: number | null; clicks: number | null; note: string | null; source?: 'AUTO' | 'MANUAL' | string; enteredBy: Person; canRemove: boolean }
export interface AccountStats { account: { id: string; platform: string; handle: string | null; url: string | null; project: { slug: string; name: string } }; canEnter: boolean; rows: StatRow[] }

// ---------- Connecting accounts ----------

/** A network Metriq signs in to, and the developer app it does that with. */
export interface ConnectNetwork {
  key: string
  label: string
  platforms: string[]
  /** Its app keys are there, so "Connect" works. */
  ready: boolean
  /** Whose keys are in use: the company's own (entered in Metriq) or the server's. */
  keys: 'COMPANY' | 'SERVER' | null
  /** What goes into the network's developer app: the address it sends people back to, and the permissions Metriq asks for. */
  redirect: string
  scopes: string[]
  /** What the network calls its two keys. */
  names: { id: string; secret: string }
  /** The company's own app: its id and who entered it. Never its secret. */
  app: { id: string; configId: string | null; by: Person; at: string; canChange: boolean } | null
  /** For whoever runs the server: the lines its .env can hold instead. */
  env?: string[]
}
export interface ConnectSetup {
  /** Connecting is switched on for this company. */
  on: boolean
  /** Posting from Metriq is switched on for this company. */
  publish: boolean
  networks: ConnectNetwork[]
  connections: { id: string; network: string; label: string; name: string; status: string; error: string | null; expiresAt: string | null; by: Person | null; mine: boolean; accounts: number; since: string }[]
}
export interface NetPage {
  platform: string
  externalId: string
  name: string
  handle: string | null
  url: string | null
  picture: string | null
  followers: number | null
  /** `project` is the name of the project it is tied in; null when that is another project the person may not see. */
  linkedTo: { accountId: string; here: boolean; project: string | null } | null
  /** The account of this project it plainly is (same name or link). */
  suggest: string | null
}
export interface SyncResult { ok: boolean; followers: number | null; posts: number; error: string | null; reconnect: boolean }

// ---------- Analytics ----------

export type NumberKey = 'reach' | 'views' | 'likes' | 'comments' | 'shares' | 'saves' | 'clicks'
export type Numbers = Record<NumberKey, number | null>
export interface Sum extends Numbers { posts: number; interactions: number | null; rate: number | null; rateOf: 'reach' | 'views' | null }
export interface PostLine extends Numbers {
  key: string
  accountId: string
  platform: string
  handle: string | null
  project: ProjectRef
  url: string | null
  postId: string | null
  title: string | null
  text: string | null
  kind: string
  thumbUrl: string | null
  postedAt: string
  interactions: number | null
  rate: number | null
  source: 'NETWORK' | 'TYPED'
}
export interface AccountLine {
  id: string
  platform: string
  handle: string | null
  url: string | null
  status: string
  project: ProjectRef
  connected: boolean
  connectable: boolean
  syncedAt: string | null
  syncError: string | null
  growth: Growth
  beforeNet: number | null
  daysSince: number | null
  stale: boolean
  posts: Sum
}
export interface NetworkLine { platform: string; label: string; accounts: number; connected: number; followers: GrowthTotal; beforeNet: number | null; posts: Sum; postsBefore: Sum }
export interface Analytics {
  period: { from: string; to: string; days: number }
  before: { from: string; to: string }
  followers: GrowthTotal
  followersBefore: number | null
  posts: Sum
  postsBefore: Sum
  networks: NetworkLine[]
  projects: (ProjectRef & { canEnter: boolean; followers: GrowthTotal; beforeNet: number | null; posts: Sum })[]
  accounts: AccountLine[]
  series: { bucket: 'day' | 'week' | 'month'; points: { start: string; label: string; gained: number; posts: number; reach: number; views: number; interactions: number }[] }
  top: PostLine[]
  list: PostLine[]
  /** How many posts the period has; `list` holds the newest of them. */
  listTotal: number
  bestTimes: { weekday: number; hour: number; posts: number; interactions: number }[]
  readAt: string | null
}
export interface AnalyticsQuery { from: string; to: string; project?: string | null; network?: string | null; account?: string | null }

export interface WorkTotals { created: number; briefed: number; delivered: number; submitted: number; reviews: number; sentBack: number; approved: number; published: number; designHours: number | null; reviewHours: number | null; onTimeRate: number | null }
export interface PersonWork extends WorkTotals { userId: string; name: string; job: SocialJob | null; dueCount: number; onTime: number }
export interface WorkLine { id: string; type: string; at: string; post: { id: string | null; title: string }; project: { slug: string; name: string }; actor: Person; subject: Person | null; note: string | null }
export interface WorkReport {
  period: { from: string; to: string; days: number }
  everyone: boolean
  people: PersonWork[]
  totals: WorkTotals
  before: WorkTotals
  projects: (ProjectRef & { everyone: boolean; totals: WorkTotals })[]
  lines: WorkLine[]
}

export interface PostInput {
  title?: string
  format?: Format
  caption?: string | null
  hashtags?: string | null
  firstComment?: string | null
  link?: string | null
  pillarId?: string | null
  brief?: string | null
  briefSize?: string | null
  briefLink?: string | null
  ownerId?: string | null
  scheduledAt?: string | null
  accountIds?: string[]
  captions?: Record<string, string | null>
  /** Per account: what it gets of its own (kind of post, title, privacy, tags...). */
  options?: Record<string, TargetOptions>
  /** Per account: Metriq posts it itself (true) or a person does (false). */
  autos?: Record<string, boolean>
}
export interface StepInput {
  step: Step
  designerId?: string | null
  designDueAt?: string | null
  brief?: string | null
  briefSize?: string | null
  briefLink?: string | null
  reviewerId?: string | null
  note?: string | null
  redo?: boolean
  scheduledAt?: string | null
  /** Schedule: post it now, by the server's clock (instead of scheduledAt). */
  now?: boolean
  publishedAt?: string | null
  links?: { accountId: string; url: string | null }[]
}
export interface StatInput { accountId: string; followers: number; reach?: number | null; views?: number | null; engagements?: number | null; clicks?: number | null; note?: string | null }

// ---------- the media library, templates, posting times, snippets, webhooks, engagement ----------

export type MediaKind = 'image' | 'video' | 'document'
export interface MediaItem {
  id: string; name: string; mimeType: string | null; kind: MediaKind; size: number; width: number | null; height: number | null; durationMs: number | null
  source: 'UPLOAD' | 'STOCK'; credit: string | null; creditUrl: string | null; uploadedBy: Person; createdAt: string
  /** How many templates carry it. */
  templates: number
  canChange: boolean
}
export interface StockPhoto { id: number; width: number; height: number; thumb: string | null; preview: string | null; credit: string; creditUrl: string; page: string; alt: string }
export interface Template {
  id: string; name: string; format: Format; caption: string | null; hashtags: string | null; firstComment: string | null; link: string | null
  media: MediaItem[]; createdBy: Person; createdAt: string; updatedAt: string; canChange: boolean
}
export interface TemplateInput { name?: string; format?: Format; caption?: string | null; hashtags?: string | null; firstComment?: string | null; link?: string | null; mediaIds?: string[] }
export interface Slot { id: string; /** 1 Monday … 7 Sunday. */ weekday: number; /** Minutes after midnight, on the company's clock. */ minute: number }
export interface Schedule {
  timezone: string; timezoneLabel: string; slots: Slot[]
  /** The next two weeks: each posting time and what sits on it, and the posts scheduled at a time of their own. */
  queue: { at: string; slot: boolean; post: { id: string; title: string } | null }[]
  /** The first free posting time. */
  next: string | null
  canEdit: boolean
}
export interface Snippet { id: string; kind: 'HASHTAGS' | 'VARIABLE'; name: string; body: string; updatedAt: string }
export interface Hook { id: string; name: string; url: string; events: string[]; active: boolean; failCount: number; lastStatus: number | null; lastAt: string | null; createdAt: string }
export interface HookResult { ok: boolean; status: number | null; error: string | null }
export interface HookDelivery { id: string; event: string; ok: boolean; status: number | null; error: string | null; durationMs: number | null; createdAt: string; body: string | null; canResend: boolean }
export interface NetComment {
  id: string; project: ProjectRef; account: { id: string; platform: string; handle: string | null; name: string | null }
  post: { externalId: string; url: string | null; text: string | null }
  /** The comment this one answers. */
  parent: { id: string; authorName: string | null; text: string } | null
  author: string | null; mine: boolean; text: string; postedAt: string; likes: number | null
  state: 'OPEN' | 'DONE'; doneAt: string | null; doneBy: string | null
  reply: { text: string; at: string | null; by: string | null } | null
  canAnswer: boolean
}
export interface Engagement {
  comments: NetComment[]; counts: { open: number; done: number }; more: boolean
  accounts: { id: string; platform: string; handle: string | null; project: { slug: string; name: string }; connected: boolean; /** Metriq can read this network's comments. */ reads: boolean; readAt: string | null }[]
  /** Connecting accounts is switched on for the company. */
  canRead: boolean
}

const qs = (o: Record<string, string | number | boolean | null | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, v === true ? '1' : String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}
const e = encodeURIComponent
type One = { project: Project }
type P = { post: PostDetail }

export const socialApi = {
  overview: (from: string, to: string, archived = false) => api.get<Overview>(`/social/projects${qs({ from, to, archived })}`),
  createProject: (body: { name: string; about?: string | null; color?: string | null; website?: string | null; accounts?: { platform: string; handle?: string | null; url?: string | null }[] }) =>
    api.post<{ project: { id: string; slug: string; name: string } }>('/social/projects', body),
  project: (slug: string) => api.get<One>(`/social/projects/${e(slug)}`),
  updateProject: (slug: string, body: { name?: string; about?: string | null; color?: string | null; website?: string | null; archived?: boolean }) => api.patch<One>(`/social/projects/${e(slug)}`, body),
  people: () => api.get<{ people: { id: string; name: string; department: string | null; team: string | null }[] }>('/social/people'),
  addMember: (slug: string, body: { userId: string; role: SocialRole; job: SocialJob }) => api.post<One>(`/social/projects/${e(slug)}/members`, body),
  updateMember: (slug: string, userId: string, body: { role?: SocialRole; job?: SocialJob }) => api.patch<One>(`/social/projects/${e(slug)}/members/${e(userId)}`, body),
  removeMember: (slug: string, userId: string) => api.del<One>(`/social/projects/${e(slug)}/members/${e(userId)}`),
  addAccount: (slug: string, body: { platform: string; handle?: string | null; url?: string | null }) => api.post<One>(`/social/projects/${e(slug)}/accounts`, body),
  updateAccount: (id: string, body: { handle?: string | null; url?: string | null; status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED' }) => api.patch<One>(`/social/accounts/${e(id)}`, body),
  addPillar: (slug: string, body: { name: string; color: string }) => api.post<One>(`/social/projects/${e(slug)}/pillars`, body),
  updatePillar: (id: string, body: { name?: string; color?: string }) => api.patch<One>(`/social/pillars/${e(id)}`, body),
  removePillar: (id: string) => api.del<One>(`/social/pillars/${e(id)}`),

  saveStats: (slug: string, date: string, rows: StatInput[]) => api.post<{ saved: number }>(`/social/projects/${e(slug)}/stats`, { date, rows }),
  accountStats: (id: string) => api.get<AccountStats>(`/social/accounts/${e(id)}/stats`),
  removeStat: (id: string) => api.del<{ ok: true }>(`/social/stats/${e(id)}`),
  connectSetup: () => api.get<ConnectSetup>('/social/connect/setup'),
  /** Where to send the browser to sign in to the network. */
  connectStart: (slug: string, network: string) => api.post<{ url: string }>(`/social/projects/${e(slug)}/connect/${e(network)}`),
  /** The keys of the network's developer app, for the whole company. `checked`: the network was asked and knows them. */
  setNetworkApp: (slug: string, network: string, body: { appId: string; secret?: string | null; configId?: string | null }) => api.put<{ ok: true; checked: boolean }>(`/social/projects/${e(slug)}/connect/${e(network)}/app`, body),
  removeNetworkApp: (slug: string, network: string) => api.del<{ ok: true; ready: boolean }>(`/social/projects/${e(slug)}/connect/${e(network)}/app`),
  connectionPages: (id: string, slug: string) => api.get<{ connection: { id: string; network: string; name: string }; accounts: NetPage[] }>(`/social/connections/${e(id)}/accounts${qs({ project: slug })}`),
  removeConnection: (id: string) => api.del<{ ok: true; disconnected: number }>(`/social/connections/${e(id)}`),
  linkAccount: (slug: string, body: { connectionId: string; platform: string; externalId: string; accountId?: string | null }) => api.post<{ accountId: string; read: SyncResult }>(`/social/projects/${e(slug)}/link`, body),
  /** Every page, profile and channel of a sign-in that no account has yet comes into the project. */
  linkAll: (slug: string, connectionId: string) => api.post<{ added: number; found: number; elsewhere: number; projects: string[] }>(`/social/projects/${e(slug)}/connections/${e(connectionId)}/add-all`),
  unlinkAccount: (id: string) => api.post<{ ok: true }>(`/social/accounts/${e(id)}/unlink`),
  syncAccount: (id: string) => api.post<{ read: SyncResult }>(`/social/accounts/${e(id)}/sync`),
  analytics: (q: AnalyticsQuery) => api.get<Analytics>(`/social/analytics${qs({ ...q })}`),
  growth: (from: string, to: string, project?: string | null) => api.get<GrowthReport>(`/social/growth${qs({ from, to, project })}`),
  work: (from: string, to: string, project?: string | null) => api.get<WorkReport>(`/social/work${qs({ from, to, project })}`),

  posts: (q: { project?: string | null; from?: string; to?: string; stage?: Stage | null; mine?: boolean; all?: boolean; archived?: boolean }) => api.get<{ posts: PostCard[] }>(`/social/posts${qs(q)}`),
  post: (id: string) => api.get<P>(`/social/posts/${e(id)}`),
  createPost: (slug: string, body: PostInput & { title: string }) => api.post<P>(`/social/projects/${e(slug)}/posts`, body),
  updatePost: (id: string, body: PostInput) => api.patch<P>(`/social/posts/${e(id)}`, body),
  step: (id: string, body: StepInput) => api.post<P>(`/social/posts/${e(id)}/step`, body),
  archivePost: (id: string) => api.del<{ ok: true }>(`/social/posts/${e(id)}`),
  restorePost: (id: string) => api.post<P>(`/social/posts/${e(id)}/restore`),
  duplicatePost: (id: string) => api.post<P>(`/social/posts/${e(id)}/duplicate`),
  /** One file up to 25 MB. `more`: what the browser measured (w, h, ms), `role: 'COVER'` for a cover, `replaces` + `crop` for a cut or a JPEG made from a file that is there. */
  uploadAsset: (id: string, file: Blob, name: string, more: { role?: 'COVER'; w?: number | null; h?: number | null; ms?: number | null; replaces?: string; crop?: string } = {}, onBytes?: (sent: number) => void) =>
    api.postRaw<P>(`/social/posts/${e(id)}/assets${qs({ name, ...more })}`, file, file.type || 'application/octet-stream', onBytes),
  startUpload: (id: string, body: { name: string; mime?: string; size: number; w?: number; h?: number; ms?: number }) => api.post<{ uploadId: string; pieceSize: number }>(`/social/posts/${e(id)}/uploads`, body),
  uploadPiece: (uploadId: string, index: number, piece: Blob, at?: number, onBytes?: (sent: number) => void) => api.postRaw<{ ok: true; received: number }>(`/social/uploads/${e(uploadId)}/piece?index=${index}${at === undefined ? '' : `&at=${at}`}`, piece, 'application/octet-stream', onBytes),
  finishUpload: (uploadId: string) => api.post<P>(`/social/uploads/${e(uploadId)}/finish`),
  cancelUpload: (uploadId: string) => api.del<unknown>(`/social/uploads/${e(uploadId)}`),
  updateAsset: (id: string, body: { altText: string | null }) => api.patch<P>(`/social/assets/${e(id)}`, body),
  restoreOriginal: (id: string) => api.post<P>(`/social/assets/${e(id)}/original`),
  sendTarget: (id: string) => api.post<P>(`/social/targets/${e(id)}/send`),
  check: (id: string) => api.get<{ problems: Problem[] }>(`/social/posts/${e(id)}/check`),
  addLink: (id: string, url: string, name?: string) => api.post<P>(`/social/posts/${e(id)}/links`, { url, name: name || null }),
  removeAsset: (id: string) => api.del<P>(`/social/assets/${e(id)}`),
  orderAssets: (id: string, ids: string[]) => api.put<P>(`/social/posts/${e(id)}/assets/order`, { ids }),
  addComment: (id: string, body: string, mentions: string[], more: { fileIds?: string[]; assetIds?: string[] } = {}) => api.post<P>(`/social/posts/${e(id)}/comments`, { body, mentions, ...more }),
  /** A file for the comment being written: it is sent with the comment by its id. */
  uploadCommentFile: (id: string, file: Blob, name: string) => api.postRaw<{ file: CommentFile }>(`/social/posts/${e(id)}/comment-files${qs({ name })}`, file, file.type || 'application/octet-stream'),
  dropCommentFile: (id: string) => api.del<unknown>(`/social/comment-files/${e(id)}`),
  bulk: (ids: string[], action: 'archive' | 'restore') => api.post<{ done: string[]; skipped: { id: string; title: string; why: string }[] }>('/social/posts/bulk', { ids, action }),

  // The media library of a project, and free stock photos
  media: (slug: string, q: { q?: string; kind?: MediaKind | null } = {}) => api.get<{ media: MediaItem[]; canAdd: boolean; stock: boolean }>(`/social/projects/${e(slug)}/media${qs(q)}`),
  uploadMedia: (slug: string, file: Blob, name: string, more: { width?: number; height?: number; durationMs?: number } = {}) => api.postRaw<{ item: MediaItem }>(`/social/projects/${e(slug)}/media${qs({ name, ...more })}`, file, file.type || 'application/octet-stream'),
  renameMedia: (id: string, name: string) => api.patch<{ item: MediaItem }>(`/social/library/${e(id)}`, { name }),
  dropMedia: (id: string) => api.del<unknown>(`/social/library/${e(id)}`),
  fromLibrary: (postId: string, mediaIds: string[]) => api.post<P>(`/social/posts/${e(postId)}/assets/library`, { mediaIds }),
  toLibrary: (assetId: string) => api.post<{ item: MediaItem }>(`/social/assets/${e(assetId)}/library`),
  stock: (q: string, page = 1) => api.get<{ on: boolean; photos: StockPhoto[]; more: boolean }>(`/social/stock${qs({ q, page })}`),
  saveStock: (slug: string, id: number) => api.post<{ item: MediaItem }>(`/social/projects/${e(slug)}/media/stock`, { id }),

  // Templates
  templates: (slug: string) => api.get<{ templates: Template[]; canAdd: boolean }>(`/social/projects/${e(slug)}/templates`),
  createTemplate: (slug: string, body: TemplateInput & { name: string }) => api.post<{ template: Template }>(`/social/projects/${e(slug)}/templates`, body),
  updateTemplate: (id: string, body: TemplateInput) => api.patch<{ template: Template }>(`/social/templates/${e(id)}`, body),
  dropTemplate: (id: string) => api.del<unknown>(`/social/templates/${e(id)}`),
  useTemplate: (id: string, title?: string) => api.post<P>(`/social/templates/${e(id)}/use`, title ? { title } : {}),
  saveAsTemplate: (postId: string, name: string) => api.post<{ template: Template }>(`/social/posts/${e(postId)}/template`, { name }),

  // Posting times and the queue
  schedule: (slug: string) => api.get<Schedule>(`/social/projects/${e(slug)}/schedule`),
  saveSchedule: (slug: string, slots: { weekday: number; minute: number }[]) => api.put<Schedule>(`/social/projects/${e(slug)}/schedule`, { slots }),
  queuePost: (postId: string) => api.post<P>(`/social/posts/${e(postId)}/queue`),

  // Hashtag groups and variables
  snippets: (slug: string) => api.get<{ hashtags: Snippet[]; variables: Snippet[]; canEdit: boolean }>(`/social/projects/${e(slug)}/snippets`),
  createSnippet: (slug: string, body: { kind: Snippet['kind']; name: string; body: string }) => api.post<{ snippet: Snippet; held: number }>(`/social/projects/${e(slug)}/snippets`, body),
  updateSnippet: (id: string, body: { name?: string; body?: string }) => api.patch<{ snippet: Snippet; held: number }>(`/social/snippets/${e(id)}`, body),
  dropSnippet: (id: string) => api.del<{ held: number }>(`/social/snippets/${e(id)}`),

  // Webhooks of a project
  hooks: (slug: string) => api.get<{ webhooks: Hook[]; events: { key: string; label: string }[]; max: number }>(`/social/projects/${e(slug)}/webhooks`),
  createHook: (slug: string, body: { name: string; url: string; events: string[] }) => api.post<{ webhook: Hook; secret: string }>(`/social/projects/${e(slug)}/webhooks`, body),
  updateHook: (id: string, body: { name?: string; url?: string; events?: string[]; active?: boolean }) => api.patch<{ webhook: Hook }>(`/social/webhooks/${e(id)}`, body),
  dropHook: (id: string) => api.del<unknown>(`/social/webhooks/${e(id)}`),
  newHookSecret: (id: string) => api.post<{ webhook: Hook; secret: string }>(`/social/webhooks/${e(id)}/secret`),
  testHook: (id: string) => api.post<HookResult>(`/social/webhooks/${e(id)}/test`),
  hookDeliveries: (id: string, state?: 'ok' | 'failed' | null) => api.get<{ deliveries: HookDelivery[] }>(`/social/webhooks/${e(id)}/deliveries${qs({ state })}`),
  resendDelivery: (id: string) => api.post<HookResult>(`/social/webhook-deliveries/${e(id)}/resend`),

  // Engagement: the comments people leave on the accounts
  engagement: (q: { project?: string | null; state?: 'open' | 'done' | 'all'; account?: string | null; q?: string }) => api.get<Engagement>(`/social/engagement${qs(q)}`),
  refreshEngagement: (project?: string | null) => api.post<{ read: number; later: number; errors: { account: string; error: string }[] }>('/social/engagement/refresh', project ? { project } : {}),
  replyComment: (id: string, text: string, done = true) => api.post<{ ok: true }>(`/social/engagement/${e(id)}/reply`, { text, done }),
  setCommentState: (id: string, state: 'OPEN' | 'DONE') => api.post<{ ok: true }>(`/social/engagement/${e(id)}/state`, { state }),
  allCommentsDone: (q: { project?: string | null; account?: string | null }) => api.post<{ done: number }>('/social/engagement/done', { ...(q.project ? { project: q.project } : {}), ...(q.account ? { account: q.account } : {}) }),
  removeComment: (id: string) => api.del<P>(`/social/comments/${e(id)}`),
  saveTarget: (id: string, body: { publishedUrl?: string | null; reach?: number | null; views?: number | null; likes?: number | null; comments?: number | null; shares?: number | null; saves?: number | null; clicks?: number | null }) => api.put<P>(`/social/targets/${e(id)}`, body),
}

/** The address of a creative that is a file: it downloads as it is, and shows as a picture with `?inline=1` after it. */
export const assetHref = (id: string) => `${apiBase()}/social/assets/${e(id)}/file`
/** A file sent with a comment, and a file of a project's library: the same two forms. */
export const commentFileHref = (id: string) => `${apiBase()}/social/comment-files/${e(id)}/file`
export const mediaHref = (id: string) => `${apiBase()}/social/library/${e(id)}/file`
/** What the browser can show in place: a picture, a video, a PDF. */
export const showsAs = (f: { name: string; mimeType?: string | null }): 'image' | 'video' | 'pdf' | null =>
  /\.(png|jpe?g|gif|webp)$/i.test(f.name) ? 'image' : /^video\//.test(f.mimeType ?? '') || /\.(mp4|mov|m4v|webm)$/i.test(f.name) ? 'video' : /\.pdf$/i.test(f.name) ? 'pdf' : null
/** The analytics as a file: one of its three tables. */
export const analyticsCsvHref = (q: AnalyticsQuery, table: 'accounts' | 'networks' | 'posts') => `${apiBase()}/social/analytics${qs({ ...q, csv: table })}`
export const isVideoFile = (a: { name: string; mimeType: string | null }) => /^video\//.test(a.mimeType ?? '') || /\.(mp4|mov|m4v|webm)$/i.test(a.name)
/** A creative the browser can show as a picture. */
export const isPicture = (a: { file: boolean; name: string; mimeType: string | null }) => a.file && /\.(png|jpe?g|gif|webp)$/i.test(a.name)

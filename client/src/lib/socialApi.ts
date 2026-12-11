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
  accounts: (AccountRef & { live: boolean })[]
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
}
export interface PostAsset { id: string; round: number; position: number; name: string; url: string | null; file: boolean; mimeType: string | null; size: number; uploadedBy: Person; createdAt: string }
export interface PostComment { id: string; author: Person; body: string; mentions: string[]; createdAt: string }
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
export interface Account { id: string; platform: string; handle: string | null; url: string | null; status: string }
export interface Network { label: string; caption: number | null; hashtags: number | null }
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
export interface StatRow { id: string; date: string; followers: number; gained: number | null; reach: number | null; views: number | null; engagements: number | null; clicks: number | null; note: string | null; enteredBy: Person; canRemove: boolean }
export interface AccountStats { account: { id: string; platform: string; handle: string | null; url: string | null; project: { slug: string; name: string } }; canEnter: boolean; rows: StatRow[] }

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
  publishedAt?: string | null
  links?: { accountId: string; url: string | null }[]
}
export interface StatInput { accountId: string; followers: number; reach?: number | null; views?: number | null; engagements?: number | null; clicks?: number | null; note?: string | null }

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
  uploadAsset: (id: string, file: File) => api.postRaw<P>(`/social/posts/${e(id)}/assets?name=${e(file.name)}`, file, file.type || 'application/octet-stream'),
  addLink: (id: string, url: string, name?: string) => api.post<P>(`/social/posts/${e(id)}/links`, { url, name: name || null }),
  removeAsset: (id: string) => api.del<P>(`/social/assets/${e(id)}`),
  orderAssets: (id: string, ids: string[]) => api.put<P>(`/social/posts/${e(id)}/assets/order`, { ids }),
  addComment: (id: string, body: string, mentions: string[]) => api.post<P>(`/social/posts/${e(id)}/comments`, { body, mentions }),
  removeComment: (id: string) => api.del<P>(`/social/comments/${e(id)}`),
  saveTarget: (id: string, body: { publishedUrl?: string | null; reach?: number | null; views?: number | null; likes?: number | null; comments?: number | null; shares?: number | null; saves?: number | null; clicks?: number | null }) => api.put<P>(`/social/targets/${e(id)}`, body),
}

/** The address of a creative that is a file: it downloads as it is, and shows as a picture with `?inline=1` after it. */
export const assetHref = (id: string) => `${apiBase()}/social/assets/${e(id)}/file`
/** A creative the browser can show as a picture. */
export const isPicture = (a: { file: boolean; name: string; mimeType: string | null }) => a.file && /\.(png|jpe?g|gif|webp)$/i.test(a.name)

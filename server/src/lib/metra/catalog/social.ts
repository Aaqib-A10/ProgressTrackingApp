import { DateTime } from 'luxon'
import type { Asker } from '../access'
import type { Args, Ctx, Entry, Loaded, Row, Table } from './types'
import { get, ymd } from './load'
import { norm } from './table'
import { STAGE_LABEL } from '../../social/flow'
import { formatDuration } from '../../duration'

/**
 * The Social workspace (docs/PLAN-2026-12-social.md): social projects with their accounts and team, the posts on
 * their way from the writer to the designer to the approver and out, how much each account grew in any period, and
 * who did how much. Read through /api/social as the person asking, so a number is the one their screen shows:
 * whoever runs a project sees everyone in it, anyone else their own work; a project a person is not in is not there.
 */

/** In a social project, on the social team, or running every project (lib/metra/access.ts adds `social` while the switch is on). */
const inSocial = (a: Asker) => a.principals.has('social')

const NET: Record<string, string> = { INSTAGRAM: 'Instagram', FACEBOOK: 'Facebook', LINKEDIN: 'LinkedIn', X: 'X', TIKTOK: 'TikTok', YOUTUBE: 'YouTube', REDDIT: 'Reddit', GOOGLE_BUSINESS: 'Google Business', OTHER: 'Other' }
const FORMAT: Record<string, string> = { IMAGE: 'Image', CAROUSEL: 'Carousel', VIDEO: 'Video', REEL: 'Reel / Short', STORY: 'Story', TEXT: 'Text', LINK: 'Link' }
const JOB: Record<string, string> = { SOCIAL: 'Social media', DESIGN: 'Designer', REVIEW: 'Approver' }
const ROLE: Record<string, string> = { MANAGER: 'Runs the project', MEMBER: 'Works in it', VIEWER: 'Reads and approves' }
const STEP: Record<string, string> = {
  CREATED: 'written', BRIEFED: 'handed to the designer', DELIVERED: 'design ready', SUBMITTED: 'sent for approval', CHANGES: 'changes asked for',
  APPROVED: 'approved', SCHEDULED: 'scheduled', PUBLISHED: 'published', EDITED: 'changed after approval', MOVED: 'moved', REOPENED: 'taken back to draft',
}

const net = (p: string) => NET[p] ?? p
const account = (a: { platform: string; handle: string | null }) => `${net(a.platform)}${a.handle ? ` ${a.handle}` : ''}`
const signed = (n: number | null | undefined) => (n == null ? 'not known' : `${n > 0 ? '+' : ''}${n.toLocaleString('en-US')}`)
const share = (x: number | null | undefined) => (x == null ? '' : `${Math.round(x * 1000) / 10}%`)
const who = (p: { name: string } | null | undefined) => (p?.name ?? '').trim()
const cut = (s: string | null | undefined, n: number) => { const t = (s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }

/** The days a read is for: both, one day, or none (the screen's own: the last 30 days). */
function days(a: Args, ctx: Ctx): Record<string, string> {
  let from = ymd(a.from) || ymd(a.date), to = ymd(a.to) || ymd(a.date)
  if (!from && !to) return {}
  if (!to) to = from > ctx.today ? from : ctx.today
  if (from && from > to) [from, to] = [to, from]
  return { ...(from ? { from } : {}), to }
}

interface Total { net: number | null; startFollowers: number; rate: number | null; followers: number; reach: number | null; views: number | null; engagements: number | null; clicks: number | null; engagementRate: number | null; accounts: number; compared: number; uncounted: number }
interface Person { id: string; name: string }
interface Results { reach: number | null; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; clicks: number | null }
interface Card {
  id: string; project: { slug: string; name: string }; title: string; format: string; stage: string; pillar: { name: string } | null; results: Results | null
  accounts: { platform: string; handle: string | null; live: boolean }[]; owner: Person | null; designer: Person | null; designDueAt: string | null; designReadyAt: string | null
  round: number; reviewer: Person | null; sentAt: string | null; approvedBy: Person | null; approvedAt: string | null; changedAfterApproval: boolean; changesNote: string | null
  scheduledAt: string | null; publishedAt: string | null; assetCount: number; comments: number
}
interface Project {
  slug: string; name: string; about: string | null; website: string | null; role: string | null; accounts: { platform: string; handle: string | null }[]; teamCount: number
  stages: Record<string, number>; open: number; waiting: number; growth: Total; next: { title: string; at: string | null; stage: string } | null
}
interface Home { projects: Project[]; queue: Card[]; total: Total; period: { from: string; to: string; days: number } }

const totalLine = (t: Total) => t.accounts === 0
  ? 'no social account yet'
  : `${t.net == null ? 'followers gained not known (no account has two counts to compare)' : `followers gained ${signed(t.net)}${t.rate != null ? ` (${share(t.rate)})` : ''}, counted on ${t.compared} of ${t.accounts} account${t.accounts === 1 ? '' : 's'}`}; followers now ${t.followers.toLocaleString('en-US')}${t.uncounted ? ` (${t.uncounted} account${t.uncounted === 1 ? ' has' : 's have'} no count yet)` : ''}${t.reach != null ? `; reach ${t.reach.toLocaleString('en-US')}` : ''}${t.engagements != null ? `; engagements ${t.engagements.toLocaleString('en-US')}` : ''}`

/** The project named in `item`, among those the person can open. No name: none (every project). */
async function projectOf(ctx: Ctx, a: Args, need = false): Promise<{ project: Project | null } | { error: string }> {
  const want = norm(a.item)
  if (!want && !need) return { project: null }
  const r = await get<Home>(ctx, '/api/social/projects')
  if (r.error !== undefined) return { error: r.error }
  const list = r.body.projects
  const names = list.map((p) => p.name).join('; ') || 'none'
  if (!want) return list.length === 1 ? { project: list[0] } : { error: `Say which social project (pass item with its name). There are: ${names}.` }
  const exact = list.filter((p) => norm(p.name) === want)
  const hits = exact.length ? exact : list.filter((p) => norm(p.name).includes(want) || want.includes(norm(p.name)))
  if (hits.length === 1) return { project: hits[0] }
  return { error: hits.length ? `"${a.item}" fits ${hits.length} social projects: ${hits.map((p) => p.name).join('; ')}. Ask which one.` : `Nothing here: no social project that ${ctx.me.name} can open is called "${a.item}". There are: ${names}.` }
}

/** Words that say what kind of thing is meant, not which one. */
const FILL = new Set(['the', 'our', 'my', 'of', 'for', 'in', 'on', 'and', 'social', 'media', 'project', 'projects', 'account', 'accounts', 'page', 'pages', 'profile', 'post', 'posts', 'followers', 'growth', 'team', 'work'])

/**
 * What `item` names. A project the person can open, with whatever other words came with it ("RTI instagram"); or no
 * project, and the words alone ("Instagram", a post's title, a person): those narrow the rows instead. Models pass a
 * network or a title here as often as a project, and "no project is called Instagram" was the answer (metra:check, 11 Dec 2026).
 */
async function scopeOf(ctx: Ctx, a: Args): Promise<{ project: Project | null; words: string[]; names: string } | { error: string }> {
  const want = norm(a.item)
  if (!want) return { project: null, words: [], names: '' }
  const r = await get<Home>(ctx, '/api/social/projects')
  if (r.error !== undefined) return { error: r.error }
  const list = r.body.projects
  const names = list.map((p) => p.name).join('; ') || 'none'
  const exact = list.filter((p) => norm(p.name) === want)
  const hits = exact.length ? exact : list.filter((p) => norm(p.name).includes(want) || ` ${want} `.includes(` ${norm(p.name)} `))
  if (hits.length > 1) return { error: `"${a.item}" fits ${hits.length} social projects: ${hits.map((p) => p.name).join('; ')}. Ask which one.` }
  const project = hits[0] ?? null
  const inName = new Set(project ? norm(project.name).split(' ') : [])
  const words = project && norm(project.name).includes(want) ? [] : want.split(' ').filter((w) => !inName.has(w) && !FILL.has(w))
  return { project, words, names }
}

/** The rows that have every one of the words (a word may be the start of one: "insta") in the columns named. */
function fitting(rows: Row[], words: string[], keys: string[]): Row[] {
  if (!words.length) return rows
  return rows.filter((r) => { const t = ` ${norm(keys.map((k) => r[k] ?? '').join(' '))}`; return words.every((w) => t.includes(` ${w}`)) })
}
const nothing = (ctx: Ctx, a: Args, what: string, names: string) => ({ error: `Nothing here: no social project and no ${what} that ${ctx.me.name} can open is called "${a.item}". The social projects are: ${names}.` })

const POSTS: Table = {
  unit: ['post', 'posts'],
  columns: [
    { key: 'title', label: 'post' }, { key: 'project', label: 'project' }, { key: 'stage', label: 'stage' }, { key: 'format', label: 'format' }, { key: 'pillar', label: 'pillar' },
    { key: 'accounts', label: 'goes to' }, { key: 'owner', label: 'written by' }, { key: 'designer', label: 'designer' }, { key: 'designDue', label: 'design due', kind: 'time' },
    { key: 'designReady', label: 'design ready' }, { key: 'waitingFor', label: 'waiting for' }, { key: 'sentOn', label: 'sent for approval', kind: 'time' }, { key: 'approvedBy', label: 'approved by' },
    { key: 'scheduled', label: 'scheduled for', kind: 'time' }, { key: 'published', label: 'published', kind: 'time' }, { key: 'changed', label: 'changed after approval' },
    { key: 'changesNote', label: 'changes asked for', kind: 'long' }, { key: 'creative', label: 'creative files', kind: 'number' }, { key: 'comments', label: 'comments in Metriq', kind: 'number' },
    { key: 'reach', label: 'reach', kind: 'number' }, { key: 'views', label: 'views', kind: 'number' }, { key: 'likes', label: 'likes', kind: 'number' }, { key: 'replies', label: 'comments on the network', kind: 'number' },
    { key: 'shares', label: 'shares', kind: 'number' }, { key: 'saves', label: 'saves', kind: 'number' }, { key: 'clicks', label: 'clicks', kind: 'number' },
  ],
  people: ['owner', 'designer', 'waitingFor', 'approvedBy'], status: 'stage', groups: ['project', 'format', 'pillar'], words: { stage: STAGE_LABEL, format: FORMAT },
  sums: ['reach', 'views', 'likes', 'replies', 'shares', 'saves', 'clicks'],
  flags: {
    waiting: { label: 'waiting for approval', says: ['waiting for approval', 'pending approval', 'approval pending', 'to approve', 'needs approval', 'approval ka wait', 'approve hona baqi'], test: (r) => r.stage === 'REVIEW' },
    with_designer: { label: 'with the designer', says: ['with the designer', 'design pending', 'being designed', 'designer ke paas', 'design baqi'], test: (r) => (r.stage === 'DESIGN' || r.stage === 'CHANGES') && !!r.designer && r.designReady !== 'Yes' },
    late: { label: 'design late', says: ['late', 'overdue', 'design late', 'behind', 'past due', 'late design'], test: (r, ctx) => (r.stage === 'DESIGN' || r.stage === 'CHANGES') && r.designReady !== 'Yes' && !!r.designDue && new Date(String(r.designDue)) < ctx.now },
    unscheduled: { label: 'approved, no time yet', says: ['not scheduled', 'unscheduled', 'approved but not scheduled', 'no time yet', 'schedule nahi'], test: (r) => r.stage === 'APPROVED' && !r.scheduled },
    changed: { label: 'changed after approval', says: ['changed after approval', 'edited after approval', 'approve again', 'approval ke baad change'], test: (r) => r.changed === 'Yes' },
  },
}

const postRow = (p: Card): Row => ({
  title: p.title, project: p.project.name, stage: p.stage, format: p.format, pillar: p.pillar?.name ?? '', accounts: p.accounts.map(account).join(', '),
  owner: who(p.owner), designer: who(p.designer), designDue: p.designDueAt, designReady: p.designer ? (p.designReadyAt ? 'Yes' : 'No') : '',
  waitingFor: p.stage === 'REVIEW' ? (who(p.reviewer) || 'whoever runs the project') : '', sentOn: p.stage === 'REVIEW' ? p.sentAt : null, approvedBy: who(p.approvedBy),
  scheduled: p.scheduledAt, published: p.publishedAt, changed: p.changedAfterApproval ? 'Yes' : '', changesNote: p.stage === 'CHANGES' ? p.changesNote : null, creative: p.assetCount, comments: p.comments,
  reach: p.results?.reach ?? null, views: p.results?.views ?? null, likes: p.results?.likes ?? null, replies: p.results?.comments ?? null, shares: p.results?.shares ?? null, saves: p.results?.saves ?? null, clicks: p.results?.clicks ?? null,
})

const GROWTH: Table = {
  unit: ['account', 'accounts'],
  columns: [
    { key: 'account', label: 'account' }, { key: 'project', label: 'project' }, { key: 'network', label: 'network' }, { key: 'followers', label: 'followers now', kind: 'number' },
    { key: 'countedOn', label: 'last counted', kind: 'date' }, { key: 'gained', label: 'followers gained', kind: 'number' }, { key: 'growth', label: 'growth' }, { key: 'from', label: 'measured from' },
    { key: 'gainedBefore', label: 'gained in the days before', kind: 'number' }, { key: 'reach', label: 'reach', kind: 'number' }, { key: 'views', label: 'views', kind: 'number' },
    { key: 'engagements', label: 'engagements', kind: 'number' }, { key: 'clicks', label: 'clicks', kind: 'number' }, { key: 'engagementRate', label: 'engagement rate' }, { key: 'note', label: 'note' },
  ],
  groups: ['project', 'network'], sums: ['followers', 'gained', 'reach', 'views', 'engagements', 'clicks'],
  flags: {
    growing: { label: 'growing', says: ['growing', 'grew', 'gained followers', 'going up', 'barh raha', 'grow hua'], test: (r) => Number(r.gained) > 0 },
    shrinking: { label: 'lost followers', says: ['lost followers', 'shrinking', 'going down', 'dropped', 'kam hue', 'followers kam'], test: (r) => r.gained != null && Number(r.gained) < 0 },
    not_counted: { label: 'no recent count', says: ['no count', 'not counted', 'old count', 'stale', 'no numbers', 'count nahi'], test: (r) => !!r.note && /no count|days old/.test(String(r.note)) },
  },
}

const WORK: Table = {
  unit: ['person', 'people'],
  columns: [
    { key: 'person', label: 'person' }, { key: 'job', label: 'job' }, { key: 'written', label: 'posts written', kind: 'number' }, { key: 'briefs', label: 'briefs given to a designer', kind: 'number' },
    { key: 'designs', label: 'designs delivered', kind: 'number' }, { key: 'onTime', label: 'designs on time' }, { key: 'sent', label: 'sent for approval', kind: 'number' },
    { key: 'reviews', label: 'reviews done', kind: 'number' }, { key: 'sentBack', label: 'own work sent back', kind: 'number' }, { key: 'approved', label: 'own work approved', kind: 'number' },
    { key: 'published', label: 'posts published', kind: 'number' }, { key: 'designTime', label: 'time per design' }, { key: 'reviewTime', label: 'time to answer a review' },
  ],
  people: ['person'], groups: ['job'], sums: ['written', 'briefs', 'designs', 'sent', 'reviews', 'sentBack', 'approved', 'published'], words: { job: JOB },
}

interface Tot { created: number; briefed: number; delivered: number; submitted: number; reviews: number; sentBack: number; approved: number; published: number; designHours: number | null; reviewHours: number | null; onTimeRate: number | null }
/** Hours as people say them: minutes under an hour, days from two days on. */
const span = (h: number | null) => (h == null ? '' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h * 10) / 10} h` : `${Math.round((h / 24) * 10) / 10} days`)
const workLine = (t: Tot) => `posts written ${t.created}, handed to a designer ${t.briefed}, designs delivered ${t.delivered}${t.onTimeRate != null ? ` (${share(t.onTimeRate)} of those with a due date on time)` : ''}, sent for approval ${t.submitted}, reviews done ${t.reviews}, sent back ${t.sentBack}, approved ${t.approved}, published ${t.published}${t.designHours != null ? `, ${span(t.designHours)} from brief to design on average` : ''}${t.reviewHours != null ? `, ${span(t.reviewHours)} from "sent for approval" to the answer on average` : ''}`

export const SOCIAL: Entry[] = [
  {
    key: 'social.projects', label: 'Social Projects', area: 'Marketing', app: '/app/social',
    about: 'The social projects the person can open (one per brand or client): its social accounts, its followers now and how many it gained in a period (the last 30 days unless dates are given), how many posts are in each stage, what waits for the person, and the next planned post.',
    says: ['social projects', 'social project', 'social media projects', 'social workspace', 'our social', 'social brands', 'which social accounts', 'social overview', 'social media overview', 'social ka kaam', 'social projects kitne'],
    who: inSocial, pin: inSocial, takes: ['from_to'],
    blocks: ['social-projects'], apis: ['/api/social/projects'], models: ['Brand', 'BrandProfile'],
    suggest: 'How are our social projects doing this month?',
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const r = await get<Home>(ctx, '/api/social/projects', days(a, ctx))
      if (r.error !== undefined) return { error: r.error }
      const o = r.body
      const why = (p: Card) => (p.stage === 'REVIEW' ? 'to approve' : p.stage === 'CHANGES' && p.owner?.id === ctx.me.id ? 'came back with changes' : 'to design')
      return {
        rows: o.projects.map((p) => ({
          project: p.name, about: p.about ?? '', accounts: p.accounts.map(account).join(', '), team: p.teamCount, followers: p.growth.accounts - p.growth.uncounted > 0 ? p.growth.followers : null,
          gained: p.growth.net, growth: share(p.growth.rate), inWork: p.open, draft: p.stages.DRAFT ?? 0, design: p.stages.DESIGN ?? 0, review: p.stages.REVIEW ?? 0, changes: p.stages.CHANGES ?? 0,
          approved: p.stages.APPROVED ?? 0, scheduled: p.stages.SCHEDULED ?? 0, published: p.stages.PUBLISHED ?? 0, waiting: p.waiting,
          next: p.next ? `"${cut(p.next.title, 60)}"${p.next.at ? ` on ${DateTime.fromISO(p.next.at, { zone: ctx.zone }).toFormat('d LLL, HH:mm')}` : ''}` : '',
          role: p.role ?? '',
        })),
        dated: true,
        head: [
          `Followers are compared from ${o.period.from} to ${o.period.to} (${o.period.days} days); posts per stage and "waiting" are as of now. The counts are read by Metriq for an account that is connected to its network, and typed by the team for the others.`,
          o.projects.length ? `All projects together: ${totalLine(o.total)}.` : `${ctx.me.name} is in no social project.`,
          o.queue.length ? `Waiting for ${ctx.me.name} (${o.queue.length}): ${o.queue.slice(0, 20).map((p) => `"${cut(p.title, 60)}" (${p.project.name}, ${why(p)})`).join('; ')}${o.queue.length > 20 ? '; and more' : ''}.` : (o.projects.length ? `Nothing waits for ${ctx.me.name}.` : ''),
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['social project', 'social projects'],
      columns: [
        { key: 'project', label: 'project' }, { key: 'about', label: 'about', kind: 'long' }, { key: 'accounts', label: 'accounts' }, { key: 'team', label: 'people', kind: 'number' },
        { key: 'followers', label: 'followers now', kind: 'number' }, { key: 'gained', label: 'followers gained', kind: 'number' }, { key: 'growth', label: 'growth' }, { key: 'inWork', label: 'posts in work', kind: 'number' },
        { key: 'draft', label: 'draft', kind: 'number' }, { key: 'design', label: 'in design', kind: 'number' }, { key: 'review', label: 'in review', kind: 'number' }, { key: 'changes', label: 'changes needed', kind: 'number' },
        { key: 'approved', label: 'approved', kind: 'number' }, { key: 'scheduled', label: 'scheduled', kind: 'number' }, { key: 'published', label: 'published', kind: 'number' },
        { key: 'waiting', label: 'waiting for me', kind: 'number' }, { key: 'next', label: 'next post' }, { key: 'role', label: 'my part' },
      ],
      sums: ['followers', 'gained', 'inWork', 'review', 'scheduled', 'published', 'waiting'], words: { role: ROLE },
    },
    tip: 'One account at a time, with every network: social.growth. The posts themselves: social.posts. Who did how much: social.work.',
  },
  {
    key: 'social.project', label: 'One social project', area: 'Marketing', app: '/app/social',
    about: 'ONE social project in full (item = its name): the people in it with their job (social media, designer, approver) and whether they run it, its social accounts, its content pillars, and how many posts are in each stage.',
    says: ['who is in the social project', 'team of the social project', 'social project team', 'designer of the project', 'who designs for', 'who approves the posts', 'content pillars', 'pillars of', 'accounts of the project', 'who runs the social project'],
    who: inSocial, takes: ['item'],
    blocks: ['social-projects', 'social-accounts'], apis: ['/api/social/projects', '/api/social/projects/:slug'], models: ['SocialMember', 'SocialPillar'],
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const p = await projectOf(ctx, a, true)
      if ('error' in p) return { error: p.error }
      type One = { project: { name: string; about: string | null; website: string | null; archived: boolean; members: { name: string; department: string | null; role: string; job: string }[]; approvers: { id: string; name: string }[]; accounts: { platform: string; handle: string | null; url: string | null; status: string }[]; pillars: { name: string; posts: number }[]; stages: Record<string, number> } }
      const r = await get<One>(ctx, `/api/social/projects/${encodeURIComponent(p.project!.slug)}`)
      if (r.error !== undefined) return { error: r.error }
      const o = r.body.project
      const state: Record<string, string> = { ACTIVE: 'in use', PAUSED: 'paused', ARCHIVED: 'not used any more' }
      const outside = o.approvers.filter((x) => !o.members.some((m) => m.name === x.name)).map((x) => x.name.trim())
      return {
        rows: o.members.map((m) => ({ person: m.name.trim(), department: m.department ?? '', job: m.job, role: m.role })),
        head: [
          `Social project ${o.name}${o.archived ? ' (archived)' : ''}${o.about ? `: ${cut(o.about, 300)}` : ''}${o.website ? ` Website: ${o.website}.` : ''}`,
          o.accounts.length ? `Accounts (${o.accounts.length}): ${o.accounts.map((x) => `${account(x)} (${state[x.status] ?? x.status}${x.url ? `, ${x.url}` : ''})`).join('; ')}.` : 'It has no social account yet.',
          o.pillars.length ? `Content pillars: ${o.pillars.map((x) => `${x.name} (${x.posts} post${x.posts === 1 ? '' : 's'})`).join('; ')}.` : 'It has no content pillars.',
          `Posts now: ${Object.entries(o.stages).map(([s, n]) => `${STAGE_LABEL[s as keyof typeof STAGE_LABEL] ?? s} ${n}`).join(', ')}.`,
          outside.length ? `A post can also be sent for approval to the people who run every social project: ${outside.join(', ')}.` : '',
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['person', 'people'],
      columns: [{ key: 'person', label: 'person' }, { key: 'department', label: 'department' }, { key: 'job', label: 'job' }, { key: 'role', label: 'part' }],
      people: ['person'], groups: ['job', 'role', 'department'], words: { job: JOB, role: ROLE },
    },
  },
  {
    key: 'social.posts', label: 'Social posts', area: 'Marketing', app: '/app/social/calendar',
    about: 'The social media posts of the projects the person can open: title, project, stage (draft, in design, in review, changes needed, approved, scheduled, published), format, pillar, the accounts it goes to, who wrote it, the designer and when the design is due, who it waits for, who approved it, when it is scheduled and when it was published, and for a published post the numbers typed for it (reach, views, likes, comments, shares, saves, clicks). With dates: the posts planned or published in those days. Without: the posts in work and those published in the last 30 days.',
    says: ['social posts', 'social media posts', 'posts', 'social post', 'waiting for approval', 'posts this week', 'posts scheduled', 'scheduled posts', 'posts published', 'published posts', 'what are we posting', 'social calendar', 'posts waiting for approval', 'posts in design', 'instagram posts', 'linkedin posts', 'facebook posts', 'reels', 'carousel', 'kitni posts', 'posts kab jayengi', 'aaj ki post'],
    who: inSocial, pin: inSocial, takes: ['from_to', 'item'],
    blocks: ['social-calendar', 'social-posts'], apis: ['/api/social/posts', '/api/social/projects'], models: ['SocialPost'],
    suggest: 'Which social posts are waiting for approval?',
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const p = await scopeOf(ctx, a)
      if ('error' in p) return { error: p.error }
      const d = days(a, ctx)
      // The calendar reads between two days; one end alone is the 30 days up to it.
      const range = d.to ? { from: d.from ?? DateTime.fromISO(d.to, { zone: ctx.zone }).minus({ days: 29 }).toISODate()!, to: d.to } : null
      const r = await get<{ posts: Card[] }>(ctx, '/api/social/posts', { ...(p.project ? { project: p.project.slug } : {}), ...(range ?? {}) })
      if (r.error !== undefined) return { error: r.error }
      // The address reads a day either side (time zones): keep the posts whose day, on the company's clock, is inside.
      const day = (iso: string | null) => (iso ? DateTime.fromISO(iso, { zone: ctx.zone }).toISODate() ?? '' : '')
      const inside = (x: Card) => !range || [x.scheduledAt, x.publishedAt].some((t) => { const k = day(t); return !!k && k >= range.from && k <= range.to })
      const all = r.body.posts.filter(inside).map(postRow)
      // Words that are not a project: a post's title, a network, a person.
      const some = fitting(all, p.words, ['title', 'accounts', 'pillar', 'owner', 'designer', 'waitingFor'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'post', p.names)
      const narrowed = p.words.length > 0 && some.length > 0
      return {
        rows: narrowed ? some : all, dated: true,
        head: [
          range
            ? `Posts ${p.project ? `of ${p.project.name} ` : ''}planned or published from ${range.from} to ${range.to} (a post with no day yet is not in this list).`
            : `Posts ${p.project ? `of ${p.project.name} ` : ''}in work, and those published in the last 30 days (pass dates for another period).`,
          narrowed ? `Only the posts that fit "${p.words.join(' ')}".` : '',
          'Reach, views, likes and the other numbers of a published post are typed by the team; an empty one was not typed, it is not zero.',
        ].filter(Boolean),
        notes: p.words.length && !some.length ? [`No post of ${p.project!.name} fits "${p.words.join(' ')}", so all of them are given.`] : [],
      }
    },
    table: POSTS,
    tip: 'Narrow to one project with item (its name). The words, the brief, the creative, the comments and the history of ONE post: social.post with item = its title. How many posts each person wrote, designed, approved or published in a period: social.work.',
  },
  {
    key: 'social.post', label: 'One social post', area: 'Marketing', app: '/app/social/calendar',
    about: 'ONE social post in full (item = its title): its words, hashtags and first comment, the accounts it goes to with the link and the numbers of the published post (reach, views, likes, comments, shares, saves, clicks), the brief for the designer, the creative files of each round, the comments, and its history step by step (who wrote it, briefed it, delivered the design, sent it for approval, asked for changes, approved, scheduled and published it, and when).',
    says: ['caption of the post', 'what does the post say', 'history of the post', 'who approved the post', 'who designed the post', 'brief of the post', 'comments on the post', 'how did the post do', 'reach of the post', 'likes on the post', 'post ka caption', 'post kisne approve ki'],
    who: inSocial, takes: ['item'],
    blocks: ['social-calendar', 'social-posts'], apis: ['/api/social/posts', '/api/social/posts/:id', '/api/social/posts/:id/time'], models: ['SocialPostTarget', 'SocialAsset', 'SocialPostComment', 'SocialCommentFile', 'SocialPostTime'],
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const list = await get<{ posts: Card[] }>(ctx, '/api/social/posts', { all: '1' })
      if (list.error !== undefined) return { error: list.error }
      const posts = list.body.posts
      const want = norm(a.item || a.search)
      const names = posts.slice(0, 30).map((x) => cut(x.title, 70).replace(/[;,]/g, ' ')).join('; ') || 'none'
      if (!want) return { error: `Say which post (pass item with its title). There are: ${names}${posts.length > 30 ? `; and ${posts.length - 30} more` : ''}.` }
      const key = (x: Card) => norm(cut(x.title, 70))
      const exact = posts.filter((x) => norm(x.title) === want || key(x) === want)
      const hits = exact.length ? exact : posts.filter((x) => norm(x.title).includes(want))
      if (hits.length !== 1) return { error: hits.length ? `"${a.item || a.search}" fits ${hits.length} posts: ${hits.slice(0, 15).map((x) => `${cut(x.title, 70)} (${x.project.name})`).join('; ')}. Ask which one.` : `Nothing here: no post that ${ctx.me.name} can open is called "${a.item || a.search}". There are: ${names}.` }
      type Target = { platform: string; handle: string | null; caption: string | null; publishedUrl: string | null; reach: number | null; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; clicks: number | null }
      type Full = Card & { caption: string | null; hashtags: string | null; firstComment: string | null; link: string | null; brief: string | null; briefSize: string | null; briefLink: string | null; targets: Target[]; assets: { round: number; name: string; file: boolean }[]; thread: { author: Person; body: string; createdAt: string; files?: { name: string }[] }[]; history: { type: string; actor: Person; subject: Person | null; note: string | null; at: string }[] }
      const r = await get<{ post: Full }>(ctx, `/api/social/posts/${encodeURIComponent(hits[0].id)}`)
      if (r.error !== undefined) return { error: r.error }
      const o = r.body.post
      type Time = { entries: { user: string; minutes: number; running: boolean }[]; loggedMinutes: number; estimateMinutes: number | null; remainingMinutes: number | null }
      const t = await get<Time>(ctx, `/api/social/posts/${encodeURIComponent(hits[0].id)}/time`)
      if (t.error !== undefined) return { error: t.error }
      const byPerson = new Map<string, number>()
      // The route names the person as plain text (their name), not as a person with an id.
      for (const e of t.body.entries) if (!e.running) { const name = String(e.user || '').trim() || 'someone'; byPerson.set(name, (byPerson.get(name) ?? 0) + e.minutes) }
      const at = (iso: string | null) => (iso ? DateTime.fromISO(iso, { zone: ctx.zone }).toFormat('d LLL yyyy, HH:mm') : '')
      const numbers = (t: Target) => (['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const).filter((k) => t[k] != null).map((k) => `${k} ${t[k]!.toLocaleString('en-US')}`).join(', ')
      const rounds = [...new Set(o.assets.map((x) => x.round))]
      return {
        rows: o.history.map((h) => ({ when: h.at, step: STEP[h.type] ?? h.type.toLowerCase(), by: who(h.actor), to: who(h.subject), note: h.note ?? '' })),
        head: [
          `"${o.title}" (${o.project.name}): ${STAGE_LABEL[o.stage as keyof typeof STAGE_LABEL] ?? o.stage}${o.changedAfterApproval ? ', changed after it was approved (it has to be approved again)' : ''}. Format: ${FORMAT[o.format] ?? o.format}${o.pillar ? `. Pillar: ${o.pillar.name}` : ''}.`,
          [
            o.owner ? `Written by ${who(o.owner)}` : '',
            o.designer ? `designer ${who(o.designer)}${o.designDueAt ? ` (due ${at(o.designDueAt)})` : ''}, ${o.designReadyAt ? `design ready on ${at(o.designReadyAt)}` : 'design not ready yet'}` : 'no designer',
            o.stage === 'REVIEW' ? `waiting for ${who(o.reviewer) || 'whoever runs the project'} since ${at(o.sentAt)}` : '',
            o.approvedBy ? `approved by ${who(o.approvedBy)} on ${at(o.approvedAt)}` : '',
            o.stage === 'CHANGES' && o.changesNote ? `changes asked for: ${cut(o.changesNote, 400)}` : '',
            o.scheduledAt && o.stage !== 'PUBLISHED' ? `${o.stage === 'SCHEDULED' ? 'scheduled' : 'planned'} for ${at(o.scheduledAt)}` : '',
            o.publishedAt ? `published on ${at(o.publishedAt)}` : '',
          ].filter(Boolean).join('; ') + '.',
          o.caption ? `Words: ${cut(o.caption, 1500)}` : 'It has no words yet.',
          o.hashtags ? `Hashtags: ${cut(o.hashtags, 300)}` : '',
          o.firstComment ? `First comment: ${cut(o.firstComment, 300)}` : '',
          o.link ? `Link in the post: ${o.link}` : '',
          o.targets.length ? `Goes to: ${o.targets.map((t) => `${account(t)}${t.publishedUrl ? ` (live at ${t.publishedUrl})` : ''}${numbers(t) ? `: ${numbers(t)}` : ''}${t.caption ? ` [its own words: ${cut(t.caption, 300)}]` : ''}`).join('; ')}.` : 'No account is picked for it yet.',
          o.brief || o.briefSize || o.briefLink ? `Brief for the designer: ${cut(o.brief, 600) || '(no words)'}${o.briefSize ? ` Size: ${o.briefSize}.` : ''}${o.briefLink ? ` Reference: ${o.briefLink}` : ''}` : '',
          rounds.length ? `Creative: ${rounds.map((n) => `round ${n}: ${o.assets.filter((x) => x.round === n).map((x) => `${x.name}${x.file ? '' : ' (a link)'}`).join(', ')}`).join('; ')}.` : 'No creative has been added.',
          o.thread.length ? `Comments (${o.thread.length}): ${o.thread.slice(-15).map((c) => `${who(c.author)} on ${at(c.createdAt)}: ${cut(c.body, 240)}${c.files?.length ? ` [with ${c.files.length === 1 ? 'the file' : 'the files'} ${c.files.map((f) => f.name).join(', ')}]` : ''}`).join(' | ')}` : '',
          t.body.loggedMinutes || t.body.estimateMinutes != null
            ? `Time: ${t.body.estimateMinutes != null ? `original estimate ${formatDuration(t.body.estimateMinutes)}, ` : ''}${t.body.loggedMinutes ? `${formatDuration(t.body.loggedMinutes)} logged (${[...byPerson].map(([n, m]) => `${n} ${formatDuration(m)}`).join(', ')})` : 'nothing logged yet'}${t.body.remainingMinutes != null ? `, ${formatDuration(t.body.remainingMinutes)} remaining` : ''}. A day is 8 hours and a week 5 days.`
            : 'No time is logged on it and it has no estimate.',
          'Its history, newest first:',
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['step', 'steps'],
      columns: [{ key: 'when', label: 'when', kind: 'time' }, { key: 'step', label: 'step' }, { key: 'by', label: 'by' }, { key: 'to', label: 'to' }, { key: 'note', label: 'note', kind: 'long' }],
      people: ['by', 'to'], groups: ['step'],
    },
  },
  {
    key: 'social.growth', label: 'Social growth', area: 'Marketing', app: '/app/social/growth',
    about: 'How much each social account grew in a period (the last 30 days unless dates are given; item = one project): followers now and the day they were last counted, followers gained or lost and the growth in percent, the same for the days before, reach, views, engagements and clicks, per account, per project and all together, with the gain week by week or day by day.',
    says: ['followers', 'how many followers', 'followers gained', 'new followers', 'follower growth', 'social growth', 'instagram growth', 'instagram followers', 'linkedin followers', 'facebook followers', 'tiktok followers', 'youtube subscribers', 'how much did we grow', 'which account grew', 'best platform', 'reach', 'engagement', 'followers kitne', 'kitne followers barhe', 'growth kitni hui', 'followers last week', 'followers last month'],
    who: inSocial, pin: inSocial, takes: ['from_to', 'item'],
    blocks: ['social-growth'], apis: ['/api/social/growth', '/api/social/projects'], models: ['SocialAccountStat'],
    suggest: 'How many followers did we gain this month?',
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const p = await scopeOf(ctx, a)
      if ('error' in p) return { error: p.error }
      type Count = { date: string; followers: number }
      type G = { start: Count | null; end: Count | null; net: number | null; rate: number | null; sinceFirst: boolean; reach: number | null; views: number | null; engagements: number | null; clicks: number | null; engagementRate: number | null; entries: number; latest: Count | null }
      type Rep = {
        period: { from: string; to: string; days: number }; before: { from: string; to: string }; total: Total; beforeNet: number | null
        accounts: { platform: string; handle: string | null; project: { name: string }; growth: G; beforeNet: number | null; daysSince: number | null; stale: boolean }[]
        projects: { name: string; total: Total; beforeNet: number | null }[]
        series: { bucket: string; points: { label: string; gained: number }[] }
      }
      const r = await get<Rep>(ctx, '/api/social/growth', { ...days(a, ctx), ...(p.project ? { project: p.project.slug } : {}) })
      if (r.error !== undefined) return { error: r.error }
      const o = r.body
      const moving = o.series.points.filter((x) => x.gained !== 0)
      const all: Row[] = o.accounts.map((x) => ({
          account: account(x), project: x.project.name, network: net(x.platform), followers: x.growth.latest?.followers ?? null, countedOn: x.growth.latest?.date ?? null,
          gained: x.growth.net, growth: share(x.growth.rate), from: x.growth.net != null && x.growth.start ? `${x.growth.start.followers.toLocaleString('en-US')} on ${x.growth.start.date}` : '',
          gainedBefore: x.beforeNet, reach: x.growth.reach, views: x.growth.views, engagements: x.growth.engagements, clicks: x.growth.clicks, engagementRate: share(x.growth.engagementRate),
          note: x.daysSince == null ? 'no count yet' : [x.growth.net == null ? 'one count only: nothing to compare yet' : '', x.growth.sinceFirst ? 'measured from its first count, inside the period' : '', x.stale ? `the last count is ${x.daysSince} days old` : ''].filter(Boolean).join('; '),
      }))
      // Words that are not a project: a network or an account ("Instagram", "@rti").
      const some = fitting(all, p.words, ['account', 'network'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'social account', p.names)
      const narrowed = p.words.length > 0 && some.length > 0 && some.length < all.length
      const known = some.filter((x) => x.gained != null)
      const sum = (list: Row[], k: string) => list.reduce((n, x) => n + (Number(x[k]) || 0), 0)
      return {
        rows: narrowed ? some : all,
        dated: true,
        head: [
          `From ${o.period.from} to ${o.period.to} (${o.period.days} days)${p.project ? `, project ${p.project.name}` : ''}. Followers gained = the count at the end of the period minus the last count before it started. The counts are read by Metriq for an account that is connected to its network, and typed by the team for the others; an account with fewer than two counts cannot be compared.`,
          narrowed ? `The ${some.length === 1 ? 'account that fits' : `${some.length} accounts that fit`} "${p.words.join(' ')}": ${known.length ? `followers gained ${signed(sum(known, 'gained'))}` : 'followers gained not known (fewer than two counts)'}; followers now ${sum(some, 'followers').toLocaleString('en-US')}.` : '',
          o.accounts.length ? `${narrowed ? 'Every account' : 'In total'}: ${totalLine(o.total)}.` : `${ctx.me.name} sees no social account${p.project ? ' in this project' : ''}.`,
          o.accounts.length ? `The ${o.period.days} days before (${o.before.from} to ${o.before.to}): followers gained ${signed(o.beforeNet)}.` : '',
          o.projects.length > 1 ? `Per project: ${o.projects.map((x) => `${x.name}: ${totalLine(x.total)}; the days before ${signed(x.beforeNet)}`).join(' | ')}.` : '',
          moving.length ? `Followers gained by ${o.series.bucket}${narrowed ? ' (every account together)' : ''}: ${moving.slice(-40).map((x) => `${x.label} ${signed(x.gained)}`).join(', ')}.` : '',
        ].filter(Boolean),
        notes: p.words.length && !some.length ? [`No account of ${p.project!.name} fits "${p.words.join(' ')}", so all of them are given.`] : [],
      }
    },
    table: GROWTH,
    tip: 'item takes a project, a network or an account ("RTI", "Instagram", "RTI Instagram"). Every count of ONE account, day by day, is social.counts. "Followers gained" can be negative: the account lost followers.',
  },
  {
    key: 'social.counts', label: 'Counts of one social account', area: 'Marketing', app: '/app/social/growth',
    about: 'Every count typed for ONE social account (item = its network and name, like "Instagram @rti"), newest first: the day, the followers on that day, how many it gained since the count before, reach, views, engagements, clicks, the note and who typed it.',
    says: ['followers on', 'followers day by day', 'history of the followers', 'counts of the account', 'when was it counted', 'who typed the followers', 'follower history', 'followers har din', 'followers ki history', 'daily followers'],
    who: inSocial, takes: ['item'],
    blocks: ['social-growth'], apis: ['/api/social/growth', '/api/social/accounts/:id/stats'], models: ['SocialAccountStat'],
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const all = await get<{ accounts: { id: string; platform: string; handle: string | null; project: { name: string } }[] }>(ctx, '/api/social/growth')
      if (all.error !== undefined) return { error: all.error }
      const list = all.body.accounts
      const label = (x: (typeof list)[number]) => `${account(x)} (${x.project.name})`.replace(/[;,]/g, ' ')
      const names = list.slice(0, 40).map(label).join('; ') || 'none'
      const want = norm(a.item || a.search)
      if (!want) return list.length === 1 ? one(ctx, list[0].id, label(list[0])) : { error: `Say which account (pass item with its network and name). There are: ${names}.` }
      const exact = list.filter((x) => norm(label(x)) === want)
      const hits = exact.length ? exact : list.filter((x) => want.split(' ').every((w) => norm(label(x)).split(' ').includes(w)))
      if (hits.length !== 1) return { error: hits.length ? `"${a.item || a.search}" fits ${hits.length} accounts: ${hits.map(label).join('; ')}. Ask which one.` : `Nothing here: no social account that ${ctx.me.name} can open is called "${a.item || a.search}". There are: ${names}.` }
      return one(ctx, hits[0].id, label(hits[0]))
    },
    table: {
      unit: ['count', 'counts'],
      columns: [
        { key: 'day', label: 'day', kind: 'date' }, { key: 'followers', label: 'followers', kind: 'number' }, { key: 'gained', label: 'gained since the count before', kind: 'number' }, { key: 'reach', label: 'reach', kind: 'number' },
        { key: 'views', label: 'views', kind: 'number' }, { key: 'engagements', label: 'engagements', kind: 'number' }, { key: 'clicks', label: 'clicks', kind: 'number' }, { key: 'note', label: 'note', kind: 'long' }, { key: 'typedBy', label: 'typed by' },
      ],
      people: ['typedBy'], date: 'day',
    },
  },
  {
    key: 'social.work', label: 'Social team work', area: 'Marketing', app: '/app/social/work',
    about: 'Who did how much on the social posts in a period (the last 30 days unless dates are given; item = one project): for each person the posts they wrote, the briefs they gave a designer, the designs they delivered and how many on time, the posts they sent for approval, the reviews they did, how often their work was approved or sent back, the posts they published, and the hours a design and a review took; with the totals, the days before, the same per project, and what happened, step by step. Whoever runs a project sees everyone in it; anyone else sees their own work.',
    says: ['social team work', 'social team', 'work of the social team', 'how much work did social', 'social media work', 'who designed', 'designs delivered', 'how many designs', 'how many posts did', 'posts written', 'who published', 'who approved', 'reviews done', 'designer work', 'designer ne kitna kaam', 'social wale ne kya kiya', 'social team ne kitna kaam kiya', 'social performance', 'team work'],
    who: inSocial, pin: inSocial, takes: ['from_to', 'item'],
    blocks: ['social-work'], apis: ['/api/social/work', '/api/social/projects'], models: ['SocialPostEvent'],
    suggest: 'How much did the social team do last week?',
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const p = await scopeOf(ctx, a)
      if ('error' in p) return { error: p.error }
      type One = Tot & { name: string; job: string | null; dueCount: number; onTime: number }
      type Rep = {
        period: { from: string; to: string; days: number }; everyone: boolean; people: One[]; totals: Tot; before: Tot
        projects: { name: string; everyone: boolean; totals: Tot }[]
        lines: { type: string; at: string; post: { title: string }; project: { name: string }; actor: Person; subject: Person | null; note: string | null }[]
      }
      const r = await get<Rep>(ctx, '/api/social/work', { ...days(a, ctx), ...(p.project ? { project: p.project.slug } : {}) })
      if (r.error !== undefined) return { error: r.error }
      const o = r.body
      const day = (iso: string) => DateTime.fromISO(iso, { zone: ctx.zone }).toFormat('d LLL')
      const partly = o.everyone && o.projects.some((x) => !x.everyone)
      const all: Row[] = o.people.map((x) => ({
        person: x.name.trim(), job: x.job ?? '', written: x.created, briefs: x.briefed, designs: x.delivered, onTime: x.dueCount ? `${x.onTime} of ${x.dueCount}` : '',
        sent: x.submitted, reviews: x.reviews, sentBack: x.sentBack, approved: x.approved, published: x.published, designTime: span(x.designHours), reviewTime: span(x.reviewHours),
      }))
      // Words that are not a project: a person's name.
      const some = fitting(all, p.words, ['person'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'person in one', p.names)
      return {
        rows: p.words.length && some.length ? some : all,
        dated: true,
        head: [
          `From ${o.period.from} to ${o.period.to} (${o.period.days} days)${p.project ? `, project ${p.project.name}` : ''}. ${!o.projects.length ? `${ctx.me.name} is in no social project.` : o.everyone ? (partly ? `Everyone in the projects ${ctx.me.name} runs; in the others only their own work.` : 'Everyone in these projects.') : `${ctx.me.name} runs no social project, so these are their own numbers only.`} "Reviews" are posts a person approved or sent back after they were sent to them; "approved" and "sent back" count for whoever's work it was.`,
          o.projects.length ? `In total: ${workLine(o.totals)}.` : '',
          o.projects.length ? `The ${o.period.days} days before: ${workLine(o.before)}.` : '',
          o.projects.length > 1 ? `Per project: ${o.projects.map((x) => `${x.name}: written ${x.totals.created}, designs ${x.totals.delivered}, sent for approval ${x.totals.submitted}, approved ${x.totals.approved}, published ${x.totals.published}`).join(' | ')}.` : '',
          o.lines.length ? `What happened, newest first (${o.lines.length}${o.lines.length >= 400 ? ' or more' : ''}): ${o.lines.slice(0, 40).map((l) => `${day(l.at)}: ${who(l.actor)} ${STEP[l.type] ?? l.type.toLowerCase()} "${cut(l.post.title, 50)}" (${l.project.name})${l.subject ? `, ${l.type === 'BRIEFED' || l.type === 'SUBMITTED' ? 'to' : 'for'} ${who(l.subject)}` : ''}`).join('; ')}${o.lines.length > 40 ? '; and more' : ''}.` : (o.projects.length ? 'Nothing happened on the posts in these days.' : ''),
        ].filter(Boolean),
      }
    },
    table: WORK,
    tip: 'The posts themselves, with their stage and who has them now, are social.posts.',
  },
]

/** Every count of one account, newest first. */
async function one(ctx: Ctx, id: string, name: string): Promise<Loaded | { error: string }> {
  type Stat = { date: string; followers: number; gained: number | null; reach: number | null; views: number | null; engagements: number | null; clicks: number | null; source?: string; note: string | null; enteredBy: Person | null }
  const r = await get<{ rows: Stat[] }>(ctx, `/api/social/accounts/${encodeURIComponent(id)}/stats`)
  if (r.error !== undefined) return { error: r.error }
  return {
    rows: r.body.rows.map((x) => ({ day: x.date, followers: x.followers, gained: x.gained, reach: x.reach, views: x.views, engagements: x.engagements, clicks: x.clicks, note: x.note ?? '', typedBy: x.source === 'AUTO' ? 'Metriq (read from the network)' : who(x.enteredBy) })),
    head: [`The counts of ${name} (typed by a person, or read by Metriq when the account is connected), newest first${r.body.rows.length ? '' : ': none yet'}. "Gained" is against the count before it, however many days earlier that was.`],
  }
}

// ---------- Numbers by network, post by post, and what is connected (/api/social/analytics) ----------

interface Sum { posts: number; reach: number | null; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; clicks: number | null; interactions: number | null; rate: number | null; rateOf: string | null }
interface Analytics {
  period: { from: string; to: string; days: number }; before: { from: string; to: string }
  followers: Total; followersBefore: number | null; posts: Sum; postsBefore: Sum
  networks: { platform: string; label: string; accounts: number; connected: number; followers: Total; beforeNet: number | null; posts: Sum; postsBefore: Sum }[]
  projects: { name: string; followers: Total; beforeNet: number | null; posts: Sum }[]
  accounts: { platform: string; handle: string | null; project: { name: string }; connected: boolean; connectable: boolean; syncedAt: string | null; syncError: string | null; growth: { latest: { date: string; followers: number } | null; net: number | null }; daysSince: number | null; posts: Sum }[]
  list: { platform: string; handle: string | null; project: { name: string }; url: string | null; title: string | null; text: string | null; kind: string; postedAt: string; reach: number | null; views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; clicks: number | null; interactions: number | null; rate: number | null; source: string }[]
  bestTimes: { weekday: number; hour: number; posts: number; interactions: number }[]
  readAt: string | null
}
const WEEKDAY = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const KIND: Record<string, string> = { POST: 'Post', PHOTO: 'Picture', IMAGE: 'Picture', CAROUSEL: 'Carousel', VIDEO: 'Video', REEL: 'Reel', SHORT: 'Short', STORY: 'Story', LINK: 'Link', DOCUMENT: 'Document', TEXT: 'Text' }
const count = (n: number | null | undefined) => (n == null ? 'not known' : n.toLocaleString('en-US'))
const sumLine = (x: Sum) => x.posts === 0
  ? 'no post went out'
  : `${x.posts} post${x.posts === 1 ? '' : 's'}, reach ${count(x.reach)}, views ${count(x.views)}, interactions (likes + comments + shares + saves) ${count(x.interactions)}${x.rate != null ? `, engagement rate ${share(x.rate)} (interactions ÷ ${x.rateOf === 'views' ? 'views' : 'reach'}, totals divided)` : ''}, clicks ${count(x.clicks)}`

/** The analytics of a period, for one project or for everything the person sees. */
async function analyticsOf(ctx: Ctx, a: Args): Promise<{ o: Analytics; p: { project: Project | null; words: string[]; names: string } } | { error: string }> {
  const p = await scopeOf(ctx, a)
  if ('error' in p) return { error: p.error }
  const r = await get<Analytics>(ctx, '/api/social/analytics', { ...days(a, ctx), ...(p.project ? { project: p.project.slug } : {}) })
  if (r.error !== undefined) return { error: r.error }
  return { o: r.body, p }
}
const scopeLine = (o: Analytics, p: { project: Project | null }) => `From ${o.period.from} to ${o.period.to} (${o.period.days} days)${p.project ? `, project ${p.project.name}` : ', every social project the person can open'}.`

export const SOCIAL_NUMBERS: Entry[] = [
  {
    key: 'social.networks', label: 'Social numbers by network', area: 'Marketing', app: '/app/social/growth',
    about: 'How the social accounts did in a period, NETWORK BY NETWORK and all together (the last 30 days unless dates are given; item = one project): per network its accounts and how many are connected, followers now, followers gained and growth in percent, the posts that went out, their reach, views, likes, comments, shares, saves, clicks, interactions and engagement rate; the totals over every network, the same for the days before, per project, and the hours of the week the posts did best.',
    says: ['by network', 'by platform', 'platform wise', 'each platform', 'each network', 'all socials', 'overall social', 'social overview', 'social analytics', 'social numbers', 'social performance', 'engagement rate', 'total reach', 'reach this month', 'how is instagram doing', 'how is linkedin doing', 'how is facebook doing', 'how is youtube doing', 'best time to post', 'platform wise data', 'har platform', 'sab socials', 'kis platform'],
    who: inSocial, pin: inSocial, takes: ['from_to', 'item'],
    blocks: ['social-growth'], apis: ['/api/social/analytics', '/api/social/projects'], models: ['SocialNetPost'],
    suggest: 'How did each of our social networks do this month?',
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const got = await analyticsOf(ctx, a)
      if ('error' in got) return { error: got.error }
      const { o, p } = got
      const all: Row[] = o.networks.map((n) => ({
        network: n.label, accounts: n.accounts, connected: n.connected, followers: n.followers.followers, gained: n.followers.net, growth: share(n.followers.rate), gainedBefore: n.beforeNet,
        posts: n.posts.posts, reach: n.posts.reach, views: n.posts.views, likes: n.posts.likes, replies: n.posts.comments, shares: n.posts.shares, saves: n.posts.saves, clicks: n.posts.clicks,
        interactions: n.posts.interactions, engagementRate: share(n.posts.rate), postsBefore: n.postsBefore.posts, reachBefore: n.postsBefore.reach,
      }))
      const some = fitting(all, p.words, ['network'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'network', p.names)
      return {
        rows: p.words.length && some.length ? some : all,
        dated: true,
        head: [
          `${scopeLine(o, p)} Followers come from the counts; a post's numbers are read by Metriq from the network for a connected account, and are the ones a person typed on the post for the others. A number nobody has is "not known", it is not zero.`,
          o.accounts.length ? `All networks together: ${totalLine(o.followers)}; ${sumLine(o.posts)}.` : `${ctx.me.name} sees no social account${p.project ? ' in this project' : ''}.`,
          p.words.length && some.length ? `The table below holds only what fits "${p.words.join(' ')}" (${some.map((r) => r.network).join(', ')}); the line above is every network.` : '',
          o.accounts.length ? `The ${o.period.days} days before (${o.before.from} to ${o.before.to}): followers gained ${signed(o.followersBefore)}; ${sumLine(o.postsBefore)}.` : '',
          o.projects.length > 1 ? `Per project: ${o.projects.map((x) => `${x.name}: ${totalLine(x.followers)}; ${sumLine(x.posts)}`).join(' | ')}.` : '',
          o.bestTimes.length ? `The hours the posts of the last 90 days did best (average interactions of the posts that went out in that hour, hours with two posts or more): ${o.bestTimes.map((b) => `${WEEKDAY[b.weekday]} ${String(b.hour).padStart(2, '0')}:00 (${b.interactions} over ${b.posts} posts)`).join(', ')}.` : '',
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['network', 'networks'],
      columns: [
        { key: 'network', label: 'network' }, { key: 'accounts', label: 'accounts', kind: 'number' }, { key: 'connected', label: 'connected accounts', kind: 'number' }, { key: 'followers', label: 'followers now', kind: 'number' },
        { key: 'gained', label: 'followers gained', kind: 'number' }, { key: 'growth', label: 'growth' }, { key: 'gainedBefore', label: 'gained in the days before', kind: 'number' }, { key: 'posts', label: 'posts', kind: 'number' },
        { key: 'reach', label: 'reach', kind: 'number' }, { key: 'views', label: 'views', kind: 'number' }, { key: 'likes', label: 'likes', kind: 'number' }, { key: 'replies', label: 'comments', kind: 'number' },
        { key: 'shares', label: 'shares', kind: 'number' }, { key: 'saves', label: 'saves', kind: 'number' }, { key: 'clicks', label: 'clicks', kind: 'number' }, { key: 'interactions', label: 'interactions', kind: 'number' },
        { key: 'engagementRate', label: 'engagement rate' }, { key: 'postsBefore', label: 'posts in the days before', kind: 'number' }, { key: 'reachBefore', label: 'reach in the days before', kind: 'number' },
      ],
      sums: ['accounts', 'connected', 'followers', 'gained', 'posts', 'reach', 'views', 'likes', 'replies', 'shares', 'saves', 'clicks', 'interactions'], unknownNotZero: true,
    },
    tip: 'One row per network; "All networks together" in the lines above the table is the overall total. Account by account is social.growth; post by post is social.results. The engagement rate of several posts divides their totals: do not average the rates yourself.',
  },
  {
    key: 'social.results', label: 'Social post results', area: 'Marketing', app: '/app/social/growth',
    about: 'Every post that went out on the social accounts in a period (the last 30 days unless dates are given; item = a project, a network or an account), newest first, with its numbers: when it was posted, the network and account, the kind (post, reel, story, video, short...), its words, reach, views, likes, comments, shares, saves, clicks, interactions, engagement rate, where the numbers come from (read by Metriq or typed) and its link. For a connected account this is everything the network shows, also posts that were not made in Metriq.',
    says: ['post results', 'results of the posts', 'how did the posts do', 'post performance', 'best post', 'top post', 'top posts', 'most liked', 'most reach', 'most views', 'most comments', 'which post did best', 'worst post', 'posts published', 'what did we post', 'reel views', 'video views', 'konsi post', 'sab se zyada reach', 'post ka result'],
    who: inSocial, takes: ['from_to', 'item'],
    blocks: ['social-growth'], apis: ['/api/social/analytics', '/api/social/projects'], models: ['SocialNetPost'],
    suggest: 'Which of our posts did best this month?',
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const got = await analyticsOf(ctx, a)
      if ('error' in got) return { error: got.error }
      const { o, p } = got
      const all: Row[] = o.list.map((x) => ({
        posted: x.postedAt, project: x.project.name, network: net(x.platform), account: account(x), kind: KIND[x.kind] ?? x.kind, post: cut(x.title || x.text, 160) || '(no words)',
        reach: x.reach, views: x.views, likes: x.likes, replies: x.comments, shares: x.shares, saves: x.saves, clicks: x.clicks, interactions: x.interactions, engagementRate: share(x.rate),
        numbersFrom: x.source === 'NETWORK' ? 'read by Metriq' : 'typed', link: x.url ?? '',
      }))
      const some = fitting(all, p.words, ['network', 'account', 'kind', 'post'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'post, network or account', p.names)
      const rows = p.words.length && some.length ? some : all
      return {
        rows,
        dated: true,
        head: [
          `${scopeLine(o, p)} The posts that went out, newest first${o.list.length >= 500 ? ' (the newest 500)' : ''}. A number the network does not give, or nobody typed, is empty: it is not zero.`,
          `All of them together: ${sumLine(o.posts)}.`,
          `The ${o.period.days} days before: ${sumLine(o.postsBefore)}.`,
        ],
        notes: p.words.length && !some.length ? [`No post of ${p.project!.name} fits "${p.words.join(' ')}", so all of them are given.`] : [],
      }
    },
    table: {
      unit: ['post', 'posts'],
      columns: [
        { key: 'posted', label: 'posted', kind: 'time' }, { key: 'project', label: 'project' }, { key: 'network', label: 'network' }, { key: 'account', label: 'account' }, { key: 'kind', label: 'kind' }, { key: 'post', label: 'post', kind: 'long' },
        { key: 'reach', label: 'reach', kind: 'number' }, { key: 'views', label: 'views', kind: 'number' }, { key: 'likes', label: 'likes', kind: 'number' }, { key: 'replies', label: 'comments', kind: 'number' },
        { key: 'shares', label: 'shares', kind: 'number' }, { key: 'saves', label: 'saves', kind: 'number' }, { key: 'clicks', label: 'clicks', kind: 'number' }, { key: 'interactions', label: 'interactions', kind: 'number' },
        { key: 'engagementRate', label: 'engagement rate' }, { key: 'numbersFrom', label: 'numbers from' }, { key: 'link', label: 'link' },
      ],
      groups: ['project', 'network', 'kind'], date: 'posted', sums: ['reach', 'views', 'likes', 'replies', 'shares', 'saves', 'clicks', 'interactions'], unknownNotZero: true,
    },
    tip: 'The posts still on their way (draft, in design, in review, scheduled) are social.posts. One post made in Metriq, with its history, is social.post.',
  },
  {
    key: 'social.connections', label: 'Connected social accounts', area: 'Marketing', app: '/app/social',
    about: 'Which social accounts are connected to their network, so that Metriq reads their followers and post numbers by itself and can post to them: per account its project, network, whether it is connected, when it was last read, what went wrong at the last read, and its followers; which networks Metriq can connect to on this server, and the sign-ins the person may use (never a key or a password).',
    says: ['connected accounts', 'is it connected', 'instagram connected', 'facebook connected', 'linkedin connected', 'youtube connected', 'account connected', 'accounts connected', 'socials connected', 'connect instagram', 'connect facebook', 'connect linkedin', 'connect youtube', 'which accounts are connected', 'not connected', 'last synced', 'last read', 'sync error', 'why are the numbers not updating', 'reconnect', 'auto posting', 'can metriq post', 'connect nahi', 'account connect'],
    who: inSocial, takes: ['item'],
    blocks: ['social-projects', 'social-accounts'], apis: ['/api/social/analytics', '/api/social/connect/setup', '/api/social/projects'], models: ['SocialConnection', 'SocialNetApp'],
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const got = await analyticsOf(ctx, {})
      if ('error' in got) return { error: got.error }
      type Setup = { on: boolean; publish: boolean; networks: { key: string; label: string; platforms: string[]; ready: boolean }[]; connections: { network: string; label: string; name: string; status: string; error: string | null; by: Person | null; accounts: number; expiresAt: string | null }[] }
      const s = await get<Setup>(ctx, '/api/social/connect/setup')
      if (s.error !== undefined) return { error: s.error }
      const p = await scopeOf(ctx, a)
      if ('error' in p) return { error: p.error }
      const at = (iso: string | null) => (iso ? DateTime.fromISO(iso, { zone: ctx.zone }).toFormat('d LLL yyyy, HH:mm') : '')
      const all: Row[] = got.o.accounts.map((x) => ({
        account: account(x), project: x.project.name, network: net(x.platform),
        connected: x.connected ? 'Yes' : 'No', readBy: x.connected ? 'Metriq' : 'typed by the team', lastRead: x.syncedAt, problem: x.syncError ?? '',
        canConnect: x.connected ? '' : x.connectable ? 'Yes' : s.body.networks.some((n) => n.platforms.includes(x.platform)) ? 'Not yet: the app keys of this network are not entered' : 'No: Metriq does not connect to this network, its numbers are typed',
        followers: x.growth.latest?.followers ?? null,
      }))
      const inProject = p.project ? all.filter((r) => r.project === p.project!.name) : all
      const some = fitting(inProject, p.words, ['account', 'network'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'social account', p.names)
      const rows = p.words.length && some.length ? some : inProject
      const ready = s.body.networks.filter((n) => n.ready).map((n) => n.label)
      const waiting = s.body.networks.filter((n) => !n.ready).map((n) => n.label)
      return {
        rows,
        head: [
          !s.body.on ? 'Connecting accounts is switched off for this company: every count is typed.' : `Metriq can connect to: ${ready.join(', ') || 'no network yet'}${waiting.length ? `. Not set up yet: ${waiting.join(', ')} (whoever runs a social project enters the network's app keys in the project's Settings, Accounts, "Set up")` : ''}. X, TikTok, Reddit and Google Business are not connected: their numbers are typed and their posts are put out by a person.`,
          s.body.on ? `Posting from Metriq is ${s.body.publish ? 'on: a scheduled post goes out by itself to the connected accounts set to "Metriq posts it"' : 'switched off for this company: a person posts and marks the post published'}.` : '',
          `${rows.filter((r) => r.connected === 'Yes').length} of ${rows.length} account${rows.length === 1 ? '' : 's'} ${p.project ? `of ${p.project.name} ` : ''}connected. A connected account is read about every 6 hours${got.o.readAt ? `; the last read of any of them was ${at(got.o.readAt)}` : ''}.`,
          s.body.connections.length ? `Sign-ins ${ctx.me.name} may use: ${s.body.connections.map((c) => `${c.label} "${c.name}" (${c.status === 'OK' ? 'working' : `needs a new sign-in: ${c.error ?? ''}`}, ${c.accounts} account${c.accounts === 1 ? '' : 's'}${c.by ? `, signed in by ${who(c.by)}` : ''})`).join('; ')}.` : '',
          'An account is connected in its project: Settings, Accounts, Connect (whoever runs the project).',
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['account', 'accounts'],
      columns: [
        { key: 'account', label: 'account' }, { key: 'project', label: 'project' }, { key: 'network', label: 'network' }, { key: 'connected', label: 'connected' }, { key: 'readBy', label: 'numbers read by' },
        { key: 'lastRead', label: 'last read', kind: 'time' }, { key: 'problem', label: 'problem at the last read', kind: 'long' }, { key: 'canConnect', label: 'can be connected' }, { key: 'followers', label: 'followers now', kind: 'number' },
      ],
      status: 'connected', groups: ['project', 'network'],
      flags: {
        broken: { label: 'with a problem', says: ['problem', 'error', 'broken', 'failed', 'not updating', 'reconnect', 'masla'], test: (r) => !!r.problem },
        unconnected: { label: 'not connected', says: ['not connected', 'unconnected', 'typed', 'manual', 'connect nahi'], test: (r) => r.connected === 'No' },
      },
    },
  },
]

// ------------------------------------------------------------------ the rest of the workspace
// Comments from people (Engagement), the Media Library, templates with hashtag groups and variables, and the
// posting times with the queue. The last three are kept per project: with no project named they are read for
// every project the person is in (the first 12).

/** The projects a per-project read goes through: the one named, or every project the person is in. */
async function eachProject(ctx: Ctx, a: Args): Promise<{ list: Project[]; project: Project | null; words: string[]; names: string } | { error: string }> {
  const p = await scopeOf(ctx, a)
  if ('error' in p) return p
  if (p.project) return { list: [p.project], ...p }
  const r = await get<Home>(ctx, '/api/social/projects')
  if (r.error !== undefined) return { error: r.error }
  return { list: r.body.projects.slice(0, 12), project: null, words: p.words, names: r.body.projects.map((x) => x.name).join('; ') || 'none' }
}
const noProjects = (ctx: Ctx) => `${ctx.me.name} is in no social project.`
const bytes = (n: number) => (n >= 1048576 ? `${Math.round(n / 104857.6) / 10} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

export const SOCIAL_SUITE: Entry[] = [
  {
    key: 'social.engagement', label: 'Comments from people on social posts', area: 'Marketing', app: '/app/social/engagement',
    about: 'What people wrote under the posts of the connected Facebook Pages and Instagram accounts in the last 30 days (the Engagement inbox; item = one project, or words of an account, a person or the comment): who wrote it, on which account, under which post, when, whether it still waits for an answer or is done, and what the team answered. Metriq reads the comments of Facebook Pages and Instagram accounts only; these are NOT the comments the team writes to each other on a post (social.post has those).',
    says: ['engagement', 'comments from people', 'comments on our posts', 'comments under our posts', 'comments waiting for an answer', 'unanswered comments', 'who commented', 'instagram comments', 'facebook comments', 'comments to answer', 'reply to comments', 'comments inbox', 'audience comments', 'logon ke comments', 'comments ka jawab', 'kis ne comment kiya'],
    who: inSocial, takes: ['item'],
    blocks: ['social-engagement'], apis: ['/api/social/engagement', '/api/social/projects'], models: ['SocialNetComment'],
    suggest: 'Which comments on our posts still wait for an answer?',
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const p = await scopeOf(ctx, a)
      if ('error' in p) return { error: p.error }
      type Line = {
        project: { name: string }; account: { platform: string; handle: string | null; name: string | null }; post: { url: string | null; text: string | null }
        parent: { authorName: string | null; text: string } | null; author: string | null; text: string; postedAt: string; likes: number | null
        state: 'OPEN' | 'DONE'; doneBy: string | null; reply: { text: string; at: string | null; by: string | null } | null
      }
      type Inbox = { comments: Line[]; counts: { open: number; done: number }; more: boolean; accounts: { platform: string; handle: string | null; project: { name: string }; connected: boolean; reads: boolean; readAt: string | null }[]; canRead: boolean }
      const r = await get<Inbox>(ctx, '/api/social/engagement', { state: 'all', ...(p.project ? { project: p.project.slug } : {}) })
      if (r.error !== undefined) return { error: r.error }
      const o = r.body
      const all: Row[] = o.comments.map((c) => ({
        from: c.author ?? 'someone', account: c.account.name || account(c.account), project: c.project.name, comment: cut(c.text, 600), underPost: cut(c.post.text, 120), postLink: c.post.url ?? '',
        answers: c.parent ? `${c.parent.authorName ?? 'someone'}: ${cut(c.parent.text, 160)}` : '', when: c.postedAt, likes: c.likes,
        state: c.state === 'DONE' ? 'Done' : 'Waiting', ourAnswer: c.reply ? cut(c.reply.text, 400) : '', answeredBy: c.reply?.by ?? '', markedDoneBy: c.doneBy ?? '',
      }))
      const some = fitting(all, p.words, ['from', 'account', 'comment', 'underPost'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'comment, account or person in one', p.names)
      const read = o.accounts.filter((x) => x.reads && x.connected)
      const others = [...new Set(o.accounts.filter((x) => !x.reads).map((x) => net(x.platform)))]
      const last = read.map((x) => x.readAt).filter((x): x is string => !!x).sort().pop()
      return {
        rows: p.words.length && some.length ? some : all,
        head: [
          !o.canRead ? 'Connecting accounts is switched off for this company, so no comments are read.'
            : !read.length ? `No Facebook Page or Instagram account ${p.project ? `of ${p.project.name} ` : ''}is connected, so there are no comments to read. They are connected on the Social Accounts screen.`
            : `${o.counts.open} comment${o.counts.open === 1 ? '' : 's'} wait${o.counts.open === 1 ? 's' : ''} for an answer and ${o.counts.done} ${o.counts.done === 1 ? 'is' : 'are'} done${p.project ? ` in ${p.project.name}` : ''} (comments of the last 30 days on ${read.length} connected account${read.length === 1 ? '' : 's'}: ${read.map((x) => account(x)).join(', ')}).`,
          last ? `Last read from the networks: ${DateTime.fromISO(last, { zone: ctx.zone }).toFormat('d LLL yyyy, HH:mm')}.` : '',
          others.length ? `Metriq cannot read the comments of ${others.join(', ')}.` : '',
          o.more ? 'Only the newest comments are listed here; the Engagement screen has a search for older ones.' : '',
          'A comment is answered on the Engagement screen: the answer is posted on the network as the account.',
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['comment', 'comments'],
      columns: [
        { key: 'from', label: 'from' }, { key: 'account', label: 'on the account' }, { key: 'project', label: 'project' }, { key: 'comment', label: 'comment', kind: 'long' }, { key: 'underPost', label: 'under the post', kind: 'long' },
        { key: 'postLink', label: 'link to the post', hidden: true }, { key: 'answers', label: 'in answer to', kind: 'long' }, { key: 'when', label: 'written', kind: 'time' }, { key: 'likes', label: 'likes', kind: 'number' },
        { key: 'state', label: 'state' }, { key: 'ourAnswer', label: 'our answer', kind: 'long' }, { key: 'answeredBy', label: 'answered by' }, { key: 'markedDoneBy', label: 'marked done by' },
      ],
      people: ['answeredBy', 'markedDoneBy'], status: 'state', groups: ['project', 'account', 'state'], date: 'when', unknownNotZero: true,
      flags: {
        waiting: { label: 'waiting for an answer', says: ['waiting', 'unanswered', 'not answered', 'open', 'pending', 'to answer', 'jawab nahi'], test: (r) => r.state === 'Waiting' },
        answered: { label: 'answered by the team', says: ['answered', 'replied', 'we answered', 'jawab diya'], test: (r) => !!r.ourAnswer },
      },
    },
  },
  {
    key: 'social.media', label: 'Social media library', area: 'Marketing', app: '/app/social/media',
    about: 'The Media Library of the social projects: the pictures, videos and documents a project keeps to use again in its posts (item = one project, or words of a file name): the file, its project, what it is, its size and measurements, whether it was uploaded or is a free stock photo (with the photographer), who added it and when. The files a single post carries are in social.post.',
    says: ['media library', 'social media library', 'library of the project', 'pictures in the library', 'videos in the library', 'stock photos', 'files of the social project', 'which images do we have', 'who uploaded', 'library files', 'media files', 'library mein kya hai'],
    who: inSocial, takes: ['item'],
    blocks: ['social-media'], apis: ['/api/social/projects/:slug/media', '/api/social/projects'], models: ['SocialMedia'],
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const p = await eachProject(ctx, a)
      if ('error' in p) return { error: p.error }
      type Item = { name: string; kind: 'image' | 'video' | 'document'; size: number; width: number | null; height: number | null; durationMs: number | null; source: 'UPLOAD' | 'STOCK'; credit: string | null; uploadedBy: Person; createdAt: string; templates: number }
      const all: Row[] = []
      let stock = false
      for (const pr of p.list) {
        const r = await get<{ media: Item[]; stock: boolean }>(ctx, `/api/social/projects/${encodeURIComponent(pr.slug)}/media`)
        if (r.error !== undefined) return { error: r.error }
        stock = stock || r.body.stock
        for (const m of r.body.media) all.push({
          file: m.name, project: pr.name, kind: m.kind === 'image' ? 'Picture' : m.kind === 'video' ? 'Video' : 'Document', size: bytes(m.size), megabytes: Math.round(m.size / 10485.76) / 100,
          measures: m.width && m.height ? `${m.width} x ${m.height}` : '', seconds: m.durationMs != null ? Math.round(m.durationMs / 1000) : null,
          from: m.source === 'STOCK' ? `stock photo${m.credit ? ` by ${m.credit}` : ''}` : 'uploaded', addedBy: who(m.uploadedBy), added: m.createdAt, inTemplates: m.templates,
        })
      }
      const some = fitting(all, p.words, ['file', 'kind', 'from'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'file in the library of one', p.names)
      const rows = p.words.length && some.length ? some : all
      return {
        rows,
        head: [
          !p.list.length ? noProjects(ctx) : `${rows.length} file${rows.length === 1 ? '' : 's'} in the Media Library of ${p.project ? p.project.name : `${p.list.length} social project${p.list.length === 1 ? '' : 's'}`}${rows.length ? `, ${bytes(rows.reduce((n, r) => n + Number(r.megabytes) * 1048576, 0))} together` : ''}.`,
          p.list.length ? `Free stock photos (Pexels) are ${stock ? 'set up: they are searched on the Media Library screen and the ones picked are kept in the library' : 'not set up on this server'}.` : '',
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['file', 'files'],
      columns: [
        { key: 'file', label: 'file' }, { key: 'project', label: 'project' }, { key: 'kind', label: 'kind' }, { key: 'size', label: 'size' }, { key: 'megabytes', label: 'size in MB', kind: 'number', hidden: true },
        { key: 'measures', label: 'width x height' }, { key: 'seconds', label: 'length in seconds', kind: 'number' }, { key: 'from', label: 'where from' }, { key: 'addedBy', label: 'added by' },
        { key: 'added', label: 'added', kind: 'time' }, { key: 'inTemplates', label: 'templates that carry it', kind: 'number' },
      ],
      people: ['addedBy'], status: 'kind', groups: ['project', 'kind', 'addedBy'], date: 'added', sums: ['megabytes'], unknownNotZero: true,
    },
  },
  {
    key: 'social.templates', label: 'Social templates, hashtag groups and variables', area: 'Marketing', app: '/app/social/templates',
    about: 'What a social project keeps ready to write posts faster (item = one project, or words of a name): its templates (a whole post to start from: words, hashtags, first comment, link and files), its hashtag groups (a set of hashtags under a name) and its variables (a text under a name, written {{name}} in a caption and filled in when the post goes out). For each: its name, project, what it is, its text, and for a template its format, how many files it carries, who made it and when it was last changed.',
    says: ['social templates', 'post templates', 'templates of the project', 'which templates', 'hashtag groups', 'hashtag group', 'saved hashtags', 'our hashtags', 'variables of the project', 'social variables', 'what does the variable say', 'template ka text', 'kaun se templates'],
    who: inSocial, takes: ['item'],
    blocks: ['social-templates'], apis: ['/api/social/projects/:slug/templates', '/api/social/projects/:slug/snippets', '/api/social/projects'], models: ['SocialTemplate', 'SocialSnippet'],
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const p = await eachProject(ctx, a)
      if ('error' in p) return { error: p.error }
      type Tpl = { name: string; format: string; caption: string | null; hashtags: string | null; firstComment: string | null; link: string | null; media: unknown[]; createdBy: Person; updatedAt: string }
      type Snip = { name: string; body: string; updatedAt: string }
      const all: Row[] = []
      for (const pr of p.list) {
        const t = await get<{ templates: Tpl[] }>(ctx, `/api/social/projects/${encodeURIComponent(pr.slug)}/templates`)
        if (t.error !== undefined) return { error: t.error }
        const s = await get<{ hashtags: Snip[]; variables: Snip[] }>(ctx, `/api/social/projects/${encodeURIComponent(pr.slug)}/snippets`)
        if (s.error !== undefined) return { error: s.error }
        for (const x of t.body.templates) all.push({
          name: x.name, project: pr.name, kind: 'Template', format: FORMAT[x.format] ?? x.format,
          text: [cut(x.caption, 900), x.hashtags ? `Hashtags: ${cut(x.hashtags, 300)}` : '', x.firstComment ? `First comment: ${cut(x.firstComment, 300)}` : '', x.link ? `Link: ${x.link}` : ''].filter(Boolean).join(' | '),
          files: x.media.length, madeBy: who(x.createdBy), changed: x.updatedAt,
        })
        for (const x of s.body.hashtags) all.push({ name: x.name, project: pr.name, kind: 'Hashtag group', format: '', text: cut(x.body, 900), files: null, madeBy: '', changed: x.updatedAt })
        for (const x of s.body.variables) all.push({ name: `{{${x.name}}}`, project: pr.name, kind: 'Variable', format: '', text: cut(x.body, 900), files: null, madeBy: '', changed: x.updatedAt })
      }
      const some = fitting(all, p.words, ['name', 'kind', 'text'])
      if (p.words.length && !some.length && !p.project) return nothing(ctx, a, 'template, hashtag group or variable in one', p.names)
      const rows = p.words.length && some.length ? some : all
      const count = (k: string) => rows.filter((r) => r.kind === k).length
      return {
        rows,
        head: [
          !p.list.length ? noProjects(ctx) : `${p.project ? p.project.name : `${p.list.length} social project${p.list.length === 1 ? '' : 's'}`}: ${count('Template')} template${count('Template') === 1 ? '' : 's'}, ${count('Hashtag group')} hashtag group${count('Hashtag group') === 1 ? '' : 's'} and ${count('Variable')} variable${count('Variable') === 1 ? '' : 's'}.`,
          p.list.length ? 'A new post is started from a template on the Templates screen ("Use this template"); any post can be kept as one with "Save as template".' : '',
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['item', 'items'],
      columns: [
        { key: 'name', label: 'name' }, { key: 'project', label: 'project' }, { key: 'kind', label: 'what it is' }, { key: 'format', label: 'format' }, { key: 'text', label: 'text', kind: 'long' },
        { key: 'files', label: 'files', kind: 'number' }, { key: 'madeBy', label: 'made by' }, { key: 'changed', label: 'last changed', kind: 'time' },
      ],
      people: ['madeBy'], status: 'kind', groups: ['project', 'kind'], date: 'changed', unknownNotZero: true,
    },
  },
  {
    key: 'social.schedule', label: 'Posting times and queue', area: 'Marketing', app: '/app/social/schedule',
    about: 'The posting schedule of the social projects (item = one project): the times of each weekday on which posts go out (on the company\'s clock), and the queue of the next two weeks: each posting time with the post that sits on it or that it is still free, and the posts scheduled at a time of their own. "Add to queue" on an approved post puts it on the next free posting time.',
    says: ['posting schedule', 'posting times', 'when do we post', 'what time do we post', 'queue', 'post queue', 'the queue', 'next free slot', 'next posting time', 'free slots', 'what goes out next', 'what is queued', 'kab post hota hai', 'agla post kab'],
    who: inSocial, takes: ['item'],
    blocks: ['social-schedule'], apis: ['/api/social/projects/:slug/schedule', '/api/social/projects'], models: ['SocialSlot'],
    async load(ctx, a): Promise<Loaded | { error: string }> {
      const p = await eachProject(ctx, a)
      if ('error' in p) return { error: p.error }
      type Sched = { timezoneLabel: string; timezone: string; slots: { weekday: number; minute: number }[]; queue: { at: string; slot: boolean; post: { title: string } | null }[]; next: string | null }
      const at = (iso: string) => DateTime.fromISO(iso, { zone: ctx.zone }).toFormat('ccc d LLL, HH:mm')
      const all: Row[] = []
      const head: string[] = []
      for (const pr of p.list) {
        const r = await get<Sched>(ctx, `/api/social/projects/${encodeURIComponent(pr.slug)}/schedule`)
        if (r.error !== undefined) return { error: r.error }
        const o = r.body
        for (const q of o.queue) all.push({ project: pr.name, when: q.at, post: q.post ? cut(q.post.title, 120) : '', state: q.post ? 'Taken' : 'Free', kind: q.slot ? 'Posting time' : 'Own time' })
        const perDay = WEEKDAYS.map((d, i) => { const t = o.slots.filter((x) => x.weekday === i + 1).map((x) => x.minute).sort((x, y) => x - y); return t.length ? `${d} ${t.map(clock).join(', ')}` : '' }).filter(Boolean)
        head.push(o.slots.length
          ? `${pr.name} posts at (${o.timezoneLabel || o.timezone}): ${perDay.join('; ')}. ${o.next ? `Its next free posting time is ${at(o.next)}.` : 'Every posting time of the next two months is taken.'}`
          : `${pr.name} has no posting times yet: whoever runs it sets them on the Posting Schedule screen.`)
      }
      const some = fitting(all, p.words, ['post', 'state'])
      const rows = p.words.length && some.length ? some : all
      return {
        rows,
        head: [
          !p.list.length ? noProjects(ctx) : '', ...head,
          p.list.length ? `The queue of the next two weeks: ${rows.filter((r) => r.state === 'Taken').length} post${rows.filter((r) => r.state === 'Taken').length === 1 ? '' : 's'} going out, ${rows.filter((r) => r.state === 'Free').length} posting time${rows.filter((r) => r.state === 'Free').length === 1 ? '' : 's'} still free.` : '',
        ].filter(Boolean),
      }
    },
    table: {
      unit: ['time', 'times'],
      columns: [{ key: 'project', label: 'project' }, { key: 'when', label: 'when', kind: 'time' }, { key: 'post', label: 'post' }, { key: 'state', label: 'free or taken' }, { key: 'kind', label: 'kind of time' }],
      status: 'state', groups: ['project', 'state'], date: 'when',
      flags: {
        free: { label: 'still free', says: ['free', 'empty', 'open', 'available', 'khali'], test: (r) => r.state === 'Free' },
        taken: { label: 'with a post on it', says: ['taken', 'queued', 'scheduled', 'going out'], test: (r) => r.state === 'Taken' },
      },
    },
  },
]

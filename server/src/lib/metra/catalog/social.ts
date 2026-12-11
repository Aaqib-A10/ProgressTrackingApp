import { DateTime } from 'luxon'
import type { Asker } from '../access'
import type { Args, Ctx, Entry, Loaded, Row, Table } from './types'
import { get, ymd } from './load'
import { norm } from './table'
import { STAGE_LABEL } from '../../social/flow'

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
          `Followers are compared from ${o.period.from} to ${o.period.to} (${o.period.days} days); posts per stage and "waiting" are as of now. The counts are typed by the team, they are not read from the networks.`,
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
    blocks: ['social-projects'], apis: ['/api/social/projects', '/api/social/projects/:slug'], models: ['SocialMember', 'SocialPillar'],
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
    blocks: ['social-calendar'], apis: ['/api/social/posts', '/api/social/projects'], models: ['SocialPost'],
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
    blocks: ['social-calendar'], apis: ['/api/social/posts', '/api/social/posts/:id'], models: ['SocialPostTarget', 'SocialAsset', 'SocialPostComment'],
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
      type Full = Card & { caption: string | null; hashtags: string | null; firstComment: string | null; link: string | null; brief: string | null; briefSize: string | null; briefLink: string | null; targets: Target[]; assets: { round: number; name: string; file: boolean }[]; thread: { author: Person; body: string; createdAt: string }[]; history: { type: string; actor: Person; subject: Person | null; note: string | null; at: string }[] }
      const r = await get<{ post: Full }>(ctx, `/api/social/posts/${encodeURIComponent(hits[0].id)}`)
      if (r.error !== undefined) return { error: r.error }
      const o = r.body.post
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
          o.thread.length ? `Comments (${o.thread.length}): ${o.thread.slice(-15).map((c) => `${who(c.author)} on ${at(c.createdAt)}: ${cut(c.body, 240)}`).join(' | ')}` : '',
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
          `From ${o.period.from} to ${o.period.to} (${o.period.days} days)${p.project ? `, project ${p.project.name}` : ''}. Followers gained = the count at the end of the period minus the last count before it started. The counts are typed by the team, they are not read from the networks; an account with fewer than two counts cannot be compared.`,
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
  type Stat = { date: string; followers: number; gained: number | null; reach: number | null; views: number | null; engagements: number | null; clicks: number | null; note: string | null; enteredBy: Person | null }
  const r = await get<{ rows: Stat[] }>(ctx, `/api/social/accounts/${encodeURIComponent(id)}/stats`)
  if (r.error !== undefined) return { error: r.error }
  return {
    rows: r.body.rows.map((x) => ({ day: x.date, followers: x.followers, gained: x.gained, reach: x.reach, views: x.views, engagements: x.engagements, clicks: x.clicks, note: x.note ?? '', typedBy: who(x.enteredBy) })),
    head: [`The counts typed for ${name}, newest first${r.body.rows.length ? '' : ': none yet'}. "Gained" is against the count before it, however many days earlier that was.`],
  }
}

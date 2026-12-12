import { linkOut, unlinkAccount } from '../lib/social/connect'
import { readyNets } from '../lib/social/apps'
import { AUTO_KINDS, kindsFor } from '../lib/social/rules'
import { isOn } from '../lib/flags'
import type { Response } from 'express'
import { z } from 'zod'
import { DateTime } from 'luxon'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { parse } from '../lib/pm/http'
import { recordActivity } from '../lib/audit'
import { dateStringFromDb, dbDateFromString } from '../lib/time'
import { loadSocial, loadSocialById, needManage, needWork, socialMe, type SocialCtx } from '../lib/social/access'
import { JOBS, PILLAR_COLORS, ROLES, STAGES, type Stage } from '../lib/social/flow'
import { gainsOf } from '../lib/social/growth'
import { NETWORKS, PERSON, isSocialAccount, periodOf, todayStr } from '../lib/social/out'
import { growthReport, overview, workReport } from '../lib/social/read'

/**
 * /api/social: the projects of the Social workspace, their team, accounts and pillars, the counts
 * typed in for each account, and the two reports (growth, work). Posts are in socialPostsController.
 * Plan: docs/PLAN-2026-12-social.md.
 */

const PLATFORMS = ['FACEBOOK', 'INSTAGRAM', 'LINKEDIN', 'X', 'REDDIT', 'YOUTUBE', 'TIKTOK', 'GOOGLE_BUSINESS', 'OTHER'] as const
const text = (max: number) => z.string().trim().max(max)
const optional = (max: number) => text(max).nullish().transform((v) => (v ? v : null))
const colour = z.string().trim().regex(/^[a-z][a-z-]{1,19}$/, 'Pick one of the colours').nullish()
const webAddress = z.string().trim().max(500).nullish().transform((v) => (v ? v : null))
  .refine((v) => !v || /^https?:\/\/\S+$/i.test(v), 'A link starts with http:// or https://')

const slugify = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'project'

async function freeSlug(departmentId: string, name: string, exceptId?: string): Promise<string> {
  const base = slugify(name)
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`
    const clash = await prisma.brand.findFirst({ where: { departmentId, slug, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } })
    if (!clash) return slug
  }
}

// ---------- Projects ----------

/** GET /api/social/projects?from=&to=[&archived=1]: the cards of the projects page, and what waits for the person. */
export async function listProjects(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const period = periodOf(req.query)
  const data = await overview(me, period, req.query.archived === '1')
  res.json({ ...data, period: { from: period.from, to: period.to, days: period.days }, me: { id: me.id, lead: me.lead, canCreate: me.canCreate && !!me.marketingDeptId } })
}

const createSchema = z.object({
  name: text(80).min(2, 'Give the project a name'),
  about: optional(500),
  color: colour,
  website: webAddress,
  accounts: z.array(z.object({ platform: z.enum(PLATFORMS), handle: optional(120), url: webAddress })).max(20).optional(),
})

/** POST /api/social/projects */
export async function createProject(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  if (!me.canCreate) throw new HttpError(403, 'Only the social team and Marketing leads start a social project')
  if (!me.marketingDeptId) throw new HttpError(409, 'This company has no Marketing department yet')
  const d = parse(createSchema, req.body)
  const taken = await prisma.brand.findFirst({ where: { departmentId: me.marketingDeptId, name: { equals: d.name, mode: 'insensitive' } }, select: { id: true, isActive: true, socialOn: true, ownerId: true } })
  if (taken?.socialOn) throw new HttpError(409, taken.isActive ? 'A project with this name is already there' : 'An archived project has this name: bring it back instead')
  const profiles = d.accounts?.length ? { create: d.accounts.map((a) => ({ platform: a.platform, handle: a.handle, url: a.url })) } : undefined
  // A brand Marketing already has by this name (its Ads, SEO and Content rows hang on it) becomes the
  // project: one brand, not two of the same name. Whoever starts the project runs it.
  const brand = taken
    ? await prisma.brand.update({
      where: { id: taken.id },
      data: {
        socialOn: true, isActive: true,
        ...(d.about ? { about: d.about } : {}), ...(d.color ? { color: d.color } : {}), ...(d.website ? { website: d.website } : {}),
        ...(taken.ownerId ? {} : { ownerId: me.id }),
        socialMembers: { upsert: { where: { brandId_userId: { brandId: taken.id, userId: me.id } }, create: { userId: me.id, role: 'MANAGER', job: 'SOCIAL', addedById: me.id }, update: { role: 'MANAGER' } } },
        profiles,
      },
    })
    : await prisma.brand.create({
      data: {
        departmentId: me.marketingDeptId, name: d.name, slug: await freeSlug(me.marketingDeptId, d.name), about: d.about, color: d.color ?? null, website: d.website, ownerId: me.id, socialOn: true,
        socialMembers: { create: { userId: me.id, role: 'MANAGER', job: 'SOCIAL', addedById: me.id } },
        profiles,
      },
    })
  await recordActivity(me.id, 'social.project.create', 'Brand', brand.id, { after: { summary: `Started the social project ${brand.name}` } })
  res.status(201).json({ project: { id: brand.id, slug: brand.slug, name: brand.name } })
}

async function projectOut(ctx: SocialCtx) {
  const b = ctx.brand
  const [members, profiles, pillars, stages, leads] = await Promise.all([
    prisma.socialMember.findMany({ where: { brandId: b.id }, select: { role: true, job: true, createdAt: true, user: { select: { id: true, name: true, isActive: true, department: { select: { name: true } } } } }, orderBy: { createdAt: 'asc' } }),
    prisma.brandProfile.findMany({ where: { brandId: b.id }, select: { id: true, platform: true, handle: true, url: true, status: true, externalId: true, externalName: true, linkedAt: true, syncedAt: true, syncError: true, connectionId: true, connection: { select: { status: true, lastError: true, expiresAt: true, refreshBox: true } } }, orderBy: [{ platform: 'asc' }, { createdAt: 'asc' }] }),
    prisma.socialPillar.findMany({ where: { brandId: b.id }, select: { id: true, name: true, color: true, position: true, _count: { select: { posts: true } } }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }),
    prisma.socialPost.groupBy({ by: ['stage'], where: { brandId: b.id, archivedAt: null }, _count: { _all: true } }),
    // The people who run every project can be asked to approve without being added to it.
    prisma.user.findMany({ where: { isActive: true, OR: [{ role: 'SUPER_ADMIN' }, { role: 'TEAM_LEAD', departmentId: b.departmentId }] }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  const ready = await readyNets(ctx.me.companyId)
  const active = members.filter((m) => m.user.isActive)
  const inTeam = new Set(active.map((m) => m.user.id))
  const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>
  for (const s of stages) if (s.stage in counts) counts[s.stage as Stage] = s._count._all
  return {
    id: b.id, slug: b.slug, name: b.name, about: b.about, color: b.color, website: b.website, archived: !b.isActive,
    me: { id: ctx.me.id, role: ctx.role, job: ctx.job, manages: ctx.manages, works: ctx.works && b.isActive, lead: ctx.me.lead },
    members: active.map((m) => ({ id: m.user.id, name: m.user.name, department: m.user.department?.name ?? null, role: m.role, job: m.job })),
    // Who a post can be sent to for approval: the team, and the people who run everything.
    approvers: [
      ...active.map((m) => ({ id: m.user.id, name: m.user.name, job: m.job, role: m.role })),
      ...leads.filter((l) => !inTeam.has(l.id)).map((l) => ({ id: l.id, name: l.name, job: 'REVIEW', role: 'MANAGER' })),
    ],
    accounts: profiles.filter((p) => isSocialAccount(p.platform)).map((p) => ({ id: p.id, platform: p.platform, handle: p.handle, url: p.url, status: p.status, link: linkOut(p, p.connection ?? undefined, ready) })),
    pillars: pillars.map((p) => ({ id: p.id, name: p.name, color: p.color, posts: p._count.posts })),
    stages: counts,
    // Per network: its limits, the kinds of post an account of it can get, and the kinds Metriq can post itself.
    networks: Object.fromEntries(Object.entries(NETWORKS).map(([k, v]) => [k, { ...v, kinds: kindsFor(k), auto: AUTO_KINDS[k] ?? [] }])),
    // The two switches of the company: accounts can be connected, and Metriq may post.
    connect: await isOn('social-connect', ctx.me.companyId),
    publish: await isOn('social-publish', ctx.me.companyId),
  }
}

/** GET /api/social/projects/:slug */
export async function getProject(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  res.json({ project: await projectOut(ctx) })
}

const updateSchema = z.object({
  name: text(80).min(2, 'Give the project a name').optional(),
  about: optional(500).optional(),
  color: colour.optional(),
  website: webAddress.optional(),
  archived: z.boolean().optional(),
})

/** PATCH /api/social/projects/:slug */
export async function updateProject(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needManage(ctx)
  const d = parse(updateSchema, req.body)
  const b = ctx.brand
  // A renamed project keeps its address: the links in notifications and bookmarks go on working.
  if (d.name && d.name !== b.name) {
    const taken = await prisma.brand.findFirst({ where: { departmentId: b.departmentId, id: { not: b.id }, name: { equals: d.name, mode: 'insensitive' } }, select: { id: true } })
    if (taken) throw new HttpError(409, 'Another project has this name')
  }
  const saved = await prisma.brand.update({
    where: { id: b.id },
    data: {
      ...(d.name ? { name: d.name } : {}),
      ...(d.about !== undefined ? { about: d.about } : {}),
      ...(d.color !== undefined ? { color: d.color ?? null } : {}),
      ...(d.website !== undefined ? { website: d.website } : {}),
      ...(d.archived !== undefined ? { isActive: !d.archived } : {}),
    },
  })
  if (d.archived !== undefined && d.archived !== !b.isActive) {
    await recordActivity(ctx.me.id, d.archived ? 'social.project.archive' : 'social.project.restore', 'Brand', b.id, { after: { summary: `${d.archived ? 'Archived' : 'Brought back'} the social project ${saved.name}` } })
  }
  res.json({ project: await projectOut({ ...ctx, brand: saved }) })
}

// ---------- Team ----------

/** GET /api/social/people: who can be added to a project (for whoever runs one, or may start one). */
export async function listPeople(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const runsOne = me.canCreate || (await prisma.socialMember.count({ where: { userId: me.id, role: 'MANAGER' } })) > 0
  if (!runsOne) throw new HttpError(403, 'Only someone who runs a project adds people')
  const users = await prisma.user.findMany({
    where: { isActive: true, status: 'ACTIVE' },
    select: { id: true, name: true, department: { select: { name: true } }, subDepartment: { select: { name: true } } },
    orderBy: { name: 'asc' },
  })
  res.json({ people: users.map((u) => ({ id: u.id, name: u.name, department: u.department?.name ?? null, team: u.subDepartment?.name ?? null })) })
}

const memberSchema = z.object({ userId: z.string().min(1), role: z.enum(ROLES).default('MEMBER'), job: z.enum(JOBS).default('SOCIAL') })

/** POST /api/social/projects/:slug/members */
export async function addMember(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needManage(ctx)
  const d = parse(memberSchema, req.body)
  const user = await prisma.user.findFirst({ where: { id: d.userId, isActive: true }, select: { id: true, name: true } })
  if (!user) throw new HttpError(404, 'That person is not in this company')
  await prisma.socialMember.upsert({
    where: { brandId_userId: { brandId: ctx.brand.id, userId: user.id } },
    create: { brandId: ctx.brand.id, userId: user.id, role: d.role, job: d.job, addedById: ctx.me.id },
    update: { role: d.role, job: d.job },
  })
  await recordActivity(ctx.me.id, 'social.member.add', 'Brand', ctx.brand.id, { after: { summary: `Added ${user.name} to the social project ${ctx.brand.name}` } })
  res.status(201).json({ project: await projectOut(ctx) })
}

/** PATCH /api/social/projects/:slug/members/:userId */
export async function updateMember(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needManage(ctx)
  const d = parse(z.object({ role: z.enum(ROLES).optional(), job: z.enum(JOBS).optional() }), req.body)
  const key = { brandId_userId: { brandId: ctx.brand.id, userId: req.params.userId } }
  if (!(await prisma.socialMember.findUnique({ where: key, select: { id: true } }))) throw new HttpError(404, 'That person is not in this project')
  await prisma.socialMember.update({ where: key, data: { ...(d.role ? { role: d.role } : {}), ...(d.job ? { job: d.job } : {}) } })
  res.json({ project: await projectOut(ctx) })
}

/** DELETE /api/social/projects/:slug/members/:userId */
export async function removeMember(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needManage(ctx)
  const userId = req.params.userId
  const key = { brandId_userId: { brandId: ctx.brand.id, userId } }
  const row = await prisma.socialMember.findUnique({ where: key, select: { user: { select: { name: true } } } })
  if (!row) throw new HttpError(404, 'That person is not in this project')
  await prisma.$transaction([
    prisma.socialMember.delete({ where: key }),
    // What waited for them goes back to whoever runs the project.
    prisma.socialPost.updateMany({ where: { brandId: ctx.brand.id, reviewerId: userId, stage: 'REVIEW' }, data: { reviewerId: null } }),
  ])
  await recordActivity(ctx.me.id, 'social.member.remove', 'Brand', ctx.brand.id, { after: { summary: `Took ${row.user.name} off the social project ${ctx.brand.name}` } })
  res.json({ project: await projectOut(ctx) })
}

// ---------- Accounts ----------

const accountSchema = z.object({ platform: z.enum(PLATFORMS), handle: optional(120), url: webAddress })

/** POST /api/social/projects/:slug/accounts */
export async function addAccount(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needManage(ctx)
  const d = parse(accountSchema, req.body)
  if (!d.handle && !d.url) throw new HttpError(422, 'Give the account its name or its link')
  await prisma.brandProfile.create({ data: { brandId: ctx.brand.id, platform: d.platform, handle: d.handle, url: d.url, ownerId: ctx.me.id } })
  res.status(201).json({ project: await projectOut(ctx) })
}

/** PATCH /api/social/accounts/:id */
export async function updateAccount(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const profile = await prisma.brandProfile.findUnique({ where: { id: req.params.id }, select: { id: true, brandId: true } })
  if (!profile) throw new HttpError(404, 'Account not found')
  const ctx = await loadSocialById(me, profile.brandId).catch(() => { throw new HttpError(404, 'Account not found') })
  needManage(ctx)
  const d = parse(z.object({ handle: optional(120).optional(), url: webAddress.optional(), status: z.enum(['ACTIVE', 'PAUSED', 'ARCHIVED']).optional() }), req.body)
  await prisma.brandProfile.update({
    where: { id: profile.id },
    data: { ...(d.handle !== undefined ? { handle: d.handle } : {}), ...(d.url !== undefined ? { url: d.url } : {}), ...(d.status ? { status: d.status } : {}) },
  })
  // An archived account is no longer read or posted to: it lets go of its network.
  if (d.status === 'ARCHIVED') await unlinkAccount(profile.id)
  res.json({ project: await projectOut(ctx) })
}

// ---------- Pillars ----------

const pillarSchema = z.object({ name: text(40).min(1, 'Give the pillar a name'), color: z.enum(PILLAR_COLORS).default('blue') })

/** POST /api/social/projects/:slug/pillars */
export async function addPillar(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needWork(ctx)
  const d = parse(pillarSchema, req.body)
  const taken = await prisma.socialPillar.findFirst({ where: { brandId: ctx.brand.id, name: { equals: d.name, mode: 'insensitive' } }, select: { id: true } })
  if (taken) throw new HttpError(409, 'This project already has that pillar')
  const last = await prisma.socialPillar.aggregate({ where: { brandId: ctx.brand.id }, _max: { position: true } })
  await prisma.socialPillar.create({ data: { brandId: ctx.brand.id, name: d.name, color: d.color, position: (last._max.position ?? 0) + 1 } })
  res.status(201).json({ project: await projectOut(ctx) })
}

async function pillarCtx(req: AuthedRequest) {
  const me = await socialMe(req)
  const pillar = await prisma.socialPillar.findUnique({ where: { id: req.params.id } })
  if (!pillar) throw new HttpError(404, 'Pillar not found')
  const ctx = await loadSocialById(me, pillar.brandId).catch(() => { throw new HttpError(404, 'Pillar not found') })
  needManage(ctx)
  return { ctx, pillar }
}

/** PATCH /api/social/pillars/:id */
export async function updatePillar(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, pillar } = await pillarCtx(req)
  const d = parse(z.object({ name: text(40).min(1).optional(), color: z.enum(PILLAR_COLORS).optional() }), req.body)
  if (d.name && d.name.toLowerCase() !== pillar.name.toLowerCase()) {
    const taken = await prisma.socialPillar.findFirst({ where: { brandId: pillar.brandId, id: { not: pillar.id }, name: { equals: d.name, mode: 'insensitive' } }, select: { id: true } })
    if (taken) throw new HttpError(409, 'This project already has that pillar')
  }
  await prisma.socialPillar.update({ where: { id: pillar.id }, data: { ...(d.name ? { name: d.name } : {}), ...(d.color ? { color: d.color } : {}) } })
  res.json({ project: await projectOut(ctx) })
}

/** DELETE /api/social/pillars/:id: the posts keep everything but the pillar. */
export async function removePillar(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, pillar } = await pillarCtx(req)
  await prisma.socialPillar.delete({ where: { id: pillar.id } })
  res.json({ project: await projectOut(ctx) })
}

// ---------- Counts (followers typed in for a day) ----------

const count = z.number().int().min(0).max(2_000_000_000)
const statsSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'The day is given as YYYY-MM-DD'),
  rows: z.array(z.object({
    accountId: z.string().min(1),
    followers: count,
    reach: count.nullish(), views: count.nullish(), engagements: count.nullish(), clicks: count.nullish(),
    note: optional(300),
  })).min(1, 'Type at least one count').max(60),
})

/** POST /api/social/projects/:slug/stats: the counts of one day, for one account or all of them. Typing a day again corrects it. */
export async function saveStats(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await loadSocial(await socialMe(req), req.params.slug)
  needWork(ctx)
  const d = parse(statsSchema, req.body)
  // Asked of the calendar, not of Date.parse: that one takes 30 February for 2 March.
  if (!DateTime.fromISO(d.date, { zone: 'utc' }).isValid) throw new HttpError(422, 'That day does not exist')
  if (d.date > todayStr()) throw new HttpError(422, 'A count cannot be for a day that has not come yet')
  const accounts = await prisma.brandProfile.findMany({ where: { brandId: ctx.brand.id, id: { in: d.rows.map((r) => r.accountId) } }, select: { id: true, platform: true } })
  const known = new Set(accounts.filter((a) => isSocialAccount(a.platform)).map((a) => a.id))
  if (d.rows.some((r) => !known.has(r.accountId))) throw new HttpError(422, 'One of those accounts is not in this project')
  if (new Set(d.rows.map((r) => r.accountId)).size !== d.rows.length) throw new HttpError(422, 'An account is there twice')
  const date = dbDateFromString(d.date)
  await prisma.$transaction(d.rows.map((r) => {
    // Typed by a person: it says so, also when it takes the place of a count Metriq read.
    const data = { followers: r.followers, reach: r.reach ?? null, views: r.views ?? null, engagements: r.engagements ?? null, clicks: r.clicks ?? null, note: r.note, enteredById: ctx.me.id, source: 'MANUAL' }
    return prisma.socialAccountStat.upsert({
      where: { profileId_date: { profileId: r.accountId, date } },
      create: { ...data, profileId: r.accountId, brandId: ctx.brand.id, date },
      update: data,
    })
  }))
  await recordActivity(ctx.me.id, 'social.stats.save', 'Brand', ctx.brand.id, { after: { summary: `Typed the counts of ${d.rows.length} account${d.rows.length === 1 ? '' : 's'} of ${ctx.brand.name} for ${d.date}` } })
  res.status(201).json({ saved: d.rows.length })
}

/** GET /api/social/accounts/:id/stats: every count of an account, newest first, with what changed since the one before. */
export async function accountStats(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const profile = await prisma.brandProfile.findUnique({ where: { id: req.params.id }, select: { id: true, brandId: true, platform: true, handle: true, url: true } })
  if (!profile) throw new HttpError(404, 'Account not found')
  const ctx = await loadSocialById(me, profile.brandId).catch(() => { throw new HttpError(404, 'Account not found') })
  const rows = await prisma.socialAccountStat.findMany({ where: { profileId: profile.id }, include: { enteredBy: PERSON }, orderBy: { date: 'asc' } })
  const gains = new Map(gainsOf(rows.map((r) => ({ date: dateStringFromDb(r.date), followers: r.followers }))).map((g) => [g.date, g.gained]))
  res.json({
    account: { id: profile.id, platform: profile.platform, handle: profile.handle, url: profile.url, project: { slug: ctx.brand.slug, name: ctx.brand.name } },
    canEnter: ctx.works && ctx.brand.isActive,
    rows: rows.reverse().map((r) => {
      const date = dateStringFromDb(r.date)
      return {
        id: r.id, date, followers: r.followers, gained: gains.get(date) ?? null,
        reach: r.reach, views: r.views, engagements: r.engagements, clicks: r.clicks, note: r.note, source: r.source,
        enteredBy: r.enteredBy, canRemove: ctx.manages || r.enteredById === me.id,
      }
    }),
  })
}

/** DELETE /api/social/stats/:id: a count typed by mistake (whoever typed it, or whoever runs the project). */
export async function removeStat(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const stat = await prisma.socialAccountStat.findUnique({ where: { id: req.params.id }, select: { id: true, brandId: true, enteredById: true, date: true } })
  if (!stat) throw new HttpError(404, 'Count not found')
  const ctx = await loadSocialById(me, stat.brandId).catch(() => { throw new HttpError(404, 'Count not found') })
  needWork(ctx)
  if (!ctx.manages && stat.enteredById !== me.id) throw new HttpError(403, 'Only whoever typed this count, or someone who runs the project, takes it out')
  await prisma.socialAccountStat.delete({ where: { id: stat.id } })
  await recordActivity(me.id, 'social.stats.remove', 'Brand', stat.brandId, { after: { summary: `Took out a count of ${ctx.brand.name} for ${dateStringFromDb(stat.date)}` } })
  res.json({ ok: true })
}

// ---------- Reports ----------

/** GET /api/social/growth?from=&to=[&project=slug] */
export async function growth(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  res.json(await growthReport(me, periodOf(req.query), typeof req.query.project === 'string' ? req.query.project : null))
}

/** GET /api/social/work?from=&to=[&project=slug] */
export async function work(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  res.json(await workReport(me, periodOf(req.query), typeof req.query.project === 'string' ? req.query.project : null))
}

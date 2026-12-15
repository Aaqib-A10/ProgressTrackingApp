import type { Request, Response } from 'express'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma'
import { DUMMY_PASSWORD_HASH, signOwnerToken, verifyOwnerToken, verifyPassword } from '../lib/auth'
import { checkTotp } from '../lib/totp'
import { getClientIp } from '../lib/ip'
import { companyUserWhere, HOME_COMPANY_ID } from '../lib/company'
import { companyToday, dbDateFromString } from '../lib/time'
import { OWNER_COOKIE, type OwnerRequest } from '../middleware/owner'
import { FLAGS, FLAG_KEYS, allFlags, companyFlags, isOn, setCompanyFlag, setFlag, type FlagKey } from '../lib/flags'
import { PLANS, PLAN_KEYS, companyAreasOff, planOf, usageOf } from '../lib/plans'
import { billingState, recordManualPayment, SELLABLE } from '../lib/billing/billing'
import { newInviteCode } from '../lib/signupInvites'
import { removeCompany, streamCompanyExport } from '../lib/companyData'
import { appUrl } from '../lib/mail'
import { AREAS, AREA_KEYS } from '../lib/permissions'
import { signSupportToken } from '../lib/auth'
import { walledTables } from '../scripts/companyWallsSql'
import { errorBrief } from '../lib/health/report'
import { sellerDetails, sellerSchema, saveSeller } from '../lib/platform/settings'
import { PROVIDERS, activeProvider } from '../lib/billing/providers'
import { PROVIDERS as OAUTH_PROVIDERS } from '../lib/oauth'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * The owner console (erp, step 0): where Metriq is run as a business. One owner account (Anees),
 * created with a command, never in code. Sign in = password, plus a 6 digit code from an
 * authenticator app once that is switched on (code-on); 5 wrong tries lock it for 15 minutes.
 * Every action is logged.
 */

export const MAX_TRIES = 5
export const LOCK_MS = 15 * 60_000
const SESSION_MS = 12 * 60 * 60_000

async function audit(req: Request, ownerId: string | null, action: string, extra: { companyId?: string; target?: string; detail?: Prisma.InputJsonValue } = {}) {
  await prisma.ownerAuditLog.create({ data: { ownerId, action, ip: getClientIp(req), ...extra } }).catch(() => undefined)
}

function setOwnerCookie(res: Response, token: string) {
  res.cookie(OWNER_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', maxAge: SESSION_MS, path: '/api/owner' })
}

/** A wrong password or code: count it, and lock after MAX_TRIES. */
async function failed(req: Request, owner: { id: string; failedLogins: number }, what: string) {
  const tries = owner.failedLogins + 1
  if (tries >= MAX_TRIES) {
    await prisma.platformOwner.update({ where: { id: owner.id }, data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS) } })
    await audit(req, owner.id, 'LOCKED', { detail: { after: what } })
  } else {
    await prisma.platformOwner.update({ where: { id: owner.id }, data: { failedLogins: tries } })
    await audit(req, owner.id, 'LOGIN_FAILED', { detail: { what } })
  }
}

const lockedMessage = (until: Date) => `Too many wrong tries. The owner sign in is locked until ${until.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' })} (Pakistan time).`

/** "email" may be the email or the username. */
const loginSchema = z.object({ email: z.string().trim().toLowerCase().min(1).max(200), password: z.string().min(1).max(200) })

/** Test owners made on a PC (src/scripts/devOwner.ts) never sign in on the live server. */
export const isLocalTestOwner = (o: { email: string }) => o.email.endsWith('@local.test')

/** POST /api/owner/login { email, password } → { needCode, ticket } (step 1 of 2). */
export async function ownerLogin(req: Request, res: Response): Promise<void> {
  const p = loginSchema.safeParse(req.body)
  if (!p.success) { res.status(400).json({ error: 'Enter your email or username and password.' }); return }
  const found = await prisma.platformOwner.findFirst({ where: { OR: [{ email: p.data.email }, { username: p.data.email }] } })
  const owner = found && process.env.NODE_ENV === 'production' && isLocalTestOwner(found) ? null : found
  if (owner?.lockedUntil && owner.lockedUntil > new Date()) { res.status(423).json({ error: lockedMessage(owner.lockedUntil) }); return }
  const ok = await verifyPassword(p.data.password, owner?.passwordHash ?? DUMMY_PASSWORD_HASH)
  if (!owner || !ok) {
    if (owner) await failed(req, owner, 'password')
    else await audit(req, null, 'LOGIN_FAILED', { detail: { what: 'unknown email' } })
    res.status(401).json({ error: 'Wrong email, username or password.' })
    return
  }
  // Phone code switched on: a short ticket now, the session after the code.
  if (owner.totpSecret) { res.json({ needCode: true, ticket: signOwnerToken(owner.id, 'owner-2fa', 300) }); return }
  await startSession(req, res, owner)
}

async function startSession(req: Request, res: Response, owner: { id: string; name: string; email: string }) {
  await prisma.platformOwner.update({ where: { id: owner.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } })
  await audit(req, owner.id, 'LOGIN', { detail: { userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200) } })
  setOwnerCookie(res, signOwnerToken(owner.id, 'owner', SESSION_MS / 1000))
  res.json({ needCode: false, owner: { name: owner.name, email: owner.email } })
}

/** POST /api/owner/login/code { ticket, code } → sets the owner session (step 2 of 2). */
export async function ownerLoginCode(req: Request, res: Response): Promise<void> {
  const ticket = String(req.body?.ticket ?? '')
  const code = String(req.body?.code ?? '')
  let sub: string
  try { sub = verifyOwnerToken(ticket, 'owner-2fa').sub } catch { res.status(401).json({ error: 'That took too long. Sign in again.' }); return }
  const owner = await prisma.platformOwner.findUnique({ where: { id: sub } })
  if (!owner) { res.status(401).json({ error: 'Sign in again.' }); return }
  if (owner.lockedUntil && owner.lockedUntil > new Date()) { res.status(423).json({ error: lockedMessage(owner.lockedUntil) }); return }
  if (!owner.totpSecret || !checkTotp(owner.totpSecret, code)) {
    await failed(req, owner, 'code')
    res.status(401).json({ error: 'That code is not right. Use the newest code in your authenticator app.' })
    return
  }
  await startSession(req, res, owner)
}

export async function ownerLogout(req: OwnerRequest, res: Response): Promise<void> {
  if (req.owner) await audit(req, req.owner.id, 'LOGOUT')
  res.clearCookie(OWNER_COOKIE, { path: '/api/owner' })
  res.status(204).end()
}

export async function ownerMe(req: OwnerRequest, res: Response): Promise<void> {
  res.json({ owner: req.owner })
}

// ------------------------------------------------------------------ home

async function companyStats(companyId: string) {
  const people = companyUserWhere(companyId)
  const today = dbDateFromString(companyToday())
  const [total, active, inToday, lastLogin, openTickets] = await Promise.all([
    prisma.user.count({ where: people }),
    prisma.user.count({ where: { ...people, isActive: true, status: 'ACTIVE' } }),
    prisma.attendanceDay.count({ where: { date: today, checkInAt: { not: null }, user: people } }),
    prisma.loginEvent.findFirst({ where: { user: people }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    prisma.supportTicket.count({ where: { companyId, status: { not: 'RESOLVED' } } }),
  ])
  return { people: active, peopleTotal: total, inToday, lastActiveAt: lastLogin?.createdAt.toISOString() ?? null, openTickets }
}

/** GET /api/owner/home */
export async function ownerHome(_req: OwnerRequest, res: Response): Promise<void> {
  const day = new Date(Date.now() - 24 * 60 * 60_000)
  const [companies, openTickets, urgent, errors, recent, locks] = await Promise.all([
    prisma.company.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.supportTicket.count({ where: { status: { not: 'RESOLVED' } } }),
    prisma.supportTicket.count({ where: { status: { not: 'RESOLVED' }, priority: { in: ['HIGH', 'URGENT'] } } }),
    prisma.errorGroup.count({ where: { state: 'OPEN', lastSeenAt: { gte: day } } }),
    prisma.supportTicket.findMany({ where: { status: { not: 'RESOLVED' } }, orderBy: { updatedAt: 'desc' }, take: 5, include: { company: { select: { name: true } } } }),
    prisma.ownerAuditLog.findMany({ where: { action: { in: ['LOCKED', 'LOGIN_FAILED'] }, createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60_000) } }, orderBy: { createdAt: 'desc' }, take: 5 }),
  ])
  let people = 0, inToday = 0
  for (const c of companies) { const s = await companyStats(c.id); people += s.people; inToday += s.inToday }
  res.json({
    counts: { companies: companies.length, trials: companies.filter((c) => c.status === 'TRIAL').length, people, inToday, openTickets, urgentTickets: urgent, errors24h: errors },
    tickets: recent.map((t) => ({ id: t.id, number: t.number, subject: t.subject, company: t.company.name, status: t.status, priority: t.priority, updatedAt: t.updatedAt.toISOString() })),
    signInAlerts: locks.map((l) => ({ at: l.createdAt.toISOString(), action: l.action, ip: l.ip })),
  })
}

// ------------------------------------------------------------------ companies

const companyView = async (c: { id: string; name: string; slug: string; kind: string; timeZone: string; status: string; plan: string; helpEnabled: boolean; createdAt: Date; supportAccessUntil?: Date | null }) => ({
  id: c.id, name: c.name, slug: c.slug, kind: c.kind, timeZone: c.timeZone, status: c.status, plan: c.plan, planLabel: planOf(c.plan).label, helpEnabled: c.helpEnabled,
  createdAt: c.createdAt.toISOString(), home: c.id === HOME_COMPANY_ID, ...(await companyStats(c.id)),
  supportAccessUntil: c.supportAccessUntil && c.supportAccessUntil > new Date() ? c.supportAccessUntil.toISOString() : null,
})

/** The parts of Metriq for one company: on or off, and why (its plan, or the owner). */
function modulesView(c: { id: string; plan: string; modulesOff: string[]; modulesOn: string[] }) {
  const off = new Set(companyAreasOff(c))
  const planOff = new Set(c.id === HOME_COMPANY_ID ? [] : planOf(c.plan).areasOff)
  return AREAS.map((a) => ({ key: a.key, label: a.label, on: !off.has(a.key), byPlan: planOff.has(a.key), set: c.modulesOff.includes(a.key) ? 'off' : c.modulesOn.includes(a.key) ? 'on' : null }))
}

/** GET /api/owner/companies */
export async function listCompanies(_req: OwnerRequest, res: Response): Promise<void> {
  const rows = await prisma.company.findMany({ orderBy: { createdAt: 'asc' } })
  res.json({ companies: await Promise.all(rows.map(companyView)) })
}

/** GET /api/owner/companies/:id */
export async function getCompany(req: OwnerRequest, res: Response): Promise<void> {
  const c = await prisma.company.findUnique({ where: { id: req.params.id } })
  if (!c) { res.status(404).json({ error: 'Company not found' }); return }
  const [tickets, activity] = await Promise.all([
    prisma.supportTicket.findMany({ where: { companyId: c.id }, orderBy: { updatedAt: 'desc' }, take: 10 }),
    prisma.ownerAuditLog.findMany({ where: { companyId: c.id }, orderBy: { createdAt: 'desc' }, take: 10, include: { owner: { select: { name: true } } } }),
  ])
  res.json({
    company: await companyView(c),
    usage: await usageOf(c.id),
    billing: await (async () => {
      const sub = await prisma.subscription.findUnique({ where: { companyId: c.id } })
      const invoices = await prisma.invoice.findMany({ where: { companyId: c.id }, orderBy: { createdAt: 'desc' }, take: 6 })
      return {
        state: billingState(c, sub),
        subscription: sub ? { plan: sub.plan, interval: sub.interval, status: sub.status, provider: sub.provider, currentPeriodEnd: sub.currentPeriodEnd.toISOString(), cancelAtPeriodEnd: sub.cancelAtPeriodEnd } : null,
        trialEndsAt: c.status === 'TRIAL' ? c.trialEndsAt?.toISOString() ?? null : null,
        invoices: invoices.map((i) => ({ id: i.id, number: i.number, amountCents: i.amountCents, currency: i.currency, status: i.status, createdAt: i.createdAt.toISOString() })),
      }
    })(),
    modules: modulesView(c),
    plans: PLAN_KEYS.map((k) => ({ key: k, label: PLANS[k].label, people: PLANS[k].people, storageGb: PLANS[k].storageGb, aiHours: PLANS[k].aiHours, sellable: PLANS[k].sellable })),
    people: (await prisma.user.findMany({ where: { companyId: c.id, isActive: true, status: 'ACTIVE' }, select: { id: true, name: true, email: true, role: true }, orderBy: [{ role: 'desc' }, { name: 'asc' }], take: 200 })),
    tickets: tickets.map((t) => ({ id: t.id, number: t.number, subject: t.subject, status: t.status, priority: t.priority, userName: t.userName, updatedAt: t.updatedAt.toISOString() })),
    activity: activity.map((a) => ({ at: a.createdAt.toISOString(), action: a.action, by: a.owner?.name ?? 'system', detail: a.detail })),
  })
}

const companyPatch = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  status: z.enum(['TRIAL', 'ACTIVE', 'SUSPENDED']).optional(),
  helpEnabled: z.boolean().optional(),
  plan: z.enum(PLAN_KEYS as [string, ...string[]]).optional(),
  /** One part of Metriq: on, off, or back to what the plan says (null). */
  module: z.object({ key: z.enum(AREA_KEYS as [string, ...string[]]), on: z.boolean().nullable() }).optional(),
})

// ------------------------------------------------------------------ sign-up invites

const inviteView = (i: { id: string; code: string; note: string; maxUses: number; uses: number; expiresAt: Date | null; revokedAt: Date | null; createdAt: Date }) => ({
  id: i.id, code: i.code, note: i.note, maxUses: i.maxUses, uses: i.uses, expiresAt: i.expiresAt, revokedAt: i.revokedAt, createdAt: i.createdAt,
  link: `${appUrl()}/start?invite=${encodeURIComponent(i.code)}`,
  state: i.revokedAt ? 'withdrawn' : i.expiresAt && i.expiresAt < new Date() ? 'expired' : i.uses >= i.maxUses ? 'used' : 'open',
})

/** GET /api/owner/invites — every sign-up invite, newest first, and whether sign-up is open to everyone anyway. */
export async function listInvites(_req: OwnerRequest, res: Response): Promise<void> {
  const rows = await prisma.signupInvite.findMany({ orderBy: { createdAt: 'desc' }, take: 300 })
  res.json({ invites: rows.map(inviteView), openToAll: await isOn('new-companies') })
}

/** POST /api/owner/invites { note, maxUses?, days? } — a new invite link. */
export async function createInvite(req: OwnerRequest, res: Response): Promise<void> {
  const p = z.object({ note: z.string().trim().min(2, 'Say who it is for').max(120), maxUses: z.number().int().min(1).max(500).optional(), days: z.number().int().min(1).max(365).nullable().optional() }).safeParse(req.body)
  if (!p.success) { res.status(400).json({ error: p.error.issues[0]?.message ?? 'Invalid input' }); return }
  const inv = await prisma.signupInvite.create({ data: { code: newInviteCode(), note: p.data.note, maxUses: p.data.maxUses ?? 1, expiresAt: p.data.days ? new Date(Date.now() + p.data.days * 86400_000) : null } })
  await audit(req, req.owner!.id, 'INVITE_CREATED', { target: inv.note, detail: { maxUses: inv.maxUses, expiresAt: inv.expiresAt?.toISOString() ?? null } })
  res.status(201).json({ invite: inviteView(inv) })
}

/** POST /api/owner/invites/:id/withdraw — the link stops working (companies already started with it stay). */
export async function withdrawInvite(req: OwnerRequest, res: Response): Promise<void> {
  const inv = await prisma.signupInvite.findUnique({ where: { id: req.params.id } })
  if (!inv) { res.status(404).json({ error: 'Invite not found' }); return }
  const next = inv.revokedAt ? inv : await prisma.signupInvite.update({ where: { id: inv.id }, data: { revokedAt: new Date() } })
  if (!inv.revokedAt) await audit(req, req.owner!.id, 'INVITE_WITHDRAWN', { target: inv.note })
  res.json({ invite: inviteView(next) })
}

const paymentSchema = z.object({
  plan: z.enum(SELLABLE as [string, ...string[]]),
  interval: z.enum(['month', 'year']),
  /** What was paid, in the currency's own units (29 or 8000.50), and the currency's 3-letter code (USD, PKR). */
  amount: z.number().positive().max(100_000_000),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/, 'A 3-letter currency code, like USD or PKR'),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

/**
 * POST /api/owner/companies/:id/payment — a company paid outside the app (bank transfer, local wallet): record it.
 * Their plan runs a month or a year further, an invoice marked paid is kept, and their admins get a thank-you email.
 */
export async function recordPayment(req: OwnerRequest, res: Response): Promise<void> {
  const p = paymentSchema.safeParse(req.body)
  if (!p.success) { res.status(400).json({ error: p.error.issues[0]?.message ?? 'Invalid input' }); return }
  const paidAt = p.data.paidOn ? new Date(`${p.data.paidOn}T12:00:00Z`) : undefined
  if (paidAt && (paidAt.getTime() > Date.now() + 86400_000 || paidAt.getTime() < Date.now() - 366 * 86400_000)) { res.status(400).json({ error: 'The payment date must be within the last year.' }); return }
  const r = await recordManualPayment(req.params.id, { plan: p.data.plan as never, interval: p.data.interval, amountCents: Math.round(p.data.amount * 100), currency: p.data.currency, paidAt })
  if ('error' in r) { res.status(r.error === 'Company not found' ? 404 : 409).json({ error: r.error }); return }
  const c = await prisma.company.findUniqueOrThrow({ where: { id: req.params.id } })
  await audit(req, req.owner!.id, 'PAYMENT_RECORDED', { companyId: c.id, target: c.name, detail: { plan: p.data.plan, interval: p.data.interval, amount: p.data.amount, currency: p.data.currency.toUpperCase(), paidThrough: r.paidThrough.toISOString() } })
  res.json({ paidThrough: r.paidThrough.toISOString() })
}

/** PATCH /api/owner/companies/:id — rename, suspend or reactivate, turn the Help button on or off. */
export async function updateCompany(req: OwnerRequest, res: Response): Promise<void> {
  const c = await prisma.company.findUnique({ where: { id: req.params.id } })
  if (!c) { res.status(404).json({ error: 'Company not found' }); return }
  const p = companyPatch.safeParse(req.body)
  if (!p.success) { res.status(400).json({ error: p.error.issues[0]?.message ?? 'Invalid input' }); return }
  if (c.id === HOME_COMPANY_ID && p.data.status && p.data.status !== 'ACTIVE') {
    res.status(400).json({ error: '99 Technologies is company 1 and always stays active.' })
    return
  }
  if (c.id === HOME_COMPANY_ID && p.data.plan && p.data.plan !== 'internal') {
    res.status(400).json({ error: '99 Technologies stays on the internal plan (no limits, never billed).' })
    return
  }
  if (c.id !== HOME_COMPANY_ID && p.data.plan === 'internal') {
    res.status(400).json({ error: 'The internal plan is for 99 Technologies only.' })
    return
  }
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {}
  for (const k of ['name', 'status', 'helpEnabled', 'plan'] as const) {
    if (p.data[k] !== undefined && p.data[k] !== c[k]) { before[k] = c[k]; after[k] = p.data[k] }
  }
  if (p.data.module) {
    const { key, on } = p.data.module
    const modulesOff = c.modulesOff.filter((k) => k !== key)
    const modulesOn = c.modulesOn.filter((k) => k !== key)
    if (on === false) modulesOff.push(key)
    if (on === true && c.id !== HOME_COMPANY_ID && planOf(p.data.plan ?? c.plan).areasOff.includes(key as never)) modulesOn.push(key)
    before.module = { key, was: !companyAreasOff(c).includes(key as never) }
    after.modulesOff = modulesOff
    after.modulesOn = modulesOn
  }
  if (!Object.keys(after).length) { res.json({ company: await companyView(c) }); return }
  const next = await prisma.company.update({ where: { id: c.id }, data: after })
  await audit(req, req.owner!.id, 'COMPANY_UPDATE', { companyId: c.id, target: c.name, detail: { before, after } as Prisma.InputJsonValue })
  res.json({ company: await companyView(next) })
}

// ------------------------------------------------------------------ support

const ticketRow = (t: { id: string; number: number; subject: string; status: string; priority: string; userName: string; userEmail: string; createdAt: Date; updatedAt: Date; company: { id: string; name: string }; _count?: { messages: number } }) => ({
  id: t.id, number: t.number, subject: t.subject, status: t.status, priority: t.priority, userName: t.userName, userEmail: t.userEmail,
  company: t.company, replies: t._count?.messages ?? 0, createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString(),
})

/** GET /api/owner/support?status=open|all|RESOLVED…&companyId= */
export async function listTickets(req: OwnerRequest, res: Response): Promise<void> {
  const status = String(req.query.status ?? 'open')
  const where: Prisma.SupportTicketWhereInput = {}
  if (status === 'open') where.status = { not: 'RESOLVED' }
  else if (['OPEN', 'IN_PROGRESS', 'WAITING_ON_COMPANY', 'RESOLVED'].includes(status)) where.status = status as Prisma.SupportTicketWhereInput['status']
  if (req.query.companyId) where.companyId = String(req.query.companyId)
  const rows = await prisma.supportTicket.findMany({
    where, take: 200,
    orderBy: [{ updatedAt: 'desc' }],
    include: { company: { select: { id: true, name: true } }, _count: { select: { messages: true } } },
  })
  const rank: Record<string, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 }
  rows.sort((a, b) => (a.status === 'RESOLVED' ? 1 : 0) - (b.status === 'RESOLVED' ? 1 : 0) || rank[a.priority] - rank[b.priority])
  res.json({ tickets: rows.map(ticketRow) })
}

/** GET /api/owner/support/:id — the complaint, the conversation and the errors attached. */
export async function getTicket(req: OwnerRequest, res: Response): Promise<void> {
  const t = await prisma.supportTicket.findUnique({
    where: { id: req.params.id },
    include: { company: { select: { id: true, name: true } }, messages: { orderBy: { createdAt: 'asc' } } },
  })
  if (!t) { res.status(404).json({ error: 'Not found' }); return }
  const errors = t.errorIds.length
    ? await prisma.errorGroup.findMany({ where: { id: { in: t.errorIds } }, select: { id: true, message: true, route: true, source: true, count: true, lastSeenAt: true, state: true } })
    : []
  res.json({
    ticket: {
      ...ticketRow({ ...t, _count: { messages: t.messages.length } }),
      body: t.body, pageUrl: t.pageUrl, userAgent: t.userAgent, resolvedAt: t.resolvedAt?.toISOString() ?? null,
      messages: t.messages.map((m) => ({ id: m.id, fromOwner: m.fromOwner, authorName: m.authorName, body: m.body, createdAt: m.createdAt.toISOString() })),
      errors: errors.map((e) => ({ ...e, lastSeenAt: e.lastSeenAt.toISOString() })),
    },
  })
}

const replySchema = z.object({ body: z.string().trim().min(1).max(5000), status: z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_ON_COMPANY', 'RESOLVED']).optional() })

/** POST /api/owner/support/:id/reply { body, status? } — the person sees it in their bell. */
export async function replyTicket(req: OwnerRequest, res: Response): Promise<void> {
  const t = await prisma.supportTicket.findUnique({ where: { id: req.params.id } })
  if (!t) { res.status(404).json({ error: 'Not found' }); return }
  const p = replySchema.safeParse(req.body)
  if (!p.success) { res.status(400).json({ error: 'Write a reply.' }); return }
  const status = p.data.status ?? (t.status === 'OPEN' ? 'IN_PROGRESS' : t.status)
  await prisma.$transaction([
    prisma.supportMessage.create({ data: { ticketId: t.id, fromOwner: true, authorName: 'Metriq support', body: p.data.body } }),
    prisma.supportTicket.update({ where: { id: t.id }, data: { status, resolvedAt: status === 'RESOLVED' ? new Date() : null } }),
  ])
  if (t.userId) {
    await prisma.notification.create({
      data: { userId: t.userId, type: 'SUPPORT_REPLY', title: `Metriq support replied: ${t.subject}`.slice(0, 200), body: p.data.body.slice(0, 300), link: `/app/help?ticket=${t.id}`, entityType: 'SupportTicket', entityId: t.id },
    }).catch(() => undefined)
  }
  await audit(req, req.owner!.id, 'TICKET_REPLY', { companyId: t.companyId, target: `#${t.number}`, detail: { status } })
  req.params.id = t.id
  await getTicket(req, res)
}

const ticketPatch = z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_ON_COMPANY', 'RESOLVED']).optional(), priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional() })

/** PATCH /api/owner/support/:id { status?, priority? } */
export async function updateTicket(req: OwnerRequest, res: Response): Promise<void> {
  const t = await prisma.supportTicket.findUnique({ where: { id: req.params.id } })
  if (!t) { res.status(404).json({ error: 'Not found' }); return }
  const p = ticketPatch.safeParse(req.body)
  if (!p.success || (!p.data.status && !p.data.priority)) { res.status(400).json({ error: 'Nothing to change.' }); return }
  await prisma.supportTicket.update({
    where: { id: t.id },
    data: { ...p.data, ...(p.data.status ? { resolvedAt: p.data.status === 'RESOLVED' ? new Date() : null } : {}) },
  })
  await audit(req, req.owner!.id, 'TICKET_UPDATE', { companyId: t.companyId, target: `#${t.number}`, detail: { before: { status: t.status, priority: t.priority }, after: p.data } })
  await getTicket(req, res)
}

// ------------------------------------------------------------------ activity log

/** GET /api/owner/activity?q=&companyId= — every owner action, newest first. */
export async function ownerActivity(req: OwnerRequest, res: Response): Promise<void> {
  const q = String(req.query.q ?? '').trim()
  const where: Prisma.OwnerAuditLogWhereInput = {}
  if (req.query.companyId) where.companyId = String(req.query.companyId)
  if (q) where.OR = [{ action: { contains: q, mode: 'insensitive' } }, { target: { contains: q, mode: 'insensitive' } }, { ip: { contains: q } }]
  const rows = await prisma.ownerAuditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300, include: { owner: { select: { name: true } } } })
  const companies = new Map((await prisma.company.findMany({ select: { id: true, name: true } })).map((c) => [c.id, c.name]))
  res.json({
    activity: rows.map((a) => ({ id: a.id, at: a.createdAt.toISOString(), action: a.action, by: a.owner?.name ?? '—', company: a.companyId ? companies.get(a.companyId) ?? null : null, target: a.target, detail: a.detail, ip: a.ip })),
  })
}

// ------------------------------------------------------------------ switches

/** GET /api/owner/flags — every on/off switch and who last changed it. */
export async function listFlags(_req: OwnerRequest, res: Response): Promise<void> {
  res.json({ flags: await allFlags() })
}

/** PATCH /api/owner/flags/:key { enabled } — takes effect everywhere within seconds, no deploy. */
export async function updateFlag(req: OwnerRequest, res: Response): Promise<void> {
  const key = req.params.key as FlagKey
  if (!FLAG_KEYS.includes(key)) { res.status(404).json({ error: 'No such switch' }); return }
  if (typeof req.body?.enabled !== 'boolean') { res.status(400).json({ error: 'enabled (true or false) is required' }); return }
  if (key === 'company-walls' && req.body.enabled === false && (await prisma.company.count()) > 1) {
    res.status(409).json({ error: 'Other companies use Metriq, so the company walls cannot be turned off.' })
    return
  }
  const before = await isOn(key)
  await setFlag(key, req.body.enabled, req.owner!.name)
  await audit(req, req.owner!.id, 'SWITCH', { target: FLAGS[key].label, detail: { key, before, after: req.body.enabled } })
  res.json({ flags: await allFlags() })
}

/** GET /api/owner/companies/:id/flags — the switches as this company has them. */
export async function listCompanyFlags(req: OwnerRequest, res: Response): Promise<void> {
  const c = await prisma.company.findUnique({ where: { id: String(req.params.id) }, select: { id: true } })
  if (!c) { res.status(404).json({ error: 'Company not found' }); return }
  res.json({ flags: await companyFlags(c.id) })
}

/**
 * PATCH /api/owner/companies/:id/flags/:key { enabled: true | false | null } — set a switch
 * for this one company (show a part to some companies and not others). null = follow the
 * all-companies setting again.
 */
export async function updateCompanyFlag(req: OwnerRequest, res: Response): Promise<void> {
  const key = req.params.key as FlagKey
  if (!FLAG_KEYS.includes(key)) { res.status(404).json({ error: 'No such switch' }); return }
  if ((FLAGS[key] as { scope: string }).scope !== 'company') { res.status(400).json({ error: 'This switch is for the whole of Metriq and cannot be set per company' }); return }
  const enabled = req.body?.enabled
  if (enabled !== null && typeof enabled !== 'boolean') { res.status(400).json({ error: 'enabled must be true, false or null' }); return }
  const c = await prisma.company.findUnique({ where: { id: String(req.params.id) }, select: { id: true, name: true } })
  if (!c) { res.status(404).json({ error: 'Company not found' }); return }
  const before = await isOn(key, c.id)
  await setCompanyFlag(key, c.id, enabled, req.owner!.name)
  await audit(req, req.owner!.id, 'SWITCH', { companyId: c.id, target: `${FLAGS[key].label} for ${c.name}`, detail: { key, before, after: enabled === null ? 'all-companies setting' : enabled } })
  res.json({ flags: await companyFlags(c.id), all: await allFlags() })
}

// ------------------------------------------------------------------ export, delete, help sign-in

/**
 * GET /api/owner/companies/:id/export — everything the company has in Metriq, as one JSON file
 * (every table, row by row; files they uploaded stay on the server). For a company leaving, or
 * asking for its data.
 */
export async function exportCompany(req: OwnerRequest, res: Response): Promise<void> {
  const c = await prisma.company.findUnique({ where: { id: req.params.id } })
  if (!c) { res.status(404).json({ error: 'Company not found' }); return }
  await audit(req, req.owner!.id, 'COMPANY_EXPORT', { companyId: c.id, target: c.name })
  await streamCompanyExport(res, c)
}

/**
 * DELETE /api/owner/companies/:id { confirm: "<company name>" } — remove a company and
 * everything it has, for good (its files too). 99 Technologies can never be removed.
 */
export async function deleteCompany(req: OwnerRequest, res: Response): Promise<void> {
  const c = await prisma.company.findUnique({ where: { id: req.params.id } })
  if (!c) { res.status(404).json({ error: 'Company not found' }); return }
  if (c.id === HOME_COMPANY_ID) { res.status(400).json({ error: '99 Technologies is company 1 and can never be removed.' }); return }
  if (String(req.body?.confirm ?? '').trim() !== c.name) { res.status(400).json({ error: `Type the company's name (${c.name}) to remove it.` }); return }
  await removeCompany(c.id)
  await audit(req, req.owner!.id, 'COMPANY_DELETE', { companyId: c.id, target: c.name, detail: { slug: c.slug, plan: c.plan } })
  res.status(204).end()
}

/**
 * POST /api/owner/companies/:id/help-sign-in { userId } — open the company's Metriq as one of its
 * people to help, only while the company's Super Admin allows it, for at most an hour. Logged
 * here and in the company's own activity log; the person sees a banner the whole time.
 */
export async function helpSignIn(req: OwnerRequest, res: Response): Promise<void> {
  const c = await prisma.company.findUnique({ where: { id: req.params.id } })
  if (!c) { res.status(404).json({ error: 'Company not found' }); return }
  if (!c.supportAccessUntil || c.supportAccessUntil < new Date()) { res.status(403).json({ error: 'This company has not allowed help sign-in. Their Super Admin can allow it in Company settings.' }); return }
  const u = await prisma.user.findFirst({ where: { id: String(req.body?.userId ?? ''), companyId: c.id, isActive: true, status: 'ACTIVE' }, select: { id: true, name: true, role: true } })
  if (!u) { res.status(404).json({ error: 'Person not found in this company' }); return }
  const seconds = Math.min(3600, (c.supportAccessUntil.getTime() - Date.now()) / 1000)
  const token = signSupportToken({ sub: u.id, role: u.role, ownerId: req.owner!.id }, seconds)
  await audit(req, req.owner!.id, 'HELP_SIGN_IN', { companyId: c.id, target: `${u.name} (${c.name})`, detail: { userId: u.id, minutes: Math.round(seconds / 60) } })
  await prisma.auditLog.create({ data: { companyId: c.id, userId: u.id, action: 'SUPPORT_SIGN_IN', entityType: 'User', entityId: u.id, after: { by: 'Metriq support', minutes: Math.round(seconds / 60) } } }).catch(() => undefined)
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: seconds * 1000, path: '/' })
  res.json({ ok: true, until: new Date(Date.now() + seconds * 1000).toISOString(), go: '/app/dashboard' })
}

// ------------------------------------------------------------------ errors (System Health for the owner)

const errIso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/** Which companies the people an error hit belong to (by id), for every error at once. */
async function companiesOf(userIds: string[]): Promise<Map<string, { id: string; name: string }>> {
  if (!userIds.length) return new Map()
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, company: { select: { id: true, name: true } } } })
  return new Map(users.map((u) => [u.id, u.company]))
}

const errorsQuery = z.object({
  state: z.enum(['OPEN', 'RESOLVED', 'IGNORED', 'ALL']).default('OPEN'),
  since: z.enum(['24h', '7d', '30d', 'all']).default('all'),
  q: z.string().trim().max(100).optional(),
})

/** GET /api/owner/errors?state=&since=&q= — what broke, newest first, with the companies it hit. */
export async function ownerErrors(req: OwnerRequest, res: Response): Promise<void> {
  const p = errorsQuery.safeParse(req.query)
  if (!p.success) { res.status(400).json({ error: 'Bad filter' }); return }
  const { state, since, q } = p.data
  const from = since === 'all' ? null : new Date(Date.now() - ({ '24h': 1, '7d': 7, '30d': 30 }[since]) * 86400_000)
  const where: Prisma.ErrorGroupWhereInput = {
    ...(state !== 'ALL' ? { state } : {}),
    ...(from ? { lastSeenAt: { gte: from } } : {}),
    ...(q ? { OR: [{ message: { contains: q, mode: 'insensitive' } }, { route: { contains: q, mode: 'insensitive' } }] } : {}),
  }
  const rows = await prisma.errorGroup.findMany({ where, orderBy: { lastSeenAt: 'desc' }, take: 200 })
  const byUser = await companiesOf(rows.flatMap((g) => g.userIds))
  res.json({
    errors: rows.map((g) => ({
      id: g.id, source: g.source, message: g.message, route: g.route, status: g.status, count: g.count, people: g.userIds.length, state: g.state,
      firstSeenAt: errIso(g.firstSeenAt), lastSeenAt: errIso(g.lastSeenAt), reopenedAt: errIso(g.reopenedAt),
      companies: [...new Map(g.userIds.map((u) => byUser.get(u)).filter((c): c is { id: string; name: string } => !!c).map((c) => [c.id, c.name])).values()],
    })),
  })
}

/** GET /api/owner/errors/:id — one error in full: where, the stack, who and when, and the text for Claude. */
export async function ownerError(req: OwnerRequest, res: Response): Promise<void> {
  const g = await prisma.errorGroup.findUnique({ where: { id: String(req.params.id) } })
  if (!g) { res.status(404).json({ error: 'Error not found' }); return }
  const events = await prisma.errorEvent.findMany({ where: { groupId: g.id }, orderBy: { at: 'desc' }, take: 30 })
  const recent = await prisma.errorEvent.findMany({ where: { groupId: g.id, at: { gte: new Date(Date.now() - 2 * 86400_000) } }, select: { at: true } })
  const ids = [...new Set([...g.userIds, ...events.map((e) => e.userId).filter((x): x is string => !!x)])]
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, company: { select: { id: true, name: true } } } })
  const who = new Map(users.map((u) => [u.id, u]))
  const hours = Array.from({ length: 48 }, () => 0)
  const nowH = Math.floor(Date.now() / 3600_000)
  for (const e of recent) { const i = 47 - (nowH - Math.floor(e.at.getTime() / 3600_000)); if (i >= 0 && i < 48) hours[i]++ }
  const person = (id: string) => { const u = who.get(id); return { id, name: u?.name ?? 'Someone', company: u?.company.name ?? null } }
  res.json({
    error: {
      id: g.id, source: g.source, message: g.message, stack: g.stack, route: g.route, status: g.status, count: g.count, state: g.state,
      firstSeenAt: errIso(g.firstSeenAt), lastSeenAt: errIso(g.lastSeenAt), reopenedAt: errIso(g.reopenedAt), resolvedAt: errIso(g.resolvedAt),
      people: g.userIds.map(person),
      companies: [...new Map(users.filter((u) => g.userIds.includes(u.id)).map((u) => [u.company.id, u.company.name])).values()],
      hours,
      events: events.map((e) => ({ id: e.id, at: e.at.toISOString(), user: e.userId ? person(e.userId) : null, url: e.url, status: e.status, durationMs: e.durationMs, meta: e.meta })),
    },
    brief: await errorBrief(g.id),
  })
}

/** PATCH /api/owner/errors/:id { state } — mark fixed, ignore, or open again. */
export async function ownerErrorState(req: OwnerRequest, res: Response): Promise<void> {
  const p = z.object({ state: z.enum(['OPEN', 'RESOLVED', 'IGNORED']) }).safeParse(req.body)
  if (!p.success) { res.status(400).json({ error: 'State must be OPEN, RESOLVED or IGNORED' }); return }
  const g = await prisma.errorGroup.findUnique({ where: { id: String(req.params.id) }, select: { id: true, message: true } })
  if (!g) { res.status(404).json({ error: 'Error not found' }); return }
  const resolved = p.data.state === 'RESOLVED'
  await prisma.errorGroup.update({ where: { id: g.id }, data: { state: p.data.state, resolvedAt: resolved ? new Date() : null, resolvedById: null } })
  await audit(req, req.owner!.id, 'ERROR_STATE', { target: g.message.slice(0, 120), detail: { id: g.id, state: p.data.state } })
  res.json({ ok: true })
}

// ------------------------------------------------------------------ settings (seller, payments, sign-in)

/** GET /api/owner/settings — seller details for invoices, and whether payments and Google/Microsoft are ready. */
export async function ownerSettings(_req: OwnerRequest, res: Response): Promise<void> {
  const provider = activeProvider()
  res.json({
    seller: await sellerDetails(),
    payments: { provider: provider?.key ?? null, label: provider?.label ?? null, test: provider?.key === 'test', configured: { stripe: PROVIDERS.stripe.configured(), paddle: PROVIDERS.paddle.configured() } },
    signIn: { open: await isOn('social-sign-in'), google: OAUTH_PROVIDERS.google.configured(), microsoft: OAUTH_PROVIDERS.microsoft.configured() },
  })
}

// ------------------------------------------------------------------ a notice from Metriq

const noticeSchema = z.object({
  title: z.string().trim().min(3, 'Give the notice a title (3 letters or more)').max(120, 'The title is too long (120 letters at most)'),
  body: z.string().trim().min(3, 'Write the notice (3 letters or more)').max(300, 'The notice is too long (300 letters at most)'),
  // One company, or nothing for every company.
  companyId: z.string().trim().min(1).max(60).nullish(),
})
/** Everyone who can sign in: active people of companies that are not suspended. */
const NOTICE_PEOPLE = { isActive: true, status: 'ACTIVE', company: { status: { not: 'SUSPENDED' } } } satisfies Prisma.UserWhereInput
const NOTICE_AGAIN_MS = 2 * 60_000

async function noticeInfo() {
  const [people, sent] = await Promise.all([
    prisma.user.findMany({ where: NOTICE_PEOPLE, select: { companyId: true } }),
    prisma.ownerAuditLog.findMany({ where: { action: 'NOTICE_SENT' }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, createdAt: true, target: true, detail: true } }),
  ])
  const count = new Map<string, number>()
  for (const p of people) count.set(p.companyId, (count.get(p.companyId) ?? 0) + 1)
  const names = await prisma.company.findMany({ where: { id: { in: [...count.keys()] } }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  return {
    people: people.length,
    // The companies a notice can go to, with how many people each has.
    companies: names.map((c) => ({ id: c.id, name: c.name, people: count.get(c.id) ?? 0 })),
    sent: sent.map((s) => {
      const d = (s.detail ?? {}) as { body?: string; people?: number; to?: string }
      return { id: s.id, at: s.createdAt.toISOString(), title: s.target ?? '', body: d.body ?? '', people: d.people ?? 0, to: d.to ?? 'Every company' }
    }),
  }
}

/** GET /api/owner/notice — who a notice can go to (companies and how many people), and the last five sent. */
export async function ownerNoticeInfo(_req: OwnerRequest, res: Response): Promise<void> {
  res.json(await noticeInfo())
}

/**
 * POST /api/owner/notice { title, body, companyId? } — one notification from Metriq to every person who can sign
 * in, of one company or of every company: in the bell, and as a pop-up on their computers and phones (also for
 * someone who muted "System", and for someone who has Metriq open). For news people must get: a move to another
 * address, planned work.
 */
export async function ownerSendNotice(req: OwnerRequest, res: Response): Promise<void> {
  const p = noticeSchema.safeParse(req.body)
  if (!p.success) { res.status(400).json({ error: p.error.issues[0]?.message ?? 'Check the notice' }); return }
  const companyId = p.data.companyId || null
  const company = companyId ? await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } }) : null
  if (companyId && !company) { res.status(404).json({ error: 'That company is not there any more. Nothing was sent.' }); return }
  // The button pressed twice, or two windows: the same notice goes out once.
  const just = await prisma.ownerAuditLog.findFirst({ where: { action: 'NOTICE_SENT', target: p.data.title, companyId, createdAt: { gte: new Date(Date.now() - NOTICE_AGAIN_MS) } }, select: { id: true } })
  if (just) { res.status(409).json({ error: 'This notice was sent a moment ago. It was not sent again.' }); return }
  const people = await prisma.user.findMany({ where: { ...NOTICE_PEOPLE, ...(company ? { companyId: company.id } : {}) }, select: { id: true, companyId: true } })
  if (!people.length) { res.status(409).json({ error: company ? `Nobody in ${company.name} can sign in, so there is nobody to send it to.` : 'There is nobody to send it to.' }); return }
  // Written down first: it is what stops a second press while the notifications are being made.
  await audit(req, req.owner!.id, 'NOTICE_SENT', { ...(company ? { companyId: company.id } : {}), target: p.data.title, detail: { body: p.data.body, people: people.length, to: company ? company.name : 'Every company' } })
  for (let i = 0; i < people.length; i += 500) {
    await prisma.notification.createMany({
      data: people.slice(i, i + 500).map((u) => ({ userId: u.id, companyId: u.companyId, type: 'ANNOUNCEMENT' as const, title: p.data.title, body: p.data.body, link: '/app/notifications' })),
    })
  }
  res.json({ ...(await noticeInfo()), reached: people.length })
}

/** PUT /api/owner/settings/seller { name, address, taxId, email } — printed on every invoice. */
export async function ownerSaveSeller(req: OwnerRequest, res: Response): Promise<void> {
  const p = sellerSchema.safeParse(req.body)
  if (!p.success) { res.status(400).json({ error: p.error.issues[0]?.message ?? 'Check the details' }); return }
  await saveSeller(p.data, req.owner!.name)
  await audit(req, req.owner!.id, 'SELLER_DETAILS', { target: p.data.name })
  res.json({ seller: await sellerDetails() })
}

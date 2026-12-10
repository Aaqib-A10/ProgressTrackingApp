import { DateTime } from 'luxon'
import type { Role } from '@prisma/client'
import { apiAs, apiError } from './api'
import type { DeptTool } from './departmentTools'

/**
 * Connector tools for Lead Management, My To-Do and meetings (Nov 2026). Like the other tools
 * they call Metriq's API as the person, so the AI sees and changes only what the person could in
 * the app, with the same checks, history and alerts.
 */

type User = { id: string; role: Role; name: string }
const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
const fail = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true })
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

interface Me { id: string; name: string; role: Role; leadsRole?: 'MANAGER' | 'REP' | null; company?: { timeZone?: string } }
async function me(u: User): Promise<Me | null> {
  const r = await apiAs(u, 'GET', '/api/auth/me')
  return r.status === 200 ? (r.body as { user: Me }).user : null
}
const zoneOf = (m: Me | null) => m?.company?.timeZone || 'Asia/Karachi'

/** "YYYY-MM-DD HH:MM" (or "YYYY-MM-DDTHH:MM") on the company clock. */
function parseAt(v: unknown, zone: string): DateTime | null {
  const s = str(v).replace('T', ' ')
  if (!/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}$/.test(s)) return null
  const d = DateTime.fromFormat(s, 'yyyy-MM-dd H:mm', { zone })
  return d.isValid ? d : null
}

// ------------------------------------------------------------------ leads

interface MetaBiz { id: string; name: string; isActive: boolean; myRole: 'MANAGER' | 'REP' | null; members: { id: string; name: string; email: string; role: string }[]; tagList?: { label: string; color: string }[]; pipeline?: { key: string; label: string; open: boolean }[] }
interface LeadRowT {
  id: string; businessId: string; name: string; email: string | null; phone: string | null; organization: string | null; status: string; statusLabel?: string; source: string; createdAt: string; lastActivityAt: string
  assignee: { id: string; name: string } | null; message: string | null; late: string | null; utmCampaign: string | null; repeats: number; tags?: string[]
  value?: number | null; nextStep?: string | null; nextStepDate?: string | null; overdue?: boolean; owner?: string; callsCount?: number; lastCallAt?: string | null
  industry?: string | null; city?: string | null; state?: string | null; openTasks?: number
  // The CMR part (the Recycling flow), folded into the row by the API.
  jesseInputNeeded?: boolean; jesseAsk?: string | null; jesseDecision?: string | null; waitingDays?: number | null; meetingAt?: string | null; meetingOutcome?: string | null
  lbsPerMonth?: number | null; currentVendor?: string | null; paysToday?: number | null; decisionMaker?: string
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
/**
 * A status in the person's words ("follow up", "Closed Won", "won", "info sent") → the status keys of the businesses
 * that have it, for the API's comma list. Each business has its own pipeline (Lead Settings); a fixed list of six
 * statuses missed the Recycling (CMR) ones, so "how many are in Follow Up" could not be asked at all.
 */
export function statusKeys(businesses: MetaBiz[], given: string): { keys?: string; special?: 'open' | 'closed' | 'all'; error?: string } {
  const g = squash(given)
  if (!g || g === 'open' || g === 'active') return { special: 'open' }
  if (g === 'all' || g === 'any' || g === 'every') return { special: 'all' }
  if (g === 'closed' || g === 'inactive') return { special: 'closed' }
  const all = businesses.flatMap((b) => b.pipeline ?? [])
  const exact = all.filter((s) => squash(s.key) === g || squash(s.label) === g)
  const loose = exact.length ? exact : all.filter((s) => squash(s.key).includes(g) || squash(s.label).includes(g))
  const keys = [...new Set(loose.map((s) => s.key))]
  if (keys.length) return { keys: keys.join(',') }
  return { error: `No status "${given}". The statuses are: ${[...new Set(all.map((s) => s.label))].join(', ')} (or open, closed, all).` }
}
const labelOf = (businesses: MetaBiz[], key: string) => businesses.flatMap((b) => b.pipeline ?? []).find((s) => s.key === key)?.label ?? key

async function leadsMeta(u: User): Promise<{ meta?: { me: { id: string; admin: boolean }; businesses: MetaBiz[] }; error?: string }> {
  const r = await apiAs(u, 'GET', '/api/leads/meta')
  if (r.status === 403) return { error: `${apiError(r)}` }
  if (r.status >= 400) return { error: apiError(r) }
  return { meta: r.body as { me: { id: string; admin: boolean }; businesses: MetaBiz[] } }
}
function pickBiz(list: MetaBiz[], given: unknown): MetaBiz | null | 'many' {
  const g = str(given).toLowerCase()
  if (!g) return list.length === 1 ? list[0] : null
  const hits = list.filter((b) => b.id === str(given) || b.name.toLowerCase() === g)
  if (hits.length === 1) return hits[0]
  const loose = list.filter((b) => b.name.toLowerCase().includes(g))
  return loose.length === 1 ? loose[0] : loose.length ? 'many' : null
}
function pickPerson(biz: MetaBiz[], given: unknown): { id: string; name: string } | null {
  const g = str(given).toLowerCase()
  if (!g) return null
  const all = biz.flatMap((b) => b.members)
  return all.find((p) => p.id === str(given) || p.email.toLowerCase() === g || p.name.toLowerCase() === g) ?? all.find((p) => p.name.toLowerCase().includes(g)) ?? null
}
const ago = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3600_000
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`
}
const OWNER_WORDS: Record<string, string> = { REP: 'the rep', MANAGER: 'the manager', HEAD: 'the head of the business', COPY: 'the copywriter' }
function leadLine(l: LeadRowT, biz: Map<string, string>, zone = 'Asia/Karachi'): string {
  const d = (iso?: string | null) => (iso ? DateTime.fromISO(iso).setZone(zone).toFormat('d LLL yyyy') : null)
  return [
    `${l.name || l.organization || l.email || l.phone} [id ${l.id}]`,
    biz.get(l.businessId),
    l.organization && l.organization !== l.name ? l.organization : null,
    l.phone, l.email,
    (l.statusLabel ?? l.status) + (l.late ? ` (LATE: ${l.late === 'assign' ? 'not assigned in time' : 'not contacted in time'})` : ''),
    l.assignee ? `with ${l.assignee.name}` : 'not assigned',
    l.value != null ? `value ${l.value}` : null,
    l.nextStep || l.nextStepDate ? `next step${l.nextStep ? ` "${l.nextStep.slice(0, 100)}"` : ''}${l.nextStepDate ? ` on ${d(l.nextStepDate)}` : ''}${l.overdue ? ' (OVERDUE)' : ''}${l.owner && l.owner !== 'REP' ? `, on ${OWNER_WORDS[l.owner] ?? l.owner}` : ''}` : null,
    l.callsCount ? `${l.callsCount} call${l.callsCount === 1 ? '' : 's'}, last ${d(l.lastCallAt)}` : 'no calls yet',
    l.openTasks ? `${l.openTasks} open task${l.openTasks === 1 ? '' : 's'}` : null,
    [l.industry, l.city, l.state].filter(Boolean).join(', ') || null,
    l.lbsPerMonth != null ? `${l.lbsPerMonth} lbs/month` : null,
    l.currentVendor ? `vendor ${l.currentVendor}` : null,
    l.paysToday != null ? `paid ${l.paysToday} $/lb today` : null,
    l.decisionMaker && l.decisionMaker !== 'UNKNOWN' ? `decision maker: ${l.decisionMaker.toLowerCase()}` : null,
    l.jesseInputNeeded ? `WAITING on the head's decision${l.waitingDays != null ? ` for ${l.waitingDays} business day${l.waitingDays === 1 ? '' : 's'}` : ''}${l.jesseAsk ? `: "${l.jesseAsk.slice(0, 140)}"` : ''}` : null,
    l.jesseDecision ? `head decided ${l.jesseDecision.toLowerCase()}` : null,
    l.meetingAt ? `meeting ${DateTime.fromISO(l.meetingAt).setZone(zone).toFormat('d LLL yyyy HH:mm')}${l.meetingOutcome ? ` (${l.meetingOutcome.toLowerCase().replace(/_/g, ' ')})` : ''}` : null,
    `${l.source.toLowerCase()} ${d(l.createdAt)} (${ago(l.createdAt)})`,
    l.utmCampaign ? `campaign ${l.utmCampaign}` : null,
    l.tags?.length ? `tags ${l.tags.join(', ')}` : null,
    l.repeats ? `came back ${l.repeats}x` : null,
    l.message ? `"${l.message.replace(/\s+/g, ' ').slice(0, 140)}"` : null,
  ].filter(Boolean).join(' | ')
}

type Named = { name: string } | null
interface LeadPageT {
  lead: LeadRowT & {
    business: { name: string; kind?: string }; open?: boolean; mobile?: string | null; website?: string | null; jobTitle?: string | null; location?: string | null; sourceDetail?: string | null
    lostReason?: string | null; lostNote?: string | null; prohibited?: boolean; existingCustomer?: boolean
    material?: string[]; lbsPerShipment?: number | null; freight?: string; pickupCity?: string | null; decisionMakerName?: string | null; jesseComment?: string | null; nextShipmentDate?: string | null
    facts?: { label?: string; key?: string; done: boolean }[]; warnings?: { text: string }[]
    calls: { at: string; user: Named; direction: string; durationSec: number; disposition: string; summary: string; aiSummary?: string | null; outcome?: string | null }[]
    tasks: { title: string; notes?: string; dueAt: string; doneAt: string | null; outcome?: string | null; assignee: Named }[]
    comments: { createdAt: string; user: Named; body: string }[]
    contacts?: { name: string; role?: string | null; email?: string | null; phone?: string | null; decisionMaker?: boolean }[]
    events: { kind: string; text: string; createdAt: string; user: Named; toName?: string | null; data: { from?: string; to?: string } | null }[]
  }
  can?: { manage?: boolean; decide?: boolean }
  pipeline?: { key: string; label: string }[]
}
const human = (s: string) => s.toLowerCase().replace(/_/g, ' ')
/** One lead as a page of plain lines (the model lost the name and the calls in the raw JSON this used to be). */
export function leadPage(d: LeadPageT, zone = 'Asia/Karachi'): string {
  const l = d.lead
  const t = (iso?: string | null, withTime = false) => (iso ? DateTime.fromISO(iso).setZone(zone).toFormat(withTime ? 'd LLL yyyy HH:mm' : 'd LLL yyyy') : '')
  const stage = (k?: string) => (k ? d.pipeline?.find((s) => s.key === k)?.label ?? human(k) : '')
  const out: unknown[] = [
    `Lead [id ${l.id}]: ${l.name ? `contact person ${l.name}` : ''}${l.name && l.organization ? ' at ' : ''}${l.organization ? `the company ${l.organization}` : ''}${!l.name && !l.organization ? l.email || l.phone : ''}.`,
    `Business: ${l.business.name}. Stage: ${l.statusLabel ?? stage(l.status)}${l.open === false ? ' (closed)' : ''}. ${l.assignee ? `With ${l.assignee.name}.` : 'Not assigned to anyone.'}${l.value != null ? ` Value ${l.value}.` : ''}`,
    [l.jobTitle && `Job: ${l.jobTitle}`, l.phone && `Phone: ${l.phone}`, l.mobile && `Mobile: ${l.mobile}`, l.email && `Email: ${l.email}`, l.website && `Website: ${l.website}`].filter(Boolean).join('. ') || null,
    [l.industry && `Industry: ${l.industry}`, [l.city, l.state].filter(Boolean).join(', ') || l.location].filter(Boolean).join('. ') || null,
    `Came in by ${human(l.source)} on ${t(l.createdAt)}${l.sourceDetail ? ` (${l.sourceDetail})` : ''}${l.utmCampaign ? `, campaign ${l.utmCampaign}` : ''}. Last activity ${t(l.lastActivityAt, true)}.`,
    l.nextStep || l.nextStepDate ? `Next step: ${l.nextStep ?? ''}${l.nextStepDate ? ` on ${t(l.nextStepDate)}` : ''}${l.overdue ? ' (OVERDUE)' : ''}${l.owner ? `, on ${OWNER_WORDS[l.owner] ?? l.owner}` : ''}.` : 'No next step set.',
    l.tags?.length && `Tags: ${l.tags.join(', ')}.`,
    l.lostReason && `Lost because: ${l.lostReason}${l.lostNote ? ` (${l.lostNote})` : ''}.`,
    l.prohibited && 'On the Prohibited list: do not call.',
    l.existingCustomer && 'Already a customer.',
    l.message && `Their message: "${l.message.replace(/\s+/g, ' ').slice(0, 600)}"`,
  ]
  if (l.business.kind === 'CMR' || l.jesseInputNeeded != null) {
    out.push([
      l.decisionMaker && l.decisionMaker !== 'UNKNOWN' && `Decision maker: ${human(l.decisionMaker)}${l.decisionMakerName ? ` (${l.decisionMakerName})` : ''}`,
      l.material?.length && `Material: ${l.material.map(human).join(', ')}`,
      l.lbsPerMonth != null && `${l.lbsPerMonth} lbs a month`, l.lbsPerShipment != null && `${l.lbsPerShipment} lbs a shipment`,
      l.currentVendor && `Current vendor: ${l.currentVendor}`, l.paysToday != null && `Paid ${l.paysToday} $/lb today`,
      l.freight && l.freight !== 'UNKNOWN' && `Freight: ${human(l.freight)}`, l.pickupCity && `Pickup: ${l.pickupCity}`, l.nextShipmentDate && `Next shipment ${t(l.nextShipmentDate)}`,
    ].filter(Boolean).join('. ') || null)
    if (l.facts?.length) out.push(`Facts filled: ${l.facts.filter((f) => f.done).length} of ${l.facts.length}${l.facts.some((f) => !f.done) ? ` (missing: ${l.facts.filter((f) => !f.done).map((f) => f.label ?? f.key).join(', ')})` : ''}.`)
    if (l.jesseInputNeeded) out.push(`WAITING on the head's decision${l.waitingDays != null ? ` for ${l.waitingDays} business day${l.waitingDays === 1 ? '' : 's'}` : ''}${l.jesseAsk ? `. The question: "${l.jesseAsk}"` : ''}.`)
    if (l.jesseComment) out.push(`The head's latest comment: "${l.jesseComment.replace(/\s+/g, ' ').slice(0, 400)}"`)
    if (l.jesseDecision) out.push(`The head decided: ${human(l.jesseDecision)}.`)
    if (l.meetingAt) out.push(`Meeting: ${t(l.meetingAt, true)}${l.meetingOutcome ? `, outcome ${human(l.meetingOutcome)}` : ''}.`)
  }
  if (l.warnings?.length) out.push(`Warnings: ${l.warnings.map((w) => w.text).join(' ')}`)
  out.push(`\nCalls (${l.calls.length}, newest first):`, ...(l.calls.length ? l.calls.slice(0, 30).map((c) => `- ${t(c.at, true)}, ${c.user?.name ?? 'someone'}, ${c.direction === 'IN' ? 'they called' : 'we called'}, ${human(c.disposition)}${c.durationSec ? `, ${Math.round(c.durationSec / 60)} min` : ''}${c.outcome ? `, ${human(c.outcome)}` : ''}. ${c.summary || c.aiSummary ? `Summary written: "${(c.summary || c.aiSummary || '').replace(/\s+/g, ' ').slice(0, 500)}"` : 'No summary written.'}`) : ['- none yet']))
  const openT = l.tasks.filter((x) => !x.doneAt), doneT = l.tasks.filter((x) => x.doneAt)
  if (l.tasks.length) {
    out.push(`\nTasks: ${openT.length} open, ${doneT.length} done.`)
    for (const x of openT) out.push(`- OPEN: ${x.title}, due ${t(x.dueAt, true)}${new Date(x.dueAt) < new Date() ? ' (OVERDUE)' : ''}${x.assignee ? `, ${x.assignee.name}` : ''}${x.notes ? `: ${x.notes.slice(0, 200)}` : ''}`)
    for (const x of doneT.slice(0, 10)) out.push(`- done ${t(x.doneAt)}: ${x.title}${x.outcome ? ` (${x.outcome})` : ''}`)
  }
  if (l.contacts?.length) out.push(`\nOther people at the company:`, ...l.contacts.map((c) => `- ${[c.name, c.role, c.email, c.phone].filter(Boolean).join(', ')}${c.decisionMaker ? ' (decides)' : ''}`))
  if (l.comments.length) out.push(`\nComments (oldest first):`, ...l.comments.slice(-20).map((c) => `- ${t(c.createdAt, true)}, ${c.user?.name ?? 'someone'}: ${c.body.replace(/\s+/g, ' ').slice(0, 500)}`))
  out.push(`\nThis person ${d.can?.manage ? 'manages this business (can assign)' : 'works this lead (cannot assign)'}${d.can?.decide ? ' and decides on it as the head' : ''}.`)
  out.push(`History (newest first):`, ...l.events.slice(0, 40).map((e) => `- ${t(e.createdAt, true)} ${e.kind}${e.kind === 'STATUS' ? ` ${stage(e.data?.from)} -> ${stage(e.data?.to)}` : ''}${e.kind === 'ASSIGNED' ? (e.toName ? ` to ${e.toName}` : ' back to no one') : ''}${e.user ? ` by ${e.user.name}` : ''}${e.text ? `: ${e.text.replace(/\s+/g, ' ').slice(0, 400)}` : ''}`))
  return out.filter((x): x is string => typeof x === 'string' && x !== '').join('\n')
}

async function findLead(u: User, given: unknown): Promise<{ id?: string; error?: string }> {
  const g = str(given)
  if (!g) return { error: 'Say which lead: its id, email, phone or name.' }
  const direct = await apiAs(u, 'GET', `/api/leads/${encodeURIComponent(g)}`)
  if (direct.status === 200) return { id: g }
  const r = await apiAs(u, 'GET', '/api/leads', { query: { q: g, status: 'all' } })
  if (r.status >= 400) return { error: apiError(r) }
  const leads = (r.body as { leads: LeadRowT[] }).leads
  if (!leads.length) return { error: `No lead matches "${g}" among the leads this person can see.` }
  if (leads.length > 1) return { error: `"${g}" matches ${leads.length} leads: ${leads.slice(0, 5).map((l) => `${l.name || l.email} [id ${l.id}]`).join('; ')}. Use the id.` }
  return { id: leads[0].id }
}

export const WORK_TOOLS: DeptTool[] = [
  {
    name: 'leads_list',
    title: 'List leads',
    description: 'Lead Management (the CRM, its businesses and pipelines; not the Lead Dialer, whose calling lists are read with dialer_summary and dialer_leads): the leads this person can see (managers and heads: their whole business; reps: the leads given to them). Filter by business, status (any stage of the business, e.g. Follow Up, Info Sent, Closed Won), who has it, tag, where it came from, industry or segment, state, who the next step is on, waiting on the head (Jesse), overdue next steps, dates it came in, or words. Each lead shows its stage, person, value, next step, calls and (Recycling) pounds, vendor and the head\'s decision. The first line counts every stage. 50 a page.',
    inputSchema: {
      type: 'object',
      properties: {
        business: { type: 'string', description: 'Business name (e.g. "Recycle Technologies"); empty for all' },
        status: { type: 'string', description: 'A stage in any wording ("follow up", "Qualified", "won"), or "open" (default), "closed", "all"' },
        assignee: { type: 'string', description: 'Only when the question is about whose leads: "me" (they say "my leads"), "none" (not assigned yet) or a person\'s name. Leave empty for a business or a stage' },
        late: { type: 'boolean', description: 'Only new leads not assigned or not contacted in time' },
        waiting: { type: 'boolean', description: 'Only leads waiting on the head of the business (Jesse) to decide' },
        overdue: { type: 'boolean', description: 'Only open leads whose next step date has passed' },
        owner: { type: 'string', enum: ['rep', 'manager', 'head', 'copy'], description: 'Who the next step is on' },
        tag: { type: 'string', description: 'Only leads with this tag (e.g. Wholesale)' },
        source: { type: 'string', enum: ['form', 'phone', 'import', 'email'], description: 'Where it came from (website form, phone, file import, email)' },
        industry: { type: 'string', description: 'The lead\'s own industry or segment (not the business: use business for that)' },
        state: { type: 'string', description: 'US state, 2 letters (e.g. TX)' },
        from: { type: 'string', description: 'Came in on or after YYYY-MM-DD' },
        to: { type: 'string', description: 'Came in on or before YYYY-MM-DD' },
        sort: { type: 'string', enum: ['newest', 'oldest', 'activity', 'nextStep', 'calls', 'name', 'company'], description: 'Default newest' },
        search: { type: 'string', description: 'Words in the name, email, phone, company, website, city, vendor or message' },
        page: { type: 'number' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async run(u, a) {
      const [{ meta, error }, who] = await Promise.all([leadsMeta(u), me(u)])
      if (!meta) return fail(error!)
      if (!meta.businesses.length) return text('This person works no business in Lead Management (the CRM), so they have no leads there. If they call from the Lead Dialer, their leads are in it: use dialer_summary for counts and dialer_leads for lists.')
      const query: Record<string, string> = {}
      let scope = meta.businesses
      // A business's name sent as the industry ("recycling leads" → industry "Recycling" found another business's
      // lead whose industry is Recycling): when it names one of the businesses and no business was given, it is that.
      if (!str(a.business) && str(a.industry)) {
        const asBiz = pickBiz(meta.businesses, a.industry)
        if (asBiz && asBiz !== 'many') a = { ...a, business: asBiz.id, industry: '' }
      }
      if (str(a.business)) {
        const b = pickBiz(meta.businesses, a.business)
        if (!b || b === 'many') return fail(`Business "${str(a.business)}" ${b === 'many' ? 'matches several' : 'not found'}. Businesses: ${meta.businesses.map((x) => x.name).join(', ')}.`)
        query.business = b.id
        scope = [b]
      }
      const st = statusKeys(scope, str(a.status))
      if (st.error) return fail(st.error)
      if (st.special === 'closed') query.active = '0'
      else query.status = st.keys ?? st.special!
      const as = str(a.assignee).toLowerCase()
      if (as === 'me' || as === 'none') query.assignee = as
      else if (as) { const p = pickPerson(scope, a.assignee); if (!p) return fail(`No one called "${str(a.assignee)}" works these leads.`); query.assignee = p.id }
      if (a.late) query.late = '1'
      if (a.waiting) query.flag = '1'
      if (a.overdue) query.overdue = '1'
      if (str(a.owner)) query.owner = str(a.owner).toUpperCase()
      // The tag as the business spells it (the filter matches the exact label).
      if (str(a.tag)) query.tag = scope.flatMap((b) => b.tagList ?? []).find((t) => t.label.toLowerCase() === str(a.tag).toLowerCase())?.label ?? str(a.tag)
      if (str(a.source)) query.source = str(a.source).toUpperCase()
      if (str(a.industry)) query.industry = str(a.industry)
      if (str(a.state)) query.state = str(a.state).toUpperCase()
      for (const k of ['from', 'to'] as const) if (str(a[k])) { if (!/^\d{4}-\d{2}-\d{2}$/.test(str(a[k]))) return fail(`"${k}" must be YYYY-MM-DD.`); query[k] = str(a[k]) }
      if (str(a.sort)) query.sort = str(a.sort)
      if (str(a.search)) query.q = str(a.search)
      if (typeof a.page === 'number' && a.page > 1) query.page = String(Math.floor(a.page))
      type ListT = { leads: LeadRowT[]; total: number; page: number; pageSize: number; counts: { unassigned: number; mine: number; late: number; waiting: number; overdue: number; byStatus: Record<string, number> } }
      const r = await apiAs(u, 'GET', '/api/leads', { query })
      if (r.status >= 400) return fail(apiError(r))
      let d = r.body as ListT
      // The model often adds "me" to a manager's question about the business ("how many recycling leads are in Follow
      // Up" came back 0 from the manager's own leads). Nothing of their own: the business's leads, said plainly.
      let widened = ''
      if (!d.total && as === 'me' && scope.some((b) => b.myRole === 'MANAGER')) {
        const { assignee: _a, ...wide } = query
        const r2 = await apiAs(u, 'GET', '/api/leads', { query: wide })
        if (r2.status < 400 && (r2.body as ListT).total) { d = r2.body as ListT; widened = 'None of these leads are given to this person themself. Everyone\'s leads in the business they manage: ' }
      }
      const names = new Map(meta.businesses.map((b) => [b.id, b.name]))
      const stages = Object.entries(d.counts.byStatus).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${labelOf(scope, k)} ${n}`).join(', ')
      const shown = d.leads.length < d.total ? ` (showing ${(d.page - 1) * d.pageSize + 1} to ${(d.page - 1) * d.pageSize + d.leads.length}; ask for page ${d.page + 1} for more)` : ''
      return text([
        `${widened}${d.total} lead${d.total === 1 ? '' : 's'} match${d.total === 1 ? 'es' : ''}${shown}.`,
        !d.total && as === 'me' ? 'None in Lead Management (the CRM). If they call from the Lead Dialer, their own calling leads are there: dialer_summary / dialer_leads.' : '',
        `All the leads this person can see${query.business ? ' in this business' : ''}, by stage: ${stages || 'none'}. Open and not assigned ${d.counts.unassigned}; open and theirs ${d.counts.mine}; late ${d.counts.late}; waiting on the head ${d.counts.waiting}; next step overdue ${d.counts.overdue}.`,
        ...d.leads.map((l) => `- ${leadLine(l, names, zoneOf(who))}`),
      ].filter(Boolean).join('\n'))
    },
  },
  {
    name: 'lead_get',
    title: 'One lead',
    description: 'Lead Management (the CRM): everything about one lead, found by name, company, email or phone: who they are, the stage, who has it, value, next step, every call with what was said, tasks, other contacts, the thread with the head (Jesse), the Recycling facts (pounds, vendor, price, decision maker) and the full history.',
    inputSchema: { type: 'object', properties: { lead: { type: 'string', description: 'Lead id, email, phone, contact name or company name' } }, required: ['lead'], additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(u, a) {
      const f = await findLead(u, a.lead)
      if (!f.id) return fail(f.error!)
      const [r, who] = await Promise.all([apiAs(u, 'GET', `/api/leads/${encodeURIComponent(f.id)}`), me(u)])
      if (r.status >= 400) return fail(apiError(r))
      return text(leadPage(r.body as LeadPageT, zoneOf(who)))
    },
  },
  {
    name: 'lead_update',
    title: 'Work a lead',
    description: 'Lead Management, as the person: log a call or an email (counts as contact; a New lead becomes Contacted), add a note, change the status (CONTACTED, QUALIFIED, WON, LOST with a reason, SPAM), or (managers) give the lead to someone or take it back.',
    inputSchema: {
      type: 'object',
      properties: {
        lead: { type: 'string', description: 'Lead id, email, phone or name' },
        action: { type: 'string', enum: ['call', 'email', 'note', 'status', 'assign'] },
        text: { type: 'string', description: 'What was said (call/email), the note, or the reason it was lost' },
        status: { type: 'string', description: 'status: a stage of the lead\'s business in any wording (New, Contacted, Qualified, Won, Lost, Follow Up, Info Sent, Closed Won...)' },
        assignee: { type: 'string', description: 'assign: a person\'s name or email, "me", or "none" to take it back' },
      },
      required: ['lead', 'action'],
      additionalProperties: false,
    },
    async run(u, a) {
      const f = await findLead(u, a.lead)
      if (!f.id) return fail(f.error!)
      const id = encodeURIComponent(f.id)
      const action = str(a.action)
      if (action === 'call') {
        // A call goes on the lead's call log (connected, with the summary), like one logged in the app.
        const r = await apiAs(u, 'POST', `/api/leads/${id}/calls`, { body: { disposition: 'CONNECTED', summary: str(a.text).slice(0, 5000) } })
        return r.status >= 400 ? fail(apiError(r)) : text('Call logged.')
      }
      if (action === 'email' || action === 'note') {
        const r = await apiAs(u, 'POST', `/api/leads/${id}/events`, { body: { kind: action.toUpperCase(), text: str(a.text).slice(0, 5000) } })
        return r.status >= 400 ? fail(apiError(r)) : text(action === 'note' ? 'Note added.' : 'Email logged.')
      }
      if (action === 'status') {
        if (!str(a.status)) return fail('Give the status.')
        // The stage in the business's own words: the lead's business decides which key "won" or "follow up" is.
        const [{ meta, error }, one] = await Promise.all([leadsMeta(u), apiAs(u, 'GET', `/api/leads/${id}`)])
        if (!meta) return fail(error!)
        const bizId = (one.body as { lead?: { businessId?: string } }).lead?.businessId
        const st = statusKeys(meta.businesses.filter((b) => !bizId || b.id === bizId), str(a.status))
        if (st.error) return fail(st.error)
        if (!st.keys || st.keys.includes(',')) return fail(`Say one stage, not "${str(a.status)}".`)
        const s = st.keys
        const r = await apiAs(u, 'PATCH', `/api/leads/${id}`, { body: { status: s, ...(s.endsWith('LOST') && str(a.text) ? { lostReason: str(a.text).slice(0, 300) } : {}) } })
        return r.status >= 400 ? fail(apiError(r)) : text(`Status set to ${s}.`)
      }
      if (action === 'assign') {
        const g = str(a.assignee).toLowerCase()
        let assigneeId: string | null = null
        if (g === 'me') assigneeId = u.id
        else if (g && g !== 'none') {
          const { meta, error } = await leadsMeta(u)
          if (!meta) return fail(error!)
          const p = pickPerson(meta.businesses, a.assignee)
          if (!p) return fail(`No one called "${str(a.assignee)}" works these leads.`)
          assigneeId = p.id
        }
        const r = await apiAs(u, 'POST', `/api/leads/${id}/assign`, { body: { assigneeId } })
        return r.status >= 400 ? fail(apiError(r)) : text(assigneeId ? 'Assigned; they were told.' : 'Taken back: not assigned now.')
      }
      return fail('Pick an action: call, email, note, status or assign.')
    },
  },
  {
    name: 'lead_add',
    title: 'Add a lead',
    description: 'Lead Management: add a lead from a phone call or a meeting, as the person. A rep\'s new lead is theirs; a manager can leave it unassigned or give it to someone.',
    inputSchema: {
      type: 'object',
      properties: {
        business: { type: 'string', description: 'Business name (needed when the person works for more than one)' },
        name: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, company: { type: 'string' }, location: { type: 'string' },
        message: { type: 'string', description: 'What they need' },
        assign_to: { type: 'string', description: 'Managers: "me", "none", or a person\'s name' },
      },
      additionalProperties: false,
    },
    async run(u, a) {
      const { meta, error } = await leadsMeta(u)
      if (!meta) return fail(error!)
      const active = meta.businesses.filter((b) => b.isActive)
      const b = pickBiz(active, a.business)
      if (!b || b === 'many') return fail(`Say which business: ${active.map((x) => x.name).join(', ') || 'none set up'}.`)
      let assignTo: string | null | undefined
      const g = str(a.assign_to).toLowerCase()
      if (g === 'me') assignTo = 'me'
      else if (g === 'none') assignTo = null
      else if (g) { const p = pickPerson([b], a.assign_to); if (!p) return fail(`No one called "${str(a.assign_to)}" works ${b.name} leads.`); assignTo = p.id }
      const r = await apiAs(u, 'POST', '/api/leads', { body: { businessId: b.id, name: str(a.name), phone: str(a.phone), email: str(a.email), organization: str(a.company), location: str(a.location), message: str(a.message), ...(assignTo !== undefined ? { assignTo } : {}) } })
      if (r.status >= 400) return fail(apiError(r))
      return text(`Lead added to ${b.name} [id ${(r.body as { lead: { id: string } }).lead.id}].`)
    },
  },

  // ------------------------------------------------------------------ My To-Do

  {
    name: 'todo_list',
    title: 'My to-dos',
    description: 'My To-Do: the person\'s to-do items for a day (default today), a week or a month, with their status.',
    inputSchema: {
      type: 'object',
      properties: { from: { type: 'string', description: 'YYYY-MM-DD (default today)' }, to: { type: 'string', description: 'YYYY-MM-DD (default same as from)' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async run(u, a) {
      const zone = zoneOf(await me(u))
      const today = DateTime.now().setZone(zone).toISODate()!
      const from = /^\d{4}-\d{2}-\d{2}$/.test(str(a.from)) ? str(a.from) : today
      const to = /^\d{4}-\d{2}-\d{2}$/.test(str(a.to)) ? str(a.to) : from
      const r = await apiAs(u, 'GET', '/api/worklog', { query: { from, to } })
      if (r.status >= 400) return fail(apiError(r))
      const entries = (r.body as { entries: { id: string; title: string; status: string; period: string; date?: string; periodStart?: string; tag?: string | null; blocked?: boolean }[] }).entries
      if (!entries.length) return text(`No to-dos from ${from} to ${to}.`)
      return text(entries.map((e) => `- [${e.status === 'DONE' ? 'x' : e.status === 'IN_PROGRESS' ? '~' : ' '}] ${e.title.replace(/\s+/g, ' ').slice(0, 300)} (${e.period.toLowerCase()} ${e.periodStart ?? e.date ?? ''}${e.tag ? `, #${e.tag}` : ''}${e.blocked ? ', blocked' : ''}) [id ${e.id}]`).join('\n'))
    },
  },
  {
    name: 'todo_add',
    title: 'Add to-dos',
    description: 'My To-Do: add one or more items (one per line) for today or another day, week or month.',
    inputSchema: {
      type: 'object',
      properties: {
        items: { type: 'string', description: 'One to-do per line' },
        date: { type: 'string', description: 'YYYY-MM-DD (default today)' },
        period: { type: 'string', enum: ['DAY', 'WEEK', 'MONTH'], description: 'Default DAY' },
        tag: { type: 'string' },
      },
      required: ['items'],
      additionalProperties: false,
    },
    async run(u, a) {
      const zone = zoneOf(await me(u))
      const date = /^\d{4}-\d{2}-\d{2}$/.test(str(a.date)) ? str(a.date) : DateTime.now().setZone(zone).toISODate()!
      const lines = str(a.items).split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean).slice(0, 50)
      if (!lines.length) return fail('Give at least one item.')
      let ok = 0
      const errors: string[] = []
      for (const title of lines) {
        const r = await apiAs(u, 'POST', '/api/worklog', { body: { title: title.slice(0, 3000), date, period: str(a.period) || 'DAY', ...(str(a.tag) ? { tag: str(a.tag).slice(0, 40) } : {}) } })
        // Counted only when Metriq returns the saved item (never "added" on a reply that saved nothing).
        const saved = r.status === 201 && !!(r.body as { entry?: { id?: string } } | null)?.entry?.id
        if (!saved) errors.push(`${title.slice(0, 60)}: ${r.status >= 400 ? apiError(r) : `not saved (Metriq answered ${r.status})`}`); else ok++
      }
      return errors.length ? fail(`Added ${ok}. Not added: ${errors.join('; ')}`) : text(`Added ${ok} to-do${ok === 1 ? '' : 's'} for ${date}.`)
    },
  },
  {
    name: 'todo_update',
    title: 'Update a to-do',
    description: 'My To-Do: mark an item done, in progress or planned, or change its text. Use todo_list for the id.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, status: { type: 'string', enum: ['PLANNED', 'IN_PROGRESS', 'DONE'] }, title: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
    async run(u, a) {
      const body: Record<string, unknown> = {}
      if (str(a.status)) body.status = str(a.status)
      if (str(a.title)) body.title = str(a.title).slice(0, 3000)
      if (!Object.keys(body).length) return fail('Give a status or new text.')
      const r = await apiAs(u, 'PATCH', `/api/worklog/${encodeURIComponent(str(a.id))}`, { body })
      return r.status >= 400 ? fail(apiError(r)) : text('Updated.')
    },
  },

  // ------------------------------------------------------------------ meetings

  {
    name: 'meetings_list',
    title: 'My meetings',
    description: 'Meetings on the person\'s calendar between two dates (default the next 7 days), with who is invited.',
    inputSchema: { type: 'object', properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(u, a) {
      const zone = zoneOf(await me(u))
      const from = /^\d{4}-\d{2}-\d{2}$/.test(str(a.from)) ? DateTime.fromISO(str(a.from), { zone }) : DateTime.now().setZone(zone).startOf('day')
      const to = /^\d{4}-\d{2}-\d{2}$/.test(str(a.to)) ? DateTime.fromISO(str(a.to), { zone }).endOf('day') : from.plus({ days: 7 }).endOf('day')
      const r = await apiAs(u, 'GET', '/api/meetings', { query: { from: from.toUTC().toISO()!, to: to.toUTC().toISO()! } })
      if (r.status >= 400) return fail(apiError(r))
      const list = (r.body as { meetings: { id: string; title: string; agenda?: string; startsAt: string; endsAt: string; cancelledAt?: string | null; attendees?: { name: string }[]; organizer?: { name: string } }[] }).meetings
      if (!list.length) return text('No meetings in that time.')
      // The agenda is the notes a person writes on the calendar event: without it "what notes did I put on my calendar" had no answer.
      return text(list.map((m) => `- ${DateTime.fromISO(m.startsAt).setZone(zone).toFormat('ccc d LLL HH:mm')}-${DateTime.fromISO(m.endsAt).setZone(zone).toFormat('HH:mm')} ${m.title}${m.cancelledAt ? ' (CANCELLED)' : ''}${m.attendees?.length ? ` with ${m.attendees.map((x) => x.name).join(', ')}` : ''}${m.agenda?.trim() ? ` | notes on it: ${m.agenda.replace(/\s+/g, ' ').trim().slice(0, 600)}` : ' | no notes on it'} [id ${m.id}]`).join('\n') + `\nTimes are ${zone}.`)
    },
  },
  {
    name: 'meeting_schedule',
    title: 'Schedule a meeting',
    description: 'Put a meeting on the calendar as the person and invite people by name (they get the invite and a reminder). Time is the company\'s clock.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        start: { type: 'string', description: 'YYYY-MM-DD HH:MM on the company clock' },
        minutes: { type: 'number', description: 'Length in minutes (default 30)' },
        people: { type: 'array', items: { type: 'string' }, description: 'Names or emails to invite' },
        agenda: { type: 'string' },
      },
      required: ['title', 'start'],
      additionalProperties: false,
    },
    async run(u, a) {
      const zone = zoneOf(await me(u))
      const start = parseAt(a.start, zone)
      if (!start) return fail('Give the start as YYYY-MM-DD HH:MM.')
      const minutes = typeof a.minutes === 'number' && a.minutes > 0 ? Math.min(720, Math.round(a.minutes)) : 30
      const ids: string[] = []
      const missing: string[] = []
      for (const who of Array.isArray(a.people) ? a.people.slice(0, 50) : []) {
        const q = str(who)
        if (!q) continue
        const r = await apiAs(u, 'GET', '/api/chat/users', { query: { q } })
        const users = r.status === 200 ? (r.body as { users: { id: string; name: string; email?: string }[] }).users : []
        const hit = users.find((x) => x.name.toLowerCase() === q.toLowerCase() || x.email?.toLowerCase() === q.toLowerCase()) ?? (users.length === 1 ? users[0] : null)
        if (hit) ids.push(hit.id); else missing.push(users.length > 1 ? `${q} (several: ${users.slice(0, 4).map((x) => x.name).join(', ')})` : q)
      }
      if (missing.length) return fail(`Could not tell who these are: ${missing.join('; ')}. Use full names or emails.`)
      const r = await apiAs(u, 'POST', '/api/meetings', { body: { title: str(a.title).slice(0, 120), agenda: str(a.agenda).slice(0, 5000), startsAt: start.toUTC().toISO(), endsAt: start.plus({ minutes }).toUTC().toISO(), attendeeIds: ids } })
      if (r.status >= 400) return fail(apiError(r))
      return text(`Scheduled "${str(a.title)}" on ${start.toFormat('ccc d LLL HH:mm')} (${zone}) for ${minutes} minutes${ids.length ? `, ${ids.length} invited` : ''}.`)
    },
  },
]

/** Lines for metriq_guide. */
export const LEADS_GUIDE = [
  'Leads (the CRM, Lead Management): leads_list (filters: business, any stage of the business, assignee, waiting on the head, overdue, owner, tag, source, industry, state, dates, search; its first line counts every stage), lead_get for one lead and its history, lead_update to log a call or email, add a note, change status or (managers) assign, lead_add for a phone lead.',
]
export const WORK_GUIDE = [
  'My To-Do: todo_list, todo_add (one per line), todo_update (done / in progress / text).',
  'Meetings: meetings_list, meeting_schedule (invite people by name).',
  'Daily Report: /api/daily-report/forms (my forms), /api/daily-report/forms/FORM_ID/entry?date=YYYY-MM-DD (my entry), /api/daily-report/forms/FORM_ID/team?date=YYYY-MM-DD (team leads)',
]

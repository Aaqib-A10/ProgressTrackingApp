// The owner console's API (erp, step 0). Its own small fetch: a 401 here means "sign in to the
// owner console", never the company sign in, so it does not use the app's api wrapper.
export class OwnerApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/owner${path}`, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    let msg = res.statusText
    try { msg = ((await res.json()) as { error?: string }).error ?? msg } catch { /* not JSON */ }
    throw new OwnerApiError(msg || `Request failed (${res.status})`, res.status)
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
}

export const ownerErr = (e: unknown, fallback = 'Something went wrong') => (e instanceof OwnerApiError ? e.message : fallback)

export type CompanyStatus = 'TRIAL' | 'ACTIVE' | 'SUSPENDED'
export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_ON_COMPANY' | 'RESOLVED'
export type TicketPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'

export interface OwnerCompany {
  id: string; name: string; slug: string; kind: 'TEAM' | 'PERSONAL'; timeZone: string; status: CompanyStatus; plan: string; planLabel?: string; helpEnabled: boolean
  supportAccessUntil?: string | null
  createdAt: string; home: boolean; people: number; peopleTotal: number; inToday: number; lastActiveAt: string | null; openTickets: number
}
export interface TicketRow {
  id: string; number: number; subject: string; status: TicketStatus; priority: TicketPriority; userName: string; userEmail: string
  company: { id: string; name: string }; replies: number; createdAt: string; updatedAt: string
}
export interface TicketDetail extends TicketRow {
  body: string; pageUrl: string | null; userAgent: string | null; resolvedAt: string | null
  messages: { id: string; fromOwner: boolean; authorName: string; body: string; createdAt: string }[]
  errors: { id: string; message: string; route: string | null; source: string; count: number; lastSeenAt: string; state: string }[]
}
export interface OwnerHome {
  counts: { companies: number; trials: number; people: number; inToday: number; openTickets: number; urgentTickets: number; errors24h: number }
  tickets: { id: string; number: number; subject: string; company: string; status: TicketStatus; priority: TicketPriority; updatedAt: string }[]
  signInAlerts: { at: string; action: string; ip: string | null }[]
}
export interface FlagOverride { companyId: string; companyName: string; enabled: boolean; updatedAt: string; updatedBy: string | null }
export interface OwnerFlag {
  key: string; label: string; description: string; scope: 'company' | 'platform'; enabled: boolean; isDefault: boolean; defaultValue: boolean
  updatedAt: string | null; updatedBy: string | null; overrides: FlagOverride[]
}
/** A switch as one company has it: own = its own setting (null = follows the all-companies one). */
export interface CompanyFlag { key: string; label: string; description: string; enabled: boolean; own: boolean | null; allCompanies: boolean; updatedAt: string | null; updatedBy: string | null }
export interface CompanyUsage {
  plan: string
  people: { used: number; limit: number | null }
  storage: { usedBytes: number; limitBytes: number | null }
  aiHours: { used: number; limit: number | null }
}
export interface CompanyModule { key: string; label: string; on: boolean; byPlan: boolean; set: 'on' | 'off' | null }
export interface PlanOption { key: string; label: string; people: number | null; storageGb: number | null; aiHours: number | null; sellable: boolean }
export interface ActivityRow { id: string; at: string; action: string; by: string; company: string | null; target: string | null; detail: unknown; ip: string | null }

export type ErrorState = 'OPEN' | 'RESOLVED' | 'IGNORED'
export type ErrorSource = 'SERVER' | 'BROWSER' | 'JOB' | 'SLOW'
export interface OwnerErrorRow {
  id: string; source: ErrorSource; message: string; route: string | null; status: number | null; count: number; people: number; state: ErrorState
  firstSeenAt: string; lastSeenAt: string; reopenedAt: string | null; companies: string[]
}
export interface OwnerErrorPerson { id: string; name: string; company: string | null }
export interface OwnerErrorDetail extends Omit<OwnerErrorRow, 'people'> {
  stack: string | null; resolvedAt: string | null; people: OwnerErrorPerson[]; hours: number[]
  events: { id: string; at: string; user: OwnerErrorPerson | null; url: string | null; status: number | null; durationMs: number | null; meta: unknown }[]
}

export interface SellerDetails { name: string; address: string | null; taxId: string | null; email: string | null; fromConsole: boolean }
/** A notice from Metriq: who it can go to, and the last ones sent. */
export interface OwnerNotice {
  people: number
  companies: { id: string; name: string; people: number }[]
  sent: { id: string; at: string; title: string; body: string; people: number; to: string }[]
}

export interface OwnerSettings {
  seller: SellerDetails
  payments: { provider: string | null; label: string | null; test: boolean; configured: { stripe: boolean; paddle: boolean } }
  signIn: { open: boolean; google: boolean; microsoft: boolean }
}

export interface OwnerInvite { id: string; code: string; note: string; maxUses: number; uses: number; expiresAt: string | null; revokedAt: string | null; createdAt: string; link: string; state: 'open' | 'used' | 'expired' | 'withdrawn' }

export const ownerApi = {
  login: (email: string, password: string) => call<{ needCode: boolean; ticket?: string; owner?: { name: string; email: string } }>('POST', '/login', { email, password }),
  code: (ticket: string, code: string) => call<{ owner: { name: string; email: string } }>('POST', '/login/code', { ticket, code }),
  logout: () => call<void>('POST', '/logout'),
  me: () => call<{ owner: { id: string; name: string; email: string } }>('GET', '/me'),
  home: () => call<OwnerHome>('GET', '/home'),
  companies: () => call<{ companies: OwnerCompany[] }>('GET', '/companies'),
  company: (id: string) => call<{
    company: OwnerCompany; usage: CompanyUsage; modules: CompanyModule[]; plans: PlanOption[]; people: { id: string; name: string; email: string; role: string }[]
    billing: { state: string; trialEndsAt: string | null; subscription: { plan: string; interval: string; status: string; provider: string; currentPeriodEnd: string; cancelAtPeriodEnd: boolean } | null; invoices: { id: string; number: number; amountCents: number; currency: string; status: string; createdAt: string }[] }
    tickets: TicketRow[]; activity: { at: string; action: string; by: string; detail: unknown }[]
  }>('GET', `/companies/${id}`),
  /** A payment made outside the app (bank transfer, local wallet): the plan runs a month or a year further. */
  recordPayment: (id: string, input: { plan: string; interval: 'month' | 'year'; amount: number; currency: string; paidOn?: string }) => call<{ paidThrough: string }>('POST', `/companies/${id}/payment`, input),
  updateCompany: (id: string, input: { name?: string; status?: CompanyStatus; helpEnabled?: boolean; plan?: string; module?: { key: string; on: boolean | null } }) => call<{ company: OwnerCompany }>('PATCH', `/companies/${id}`, input),
  exportUrl: (id: string) => `/api/owner/companies/${id}/export`,
  removeCompany: (id: string, confirm: string) => call<void>('DELETE', `/companies/${id}`, { confirm }),
  helpSignIn: (id: string, userId: string) => call<{ ok: true; until: string; go: string }>('POST', `/companies/${id}/help-sign-in`, { userId }),
  tickets: (status = 'open') => call<{ tickets: TicketRow[] }>('GET', `/support?status=${encodeURIComponent(status)}`),
  ticket: (id: string) => call<{ ticket: TicketDetail }>('GET', `/support/${id}`),
  reply: (id: string, body: string, status?: TicketStatus) => call<{ ticket: TicketDetail }>('POST', `/support/${id}/reply`, { body, status }),
  updateTicket: (id: string, input: { status?: TicketStatus; priority?: TicketPriority }) => call<{ ticket: TicketDetail }>('PATCH', `/support/${id}`, input),
  flags: () => call<{ flags: OwnerFlag[] }>('GET', '/flags'),
  // Sign-up by invite link, while sign-up is closed to everyone else.
  invites: () => call<{ invites: OwnerInvite[]; openToAll: boolean }>('GET', '/invites'),
  createInvite: (input: { note: string; maxUses?: number; days?: number | null }) => call<{ invite: OwnerInvite }>('POST', '/invites', input),
  withdrawInvite: (id: string) => call<{ invite: OwnerInvite }>('POST', `/invites/${id}/withdraw`),
  setFlag: (key: string, enabled: boolean) => call<{ flags: OwnerFlag[] }>('PATCH', `/flags/${key}`, { enabled }),
  companyFlags: (id: string) => call<{ flags: CompanyFlag[] }>('GET', `/companies/${id}/flags`),
  setCompanyFlag: (id: string, key: string, enabled: boolean | null) => call<{ flags: CompanyFlag[]; all: OwnerFlag[] }>('PATCH', `/companies/${id}/flags/${key}`, { enabled }),
  activity: (q = '') => call<{ activity: ActivityRow[] }>('GET', `/activity?q=${encodeURIComponent(q)}`),
  errors: (f: { state: string; since: string; q: string }) => call<{ errors: OwnerErrorRow[] }>('GET', `/errors?${new URLSearchParams(f)}`),
  error: (id: string) => call<{ error: OwnerErrorDetail; brief: string | null }>('GET', `/errors/${id}`),
  setErrorState: (id: string, state: ErrorState) => call<{ ok: true }>('PATCH', `/errors/${id}`, { state }),
  settings: () => call<OwnerSettings>('GET', '/settings'),
  saveSeller: (input: { name: string; address: string; taxId: string; email: string }) => call<{ seller: SellerDetails }>('PUT', '/settings/seller', input),
  // One notification from Metriq to everyone in one company (companyId), or in every company (null).
  notice: () => call<OwnerNotice>('GET', '/notice'),
  sendNotice: (input: { title: string; body: string; companyId: string | null }) => call<OwnerNotice & { reached: number }>('POST', '/notice', input),
}

export const STATUS_LABEL: Record<TicketStatus, string> = { OPEN: 'New', IN_PROGRESS: 'Working on it', WAITING_ON_COMPANY: 'Waiting for them', RESOLVED: 'Solved' }
export const PRIORITY_LABEL: Record<TicketPriority, string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent' }

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, Navigate, useLocation, useNavigate, useParams, useRoutes } from 'react-router-dom'
import { Building2, LayoutDashboard, LifeBuoy, ScrollText, LogOut, AlertTriangle, ArrowLeft, Search, ExternalLink, Activity, Menu, ChevronDown, Users, UserCheck, Bug, ToggleRight, Copy, Check, RotateCcw, EyeOff, Settings as SettingsIcon, CreditCard, KeyRound, Receipt, Megaphone } from 'lucide-react'
import { Badge, type BadgeTone } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { useToast } from '../../components/ui/Toast'
import { TextField, PasswordField } from '../../components/ui/Input'
import { Toggle } from '../../components/ui/Toggle'
import { StatCard } from '../../components/StatCard'
import { cn } from '../../lib/cn'
import metriqLogo from '../../assets/metriq-logo.svg'
import metriqLogoDark from '../../assets/metriq-logo-dark.svg'
import {
  ownerApi, ownerErr, OwnerApiError, STATUS_LABEL, PRIORITY_LABEL,
  type OwnerCompany, type OwnerHome, type OwnerSettings, type OwnerNotice, type OwnerErrorRow, type OwnerErrorDetail, type ErrorState, type ErrorSource, type OwnerFlag, type CompanyFlag, type TicketRow, type TicketDetail, type TicketStatus, type TicketPriority, type ActivityRow,
  type OwnerInvite,
} from '../../lib/ownerApi'

/**
 * The owner console (erp, step 0): where Metriq is run as a business. Only the owner signs in
 * here (password + authenticator code); company people, Super Admins included, cannot.
 * /owner/login, /owner (home), /owner/companies, /owner/support, /owner/activity.
 */

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—')
const inputCls = 'h-10 w-full rounded-btn border border-line bg-card px-3 text-body-md text-ink focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10'
const STATUS_TONE: Record<TicketStatus, BadgeTone> = { OPEN: 'warning', IN_PROGRESS: 'primary', WAITING_ON_COMPANY: 'neutral', RESOLVED: 'success' }
const PRIORITY_TONE: Record<TicketPriority, BadgeTone> = { LOW: 'neutral', NORMAL: 'neutral', HIGH: 'warning', URGENT: 'danger' }
const COMPANY_TONE: Record<OwnerCompany['status'], BadgeTone> = { TRIAL: 'accent', ACTIVE: 'success', SUSPENDED: 'danger' }

export default function OwnerApp() {
  const { pathname } = useLocation()
  if (pathname === '/owner/login') return <OwnerLogin />
  return <OwnerShell />
}

// ------------------------------------------------------------------ sign in

function OwnerLogin() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [ticket, setTicket] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(''); setBusy(true)
    try {
      if (!ticket) {
        const r = await ownerApi.login(email, password)
        // Password only, unless the phone code was switched on (then a second step asks for it).
        if (!r.needCode || !r.ticket) { navigate('/owner', { replace: true }); return }
        setTicket(r.ticket); setPassword('')
      } else {
        await ownerApi.code(ticket, code)
        navigate('/owner', { replace: true })
      }
    } catch (err) {
      setError(ownerErr(err))
      if (err instanceof OwnerApiError && ticket && /sign in again|too long/i.test(err.message)) { setTicket(null); setCode('') }
    } finally { setBusy(false) }
  }

  return (
    <div className="grid min-h-screen bg-card lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* Left: the owner's side of Metriq. Dark in both themes, quiet moving lines, no fake data. */}
      <aside className="relative hidden overflow-hidden bg-[#0b1020] text-white lg:flex lg:flex-col">
        <OwnerLines />
        <div className="relative flex items-center gap-3 px-12 pt-10">
          <img src={metriqLogoDark} alt="Metriq" className="h-6 w-auto" />
          <span className="h-4 w-px bg-white/20" />
          <span className="text-[13px] font-medium tracking-wide text-white/60">Owner console</span>
        </div>
        <div className="relative mt-auto px-12 pb-12">
          <p className="max-w-md text-[34px] font-semibold leading-[1.15] tracking-[-0.02em]">
            Every company on Metriq, <span className="text-white/45">run from one place.</span>
          </p>
          <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-white/55">
            {['Companies', 'Support', 'Switches', 'Activity log'].map((x) => (
              <li key={x} className="flex items-center gap-2"><span className="h-1 w-1 rounded-full bg-[#818cf8]" />{x}</li>
            ))}
          </ul>
        </div>
      </aside>

      {/* Right: the form */}
      <main className="relative flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <img src={metriqLogo} alt="Metriq" className="h-6 w-auto lg:invisible dark:hidden" />
          <Link to="/login" className="inline-flex items-center gap-1.5 text-[14px] text-ink-muted hover:text-ink"><ArrowLeft size={15} />Company sign in</Link>
        </div>
        <div className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-[400px]">
            <p className="text-[13px] font-semibold uppercase tracking-[0.12em] text-primary-ink">Owner access</p>
            <h1 className="mt-3 text-[32px] font-semibold leading-[1.15] tracking-[-0.02em] text-ink">{ticket ? 'One more step' : 'Sign in to the owner console'}</h1>
            <p className="mt-3 text-[15px] leading-6 text-ink-muted">{ticket ? 'Enter the 6 digit code from your phone app.' : 'Only the Metriq owner signs in here. Company people use the normal sign in.'}</p>
            <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
              {!ticket ? (
                <>
                  <TextField label="Email or username" type="text" placeholder="you@company.com or username" autoComplete="username" autoCapitalize="none" spellCheck={false}
                    className="!h-11 !text-[15px]" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
                  <PasswordField label="Password" placeholder="Your password" autoComplete="current-password" className="!h-11 !text-[15px]" value={password} onChange={(e) => setPassword(e.target.value)} />
                </>
              ) : (
                <TextField label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="!h-12 text-center !text-headline-md tracking-[0.4em]"
                  value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
              )}
              {error && <p className="rounded-btn bg-danger/10 px-3 py-2.5 text-body-sm text-danger-ink" role="alert">{error}</p>}
              <Button type="submit" size="lg" className="h-11 w-full text-[15px]" disabled={busy || (!ticket ? !email || !password : code.length !== 6)}>
                {busy ? 'Checking…' : ticket ? 'Verify and sign in' : 'Sign in'}
              </Button>
            </form>
            <p className="mt-8 border-t border-line pt-5 text-[13px] leading-5 text-ink-faint">Every owner sign in is recorded with its time and address. Five wrong tries lock it for 15 minutes.</p>
          </div>
        </div>
      </main>
    </div>
  )
}

/** Slow, quiet flowing lines for the owner sign in panel (decoration only; still for reduced motion). */
function OwnerLines() {
  const lines = Array.from({ length: 28 }, (_, i) => {
    const y = 250 + i * 13
    const bend = 140 + i * 9
    return `M -40 ${y} C 220 ${y - bend * 0.35}, 420 ${y + bend * 0.55}, 760 ${y - 60 + i * 6}`
  })
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 720 900" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="owner-line" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#818cf8" stopOpacity="0" />
          <stop offset="0.45" stopColor="#818cf8" stopOpacity="0.55" />
          <stop offset="1" stopColor="#2dd4bf" stopOpacity="0.15" />
        </linearGradient>
        <linearGradient id="owner-fade" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0.12" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.35" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.72" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.86" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id="owner-mask"><rect width="720" height="900" fill="url(#owner-fade)" /></mask>
        <radialGradient id="owner-glow" cx="0.75" cy="0.3" r="0.6">
          <stop offset="0" stopColor="#4f46e5" stopOpacity="0.35" />
          <stop offset="1" stopColor="#0b1020" stopOpacity="0" />
        </radialGradient>
        <style>{`
          .owner-path { stroke-dasharray: 6 10; animation: owner-flow 14s linear infinite; }
          @keyframes owner-flow { to { stroke-dashoffset: -320; } }
          @media (prefers-reduced-motion: reduce) { .owner-path { animation: none; } }
        `}</style>
      </defs>
      <rect width="720" height="900" fill="url(#owner-glow)" />
      <g mask="url(#owner-mask)">
      {lines.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="url(#owner-line)" strokeWidth={i % 4 === 0 ? 1.2 : 0.7} className={i % 3 === 0 ? 'owner-path' : undefined} style={i % 3 === 0 ? { animationDelay: `${-i * 0.7}s` } : undefined} />
      ))}
      </g>
    </svg>
  )
}

// ------------------------------------------------------------------ shell (same look as the app)

const NAV = [
  { to: '/owner', label: 'Home', icon: LayoutDashboard, end: true },
  { to: '/owner/companies', label: 'Companies', icon: Building2 },
  { to: '/owner/support', label: 'Support', icon: LifeBuoy },
  { to: '/owner/errors', label: 'Errors', icon: Bug },
  { to: '/owner/invites', label: 'Invites', icon: UserCheck },
  { to: '/owner/switches', label: 'Switches', icon: ToggleRight },
  { to: '/owner/activity', label: 'Activity log', icon: ScrollText },
  { to: '/owner/settings', label: 'Settings', icon: SettingsIcon },
]

function OwnerShell() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [owner, setOwner] = useState<{ name: string; email: string } | null>(null)
  const [checked, setChecked] = useState(false)
  const [navOpen, setNavOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => {
    ownerApi.me().then((r) => setOwner(r.owner)).catch(() => setOwner(null)).finally(() => setChecked(true))
  }, [])
  useEffect(() => { setNavOpen(false); setMenuOpen(false) }, [pathname])
  const routes = useRoutes([
    // Relative to /owner (this screen is mounted at /owner/*).
    { index: true, element: <OwnerHomePage /> },
    { path: 'companies', element: <CompaniesPage /> },
    { path: 'companies/:id', element: <CompanyPage /> },
    { path: 'support', element: <SupportPage /> },
    { path: 'support/:id', element: <TicketPage /> },
    { path: 'errors', element: <ErrorsPage /> },
    { path: 'errors/:id', element: <ErrorPage /> },
    { path: 'invites', element: <InvitesPage /> },
    { path: 'switches', element: <SwitchesPage /> },
    { path: 'switches/:id', element: <CompanySwitchesPage /> },
    { path: 'activity', element: <ActivityPage /> },
    { path: 'settings', element: <SettingsPage /> },
    { path: '*', element: <Navigate to="/owner" replace /> },
  ])
  if (!checked) return <div className="flex h-screen items-center justify-center bg-bg"><Activity size={26} className="animate-pulse text-primary-ink" /></div>
  if (!owner) return <Navigate to="/owner/login" replace />

  const signOut = async () => { await ownerApi.logout().catch(() => undefined); navigate('/owner/login', { replace: true }) }
  const initials = owner.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()
  const here = NAV.find((n) => (n.end ? pathname === n.to : pathname.startsWith(n.to)))

  return (
    <div className="flex h-screen overflow-hidden bg-bg">
      <div className={cn('fixed inset-0 z-40 bg-black/40 transition-opacity lg:hidden', navOpen ? 'opacity-100' : 'pointer-events-none opacity-0')} onClick={() => setNavOpen(false)} aria-hidden={!navOpen} />
      <div className={cn('fixed inset-y-0 left-0 z-50 transition-transform duration-200 ease-out lg:static lg:z-auto lg:translate-x-0', navOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0')}>
        <aside className="flex h-full w-[248px] shrink-0 flex-col border-r border-line bg-sidebar">
          <div className="flex h-[52px] items-center gap-2 px-4">
            <img src={metriqLogo} alt="Metriq" className="h-[22px] w-auto dark:hidden" />
            <img src={metriqLogoDark} alt="Metriq" className="hidden h-[22px] w-auto dark:block" />
            <Badge tone="primary" className="ml-auto">Owner</Badge>
          </div>
          <nav className="flex-1 overflow-y-auto px-2.5 pb-3 pt-2">
            <p className="flex h-6 items-center px-2 text-[11.5px] font-medium text-ink-faint">Owner console</p>
            <ul className="space-y-px">
              {NAV.map((n) => (
                <li key={n.to}>
                  <NavLink to={n.to} end={n.end} className={({ isActive }) => cn('flex h-[34px] items-center gap-2.5 rounded-md px-2 text-[13.5px] transition-colors', isActive ? 'bg-slate-200/70 font-medium text-ink' : 'text-ink-muted hover:bg-slate-200/45 hover:text-ink')}>
                    <n.icon size={16} className="shrink-0" />{n.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <div className="border-t border-line p-3">
            <div className="flex items-center gap-2.5 px-1">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[12px] font-semibold text-primary-ink">{initials}</span>
              <div className="min-w-0"><p className="truncate text-[13px] font-medium text-ink">{owner.name}</p><p className="truncate text-[12px] text-ink-muted">Metriq owner</p></div>
            </div>
          </div>
        </aside>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="relative z-30 flex h-[52px] shrink-0 items-center gap-2 border-b border-line bg-bg/85 px-2.5 backdrop-blur-md sm:px-4">
          <button onClick={() => setNavOpen((o) => !o)} className="rounded-btn p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink lg:hidden" aria-label="Open menu"><Menu size={18} /></button>
          <span className="text-[13.5px] font-medium text-ink">{here?.label ?? 'Owner console'}</span>
          <div className="relative ml-auto">
            <button onClick={() => setMenuOpen((o) => !o)} className="flex items-center gap-2 rounded-btn p-1 pr-1.5 hover:bg-slate-100" aria-label="Owner menu">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-[11.5px] font-semibold text-primary-ink">{initials}</span>
              <span className="hidden text-left sm:block"><span className="block text-[13px] font-medium leading-4 text-ink">{owner.name}</span><span className="block text-[11.5px] leading-4 text-ink-muted">Owner</span></span>
              <ChevronDown size={14} className="text-ink-muted" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-64 overflow-hidden rounded-card border border-line bg-card shadow-overlay">
                <div className="border-b border-line px-4 py-3"><p className="text-body-sm font-semibold text-ink">{owner.name}</p><p className="truncate text-body-sm text-ink-muted">{owner.email}</p></div>
                <button onClick={signOut} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-body-sm text-ink hover:bg-slate-50"><LogOut size={15} className="text-ink-muted" />Sign out</button>
              </div>
            )}
          </div>
        </header>
        <main className="flex-1 overflow-y-auto overscroll-contain p-4 sm:px-8 sm:py-7">{routes}</main>
      </div>
    </div>
  )
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const reload = useCallback(() => load().then((d) => { setData(d); setError('') }).catch((e) => {
    if (e instanceof OwnerApiError && e.status === 401) navigate('/owner/login', { replace: true })
    else setError(ownerErr(e, 'Could not load.'))
  }), deps) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void reload() }, [reload])
  return { data, error, reload, setData }
}

function Title({ children, sub, back }: { children: ReactNode; sub?: ReactNode; back?: string }) {
  return (
    <div className="mb-6">
      {back && <Link to={back} className="mb-2 inline-flex items-center gap-1 text-body-sm text-ink-muted hover:text-ink"><ArrowLeft size={14} />Back</Link>}
      <h1 className="text-headline-lg text-ink">{children}</h1>
      {sub && <p className="mt-0.5 text-body-md text-ink-muted">{sub}</p>}
    </div>
  )
}
const Panel = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={'rounded-card border border-line bg-card shadow-card ' + className}>{children}</div>
const PanelHead = ({ title, action }: { title: ReactNode; action?: ReactNode }) => (
  <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5"><h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>{action}</div>
)
const Empty = ({ children }: { children: ReactNode }) => <p className="px-5 py-12 text-center text-body-md text-ink-muted">{children}</p>
const Loading = ({ error }: { error?: string }) => (error ? <p className="text-body-md text-ink-muted">{error}</p> : <div className="flex h-64 items-center justify-center"><Activity size={26} className="animate-pulse text-primary-ink" /></div>)

// ------------------------------------------------------------------ home

function OwnerHomePage() {
  const { data, error } = useLoad<OwnerHome>(() => ownerApi.home())
  const companies = useLoad(() => ownerApi.companies())
  if (!data) return <Loading error={error} />
  const c = data.counts
  return (
    <>
      <Title sub="Every company on Metriq, their complaints and their health.">Home</Title>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <StatCard to="/owner/companies" label="Companies" value={c.companies} caption={c.trials ? `${c.trials} on trial` : 'Using Metriq'} icon={<Building2 size={16} />} />
        <StatCard to="/owner/companies" label="People" value={c.people} caption="Active accounts" icon={<Users size={16} />} />
        <StatCard to="/owner/companies" label="Checked in today" value={c.inToday} caption="Across all companies" icon={<UserCheck size={16} />} />
        <StatCard to="/owner/support" label="Open complaints" value={c.openTickets} caption={c.urgentTickets ? `${c.urgentTickets} high or urgent` : 'Nothing urgent'}
          icon={<LifeBuoy size={16} />} valueClassName={cn('text-metric-lg', c.urgentTickets > 0 && 'text-warning-ink')} />
        <StatCard to="/owner/errors?since=24h" label="Errors in 24 hours" value={c.errors24h} caption={c.errors24h ? 'Open to see each one' : 'All clear'} icon={<Bug size={16} />}
          valueClassName={cn('text-metric-lg', c.errors24h > 0 && 'text-danger-ink')} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2">
          <PanelHead title="Complaints waiting" action={<Link to="/owner/support" className="text-body-sm font-semibold text-primary-ink hover:underline">See all</Link>} />
          {data.tickets.length === 0 ? <Empty>No open complaints. When a company sends one from its Help button, it shows here.</Empty> : (
            <ul className="divide-y divide-line">
              {data.tickets.map((t) => (
                <li key={t.id}><Link to={`/owner/support/${t.id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-slate-50">
                  <span className="w-9 shrink-0 text-body-sm tabular-nums text-ink-muted">#{t.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body-md font-medium text-ink">{t.subject}</span>
                    <span className="block truncate text-body-sm text-ink-muted">{t.company} · {fmt(t.updatedAt)}</span>
                  </span>
                  <Badge tone={PRIORITY_TONE[t.priority]} className="hidden sm:inline-flex">{PRIORITY_LABEL[t.priority]}</Badge>
                  <Badge tone={STATUS_TONE[t.status]} className="shrink-0">{STATUS_LABEL[t.status]}</Badge>
                </Link></li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="space-y-6">
          <Panel>
            <PanelHead title="Companies" action={<Link to="/owner/companies" className="text-body-sm font-semibold text-primary-ink hover:underline">Open</Link>} />
            {!companies.data ? <Empty>Loading…</Empty> : (
              <ul className="divide-y divide-line">
                {companies.data.companies.map((co) => (
                  <li key={co.id}><Link to={`/owner/companies/${co.id}`} className="flex items-center gap-3 px-5 py-3.5 hover:bg-slate-50">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-card bg-primary/10 text-body-sm font-semibold text-primary-ink">{co.name.slice(0, 2).toUpperCase()}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-body-md font-medium text-ink">{co.name}</span><span className="block text-body-sm text-ink-muted">{co.kind === 'PERSONAL' ? 'Individual' : `${co.people} people`}{co.openTickets ? ` · ${co.openTickets} open` : ''}</span></span>
                    <Badge tone={COMPANY_TONE[co.status]}>{co.status === 'TRIAL' ? 'Trial' : co.status === 'ACTIVE' ? 'Active' : 'Suspended'}</Badge>
                  </Link></li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel>
            <PanelHead title="Owner sign in alerts" action={<span className="text-body-sm text-ink-muted">Last 7 days</span>} />
            {data.signInAlerts.length === 0 ? <Empty>No wrong tries.</Empty> : (
              <ul className="divide-y divide-line">
                {data.signInAlerts.map((a, i) => (
                  <li key={i} className="flex items-center gap-3 px-5 py-3 text-body-sm">
                    <AlertTriangle size={16} className={a.action === 'LOCKED' ? 'text-danger-ink' : 'text-warning-ink'} />
                    <span className="min-w-0 flex-1 text-ink">{a.action === 'LOCKED' ? 'Locked after 5 wrong tries' : 'Wrong password or code'}{a.ip ? <span className="text-ink-muted"> · {a.ip}</span> : null}</span>
                    <span className="shrink-0 text-ink-muted">{fmt(a.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}

// ------------------------------------------------------------------ companies

function CompaniesPage() {
  const { data, error } = useLoad(() => ownerApi.companies())
  if (!data) return <Loading error={error} />
  return (
    <>
      <Title sub="Every company and every individual using Metriq. New ones appear here once sign up is switched on.">Companies</Title>
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-body-md">
          <thead><tr className="border-b border-line text-left text-label-md uppercase text-ink-muted">
            <th className="px-5 py-3">Company</th><th className="px-3 py-2.5">Type</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">Plan</th>
            <th className="px-3 py-2.5 text-right">People</th><th className="px-3 py-2.5 text-right">In today</th><th className="px-3 py-2.5">Last active</th><th className="px-5 py-3 text-right">Open complaints</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {data.companies.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="px-5 py-4"><Link to={`/owner/companies/${c.id}`} className="font-medium text-ink hover:text-primary-ink">{c.name}</Link>{c.home && <span className="ml-2 text-[12px] text-ink-muted">company 1</span>}</td>
                <td className="px-3 py-4 text-ink-muted">{c.kind === 'PERSONAL' ? 'Individual' : 'Team'}</td>
                <td className="px-3 py-4"><Badge tone={COMPANY_TONE[c.status]}>{c.status === 'TRIAL' ? 'Trial' : c.status === 'ACTIVE' ? 'Active' : 'Suspended'}</Badge></td>
                <td className="px-3 py-4 capitalize text-ink-muted">{c.plan}</td>
                <td className="px-3 py-4 text-right tabular-nums">{c.people}</td>
                <td className="px-3 py-4 text-right tabular-nums">{c.inToday}</td>
                <td className="px-3 py-4 text-ink-muted">{fmt(c.lastActiveAt)}</td>
                <td className="px-5 py-4 text-right tabular-nums">{c.openTickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </>
  )
}

/** A company paid by bank transfer or a local wallet: record it here and their plan runs a month or a year further. */
function RecordPayment({ companyId, plans, plan, onDone }: { companyId: string; plans: { key: string; label: string }[]; plan: string; onDone: () => Promise<void> }) {
  const { addToast } = useToast()
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ plan: plans.some((p) => p.key === plan) ? plan : plans[0]?.key ?? '', interval: 'month' as 'month' | 'year', amount: '', currency: 'USD', paidOn: new Date().toISOString().slice(0, 10) })
  const [busy, setBusy] = useState(false)
  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const r = await ownerApi.recordPayment(companyId, { plan: f.plan, interval: f.interval, amount: Number(f.amount), currency: f.currency.trim(), paidOn: f.paidOn || undefined })
      await onDone()
      setOpen(false)
      addToast({ type: 'success', message: `Recorded. Their plan is paid until ${new Date(r.paidThrough).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}.` })
    } catch (err) { addToast({ type: 'error', message: ownerErr(err) }) } finally { setBusy(false) }
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="text-body-sm font-semibold text-primary-ink hover:underline">Record a payment made outside the app (bank transfer)</button>
  const small = inputCls + ' !h-9 !w-auto'
  return (
    <form onSubmit={save} className="space-y-3 rounded-btn border border-line bg-bg p-3">
      <p className="text-body-sm text-ink">They paid by bank transfer or a local wallet. Their plan runs one more month or year from the date already paid for, an invoice marked paid is kept, and their admins get an email.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-body-sm text-ink-muted">Plan<select className={small + ' ml-1.5'} value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })}>{plans.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
        <label className="text-body-sm text-ink-muted">For<select className={small + ' ml-1.5'} value={f.interval} onChange={(e) => setF({ ...f, interval: e.target.value as 'month' | 'year' })}><option value="month">1 month</option><option value="year">1 year</option></select></label>
        <label className="text-body-sm text-ink-muted">Amount<input className={small + ' ml-1.5 !w-28'} type="number" min="0" step="0.01" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="29" /></label>
        <label className="text-body-sm text-ink-muted">Currency<input className={small + ' ml-1.5 !w-20 uppercase'} maxLength={3} required value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} placeholder="USD" /></label>
        <label className="text-body-sm text-ink-muted">Paid on<input className={small + ' ml-1.5'} type="date" value={f.paidOn} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setF({ ...f, paidOn: e.target.value })} /></label>
      </div>
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={busy || !f.plan || !(Number(f.amount) > 0) || !/^[A-Za-z]{3}$/.test(f.currency.trim())}>{busy ? 'Recording…' : 'Record payment'}</Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  )
}

function CompanyPage() {
  const { id = '' } = useParams()
  const { addToast } = useToast()
  const { data, error, setData } = useLoad(() => ownerApi.company(id), [id])
  const [busy, setBusy] = useState(false)
  if (!data) return <Loading error={error} />
  const c = data.company
  async function patch(input: Parameters<typeof ownerApi.updateCompany>[1], ok: string) {
    setBusy(true)
    try { await ownerApi.updateCompany(c.id, input); setData(await ownerApi.company(c.id)); addToast({ type: 'success', message: ok }) }
    catch (e) { addToast({ type: 'error', message: ownerErr(e) }) } finally { setBusy(false) }
  }
  const u = data.usage
  return (
    <>
      <Title back="/owner/companies" sub={c.home ? 'Company 1: the team Metriq was built with. It always stays active and is never billed.' : `Joined ${fmt(c.createdAt)}`}>{c.name}</Title>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {[['People', c.people], ['Checked in today', c.inToday], ['Open complaints', c.openTickets], ['Plan', c.plan]].map(([l, v]) => (
          <Panel key={String(l)} className="p-5"><p className="text-[13px] font-medium text-ink-muted">{l}</p><p className="mt-2.5 text-metric-lg capitalize tabular-nums text-ink">{v}</p></Panel>
        ))}
      </div>
      <Panel className="mt-6 divide-y divide-line">
        <div className="flex flex-wrap items-center gap-4 px-5 py-5">
          <div className="min-w-0 flex-1">
            <p className="text-body-md font-semibold text-ink">Help button</p>
            <p className="text-body-sm text-ink-muted">{c.helpEnabled ? 'On: their people can send complaints and questions to you from inside Metriq.' : 'Off: their people do not see a Help button.'}</p>
          </div>
          <Button size="sm" variant={c.helpEnabled ? 'secondary' : 'primary'} disabled={busy} onClick={() => patch({ helpEnabled: !c.helpEnabled }, c.helpEnabled ? 'Help button switched off.' : 'Help button switched on.')}>
            {c.helpEnabled ? 'Switch off' : 'Switch on'}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-4 px-5 py-5">
          <div className="min-w-0 flex-1">
            <p className="text-body-md font-semibold text-ink">Status</p>
            <p className="text-body-sm text-ink-muted">{c.home ? '99 Technologies cannot be suspended.' : c.status === 'SUSPENDED' ? 'Suspended: nobody in this company can sign in.' : 'Active.'}</p>
          </div>
          {!c.home && (
            <Button size="sm" variant={c.status === 'SUSPENDED' ? 'primary' : 'danger'} disabled={busy}
              onClick={() => patch({ status: c.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED' }, c.status === 'SUSPENDED' ? 'Reactivated.' : 'Suspended.')}>
              {c.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
            </Button>
          )}
        </div>
      </Panel>
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel>
          <PanelHead title="Plan and what they use" />
          <div className="space-y-4 px-5 pb-5">
            <div className="flex flex-wrap items-center gap-3">
              <select className={inputCls + ' !w-auto'} value={c.plan} disabled={busy || c.home} onChange={(e) => patch({ plan: e.target.value }, 'Plan changed.')} aria-label="Plan">
                {data.plans.filter((p) => p.sellable || p.key === c.plan).map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
              <span className="text-body-sm text-ink-muted">{c.home ? 'No limits, never billed.' : 'Billing changes this when they pay; you can set it by hand too.'}</span>
            </div>
            {!c.home && (
              <p className="text-body-sm text-ink">
                <span className="font-semibold">Billing:</span>{' '}
                {({ trial: 'Free trial', trial_ended: 'Trial ended (read-only)', active: 'Paying', canceling: 'Cancelled, runs to the end of the period', past_due: data.billing.subscription?.provider === 'manual' ? 'Paid-for date passed (7 days to renew)' : 'Payment failed (7 days to fix)', locked: 'Payment failed for over 7 days (read-only)', ended: 'Plan ended (read-only)', free: 'No plan', internal: 'Never billed' } as Record<string, string>)[data.billing.state] ?? data.billing.state}
                {data.billing.subscription && ` · ${data.billing.subscription.plan} ${data.billing.subscription.interval === 'year' ? 'yearly' : 'monthly'} · ${data.billing.subscription.provider === 'manual' ? 'paid until' : data.billing.subscription.cancelAtPeriodEnd ? 'ends' : 'renews'} ${new Date(data.billing.subscription.currentPeriodEnd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}${data.billing.subscription.provider === 'test' ? ' (test)' : data.billing.subscription.provider === 'manual' ? ' (paid outside the app)' : ''}`}
                {data.billing.trialEndsAt && ` · trial ends ${new Date(data.billing.trialEndsAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`}
                {data.billing.invoices.length > 0 && <span className="block text-ink-muted">Last invoices: {data.billing.invoices.slice(0, 3).map((i) => `#${i.number} ${(i.amountCents / 100).toFixed(2)} ${i.currency} ${i.status.toLowerCase()}`).join(' · ')}</span>}
              </p>
            )}
            {!c.home && <RecordPayment companyId={c.id} plans={data.plans.filter((p) => p.sellable)} plan={c.plan} onDone={async () => setData(await ownerApi.company(c.id))} />}
            <Meter label="People" used={u.people.used} limit={u.people.limit} show={(n) => String(n)} />
            <Meter label="Files" used={u.storage.usedBytes} limit={u.storage.limitBytes} show={bytes} />
            <Meter label="AI meeting notes this month" used={u.aiHours.used} limit={u.aiHours.limit} show={(n) => `${n} h`} />
          </div>
        </Panel>
        <Panel>
          <PanelHead title="Parts of Metriq" />
          <p className="-mt-1 px-5 pb-3 text-body-sm text-ink-muted">What comes with their plan, and parts you switched on or off for them.</p>
          <ul className="divide-y divide-line border-t border-line">
            {data.modules.map((m) => (
              <li key={m.key} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <span className="min-w-0 flex-1 text-body-md text-ink">{m.label}{m.byPlan && <span className="ml-2 text-[12px] text-ink-faint">not in plan</span>}</span>
                <Segmented disabled={busy} label={m.label}
                  value={m.set === null ? 'plan' : m.set}
                  options={[['plan', c.home ? 'On' : `Plan (${m.byPlan ? 'off' : 'on'})`], ['on', 'On'], ['off', 'Off']].filter(([v]) => !(c.home && v === 'on')) as [string, string][]}
                  onChange={(v) => patch({ module: { key: m.key, on: v === 'plan' ? null : v === 'on' } }, `${m.label} ${v === 'plan' ? 'follows the plan' : v === 'on' ? 'switched on' : 'switched off'}.`)} />
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <HelpSignIn company={c} people={data.people} />
      <CompanySwitches companyId={c.id} />
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel>
          <PanelHead title="Their complaints" />
          {data.tickets.length === 0 ? <Empty>None yet.</Empty> : (
            <ul className="divide-y divide-line">{data.tickets.map((t) => (
              <li key={t.id}><Link to={`/owner/support/${t.id}`} className="flex items-center gap-3 px-5 py-3.5 text-body-md hover:bg-slate-50">
                <span className="tabular-nums text-ink-muted">#{t.number}</span><span className="min-w-0 flex-1 truncate text-ink">{t.subject}</span><Badge tone={STATUS_TONE[t.status]} className="shrink-0">{STATUS_LABEL[t.status]}</Badge>
              </Link></li>
            ))}</ul>
          )}
        </Panel>
        <Panel>
          <PanelHead title="Changes made by you" />
          {data.activity.length === 0 ? <Empty>No changes yet.</Empty> : (
            <ul className="divide-y divide-line">{data.activity.map((a, i) => (
              <li key={i} className="flex gap-3 px-5 py-3 text-body-sm"><span className="w-28 shrink-0 text-ink-muted">{fmt(a.at)}</span><span className="text-ink">{describe(a.action, a.detail)}</span></li>
            ))}</ul>
          )}
        </Panel>
      </div>
    </>
  )
}

const bytes = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`)

function Meter({ label, used, limit, show }: { label: string; used: number; limit: number | null; show: (n: number) => string }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-body-sm"><span className="text-ink">{label}</span><span className="tabular-nums text-ink-muted">{show(used)}{limit === null ? ' · no limit' : ` of ${show(limit)}`}</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className={cn('h-full rounded-full', pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-primary')} style={{ width: `${limit === null ? 0 : Math.max(pct, used > 0 ? 2 : 0)}%` }} /></div>
    </div>
  )
}

/** Help sign-in: open their Metriq as one of their people, only while their Super Admin allows it. */
function HelpSignIn({ company, people }: { company: OwnerCompany; people: { id: string; name: string; email: string; role: string }[] }) {
  const { addToast } = useToast()
  const [userId, setUserId] = useState(people[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState('')
  async function go() {
    setBusy(true)
    try { const r = await ownerApi.helpSignIn(company.id, userId); window.location.assign(r.go) }
    catch (e) { addToast({ type: 'error', message: ownerErr(e) }); setBusy(false) }
  }
  async function remove() {
    setBusy(true)
    try { await ownerApi.removeCompany(company.id, confirm); addToast({ type: 'success', message: `${company.name} removed.` }); window.location.assign('/owner/companies') }
    catch (e) { addToast({ type: 'error', message: ownerErr(e) }); setBusy(false) }
  }
  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-2">
      <Panel>
        <PanelHead title="Help sign-in" />
        <div className="space-y-3 px-5 pb-5">
          {company.supportAccessUntil ? (
            <>
              <p className="text-body-sm text-ink-muted">Allowed by their Super Admin until {fmt(company.supportAccessUntil)}. You see Metriq as that person, for at most an hour; they see a banner, and it is in their activity log. Finance stays closed.</p>
              <div className="flex flex-wrap gap-2">
                <select className={inputCls + ' !w-auto min-w-[220px]'} value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Person">
                  {people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.role.replace('_', ' ').toLowerCase()})</option>)}
                </select>
                <Button size="sm" disabled={busy || !userId} onClick={go}>Open their Metriq</Button>
              </div>
            </>
          ) : <p className="text-body-sm text-ink-muted">Not allowed now. Their Super Admin can allow it for a day, three days or a week in Company settings, when they ask for help.</p>}
        </div>
      </Panel>
      <Panel>
        <PanelHead title="Their data" />
        <div className="space-y-4 px-5 pb-5">
          <div className="flex flex-wrap items-center gap-3">
            <a href={ownerApi.exportUrl(company.id)} download><Button size="sm" variant="secondary">Download all their data</Button></a>
            <span className="text-body-sm text-ink-muted">One file with every record (no passwords). Logged.</span>
          </div>
          {!company.home && (
            <div className="rounded-btn border border-danger/30 bg-danger/5 p-3">
              <p className="text-body-sm font-semibold text-danger-ink">Remove {company.name}</p>
              <p className="mt-0.5 text-body-sm text-ink-muted">Everything they have in Metriq, files too, is gone for good. Download it first. Type the company name to remove it.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <input className={inputCls + ' !h-9 max-w-[240px]'} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={company.name} aria-label="Company name to confirm" />
                <Button size="sm" variant="danger" disabled={busy || confirm.trim() !== company.name} onClick={remove}>Remove for good</Button>
              </div>
            </div>
          )}
        </div>
      </Panel>
    </div>
  )
}

/** Switches for one company: follow the all-companies setting, or on / off just for them. */
function CompanySwitches({ companyId }: { companyId: string }) {
  const { addToast } = useToast()
  const { data, error, setData } = useLoad(() => ownerApi.companyFlags(companyId), [companyId])
  const [busy, setBusy] = useState<string | null>(null)
  async function set(f: CompanyFlag, enabled: boolean | null) {
    setBusy(f.key)
    try {
      const r = await ownerApi.setCompanyFlag(companyId, f.key, enabled)
      setData({ flags: r.flags })
      addToast({ type: 'success', message: enabled === null ? `${f.label} now follows the setting for all companies.` : `${f.label} ${enabled ? 'on' : 'off'} for this company. It takes effect within a minute.` })
    } catch (e) { addToast({ type: 'error', message: ownerErr(e) }) } finally { setBusy(null) }
  }
  return (
    <Panel className="mt-6">
      <PanelHead title="Switches for this company" />
      <p className="-mt-1 px-5 pb-3 text-body-sm text-ink-muted">Show a part of Metriq to this company and not to others. "All companies" follows the setting on the Switches page.</p>
      {!data ? <Loading error={error} /> : (
        <ul className="divide-y divide-line border-t border-line">
          {data.flags.map((f) => (
            <li key={f.key} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-body-md font-semibold text-ink">{f.label}</p>
                  <Badge tone={f.enabled ? 'success' : 'danger'}>{f.enabled ? 'On' : 'Off'}</Badge>
                  {f.own !== null && <Badge tone="accent">Set for this company</Badge>}
                </div>
                <p className="mt-1 text-body-sm text-ink-muted">{f.description}</p>
              </div>
              <Segmented
                disabled={busy === f.key}
                value={f.own === null ? 'all' : f.own ? 'on' : 'off'}
                options={[['all', `All companies (${f.allCompanies ? 'on' : 'off'})`], ['on', 'On'], ['off', 'Off']]}
                onChange={(v) => set(f, v === 'all' ? null : v === 'on')}
                label={f.label}
              />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function Segmented<T extends string>({ value, options, onChange, disabled, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-btn border border-line bg-slate-50 p-0.5">
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} disabled={disabled || value === v} onClick={() => onChange(v)}
          className={cn('rounded-[6px] px-3 py-1.5 text-body-sm font-medium transition-colors disabled:cursor-default', value === v ? 'bg-card text-ink shadow-sm' : 'text-ink-muted hover:text-ink')}>
          {l}
        </button>
      ))}
    </div>
  )
}

// ------------------------------------------------------------------ support

function SupportPage() {
  const [filter, setFilter] = useState('open')
  const { data, error } = useLoad(() => ownerApi.tickets(filter), [filter])
  return (
    <>
      <Title sub="Complaints and questions sent from the Help button inside each company's Metriq.">Support</Title>
      <div className="mb-3 flex flex-wrap gap-1">
        {([['open', 'Open'], ['OPEN', 'New'], ['IN_PROGRESS', 'Working on it'], ['WAITING_ON_COMPANY', 'Waiting for them'], ['RESOLVED', 'Solved'], ['all', 'All']] as const).map(([v, l]) => (
          <button key={v} type="button" onClick={() => setFilter(v)} className={'rounded-full px-3 py-1.5 text-body-sm font-medium ' + (filter === v ? 'bg-ink text-card' : 'bg-slate-100 text-ink-muted hover:bg-slate-200')}>{l}</button>
        ))}
      </div>
      {!data ? <Loading error={error} /> : (
        <Panel>
          {data.tickets.length === 0 ? <Empty>Nothing here.</Empty> : (
            <ul className="divide-y divide-line">
              {data.tickets.map((t: TicketRow) => (
                <li key={t.id}><Link to={`/owner/support/${t.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 hover:bg-slate-50">
                  <span className="text-body-sm tabular-nums text-ink-muted">#{t.number}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-body-md font-medium text-ink">{t.subject}</span>
                    <span className="text-body-sm text-ink-muted">{t.company.name} · {t.userName} · {fmt(t.updatedAt)}{t.replies ? ` · ${t.replies} ${t.replies === 1 ? 'message' : 'messages'}` : ''}</span></span>
                  <Badge tone={PRIORITY_TONE[t.priority]} className="hidden sm:inline-flex">{PRIORITY_LABEL[t.priority]}</Badge>
                  <Badge tone={STATUS_TONE[t.status]} className="shrink-0">{STATUS_LABEL[t.status]}</Badge>
                </Link></li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </>
  )
}

function TicketPage() {
  const { id = '' } = useParams()
  const { addToast } = useToast()
  const { data, error, setData } = useLoad(() => ownerApi.ticket(id), [id])
  const [reply, setReply] = useState('')
  const [solve, setSolve] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!data) return <Loading error={error} />
  const t: TicketDetail = data.ticket
  async function send() {
    if (!reply.trim()) return
    setBusy(true)
    try { const r = await ownerApi.reply(t.id, reply.trim(), solve ? 'RESOLVED' : undefined); setData(r); setReply(''); setSolve(false); addToast({ type: 'success', message: 'Reply sent. They see it in their bell.' }) }
    catch (e) { addToast({ type: 'error', message: ownerErr(e) }) } finally { setBusy(false) }
  }
  async function change(input: { status?: TicketStatus; priority?: TicketPriority }) {
    try { setData(await ownerApi.updateTicket(t.id, input)) } catch (e) { addToast({ type: 'error', message: ownerErr(e) }) }
  }
  return (
    <>
      <Title back="/owner/support" sub={<>#{t.number} · {t.company.name} · {t.userName} ({t.userEmail}) · {fmt(t.createdAt)}</>}>{t.subject}</Title>
      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <div className="space-y-3">
          <Panel className="p-4"><p className="whitespace-pre-wrap text-body-md text-ink">{t.body}</p></Panel>
          {t.messages.map((m) => (
            <div key={m.id} className={'rounded-card border p-4 ' + (m.fromOwner ? 'ml-8 border-primary/20 bg-primary/5' : 'mr-8 border-line bg-card')}>
              <p className="mb-1 text-body-sm text-ink-muted"><span className="font-semibold text-ink">{m.authorName}</span> · {fmt(m.createdAt)}</p>
              <p className="whitespace-pre-wrap text-body-md text-ink">{m.body}</p>
            </div>
          ))}
          <Panel className="p-4">
            <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={4} placeholder="Write your reply…" className={inputCls + ' h-auto py-2'} aria-label="Reply" />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-body-sm text-ink"><input type="checkbox" checked={solve} onChange={(e) => setSolve(e.target.checked)} />Mark as solved</label>
              <Button className="ml-auto" size="sm" onClick={send} disabled={busy || !reply.trim()}>{busy ? 'Sending…' : 'Send reply'}</Button>
            </div>
          </Panel>
        </div>
        <div className="space-y-3">
          <Panel className="space-y-3 p-4">
            <label className="block"><span className="mb-1 block text-body-sm font-semibold text-ink">Status</span>
              <select aria-label="Status" className={inputCls} value={t.status} onChange={(e) => change({ status: e.target.value as TicketStatus })}>
                {(Object.keys(STATUS_LABEL) as TicketStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select></label>
            <label className="block"><span className="mb-1 block text-body-sm font-semibold text-ink">Priority</span>
              <select aria-label="Priority" className={inputCls} value={t.priority} onChange={(e) => change({ priority: e.target.value as TicketPriority })}>
                {(Object.keys(PRIORITY_LABEL) as TicketPriority[]).map((s) => <option key={s} value={s}>{PRIORITY_LABEL[s]}</option>)}
              </select></label>
          </Panel>
          <Panel className="space-y-1 p-4 text-body-sm">
            <p className="font-semibold text-ink">Where they were</p>
            <p className="break-all text-ink-muted">{t.pageUrl ?? '—'}</p>
            <p className="pt-2 font-semibold text-ink">Browser</p>
            <p className="break-all text-ink-muted">{t.userAgent ?? '—'}</p>
          </Panel>
          <Panel className="p-4 text-body-sm">
            <p className="mb-2 font-semibold text-ink">Errors they hit (24 hours before)</p>
            {t.errors.length === 0 ? <p className="text-ink-muted">None recorded.</p> : (
              <ul className="space-y-2">{t.errors.map((e) => (
                <li key={e.id}><p className="text-ink">{e.message}</p><p className="text-ink-muted">{e.route ?? e.source} · {e.count}× · {e.state === 'RESOLVED' ? 'fixed' : 'open'}</p></li>
              ))}</ul>
            )}
            <a href="/app/admin/health" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-primary-ink">System Health <ExternalLink size={12} /></a>
          </Panel>
        </div>
      </div>
    </>
  )
}

// ------------------------------------------------------------------ activity

const ACTIONS: Record<string, string> = {
  LOGIN: 'Signed in', LOGOUT: 'Signed out', LOGIN_FAILED: 'Wrong password or code', LOCKED: 'Sign in locked (5 wrong tries)',
  OWNER_CREATED: 'Owner account created', PASSWORD_CHANGED: 'Password changed', CODE_RESET: 'Authenticator key changed', UNLOCKED: 'Sign in unlocked',
  COMPANY_UPDATE: 'Company changed', TICKET_REPLY: 'Replied to a complaint', TICKET_UPDATE: 'Complaint updated',
  SWITCH: 'Switch changed', CODE_OFF: 'Phone code switched off',
  PAYMENT_RECORDED: 'Payment recorded (paid outside the app)', INVITE_CREATED: 'Sign-up invite made', INVITE_WITHDRAWN: 'Sign-up invite withdrawn', INVITE_USED: 'Company started from an invite',
}
function describe(action: string, detail: unknown): string {
  const base = ACTIONS[action] ?? action
  const d = detail as { after?: Record<string, unknown> } | null
  const sw = detail as { key?: string; after?: unknown } | null
  if (action === 'SWITCH' && sw && typeof sw.after === 'boolean') return `${base}: ${sw.after ? 'on' : 'off'}`
  if (action === 'COMPANY_UPDATE' && d?.after) {
    return `${base}: ${Object.entries(d.after).map(([k, v]) => (k === 'helpEnabled' ? `Help button ${v ? 'on' : 'off'}` : `${k} ${String(v)}`)).join(', ')}`
  }
  return base
}

function ActivityPage() {
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  useEffect(() => { const t = window.setTimeout(() => setTerm(q), 300); return () => window.clearTimeout(t) }, [q])
  const { data, error } = useLoad(() => ownerApi.activity(term), [term])
  const rows = useMemo(() => data?.activity ?? [], [data])
  return (
    <>
      <Title sub="Every owner sign in and every change made from this console, kept for good.">Activity log</Title>
      <div className="relative mb-3 max-w-sm">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search action, company or address…" className={inputCls + ' pl-9'} />
      </div>
      {!data ? <Loading error={error} /> : (
        <Panel className="overflow-x-auto">
          {rows.length === 0 ? <Empty>Nothing yet.</Empty> : (
            <table className="w-full min-w-[640px] text-body-md">
              <thead><tr className="border-b border-line text-left text-label-md uppercase text-ink-muted"><th className="px-5 py-3">When</th><th className="px-3 py-2.5">What</th><th className="px-3 py-2.5">Company</th><th className="px-3 py-2.5">On</th><th className="px-5 py-3">Address</th></tr></thead>
              <tbody className="divide-y divide-line">
                {rows.map((a: ActivityRow) => (
                  <tr key={a.id}><td className="whitespace-nowrap px-5 py-3.5 text-ink-muted">{fmt(a.at)}</td><td className="px-3 py-3.5 text-ink">{describe(a.action, a.detail)}</td>
                    <td className="px-3 py-3.5 text-ink-muted">{a.company ?? '—'}</td><td className="px-3 py-3.5 text-ink-muted">{a.target ?? '—'}</td><td className="px-5 py-3.5 tabular-nums text-ink-muted">{a.ip ?? '—'}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )}
    </>
  )
}

// ------------------------------------------------------------------ sign-up invites

/**
 * Invites: let chosen companies sign up while "New companies can sign up" is off. Make a link, send it yourself
 * (email, WhatsApp); it works for the number of companies you set, until the day you set, or until you withdraw it.
 */
function InvitesPage() {
  const { addToast } = useToast()
  const { data, error, setData } = useLoad(() => ownerApi.invites(), [])
  const [f, setF] = useState({ note: '', maxUses: '1', days: '30' })
  const [busy, setBusy] = useState(false)
  async function create(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const r = await ownerApi.createInvite({ note: f.note.trim(), maxUses: Number(f.maxUses) || 1, days: f.days ? Number(f.days) : null })
      if (data) setData({ ...data, invites: [r.invite, ...data.invites] })
      setF({ ...f, note: '' })
      await navigator.clipboard.writeText(r.invite.link).then(() => addToast({ type: 'success', message: 'Invite made. The link is copied: paste it to them.' })).catch(() => addToast({ type: 'success', message: 'Invite made. Copy its link below.' }))
    } catch (err) { addToast({ type: 'error', message: ownerErr(err) }) } finally { setBusy(false) }
  }
  async function withdraw(i: OwnerInvite) {
    if (!window.confirm(`Withdraw the invite for "${i.note}"? The link stops working. Companies already started with it stay.`)) return
    try { const r = await ownerApi.withdrawInvite(i.id); if (data) setData({ ...data, invites: data.invites.map((x) => (x.id === i.id ? r.invite : x)) }) } catch (err) { addToast({ type: 'error', message: ownerErr(err) }) }
  }
  const copy = (i: OwnerInvite) => navigator.clipboard.writeText(i.link).then(() => addToast({ type: 'success', message: 'Link copied.' })).catch(() => addToast({ type: 'error', message: 'Could not copy. Select the link and copy it.' }))
  const tone: Record<OwnerInvite['state'], BadgeTone> = { open: 'success', used: 'neutral', expired: 'warning', withdrawn: 'danger' }
  const small = inputCls + ' !h-9'
  return (
    <>
      <Title sub="Let chosen companies sign up while sign-up is closed to everyone else. You send the link yourself.">Invites</Title>
      {data?.openToAll && <p className="mb-3 rounded-btn border border-primary/20 bg-primary/5 px-3 py-2 text-body-sm text-ink">Sign-up is open to everyone right now (the switch "New companies can sign up" is on), so nobody needs an invite. Invites matter again when you turn it off.</p>}
      <Panel className="mb-4">
        <PanelHead title="New invite" />
        <form onSubmit={create} className="flex flex-wrap items-end gap-3 px-5 pb-5">
          <label className="min-w-[220px] flex-1 text-body-sm text-ink-muted">Who is it for<input className={small + ' mt-1'} required minLength={2} maxLength={120} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. Ali at Northwind Traders" /></label>
          <label className="text-body-sm text-ink-muted">Companies it can start<input className={small + ' mt-1 !w-28'} type="number" min={1} max={500} value={f.maxUses} onChange={(e) => setF({ ...f, maxUses: e.target.value })} /></label>
          <label className="text-body-sm text-ink-muted">Works for<select className={small + ' mt-1 !w-36'} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })}><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="">No last day</option></select></label>
          <Button type="submit" disabled={busy || f.note.trim().length < 2}>{busy ? 'Making…' : 'Make invite link'}</Button>
        </form>
      </Panel>
      {!data ? <Loading error={error} /> : (
        <Panel className="overflow-x-auto">
          {data.invites.length === 0 ? <Empty>No invites yet.</Empty> : (
            <table className="w-full min-w-[720px] text-body-md">
              <thead><tr className="border-b border-line text-left text-label-md uppercase text-ink-muted"><th className="px-5 py-3">For</th><th className="px-3 py-2.5">Link</th><th className="px-3 py-2.5">Used</th><th className="px-3 py-2.5">Last day</th><th className="px-3 py-2.5">State</th><th className="px-5 py-3" /></tr></thead>
              <tbody className="divide-y divide-line">
                {data.invites.map((i) => (
                  <tr key={i.id}>
                    <td className="px-5 py-3 text-ink">{i.note}<span className="block text-body-sm text-ink-muted">made {fmt(i.createdAt)}</span></td>
                    <td className="max-w-[280px] px-3 py-3"><span className="block truncate font-mono text-body-sm text-ink-muted" title={i.link}>{i.link}</span></td>
                    <td className="px-3 py-3 tabular-nums text-ink">{i.uses} of {i.maxUses}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-ink-muted">{i.expiresAt ? new Date(i.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'None'}</td>
                    <td className="px-3 py-3"><Badge tone={tone[i.state]}>{i.state === 'open' ? 'Open' : i.state === 'used' ? 'Used up' : i.state === 'expired' ? 'Expired' : 'Withdrawn'}</Badge></td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      {i.state === 'open' && <><Button size="sm" variant="secondary" leadingIcon={<Copy size={14} />} onClick={() => void copy(i)}>Copy link</Button>{' '}<Button size="sm" variant="ghost" onClick={() => void withdraw(i)}>Withdraw</Button></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )}
    </>
  )
}

// ------------------------------------------------------------------ switches

/**
 * Switches, company by company: pick a company, then set each switch for that company alone.
 * Below the list: the default (for companies not set by hand, and for new ones) and the
 * whole-of-Metriq switches.
 */
function SwitchesPage() {
  const { addToast } = useToast()
  const { data, error, setData } = useLoad(() => ownerApi.flags())
  const companies = useLoad(() => ownerApi.companies())
  const [busy, setBusy] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const several = (companies.data?.companies.length ?? 0) > 1
  async function flip(f: OwnerFlag, enabled: boolean) {
    setBusy(f.key)
    try { setData(await ownerApi.setFlag(f.key, enabled)); addToast({ type: 'success', message: `${f.label} ${enabled ? 'on' : 'off'} by default. Companies set by hand keep their own setting.` }) }
    catch (e) { addToast({ type: 'error', message: ownerErr(e) }) } finally { setBusy(null) }
  }
  if (!data || !companies.data) return <Loading error={error || companies.error} />
  const companyFlags = data.flags.filter((f) => f.scope === 'company')
  const platform = data.flags.filter((f) => f.scope === 'platform')
  const setFor = (id: string) => companyFlags.filter((f) => f.overrides.some((o) => o.companyId === id)).length
  const list = companies.data.companies.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <>
      <Title sub="Open a company to choose what it sees. A switch set inside a company applies to that company only.">Switches</Title>

      <Panel>
        <PanelHead title={`Companies (${companies.data.companies.length})`} action={
          <div className="relative w-56"><Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a company" className={cn(inputCls, 'h-9 pl-8')} aria-label="Find a company" /></div>
        } />
        {list.length === 0 ? <Empty>No company matches.</Empty> : (
          <ul className="divide-y divide-line">
            {list.map((c) => {
              const n = setFor(c.id)
              return (
                <li key={c.id}>
                  <Link to={`/owner/switches/${c.id}`} className="flex items-center gap-3 px-5 py-4 hover:bg-slate-50">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary-ink"><Building2 size={16} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body-md font-semibold text-ink">{c.name}{c.home && <span className="ml-2 text-[12px] font-normal text-ink-muted">company 1</span>}</p>
                      <p className="text-body-sm text-ink-muted">{c.kind === 'PERSONAL' ? 'Individual' : 'Team'} · <span className="capitalize">{c.plan}</span> plan</p>
                    </div>
                    <span className="hidden text-body-sm text-ink-muted sm:block">{n === 0 ? 'Uses the defaults' : `${n} switch${n === 1 ? '' : 'es'} set for it`}</span>
                    <ChevronDown size={16} className="-rotate-90 text-ink-faint" />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>

      <Panel className="mt-6">
        <PanelHead title="Default for every company" />
        <p className="px-5 py-3 text-body-sm text-ink-muted">What a company gets when you have not set the switch inside it, and what new companies start with.</p>
        <ul className="divide-y divide-line border-t border-line">
          {companyFlags.map((f) => (
            <li key={f.key} className="flex items-start gap-4 px-5 py-4">
              <div className="min-w-0 flex-1">
                <p className="text-body-md font-semibold text-ink">{f.label}</p>
                <p className="mt-0.5 text-body-sm text-ink-muted">{f.description}</p>
                {f.overrides.length > 0 && <p className="mt-1 text-[12px] text-ink-faint">Set by hand for {f.overrides.map((o) => `${o.companyName} (${o.enabled ? 'on' : 'off'})`).join(', ')}</p>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5">
                <Toggle checked={f.enabled} disabled={busy === f.key} onChange={(v) => flip(f, v)} label={`${f.label} by default`} />
                <span className="text-[12px] text-ink-faint">{f.enabled ? 'On' : 'Off'} by default</span>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      {platform.length > 0 && (
        <Panel className="mt-6">
          <PanelHead title="Whole of Metriq" />
          <ul className="divide-y divide-line">
            {platform.map((f) => {
              const locked = f.key === 'company-walls' && f.enabled && several
              return (
                <li key={f.key} className="flex items-start gap-4 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><p className="text-body-md font-semibold text-ink">{f.label}</p><Badge tone={f.enabled ? 'success' : 'danger'}>{f.enabled ? 'On' : 'Off'}</Badge>{locked && <Badge tone="neutral">Locked on</Badge>}</div>
                    <p className="mt-0.5 text-body-sm text-ink-muted">{locked ? 'Each company sees only its own records. It stays on while other companies use Metriq; turning it off would let every company see every other company\'s records.' : f.description}</p>
                  </div>
                  <Toggle checked={f.enabled} disabled={locked || busy === f.key} onChange={(v) => {
                    if (f.key === 'company-walls' && !v && !window.confirm('Turn the company walls off? Every company would see every other company\'s records. Only do this in an emergency while 99 Technologies is the only company.')) return
                    void flip(f, v)
                  }} label={f.label} />
                </li>
              )
            })}
          </ul>
        </Panel>
      )}
    </>
  )
}

/** One company's switches: each one on or off for this company alone, or back to the default. */
function CompanySwitchesPage() {
  const { id = '' } = useParams()
  const { addToast } = useToast()
  const company = useLoad(() => ownerApi.company(id), [id])
  const { data, error, setData } = useLoad(() => ownerApi.companyFlags(id), [id])
  const [busy, setBusy] = useState<string | null>(null)
  async function set(f: CompanyFlag, enabled: boolean | null) {
    setBusy(f.key)
    try {
      const r = await ownerApi.setCompanyFlag(id, f.key, enabled)
      setData({ flags: r.flags })
      const name = company.data?.company.name ?? 'this company'
      addToast({ type: 'success', message: enabled === null ? `${f.label} back to the default for ${name}.` : `${f.label} ${enabled ? 'on' : 'off'} for ${name} only. It takes effect within a minute.` })
    } catch (e) { addToast({ type: 'error', message: ownerErr(e) }) } finally { setBusy(null) }
  }
  if (!data || !company.data) return <Loading error={error || company.error} />
  const c = company.data.company
  return (
    <>
      <Title back="/owner/switches" sub={<>Switches for <span className="font-medium text-ink">{c.name}</span> only. Other companies are not changed. <Link to={`/owner/companies/${c.id}`} className="text-primary-ink hover:underline">Company page</Link></>}>{c.name}</Title>
      <Panel>
        <ul className="divide-y divide-line">
          {data.flags.map((f) => (
            <li key={f.key} className="flex items-start gap-4 px-5 py-5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-body-md font-semibold text-ink">{f.label}</p>
                  <Badge tone={f.enabled ? 'success' : 'danger'}>{f.enabled ? 'On' : 'Off'}</Badge>
                </div>
                <p className="mt-1 text-body-sm text-ink-muted">{f.description}</p>
                <p className="mt-1.5 text-[12px] text-ink-faint">
                  {f.own === null ? `Uses the default (${f.allCompanies ? 'on' : 'off'})` : <>Set for this company{f.updatedAt ? ` ${fmt(f.updatedAt)}` : ''}{f.updatedBy ? ` by ${f.updatedBy}` : ''} · <button type="button" disabled={busy === f.key} onClick={() => set(f, null)} className="font-medium text-primary-ink hover:underline">Use the default ({f.allCompanies ? 'on' : 'off'})</button></>}
                </p>
              </div>
              <Toggle checked={f.enabled} disabled={busy === f.key} onChange={(v) => set(f, v)} label={`${f.label} for ${c.name}`} />
            </li>
          ))}
        </ul>
      </Panel>
    </>
  )
}

// ------------------------------------------------------------------ errors

const SOURCE_LABEL: Record<ErrorSource, string> = { SERVER: 'Server', BROWSER: 'Page', JOB: 'Background job', SLOW: 'Slow' }
const SOURCE_HINT: Record<ErrorSource, string> = { SERVER: 'An API call failed on the server', BROWSER: 'A page broke in someone\'s browser', JOB: 'A background job failed', SLOW: 'A request took too long' }
const ERR_STATE: Record<ErrorState, { label: string; tone: BadgeTone }> = { OPEN: { label: 'Open', tone: 'danger' }, RESOLVED: { label: 'Fixed', tone: 'success' }, IGNORED: { label: 'Ignored', tone: 'neutral' } }
const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

function CopyButton({ text, label = 'Copy for Claude', size = 'sm' }: { text: string; label?: string; size?: 'sm' | 'md' }) {
  const { addToast } = useToast()
  const [done, setDone] = useState(false)
  async function copy() {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); addToast({ type: 'success', message: 'Copied. Paste it to Claude to fix it.' }) }
    catch { addToast({ type: 'error', message: 'Could not copy. Select the text below and copy it.' }) }
  }
  return <Button size={size} leadingIcon={done ? <Check size={15} /> : <Copy size={15} />} onClick={copy}>{done ? 'Copied' : label}</Button>
}

/** Every error Metriq has logged: what broke, where, how often, which companies. */
function ErrorsPage() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const start = new URLSearchParams(search)
  const [state, setState] = useState(start.get('state') ?? 'OPEN')
  const [since, setSince] = useState(start.get('since') ?? 'all')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 300); return () => clearTimeout(t) }, [q])
  const { data, error } = useLoad(() => ownerApi.errors({ state, since, q: query }), [state, since, query])
  const chip = (on: boolean) => cn('rounded-full border px-3 py-1 text-body-sm font-medium transition-colors', on ? 'border-primary/30 bg-primary/10 text-primary-ink' : 'border-line bg-card text-ink-muted hover:text-ink')
  return (
    <>
      <Title sub="Everything that broke in Metriq, grouped: the same error 50 times is one row. Open one to see where it happened and copy it for Claude.">Errors</Title>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {([['OPEN', 'Open'], ['RESOLVED', 'Fixed'], ['IGNORED', 'Ignored'], ['ALL', 'All']] as const).map(([v, l]) => <button key={v} type="button" className={chip(state === v)} onClick={() => setState(v)}>{l}</button>)}
        <span className="mx-1 h-5 w-px bg-line" />
        {([['24h', 'Last 24 hours'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'Any time']] as const).map(([v, l]) => <button key={v} type="button" className={chip(since === v)} onClick={() => setSince(v)}>{l}</button>)}
        <div className="relative ml-auto w-full sm:w-72"><Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the message or the page" className={cn(inputCls, 'h-9 pl-8')} aria-label="Search errors" /></div>
      </div>
      {!data ? <Loading error={error} /> : (
        <Panel className="overflow-x-auto">
          {data.errors.length === 0 ? <Empty>{state === 'OPEN' ? 'No open errors here. All clear.' : 'No errors for this filter.'}</Empty> : (
            <table className="w-full min-w-[860px] text-body-md">
              <thead><tr className="border-b border-line text-left text-label-md uppercase text-ink-muted">
                <th className="px-5 py-3">What broke</th><th className="px-3 py-3">Where</th><th className="px-3 py-3">Companies</th>
                <th className="px-3 py-3 text-right">Times</th><th className="px-3 py-3">Last seen</th><th className="px-5 py-3">State</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {data.errors.map((e: OwnerErrorRow) => (
                  <tr key={e.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`/owner/errors/${e.id}`)}>
                    <td className="max-w-[460px] px-5 py-3.5">
                      <Link to={`/owner/errors/${e.id}`} onClick={(ev) => ev.stopPropagation()} className="line-clamp-2 font-medium text-ink hover:text-primary-ink">{e.message}</Link>
                      <span className="mt-0.5 block text-body-sm text-ink-muted">{SOURCE_LABEL[e.source]}{e.status ? ` · status ${e.status}` : ''}{e.reopenedAt ? ' · came back' : ''}</span>
                    </td>
                    <td className="px-3 py-3.5"><code className="break-all rounded bg-slate-100 px-1.5 py-0.5 text-[12.5px] text-ink">{e.route ?? '—'}</code></td>
                    <td className="px-3 py-3.5 text-body-sm text-ink-muted">{e.companies.length ? e.companies.join(', ') : '—'}</td>
                    <td className="px-3 py-3.5 text-right tabular-nums">{e.count}<span className="block text-[12px] text-ink-faint">{e.people} {e.people === 1 ? 'person' : 'people'}</span></td>
                    <td className="whitespace-nowrap px-3 py-3.5 text-body-sm text-ink-muted">{ago(e.lastSeenAt)}</td>
                    <td className="px-5 py-3.5"><Badge tone={ERR_STATE[e.state].tone}>{ERR_STATE[e.state].label}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )}
    </>
  )
}

/** One error in full: what, where, the stack trace, who and when, and the brief to give Claude. */
function ErrorPage() {
  const { id = '' } = useParams()
  const { addToast } = useToast()
  const { data, error, reload } = useLoad(() => ownerApi.error(id), [id])
  const [busy, setBusy] = useState(false)
  async function setTo(state: ErrorState, ok: string) {
    setBusy(true)
    try { await ownerApi.setErrorState(id, state); addToast({ type: 'success', message: ok }); await reload() } catch (e) { addToast({ type: 'error', message: ownerErr(e) }) } finally { setBusy(false) }
  }
  if (!data) return <Loading error={error} />
  const e: OwnerErrorDetail = data.error
  const max = Math.max(1, ...e.hours)
  const fact = (label: string, value: ReactNode) => (
    <div className="min-w-0"><p className="text-[12px] font-medium uppercase tracking-wide text-ink-faint">{label}</p><div className="mt-0.5 break-words text-body-md text-ink">{value}</div></div>
  )
  return (
    <>
      <Link to="/owner/errors" className="mb-2 inline-flex items-center gap-1 text-body-sm text-ink-muted hover:text-ink"><ArrowLeft size={14} />All errors</Link>
      <div className="mb-5 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <Badge tone={ERR_STATE[e.state].tone}>{ERR_STATE[e.state].label}</Badge>
            <Badge tone="neutral">{SOURCE_LABEL[e.source]}</Badge>
            {e.status && <Badge tone="neutral">Status {e.status}</Badge>}
            {e.reopenedAt && <Badge tone="warning">Came back {fmt(e.reopenedAt)}</Badge>}
          </div>
          <h1 className="break-words text-headline-md text-ink">{e.message}</h1>
          <p className="mt-0.5 text-body-sm text-ink-muted">{e.route === 'process' ? 'The server itself stopped with this error' : SOURCE_HINT[e.source]}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.brief && <CopyButton text={data.brief} />}
          {e.state === 'OPEN' ? (
            <>
              <Button size="sm" variant="secondary" leadingIcon={<Check size={15} />} disabled={busy} onClick={() => setTo('RESOLVED', 'Marked fixed. If it happens again it opens by itself.')}>Mark fixed</Button>
              <Button size="sm" variant="ghost" leadingIcon={<EyeOff size={15} />} disabled={busy} onClick={() => setTo('IGNORED', 'Ignored.')}>Ignore</Button>
            </>
          ) : <Button size="sm" variant="secondary" leadingIcon={<RotateCcw size={15} />} disabled={busy} onClick={() => setTo('OPEN', 'Open again.')}>Open again</Button>}
        </div>
      </div>

      <Panel className="mb-6">
        <div className="grid gap-5 px-5 py-4 sm:grid-cols-2 xl:grid-cols-4">
          {fact('Where', <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[13px]">{e.route ?? 'Unknown'}</code>)}
          {fact('How often', `${e.count} time${e.count === 1 ? '' : 's'}, ${e.people.length} ${e.people.length === 1 ? 'person' : 'people'}`)}
          {fact('Companies', e.companies.length ? e.companies.join(', ') : 'No one signed in')}
          {fact('First / last seen', <>{fmt(e.firstSeenAt)} <span className="text-ink-faint">→</span> {fmt(e.lastSeenAt)}</>)}
        </div>
        <div className="border-t border-line px-5 py-4">
          <p className="mb-2 text-[12px] font-medium uppercase tracking-wide text-ink-faint">Last 48 hours</p>
          <div className="flex h-12 items-end gap-[3px]" aria-label="Times per hour, last 48 hours">
            {e.hours.map((n, i) => <div key={i} title={`${n} in hour ${i - 47 === 0 ? 'now' : `${47 - i} h ago`}`} className={cn('flex-1 rounded-sm', n ? 'bg-danger/70' : 'bg-slate-100')} style={{ height: `${n ? Math.max(12, (n / max) * 100) : 8}%` }} />)}
          </div>
          <div className="mt-1 flex justify-between text-[11.5px] text-ink-faint"><span>48 h ago</span><span>now</span></div>
        </div>
      </Panel>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel>
          <PanelHead title="Stack trace" action={e.stack ? <CopyButton text={e.stack} label="Copy" /> : undefined} />
          {e.stack
            ? <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap break-words px-5 py-4 font-mono text-[12.5px] leading-5 text-ink">{e.stack}</pre>
            : <Empty>No stack trace for this one.</Empty>}
        </Panel>
        <Panel>
          <PanelHead title="Latest times" action={<span className="text-body-sm text-ink-muted">Newest first</span>} />
          {e.events.length === 0 ? <Empty>No recent times kept.</Empty> : (
            <ul className="max-h-[420px] divide-y divide-line overflow-auto">
              {e.events.map((ev) => (
                <li key={ev.id} className="px-5 py-3 text-body-sm">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-medium text-ink">{fmt(ev.at)}</span>
                    {ev.user && <span className="text-ink-muted">· {ev.user.name}{ev.user.company ? ` (${ev.user.company})` : ''}</span>}
                    {ev.status && <span className="text-ink-muted">· status {ev.status}</span>}
                    {ev.durationMs && <span className="text-ink-muted">· {ev.durationMs} ms</span>}
                  </div>
                  {ev.url && <code className="mt-1 block break-all text-[12px] text-ink-muted">{ev.url}</code>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {data.brief && (
        <Panel className="mt-6">
          <PanelHead title="What Claude gets" action={<CopyButton text={data.brief} />} />
          <p className="px-5 pt-3 text-body-sm text-ink-muted">Press Copy for Claude and paste it into a chat with Claude. It has everything needed to find and fix the cause.</p>
          <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap break-words px-5 py-4 font-mono text-[12.5px] leading-5 text-ink">{data.brief}</pre>
        </Panel>
      )}
    </>
  )
}

// ------------------------------------------------------------------ settings

/** Seller details on invoices, and where payments and Google / Microsoft sign-in stand. */
function SettingsPage() {
  const { addToast } = useToast()
  const { data, error, setData } = useLoad<OwnerSettings>(() => ownerApi.settings())
  const [f, setF] = useState({ name: '', address: '', taxId: '', email: '' })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (data) setF({ name: data.seller.fromConsole ? data.seller.name : '', address: data.seller.address ?? '', taxId: data.seller.taxId ?? '', email: data.seller.email ?? '' })
  }, [data])
  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try { const r = await ownerApi.saveSeller(f); if (data) setData({ ...data, seller: r.seller }); addToast({ type: 'success', message: 'Saved. New and old invoices now show these details.' }) }
    catch (err) { addToast({ type: 'error', message: ownerErr(err) }) } finally { setBusy(false) }
  }
  if (!data) return <Loading error={error} />
  const pay = data.payments
  const row = (icon: ReactNode, title: string, state: ReactNode, text: ReactNode) => (
    <li className="flex items-start gap-3 px-5 py-4">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary-ink">{icon}</span>
      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-body-md font-semibold text-ink">{title}</p>{state}</div><p className="mt-0.5 text-body-sm text-ink-muted">{text}</p></div>
    </li>
  )
  return (
    <>
      <Title sub="What every company sees on its invoices, and where payments and sign-in stand.">Settings</Title>
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel>
          <PanelHead title="Seller details on invoices" />
          <form onSubmit={save} className="space-y-3.5 px-5 py-4">
            <p className="text-body-sm text-ink-muted">The business that sells Metriq. Printed at the top of every invoice. {data.seller.fromConsole ? '' : <>Not set yet: invoices show <b>{data.seller.name}</b>.</>}</p>
            <TextField label="Business name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. 99 Technologies (Private) Limited" />
            <div>
              <label className="mb-1 block text-body-sm font-semibold text-ink" htmlFor="seller-address">Address</label>
              <textarea id="seller-address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} rows={3} maxLength={400} className={cn(inputCls, 'h-auto py-2')} placeholder={'Street\nCity, Country'} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Tax ID (NTN / VAT / EIN)" value={f.taxId} onChange={(e) => setF({ ...f, taxId: e.target.value })} />
              <TextField label="Billing email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="billing@…" />
            </div>
            <Button type="submit" disabled={busy || f.name.trim().length < 2}>{busy ? 'Saving…' : 'Save'}</Button>
          </form>
        </Panel>
        <Panel>
          <PanelHead title="Payments and sign-in" />
          <ul className="divide-y divide-line">
            {row(<CreditCard size={16} />, 'Online payments',
              pay.provider && !pay.test ? <Badge tone="success">Live: {pay.label}</Badge> : pay.test ? <Badge tone="warning">Test payments</Badge> : <Badge tone="neutral">Coming soon</Badge>,
              pay.provider && !pay.test ? 'Companies choose a plan and pay in Billing.' : pay.test ? 'Test payments (this computer only): "Pay (test)" goes through without a card, to try billing. The live server shows "Online payment coming soon" until Stripe or Paddle keys are added.' : <>Companies see "Online payment coming soon" in Billing, and a trial that ends does not stop anyone until payments are live. To go live, add the Stripe or Paddle keys to the server's .env (never in the code) and restart.</>)}
            {row(<KeyRound size={16} />, 'Google and Microsoft sign-in',
              data.signIn.open ? <Badge tone="success">On</Badge> : <Badge tone="neutral">Coming soon</Badge>,
              <>Keys on the server: Google {data.signIn.google ? 'yes' : 'no'}, Microsoft {data.signIn.microsoft ? 'yes' : 'no'}. The buttons show "coming soon" until you turn on "Sign in with Google and Microsoft" in <Link to="/owner/switches" className="font-semibold text-primary-ink hover:underline">Switches</Link>.</>)}
            {row(<Receipt size={16} />, 'Invoices',
              <Badge tone={data.seller.fromConsole ? 'success' : 'warning'}>{data.seller.fromConsole ? 'Seller set' : 'Seller not set'}</Badge>,
              'Invoices are numbered and kept for every payment. Companies open and print them from Billing.')}
          </ul>
        </Panel>
      </div>
      <NoticePanel />
    </>
  )
}

/**
 * One notification from Metriq to everyone in a company, or in every company: in their bell and as a pop-up.
 * For news people must get (a move to another address, planned work). Nothing is sent before the second "yes".
 */
function NoticePanel() {
  const { addToast } = useToast()
  const { data, error, setData } = useLoad<OwnerNotice>(() => ownerApi.notice())
  const [to, setTo] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  if (!data) return <div className="mt-6"><Loading error={error} /></div>
  const company = data.companies.find((c) => c.id === to)
  const all = to === 'all'
  const count = all ? data.people : company?.people ?? 0
  const who = all ? `everyone in every company (${count} ${count === 1 ? 'person' : 'people'})` : company ? `everyone in ${company.name} (${count} ${count === 1 ? 'person' : 'people'})` : ''
  const ready = !!who && count > 0 && title.trim().length >= 3 && body.trim().length >= 3
  async function send(e: FormEvent) {
    e.preventDefault()
    if (!ready || busy) return
    if (!window.confirm(`Send this notice to ${who}?\n\n${title.trim()}\n${body.trim()}\n\nIt shows on top of every page until each person closes it, in their bell, and pops up on their computers and phones. It cannot be taken back.`)) return
    setBusy(true)
    try {
      const r = await ownerApi.sendNotice({ title: title.trim(), body: body.trim(), companyId: all ? null : to })
      setData(r); setTitle(''); setBody('')
      addToast({ type: 'success', message: `Sent to ${r.reached} ${r.reached === 1 ? 'person' : 'people'}.` })
    } catch (err) { addToast({ type: 'error', message: ownerErr(err) }) } finally { setBusy(false) }
  }
  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-2">
      <Panel>
        <PanelHead title="Send a notice" />
        <form onSubmit={send} className="space-y-3.5 px-5 py-4">
          <p className="flex items-start gap-2 text-body-sm text-ink-muted"><Megaphone size={16} className="mt-0.5 shrink-0 text-primary-ink" /><span>One notification from Metriq: a bar on top of every page until the person presses "Got it", in the bell, and as a pop-up (also for people who muted "System"). For news people must get: a move to another address, planned work.</span></p>
          <div>
            <label className="mb-1 block text-body-sm font-semibold text-ink" htmlFor="notice-to">Send to</label>
            <select id="notice-to" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose who gets it…</option>
              {data.companies.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.people} {c.people === 1 ? 'person' : 'people'})</option>)}
              {data.companies.length > 1 && <option value="all">Every company ({data.people} people)</option>}
            </select>
          </div>
          <TextField label="Title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Metriq is moving to metriqofficial.com" />
          <div>
            <label className="mb-1 block text-body-sm font-semibold text-ink" htmlFor="notice-body">Notice</label>
            <textarea id="notice-body" value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={300} className={cn(inputCls, 'h-auto py-2')} placeholder="What changes, from when, and what people have to do." />
            <p className="mt-1 text-right text-body-sm tabular-nums text-ink-muted">{body.length} / 300</p>
          </div>
          <Button type="submit" disabled={!ready || busy}>{busy ? 'Sending…' : who ? `Send to ${count} ${count === 1 ? 'person' : 'people'}` : 'Send'}</Button>
        </form>
      </Panel>
      <Panel>
        <PanelHead title="Sent before" />
        {data.sent.length === 0 ? <p className="px-5 py-4 text-body-sm text-ink-muted">No notice has been sent yet.</p> : (
          <ul className="divide-y divide-line">
            {data.sent.map((n) => (
              <li key={n.id} className="px-5 py-4">
                <p className="text-body-md font-semibold text-ink">{n.title}</p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-body-sm text-ink-muted">{n.body}</p>
                <p className="mt-1 text-body-sm text-ink-muted">{fmt(n.at)} · {n.to} · {n.people} {n.people === 1 ? 'person' : 'people'}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

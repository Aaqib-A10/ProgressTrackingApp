import { api } from '../../lib/api'
import { createContext, Fragment, useCallback, useContext, useMemo, useState, useEffect, useRef, Suspense, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Activity } from 'lucide-react'
import { cn } from '../../lib/cn'
import type { CurrentUser } from '../../lib/types'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'
import { lastDays, type RangeKey, type CustomRange } from './RangeSelector'
import { MetraLauncher } from '../metra/MetraLauncher'
import { CallProvider } from '../calls/CallProvider'
import { SilentUpdater } from './SilentUpdater'
import { PushBanner } from './PushControls'
import { CommandPalette } from './GlobalSearch'
import { endPreview, usePreview } from '../../lib/preview'
import { BottomTabs } from '../../mobile/BottomTabs'
import { InstallBanner } from '../../mobile/InstallBanner'
import { PullIndicator, usePullToRefresh } from '../../mobile/PullToRefresh'
import { setNativeNavigator, takeWaitingPlace } from '../../mobile/native'
import { QuickLogWidget } from '../itad/QuickLogWidget'
import { DockTab } from './DockTab'
import { useDock } from '../../lib/dock'
import { startLive, stopLive } from '../../lib/live'
import { refreshFlags } from '../../lib/flags'
import { warmPages } from '../../lib/staleChunks'
import { dropNotice, useNotices } from '../../lib/notices'
import { markNotificationRead } from '../../lib/notificationsApi'
import { useIsFillPage } from '../../lib/fillPage'
import { DownloadTray } from '../ui/DownloadTray'

// The selected date range is shared with every dashboard under the shell.
interface RangeContextValue {
  range: RangeKey
  setRange: (r: RangeKey) => void
  custom: CustomRange | null
  setCustom: (c: CustomRange) => void
  /** True once the person picked a period themselves; until then a screen may open on its own (useOpensOnLast30). */
  picked: boolean
  openOnLast30: (on: boolean) => void
}
const RangeContext = createContext<RangeContextValue | null>(null)

export function useRange(): RangeContextValue {
  const ctx = useContext(RangeContext)
  if (!ctx) throw new Error('useRange must be used within <AppShell>')
  return ctx
}

/** The name of the period a screen opens on by itself. */
export const LAST_30 = 'Last 30 days'

/**
 * For a screen whose numbers say little for one day (followers of a social account): until the person picks a period
 * themselves, it shows the last 30 days, and the picker at the top says so. A period the person picked is kept, and
 * every other screen opens as it always did. Gives back true while the screen is on those 30 days.
 */
export function useOpensOnLast30(): boolean {
  const { picked, openOnLast30 } = useRange()
  useEffect(() => { openOnLast30(true); return () => openOnLast30(false) }, [openOnLast30])
  return !picked
}

export interface AppShellProps {
  user: CurrentUser
  /** Defaults to <Outlet/> for routed use; pass children for standalone use. */
  children?: ReactNode
}

/** 260px sidebar + 64px topbar shell that wraps every /app/* screen.
 *  The sidebar is static from lg up and a slide-in drawer below it. */
export function AppShell({ user, children }: AppShellProps) {
  // The Executive Overview (Super Admin landing at /app/dashboard) opens on the
  // rolling 3-month "are we improving" window so it always shows data — a Today
  // default is empty at the start of each day/month. Every other screen defaults
  // to Today. After this initial default the range is user-controlled and shared.
  const [range, setRangeState] = useState<RangeKey>(() => {
    const path = typeof window !== 'undefined' ? window.location.pathname : ''
    return user.role === 'SUPER_ADMIN' && /\/app\/dashboard\/?$/.test(path) ? 'rolling3m' : 'today'
  })
  const [custom, setCustomState] = useState<CustomRange | null>(null)
  // Until the person picks a period, a screen that asked for it (useOpensOnLast30) is shown the last 30 days.
  const [picked, setPicked] = useState(false)
  const [askers, setAskers] = useState(0)
  const openOnLast30 = useCallback((on: boolean) => setAskers((n) => Math.max(0, n + (on ? 1 : -1))), [])
  const setRange = useCallback((r: RangeKey) => { setPicked(true); setRangeState(r) }, [])
  const [navOpen, setNavOpen] = useState(false)
  // Desktop-only: collapse the sidebar to reclaim horizontal space (persisted).
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem('pt-sidebar-collapsed') === '1' } catch { return false }
  })
  const location = useLocation()
  // The social Dashboard asks for the last 30 days; its address says so before the screen itself has loaded.
  const asking = askers > 0 || /^\/app\/social\/growth\/?$/.test(location.pathname)
  const today = new Date().toDateString()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const last30 = useMemo(() => (!picked && asking ? lastDays(30) : null), [picked, asking, today])
  // Room under the page for the corner buttons (Quick Log, Ask Metra), so the last rows can scroll clear of them.
  const dock = useDock(location.pathname)
  const dockRoom = dock.any && !dock.tucked && dock.place === 'page'
  // A board that fills the screen scrolls inside its columns: no room kept under it, so it reaches the bottom (tablets up).
  const fillPage = useIsFillPage()
  // Inside the Metriq phone app: a tapped notification or an outside link opens its place here.
  const goTo = useNavigate()
  useEffect(() => { setNativeNavigator((to) => goTo(to)); return () => setNativeNavigator(null) }, [goTo])
  // Live updates: one quiet line to the server while the app is open (lib/live). Needs the switches first.
  useEffect(() => { let on = true; void refreshFlags().then(() => { if (on) startLive() }); return () => { on = false; stopLive() } }, [])
  // Every page's file fetched quietly in the background, so opening any page never waits on the network (lib/staleChunks).
  useEffect(() => { warmPages() }, [])
  // A notification tapped while the app was closed: go there once the app has settled on its first page (not on bare /app, which moves on by itself).
  useEffect(() => {
    if (location.pathname.replace(/\/$/, '') === '/app') return
    const to = takeWaitingPlace()
    if (to && to !== `${location.pathname}${location.search}`) goTo(to)
  }, [location.pathname, location.search, goTo])
  const mainRef = useRef<HTMLElement>(null)
  // Phones: pull down at the top to load the screen again (the page is mounted afresh).
  const [refreshKey, setRefreshKey] = useState(0)
  const ptr = usePullToRefresh(mainRef, () => { setRefreshKey((k) => k + 1); window.dispatchEvent(new CustomEvent('pt:refresh')) }, location.pathname.startsWith('/app/chat'))
  // Moving to another section starts at the top, with a short fade so the change feels
  // smooth. Moving inside a section (one chat to another, a task drawer) is left alone.
  const section = location.pathname.split('/').slice(0, 3).join('/')
  const lastSection = useRef(section)
  useEffect(() => {
    if (lastSection.current === section) return
    lastSection.current = section
    const el = mainRef.current
    if (!el) return
    el.scrollTop = 0
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof el.animate !== 'function') return
    el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' })
  }, [section])

  const setCustom = (c: CustomRange) => {
    setPicked(true)
    setCustomState(c)
    setRangeState('custom')
  }
  // What the screens and the picker see: the person's period, or the 30 days a screen opened on.
  const shownRange: RangeKey = last30 ? 'custom' : range
  const shownCustom = last30 ?? custom

  // The hamburger toggles the desktop collapse on lg+, and the drawer below it.
  const toggleSidebar = () => {
    if (window.matchMedia('(min-width: 1024px)').matches) {
      setCollapsed((c) => {
        const next = !c
        try { localStorage.setItem('pt-sidebar-collapsed', next ? '1' : '0') } catch { /* ignore */ }
        return next
      })
    } else {
      setNavOpen((o) => !o)
    }
  }

  // Close the mobile drawer whenever the route changes.
  useEffect(() => setNavOpen(false), [location.pathname])

  // Lock body scroll while the drawer is open on mobile.
  useEffect(() => {
    if (navOpen) document.body.classList.add('overflow-hidden')
    else document.body.classList.remove('overflow-hidden')
    return () => document.body.classList.remove('overflow-hidden')
  }, [navOpen])

  return (
    <RangeContext.Provider value={{ range: shownRange, setRange, custom: shownCustom, setCustom, picked, openOnLast30 }}>
      <CallProvider meId={user.id}>
        <div className="flex h-screen overflow-hidden bg-bg">
          {/* Backdrop (mobile only) */}
          <div
            className={cn(
              'fixed inset-0 z-40 bg-black/40 transition-opacity lg:hidden',
              navOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
            onClick={() => setNavOpen(false)}
            aria-hidden={!navOpen}
          />
          {/* Sidebar — static on lg+, off-canvas drawer below lg */}
          <div
            className={cn(
              'fixed inset-y-0 left-0 z-50 transition-transform duration-200 ease-out lg:static lg:z-auto lg:translate-x-0',
              navOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
              collapsed && 'lg:hidden',
            )}
          >
            <Sidebar user={user} onNavigate={() => setNavOpen(false)} />
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            {user.supportSession && <SupportBanner name={user.name} />}
            <PreviewBanner />
            <NoticeBanner />
            <AccountBanners user={user} />
            <TopBar user={user} range={shownRange} custom={shownCustom} onRangeChange={setRange} onApplyCustom={setCustom} customName={last30 ? LAST_30 : undefined} onMenu={toggleSidebar} />
            {/* Phones: room at the bottom for the tab bar (and the home indicator under it). */}
            <main ref={mainRef} className={cn('relative flex-1 overflow-y-auto overscroll-contain p-4 sm:px-8 sm:pt-7', dockRoom ? 'pb-[calc(9.5rem+env(safe-area-inset-bottom))] sm:pb-36' : 'pb-[calc(4.75rem+env(safe-area-inset-bottom))] sm:pb-7', fillPage && 'md:pb-3')}>
              <PullIndicator pull={ptr.pull} busy={ptr.busy} />
              <Suspense fallback={<div className="flex h-64 items-center justify-center"><Activity size={26} className="animate-pulse text-primary-ink" /></div>}>
                {/* The chat fills the whole page area; its banners wait for the next screen. */}
                {!location.pathname.startsWith('/app/chat') && <><InstallBanner /><PushBanner /></>}
                <Fragment key={refreshKey}>{children ?? <Outlet />}</Fragment>
              </Suspense>
            </main>
          </div>
        </div>
        <BottomTabs user={user} onMore={() => setNavOpen(true)} />
        <QuickLogWidget user={user} />
        <DockTab />
        <CommandPalette />
        <MetraLauncher key={user.id} firstName={user.name?.split(' ')[0]} />
        <SilentUpdater />
        <DownloadTray />
      </CallProvider>
    </RangeContext.Provider>
  )
}

/** Help sign-in (Phase 1, step 6): Metriq support is using Metriq as this person, with the company's consent. */
function PreviewBanner() {
  const p = usePreview()
  const navigate = useNavigate()
  if (!p) return null
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-primary px-4 py-1.5 text-center text-body-sm font-medium text-primary-on">
      <span>Previewing <b>{p.departmentName}</b> as a {p.role === 'TEAM_LEAD' ? 'Team Lead' : 'Member'}: this is the menu they get.</span>
      <button type="button" onClick={() => { const id = p.departmentId; endPreview(); navigate(`/app/admin/company/departments/${id}`) }} className="rounded-btn bg-white/15 px-2.5 py-0.5 font-semibold hover:bg-white/25">Back to the studio</button>
      <button type="button" onClick={() => endPreview()} className="rounded-btn bg-white/15 px-2.5 py-0.5 font-semibold hover:bg-white/25">End preview</button>
    </div>
  )
}

/**
 * A notice from Metriq itself (sent from the owner console to this company or to everyone): on top of every page
 * until the person presses "Got it". The same notice is in the bell.
 */
function NoticeBanner() {
  const notices = useNotices()
  if (!notices.length) return null
  return (
    <div role="status" aria-live="polite" className="divide-y divide-white/20 bg-primary text-primary-on">
      {notices.map((n) => (
        <div key={n.id} className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-center text-body-sm">
          <span className="min-w-0 break-words"><b>{n.title}</b> {n.body}</span>
          <button type="button" onClick={() => { dropNotice(n.id); markNotificationRead(n.id).catch(() => undefined) }} className="shrink-0 rounded-btn bg-white/15 px-2.5 py-0.5 font-semibold hover:bg-white/25">Got it</button>
        </div>
      ))}
    </div>
  )
}

function SupportBanner({ name }: { name: string }) {
  async function end() {
    try { await api.post('/auth/logout') } catch { /* signed out anyway */ }
    window.location.assign('/owner/companies')
  }
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-warning px-4 py-1.5 text-center text-body-sm font-medium text-ink">
      <span>Metriq support is signed in as {name} to help, with your company's permission.</span>
      <button type="button" onClick={end} className="rounded-btn bg-ink/10 px-2.5 py-0.5 font-semibold hover:bg-ink/20">End</button>
    </div>
  )
}

/** Confirm your email, and the free trial (Phase 1, step 7). */
function AccountBanners({ user }: { user: CurrentUser }) {
  const [sent, setSent] = useState(false)
  // While Metriq is free for its launch (online payment not open yet), there is no trial to count down.
  const trialEnds = user.company?.status === 'TRIAL' && user.company.trialEndsAt && user.company.paymentsOpen !== false ? new Date(user.company.trialEndsAt) : null
  const days = trialEnds ? Math.ceil((trialEnds.getTime() - Date.now()) / 86400_000) : null
  const admin = !!user.permissions?.includes('company.settings')
  return (
    <>
      {user.emailCheckPending && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-primary/10 px-4 py-1.5 text-center text-body-sm text-ink">
          <span>Confirm your email: we sent a link to <b>{user.email}</b>.</span>
          <button type="button" disabled={sent} className="font-semibold text-primary-ink hover:underline disabled:no-underline disabled:opacity-60" onClick={async () => { try { await api.post('/auth/verify-email/resend'); setSent(true) } catch { /* try again later */ } }}>{sent ? 'Sent' : 'Send again'}</button>
        </div>
      )}
      {days !== null && admin && (
        <div className={cn('flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-1.5 text-center text-body-sm', days <= 0 ? 'bg-danger/10 text-danger-ink' : days <= 3 ? 'bg-warning/15 text-ink' : 'bg-slate-100 text-ink-muted')}>
          <span>{days <= 0
            ? (user.company?.paymentsOpen === false ? 'Your free trial has ended. Online payment is coming soon; until then everything keeps working.' : 'Your free trial has ended. You can still look at everything; choose a plan to keep going.')
            : `Free trial: ${days} day${days === 1 ? '' : 's'} left.`}</span>
          <Link to="/app/billing" className="font-semibold text-primary-ink hover:underline">{days <= 0 && user.company?.paymentsOpen !== false ? 'Choose a plan' : 'See plans'}</Link>
        </div>
      )}
    </>
  )
}

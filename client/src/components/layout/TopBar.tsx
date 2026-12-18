import { useEffect, useRef, useState } from 'react'
import { onLive } from '../../lib/live'
import { useNavigate } from 'react-router-dom'
import { Bell, MessagesSquare, ChevronDown, Settings, LogOut, AlertTriangle, Clock, Info, CheckCircle2, ChevronRight, ArrowLeft, Menu, Building2, Check, BellRing, BellOff, ChevronUp } from 'lucide-react'
import { ROLE_LABEL, type CurrentUser } from '../../lib/types'
import { DEPARTMENTS } from '../../lib/departments'
import { useAuth } from '../../lib/auth'
import { getNotifications, markNotificationRead, markAllNotificationsRead, saveMutedCategories, type AppNotification } from '../../lib/notificationsApi'
import { setNotices } from '../../lib/notices'
import { NOTIFY_CATEGORIES, type NotifyCategory } from '../../lib/notifyCategories'
import { NotifyTabs } from './NotifyTabs'
import * as desktop from '../../lib/desktopAlerts'
import { NotificationPrefsModal } from '../projects/NotificationPrefsModal'
import { useChatUnread } from '../chat/useChatUnread'
import { RangeSelector, type RangeKey, type CustomRange } from './RangeSelector'
import { Avatar } from './Sidebar'
import { ClockWidget } from '../attendance/ClockWidget'
import { GlobalSearch } from './GlobalSearch'
import { ThemeSwitch } from '../ui/ThemeSwitch'
import { HelpButton } from './HelpButton'
import { NotificationReader, smallScreen } from './NotificationReader'

export interface TopBarProps {
  user: CurrentUser
  range: RangeKey
  custom: CustomRange | null
  onRangeChange: (range: RangeKey) => void
  onApplyCustom: (range: CustomRange) => void
  /** The name of the dates a screen opened on ("Last 30 days"); nothing when the person picked the period. */
  customName?: string
  /** Opens the mobile navigation drawer (hamburger). */
  onMenu?: () => void
}

const NOTIF_ICON: Record<AppNotification['type'], React.ReactNode> = {
  reminder: <Clock size={16} className="text-warning-ink" />,
  alert: <AlertTriangle size={16} className="text-danger-ink" />,
  info: <Info size={16} className="text-primary-ink" />,
}

/** Notifications that drill into a page when clicked. */
const NOTIF_LINK: Record<string, string> = {
  'team-missing': '/app/team/not-submitted',
  'feedback-unread': '/app/feedback',
  'qa-unread': '/app/qa/my',
  'qa-coaching': '/app/qa/analytics',
  'stock-requests': '/app/ecommerce/stock',
  'stock-assigned': '/app/ecommerce/stock',
}

/** Short tab names for the narrow bell; the full name shows on hover. */
const BELL_TAB_LABEL: Record<NotifyCategory, string> = { tasks: 'Follow ups', imports: 'Imports', ai: 'AI', system: 'System' }
type BellTab = 'all' | NotifyCategory

export function TopBar({ user, range, custom, onRangeChange, onApplyCustom, customName, onMenu }: TopBarProps) {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  // On a phone a notification opens in a pop-up with its whole comment first (NotificationReader).
  const [reading, setReading] = useState<{ title: string; body: string; link: string } | null>(null)
  const [notifs, setNotifs] = useState<AppNotification[]>([])
  const [seenKey, setSeenKey] = useState('')
  const [muted, setMuted] = useState<NotifyCategory[]>([])
  const [bellTab, setBellTab] = useState<BellTab>('all')
  // System is collapsed by default in the All tab.
  const [systemOpen, setSystemOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const notifRef = useRef<HTMLDivElement>(null)
  const chatUnread = useChatUnread()

  const [prefsOpen, setPrefsOpen] = useState(false)
  const [alertsOn, setAlertsOn] = useState(() => desktop.active())
  const seenIds = useRef<Set<string> | null>(null)

  // Clicking a desktop pop-up opens the right page.
  useEffect(() => {
    const go = (e: Event) => { const to = (e as CustomEvent<string>).detail; if (to) navigate(to) }
    window.addEventListener('pt:navigate', go)
    const off = desktop.onPrefsChange(() => setAlertsOn(desktop.active()))
    return () => { window.removeEventListener('pt:navigate', go); off() }
  }, [navigate])

  // Load once, then poll so new feedback / alerts surface without a refresh.
  useEffect(() => {
    let active = true
    const load = () =>
      getNotifications()
        .then((r) => {
          if (!active) return
          setNotifs((cur) => (JSON.stringify(cur) === JSON.stringify(r.notifications) ? cur : r.notifications))
          // Notices from Metriq itself: the bar at the top of the app (AppShell) shows them.
          setNotices(r.notices ?? [])
          const mutedNow = r.muted ?? []
          setMuted((cur) => (cur.join() === mutedNow.join() ? cur : mutedNow))
          // Pop up stored alerts that arrived since the last check (never the ones already there on load).
          const stored = r.notifications.filter((n) => n.persistent)
          if (seenIds.current) {
            // A chat @mention already pops up as the chat message itself: don't show it twice.
            // A muted category never pops up.
            const fresh = stored.filter((n) => !seenIds.current!.has(n.id) && !mutedNow.includes(n.category) && !(n.link?.startsWith('/app/chat') && desktop.active('chat')))
            // One notification pops up once on this browser: another tab, or the push that came for it, may have shown it already.
            if (fresh.length && desktop.wouldPopup('tasks')) {
              void Promise.all(fresh.map((n) => desktop.claimOnce(`n-${n.id}`))).then((firsts) => {
                const mine = fresh.filter((_, i) => firsts[i])
                if (mine.length === 1) desktop.popup({ kind: 'tasks', title: mine[0].title, body: mine[0].body, link: mine[0].link, tag: mine[0].id })
                else if (mine.length > 1) desktop.popup({ kind: 'tasks', title: `${mine.length} new Metriq alerts`, body: mine.slice(0, 3).map((n) => n.title).join('\n'), link: '/app/notifications', tag: 'pt-many' })
              })
            }
          }
          seenIds.current = new Set([...(seenIds.current ?? []), ...stored.map((n) => n.id)])
        })
        .catch(() => undefined)
    load()
    // While the tab is hidden, only keep checking if desktop pop-ups are on (that is what they are for).
    const timer = setInterval(() => { if (document.visibilityState === 'visible' || desktop.active('tasks')) load() }, 30000)
    const onVis = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVis)
    // Pull to refresh (phones) reloads the bell too.
    window.addEventListener('pt:refresh', load)
    // Live updates: the server says a notification arrived, so the bell shows it now and not at its next check.
    const offLive = onLive((p) => p.topic === 'notifications', load)
    return () => {
      active = false
      offLive()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('pt:refresh', load)
    }
  }, [])

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        setNotifOpen(false)
      }
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  async function handleLogout() {
    setMenuOpen(false)
    await logout()
    navigate('/login', { replace: true })
  }

  const headDesk = !!user?.leadsHead && user.role !== 'SUPER_ADMIN'
  // Signature includes the body so a changing count (e.g. 1→2 unread) re-dots. Muted categories never light the dot.
  const loud = notifs.filter((n) => !muted.includes(n.category))
  const notifKey = loud.map((n) => `${n.id}|${n.body}`).join(';')
  const hasUnread = loud.length > 0 && notifKey !== seenKey

  const tabItems = notifs.filter((n) => bellTab === 'all' || n.category === bellTab)
  // In All, System sits in a collapsed section at the bottom.
  const mainItems = bellTab === 'all' ? tabItems.filter((n) => n.category !== 'system') : tabItems
  const systemItems = bellTab === 'all' ? tabItems.filter((n) => n.category === 'system') : []
  const bellTabs = [
    { key: 'all' as BellTab, label: 'All', count: loud.length },
    ...NOTIFY_CATEGORIES.map((c) => ({ key: c.key as BellTab, label: BELL_TAB_LABEL[c.key], title: c.label, count: notifs.filter((n) => n.category === c.key).length, muted: muted.includes(c.key) })),
  ]
  const tabMuted = bellTab !== 'all' && muted.includes(bellTab)
  const toggleMute = (c: NotifyCategory) => {
    const before = muted
    const next = muted.includes(c) ? muted.filter((x) => x !== c) : [...muted, c]
    setMuted(next)
    saveMutedCategories(next).then((r) => setMuted(r.muted)).catch(() => setMuted(before))
  }
  const markTabRead = () => {
    const cat = bellTab === 'all' ? undefined : bellTab
    setNotifs((ns) => ns.filter((x) => !(x.persistent && (!cat || x.category === cat))))
    markAllNotificationsRead(cat).catch(() => undefined)
  }
  const renderItem = (n: AppNotification) => {
    const target = n.link ?? NOTIF_LINK[n.id]
    const isMuted = muted.includes(n.category)
    const open = () => {
      setNotifOpen(false)
      if (n.persistent) {
        setNotifs((ns) => ns.filter((x) => x.id !== n.id)) // clear locally
        markNotificationRead(n.id).catch(() => undefined)
      }
      if (target && smallScreen()) setReading({ title: n.title, body: n.body, link: target })
      else if (target) navigate(target)
    }
    const text = (
      <div className="min-w-0 flex-1">
        <p className={'text-body-md font-medium ' + (isMuted ? 'text-ink-muted' : 'text-ink')}>{n.title}</p>
        <p className={'text-body-sm text-ink-muted' + (target ? ' line-clamp-2' : '')}>{n.body}</p>
        {(n.leadStatus || isMuted) && (
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
            {n.leadStatus && <span className="rounded-full bg-primary/10 px-1.5 font-semibold text-primary-ink">{n.leadStatus}</span>}
            {isMuted && <span className="inline-flex items-center gap-1"><BellOff size={11} /> muted</span>}
          </p>
        )}
      </div>
    )
    return target ? (
      <li key={n.id}>
        <button onClick={open} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
          <span className="mt-0.5 shrink-0">{NOTIF_ICON[n.type]}</span>
          {text}
          <ChevronRight size={16} className="shrink-0 text-ink-muted" />
        </button>
      </li>
    ) : (
      <li key={n.id} className="flex gap-3 px-4 py-3 hover:bg-slate-50">
        <span className="mt-0.5 shrink-0">{NOTIF_ICON[n.type]}</span>
        {text}
      </li>
    )
  }

  return (
    <header className="relative z-30 flex h-[calc(52px+env(safe-area-inset-top))] shrink-0 items-center gap-1.5 border-b border-line bg-bg/85 px-2.5 pt-[env(safe-area-inset-top)] backdrop-blur-md sm:gap-3 sm:px-4">
      {/* Hamburger — toggles the sidebar on desktop, opens the drawer on mobile */}
      <button
        onClick={onMenu}
        className="shrink-0 rounded-btn p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink"
        aria-label="Toggle menu"
        title="Toggle sidebar"
      >
        <Menu size={18} />
      </button>

      <button
        onClick={() => navigate(-1)}
        className="hidden shrink-0 rounded-btn p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink sm:block"
        aria-label="Go back"
        title="Go back"
      >
        <ArrowLeft size={17} />
      </button>

      <GlobalSearch compact className="shrink-0" />

      <div className="min-w-0 md:hidden" />

      {/* Jesse's desk (the head of a business who works no leads) has no dates to pick and no attendance. */}
      {!headDesk && <RangeSelector value={range} onChange={onRangeChange} custom={custom} onApplyCustom={onApplyCustom} customName={customName} />}

      <div className="ml-auto flex items-center gap-1">
        {/* Department switcher (only for multi-department users) */}
        <DepartmentSwitcher user={user} />

        {/* Attendance clock */}
        {!headDesk && <ClockWidget />}

        <div className="mx-1 hidden h-5 w-px bg-line md:block" />

        {/* Chat */}
        <button
          onClick={() => navigate('/app/chat')}
          className="relative hidden rounded-btn p-2 text-ink-muted hover:bg-slate-100 hover:text-ink md:block"
          aria-label={chatUnread.total ? `Chat, ${chatUnread.total} unread` : 'Chat'}
          title="Chat"
        >
          <MessagesSquare size={18} />
          {chatUnread.total > 0 && <span className="absolute right-0.5 top-0.5 min-w-[16px] rounded-full bg-primary px-1 text-center text-[10px] font-bold leading-4 text-primary-on ring-2 ring-card">{chatUnread.total > 99 ? '99+' : chatUnread.total}</span>}
        </button>

        {/* Notifications */}
        <div className="relative" ref={notifRef}>
          <button
            onClick={() => { setNotifOpen((o) => !o); setSeenKey(notifKey) }}
            className="relative rounded-btn p-2 text-ink-muted hover:bg-slate-100 hover:text-ink"
            aria-label="Notifications"
          >
            <Bell size={18} />
            {hasUnread && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger ring-2 ring-bg" />}
          </button>
          {notifOpen && (
            <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-80 animate-scale-in overflow-hidden rounded-xl border border-line bg-card shadow-overlay">
              <div className="border-b border-line px-4 pb-2.5 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body-md font-semibold text-ink">Notifications</span>
                  <div className="flex items-center gap-2">
                    {tabItems.some((n) => n.persistent) && (
                      <button onClick={markTabRead} className="text-body-sm font-medium text-primary-ink hover:underline">
                        Mark all read
                      </button>
                    )}
                    {bellTab !== 'all' && (
                      <button
                        onClick={() => toggleMute(bellTab)}
                        className={'rounded-btn p-1 hover:bg-slate-100 ' + (tabMuted ? 'text-primary-ink' : 'text-ink-muted hover:text-ink')}
                        title={tabMuted ? 'Muted: no pop-ups, not in the badge. Click to unmute.' : 'Mute this tab: no pop-ups, not in the badge'}
                        aria-label={tabMuted ? 'Unmute' : 'Mute'}
                        aria-pressed={tabMuted}
                      >
                        {tabMuted ? <BellOff size={15} /> : <Bell size={15} />}
                      </button>
                    )}
                  </div>
                </div>
                <NotifyTabs className="-mx-4 mt-2 px-4" tabs={bellTabs} value={bellTab} onChange={setBellTab} />
              </div>
              {!alertsOn && desktop.permission() !== 'unsupported' && (
                <button
                  onClick={() => { setNotifOpen(false); setPrefsOpen(true) }}
                  className="flex w-full items-center gap-3 border-b border-line bg-primary/5 px-4 py-2.5 text-left hover:bg-primary/10"
                >
                  <BellRing size={16} className="shrink-0 text-primary-ink" />
                  <span className="text-body-sm text-ink"><b>Turn on pop-up alerts</b> so you don't miss tasks and messages</span>
                </button>
              )}
              {tabMuted && <p className="flex items-center gap-1.5 border-b border-line px-4 py-2 text-body-sm text-ink-muted"><BellOff size={13} /> Muted: no pop-ups and not in the badge.</p>}
              {tabItems.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                  <CheckCircle2 size={22} className="text-success-ink" />
                  <p className="text-body-sm text-ink-muted">You're all caught up.</p>
                </div>
              ) : (
                <ul className="max-h-80 divide-y divide-line overflow-y-auto">
                  {mainItems.map(renderItem)}
                  {systemItems.length > 0 && (
                    <li>
                      <button
                        onClick={() => setSystemOpen((o) => !o)}
                        aria-expanded={systemOpen}
                        className="flex w-full items-center gap-2 bg-slate-50 px-4 py-2 text-left text-body-sm font-semibold text-ink-muted hover:text-ink dark:bg-white/[0.03]"
                      >
                        {muted.includes('system') && <BellOff size={12} />}
                        <span className="flex-1">System · {systemItems.length}</span>
                        {systemOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    </li>
                  )}
                  {systemOpen && systemItems.map(renderItem)}
                </ul>
              )}
              <div className="flex border-t border-line">
                <button
                  onClick={() => { setNotifOpen(false); setPrefsOpen(true) }}
                  className="flex flex-1 items-center justify-center gap-1.5 px-3 py-2.5 text-body-sm font-semibold text-ink-muted hover:bg-slate-50 hover:text-ink"
                >
                  <Settings size={14} /> Settings
                </button>
                <button
                  onClick={() => { setNotifOpen(false); navigate('/app/notifications') }}
                  className="flex-1 border-l border-line px-3 py-2.5 text-center text-body-sm font-semibold text-primary-ink hover:bg-slate-50"
                >
                  View all
                </button>
              </div>
            </div>
          )}
        </div>

        <HelpButton />

        <div className="mx-1 hidden h-5 w-px bg-line sm:block" />

        {/* Avatar + menu */}
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((o) => !o)}
            className="flex items-center gap-2 rounded-btn p-1 pr-1.5 hover:bg-slate-100"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <Avatar user={user} size={26} />
            <div className="hidden text-left sm:block">
              <div className="text-[12.5px] font-medium leading-tight text-ink">{user.name}</div>
              <div className="text-[11px] leading-tight text-ink-muted">{ROLE_LABEL[user.role]}</div>
            </div>
            <ChevronDown size={14} className={'text-ink-faint transition-transform ' + (menuOpen ? 'rotate-180' : '')} />
          </button>

          {menuOpen && (
            <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-60 animate-scale-in overflow-hidden rounded-xl border border-line bg-card shadow-overlay">
              <div className="border-b border-line px-4 py-3">
                <div className="truncate text-body-md font-semibold text-ink">{user.name}</div>
                <div className="truncate text-body-sm text-ink-muted">{user.email}</div>
              </div>
              <div className="p-1">
                <MenuItem icon={<Settings size={16} />} label="Settings" onClick={() => { setMenuOpen(false); navigate('/app/settings') }} />
                <div className="flex items-center justify-between gap-2 px-3 py-1.5">
                  <span className="text-body-md text-ink">Theme</span>
                  <ThemeSwitch />
                </div>
              </div>
              <div className="border-t border-line p-1">
                <MenuItem icon={<LogOut size={16} />} label="Log out" danger onClick={handleLogout} />
              </div>
            </div>
          )}
        </div>
      </div>
      {prefsOpen && <NotificationPrefsModal onClose={() => setPrefsOpen(false)} />}
      {reading && <NotificationReader n={reading} onClose={() => setReading(null)} onOpen={() => { const to = reading.link; setReading(null); navigate(to) }} />}
    </header>
  )
}

// A company's own departments show their own name (several can be General); 99 Technologies' the usual label.
const deptLabel = (d: string, name?: string) => (d === 'GENERAL' && name ? name : DEPARTMENTS.find((x) => x.value === d)?.label ?? name ?? d.replace('_', ' '))

/** Lets a user who belongs to several departments switch which one they're acting as. */
function DepartmentSwitcher({ user }: { user: CurrentUser }) {
  const { switchDepartment } = useAuth()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const memberships = user.memberships ?? []

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  // Nothing to switch between → don't render.
  if (memberships.length < 2) return null

  const active = memberships.find((m) => m.departmentId === user.activeDepartmentId) ?? memberships[0]

  async function choose(departmentId: string) {
    if (departmentId === user.activeDepartmentId) { setOpen(false); return }
    setBusy(true)
    try {
      await switchDepartment(departmentId)
      setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={busy}
        className="flex items-center gap-2 rounded-btn border border-line px-2.5 py-1.5 text-body-sm font-medium text-ink hover:bg-slate-100 disabled:opacity-60"
        title="Switch department"
      >
        <Building2 size={16} className="text-primary-ink" />
        <span className="hidden max-w-[120px] truncate sm:inline">{deptLabel(active.department, active.departmentName)}</span>
        <ChevronDown size={14} className={'text-ink-muted transition-transform ' + (open ? 'rotate-180' : '')} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-64 animate-scale-in overflow-hidden rounded-xl border border-line bg-card shadow-overlay">
          <div className="border-b border-line px-4 py-2 text-label-md uppercase text-ink-muted">Acting as</div>
          <ul className="max-h-80 overflow-y-auto p-1">
            {memberships.map((m) => {
              const isActive = m.departmentId === user.activeDepartmentId
              return (
                <li key={m.departmentId}>
                  <button
                    onClick={() => choose(m.departmentId)}
                    className={'flex w-full items-center gap-2.5 rounded-btn px-3 py-2 text-left transition-colors ' + (isActive ? 'bg-slate-100' : 'hover:bg-slate-50')}
                  >
                    <span className="flex-1 min-w-0">
                      <span className="block truncate text-body-md font-medium text-ink">{deptLabel(m.department, m.departmentName)}</span>
                      <span className="block text-body-sm text-ink-muted">{ROLE_LABEL[m.role]}{m.subDepartment ? ` · ${m.subDepartment}` : ''}</span>
                    </span>
                    {isActive && <Check size={16} className="shrink-0 text-primary-ink" />}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

function MenuItem({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      className={
        'flex w-full items-center gap-2.5 rounded-btn px-3 py-2 text-body-md font-medium transition-colors ' +
        (danger ? 'text-danger-ink hover:bg-danger/10' : 'text-ink hover:bg-slate-100')
      }
    >
      {icon}
      {label}
    </button>
  )
}

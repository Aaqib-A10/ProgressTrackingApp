import { deptName } from '../../../lib/departments'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Plus, Trash2, Pencil, TriangleAlert, Bell, BellOff, Search, ShieldCheck, Users, User } from 'lucide-react'
import { Card } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Badge, type BadgeTone } from '../../../components/ui/Badge'
import { DataTable, type Column } from '../../../components/DataTable'
import { useToast } from '../../../components/ui/Toast'
import { useAuth } from '../../../lib/auth'
import {
  listBids, createBid, updateBid, deleteBid, listTeamActiveBids, findSimilarDeals,
  BID_STATUS_LABEL, BID_TYPE_LABEL, SUBMISSION_LABEL,
  type Bid, type BidStatus, type BidType, type BidSubmissionType, type BidInput, type TeamDeal,
} from '../../../lib/bidApi'

const STATUSES: BidStatus[] = ['ACTIVE', 'SUBMITTED', 'WON', 'CONTRACT', 'LOST']
/** Decided deals: they get a closed date. Contract = won and signed as a contract. */
const isDecided = (s: BidStatus) => s === 'WON' || s === 'LOST' || s === 'CONTRACT'
type Decision = 'WON' | 'LOST' | 'CONTRACT'
const TYPES: BidType[] = ['RFQ', 'RFP', 'BID', 'PO']
const SUBMISSION_TYPES: BidSubmissionType[] = ['PHYSICAL', 'EMAIL', 'PORTAL']

const STATUS_TONE: Record<BidStatus, BadgeTone> = { ACTIVE: 'primary', SUBMITTED: 'warning', WON: 'success', LOST: 'danger', CONTRACT: 'accent' }

// Colour the inline status select by state — Won green, Lost red, etc.
const STATUS_SELECT_CLS: Record<BidStatus, string> = {
  ACTIVE: 'border-primary/40 bg-primary/10 text-primary-ink',
  SUBMITTED: 'border-warning/40 bg-warning/10 text-warning-ink',
  WON: 'border-success/50 bg-success/10 text-success-ink',
  LOST: 'border-danger/50 bg-danger/10 text-danger-ink',
  CONTRACT: 'border-accent/50 bg-highlight-muted text-highlight-ink',
}

const inputCls =
  'h-10 w-full rounded-btn border border-line bg-card px-3 text-body-md text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10'
const filterCls =
  'h-9 rounded-btn border border-line bg-bg px-2 text-body-sm text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20'

function errMsg(e: unknown, fallback: string): string {
  const m = (e as { message?: string })?.message
  if (!m) return fallback
  try { return (JSON.parse(m) as { error?: string }).error || fallback } catch { return m }
}
/** Prices: whole dollars as $1,250; a buyback rate under a dollar as cents (12¢, 12.5¢), never a misleading "$0". */
const money = (v: number | null | undefined): string => {
  if (v == null) return '—'
  if (v > 0 && v < 1) { const c = Math.round(v * 1000) / 10; return `${c}¢` }
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Number.isInteger(v) ? 0 : 2 })
}

/** A deal's total: always whole dollars and cents ($14,400 or $14,400.50), never shown as ¢. */
const usd = (v: number | null | undefined): string =>
  v == null ? '—' : v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Number.isInteger(v) ? 0 : 2 })
/** What a typed total turns into: a non-negative number, or null when empty. */
const toTotal = (s: string): number | null => { const n = Number(s); return s.trim() && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null }

type PriceUnit = 'usd' | 'cents'
const UNIT_KEY = 'itad-price-unit'
const readUnit = (): PriceUnit => { try { return localStorage.getItem(UNIT_KEY) === 'cents' ? 'cents' : 'usd' } catch { return 'usd' } }
/** Dollars (as stored) → what the input shows in the chosen unit. */
const toUnit = (v: number | null | undefined, u: PriceUnit): string => (v == null ? '' : u === 'cents' ? String(Math.round(v * 10000) / 100) : String(v))
/** What the input shows → dollars (as stored). */
const fromUnit = (s: string, u: PriceUnit): number | null => { const n = Number(s); if (!s || !Number.isFinite(n)) return null; return u === 'cents' ? Math.round(n * 100) / 10000 : n }

/** A price box with a $ / ¢ switch: the ITAD team quotes buyback rates in cents, deals in dollars. Stored in dollars either way. */
function PriceInput({ value, onChange, unit, onUnit, autoFocus, className, placeholder }: { value: string; onChange: (v: string) => void; unit: PriceUnit; onUnit: (u: PriceUnit) => void; autoFocus?: boolean; className?: string; placeholder?: string }) {
  const switchTo = (u: PriceUnit) => {
    if (u === unit) return
    // Keep the same price when switching: 12¢ ↔ 0.12
    const d = fromUnit(value, unit)
    onChange(toUnit(d, u))
    onUnit(u)
    try { localStorage.setItem(UNIT_KEY, u) } catch { /* fine */ }
  }
  return (
    <div className="flex items-stretch gap-2">
      <input type="number" min="0" step={unit === 'cents' ? '0.1' : '0.01'} inputMode="decimal" autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? (unit === 'cents' ? '12' : '0.00')} className={className} aria-label={unit === 'cents' ? 'Price in cents' : 'Price in dollars'} />
      <div className="inline-flex shrink-0 rounded-btn border border-line bg-card p-0.5 text-body-sm" role="group" aria-label="Price unit">
        <button type="button" onClick={() => switchTo('usd')} className={'h-full rounded-md px-2.5 font-semibold ' + (unit === 'usd' ? 'bg-ink text-card' : 'text-ink-muted hover:text-ink')} title="Dollars">$</button>
        <button type="button" onClick={() => switchTo('cents')} className={'h-full rounded-md px-2.5 font-semibold ' + (unit === 'cents' ? 'bg-ink text-card' : 'text-ink-muted hover:text-ink')} title="Cents (per lb)">¢</button>
      </div>
    </div>
  )
}
function fmtDue(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}
function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
/** Due within 48h and still an open opportunity. */
function isUrgent(b: Bid): boolean {
  if (b.status !== 'ACTIVE') return false
  const diff = new Date(b.dueDate).getTime() - Date.now()
  return diff <= 48 * 3600 * 1000
}

export default function BidTracker() {
  const { user } = useAuth()
  const { addToast } = useToast()
  const [bids, setBids] = useState<Bid[] | null>(null)
  const [filter, setFilter] = useState<BidStatus | null>(null)
  const [query, setQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<BidType | ''>('')
  const [pickedAgent, setAgentFilter] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [editFor, setEditFor] = useState<Bid | null>(null)
  // A bid mid-way through a decision that needs extra input (Won/Lost).
  const [decideFor, setDecideFor] = useState<{ bid: Bid; status: Decision } | null>(null)
  // "My deals" or the whole team's open deals (who is working on what).
  const [view, setView] = useState<'mine' | 'team'>('mine')
  const [teamDeals, setTeamDeals] = useState<TeamDeal[] | null>(null)

  function reload() {
    listBids()
      .then((r) => setBids(r.bids))
      .catch(() => setBids([]))
    listTeamActiveBids().then((r) => setTeamDeals(r.deals)).catch(() => setTeamDeals([]))
  }
  useEffect(reload, [])

  // Agents present in the current data, for the Agent filter dropdown.
  const agents = useMemo(() => {
    const m = new Map<string, string>()
    for (const b of bids ?? []) m.set(b.agentId, b.agentName)
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [bids])
  // An agent whose last deal was deleted is no longer in the list: that is "All agents" again, as the list then shows.
  const agentFilter = agents.some((a) => a.id === pickedAgent) ? pickedAgent : ''

  // Effective date for the range filter: when the deal was closed, else its due date.
  const dateOf = (b: Bid) => (b.closedDate ?? b.dueDate).slice(0, 10)

  // The deals the filters leave (agent, type, dates, search): what the status cards count and add up.
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (bids ?? []).filter((b) => {
      if (typeFilter && b.type !== typeFilter) return false
      if (agentFilter && b.agentId !== agentFilter) return false
      if (from && dateOf(b) < from) return false
      if (to && dateOf(b) > to) return false
      if (!q) return true
      return [b.title, b.company, b.district, b.agentName, `#${b.number}`].some((f) => f?.toLowerCase().includes(q))
    })
  }, [bids, query, typeFilter, agentFilter, from, to])
  // The table: those of the status card that is pressed, or all of them. The cards keep their numbers either way.
  const filtered = useMemo(() => (filter ? matching.filter((b) => b.status === filter) : matching), [matching, filter])

  const extraFilters = Boolean(typeFilter || agentFilter || from || to)

  // What each card's deals are worth: their quoted prices added up (Won: the awarded prices; Contract: contract values).
  // A "Total" line joins when Total deal amounts were entered. The filters apply: pick an agent and every card is theirs.
  const cards = useMemo(() => {
    const sum = (list: Bid[], f: (b: Bid) => number | null) => list.reduce((t, b) => t + (f(b) ?? 0), 0)
    const card = (st: BidStatus): { count: number; money: [string, string][] } => {
      const list = matching.filter((b) => b.status === st)
      const main: [string, string] = st === 'WON' ? ['Awarded', money(sum(list, (b) => b.awardedPrice))]
        : st === 'CONTRACT' ? ['Contract value', usd(sum(list, (b) => b.totalAmount))]
        : ['Quoted', money(sum(list, (b) => b.priceQuoted))]
      const total = sum(list, (b) => b.totalAmount)
      return { count: list.length, money: st !== 'CONTRACT' && total > 0 ? [main, ['Total', usd(total)]] : [main] }
    }
    return { ACTIVE: card('ACTIVE'), SUBMITTED: card('SUBMITTED'), WON: card('WON'), CONTRACT: card('CONTRACT'), LOST: card('LOST') }
  }, [matching])

  // Total amount of the deals on screen (the filters apply, so a lead can pick one agent or a period).
  const totals = useMemo(() => {
    const sum = (list: Bid[]) => list.reduce((t, b) => t + (b.totalAmount ?? 0), 0)
    return {
      all: sum(filtered),
      won: sum(filtered.filter((b) => b.status === 'WON')),
      withAmount: filtered.filter((b) => b.totalAmount != null).length,
    }
  }, [filtered])

  /** Inline status change from the table. Won/Lost open a prompt for extra input first. */
  async function changeStatus(bid: Bid, status: BidStatus) {
    if (status === bid.status) return
    if (isDecided(status)) { setDecideFor({ bid, status: status as Decision }); return }
    try {
      await updateBid(bid.id, { status })
      addToast({ type: 'success', message: `Marked ${BID_STATUS_LABEL[status]}.` })
      reload()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not update status.') })
    }
  }

  async function remove(bid: Bid) {
    if (!confirm(`Delete bid "${bid.title}"?`)) return
    try {
      await deleteBid(bid.id)
      addToast({ type: 'success', message: 'Bid deleted.' })
      reload()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not delete.') })
    }
  }

  const columns: Column<Bid>[] = [
    { key: 'title', header: 'Bid Title', className: 'max-w-[300px]', render: (b) => (
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 font-medium text-ink">
          {b.reminderSet && <Bell size={13} className="shrink-0 text-primary-ink" />}
          {b.bidBond && (
            <span className="shrink-0 text-highlight-ink" title={b.bidBondAmount != null ? `Bid bond: ${money(b.bidBondAmount)}` : 'Bid bond required'}>
              <ShieldCheck size={13} />
            </span>
          )}
          <span className="truncate">{b.title}</span>
        </div>
        <div className="flex items-center gap-1.5 text-body-sm text-ink-muted">
          <span className="font-semibold uppercase text-ink-muted">{BID_TYPE_LABEL[b.type]}</span>
          <span>·</span>
          <span>#{b.number}</span>
          {b.submissionType && <><span>·</span><span>{SUBMISSION_LABEL[b.submissionType]}</span></>}
        </div>
      </div>
    ) },
    { key: 'company', header: 'Company', className: 'max-w-[240px]', render: (b) => (
      <div className="min-w-0">
        <div className="truncate text-ink">{b.company}</div>
        {b.district && <div className="truncate text-body-sm text-ink-muted">{b.district}</div>}
      </div>
    ) },
    { key: 'agent', header: 'Agent', render: (b) => b.agentName },
    { key: 'dueDate', header: 'Due Date', render: (b) => {
      const urgent = isUrgent(b)
      return (
        <span className={'inline-flex items-center gap-1 whitespace-nowrap ' + (urgent ? 'font-semibold text-danger-ink' : 'text-ink')}>
          {urgent && <TriangleAlert size={13} />}{fmtDue(b.dueDate)}
        </span>
      )
    } },
    { key: 'priceQuoted', header: 'Price Quoted', align: 'right', render: (b) => <span className="tabular-nums">{money(b.priceQuoted)}</span> },
    { key: 'awardedPrice', header: 'Awarded Price', align: 'right', render: (b) => {
      if (b.status === 'CONTRACT') return (
        <span className="inline-flex flex-col items-end leading-tight">
          <span className="font-semibold tabular-nums text-highlight-ink">{b.totalAmount != null ? usd(b.totalAmount) : 'Contract'}</span>
          <span className="text-body-sm text-ink-muted">{b.totalAmount != null ? 'contract' : 'no fixed price'}{b.contractEnd ? ` · until ${fmtDate(`${b.contractEnd}T12:00:00`)}` : ''}</span>
        </span>
      )
      const tone = b.awardedPrice == null ? 'text-ink-muted' : b.status === 'LOST' ? 'font-semibold text-danger-ink' : 'font-semibold text-success-ink'
      return <span className={'tabular-nums ' + tone}>{money(b.awardedPrice)}</span>
    } },
    { key: 'totalAmount', header: 'Total Amount', align: 'right', render: (b) => (
      <span className={'tabular-nums ' + (b.totalAmount == null ? 'text-ink-muted' : 'font-semibold text-ink')}>{usd(b.totalAmount)}</span>
    ) },
    { key: 'closedDate', header: 'Closed', render: (b) => (
      <span className="whitespace-nowrap text-body-sm text-ink-muted">{b.closedDate ? fmtDate(b.closedDate) : '—'}</span>
    ) },
    { key: 'status', header: 'Status', render: (b) => (
      <select
        value={b.status}
        onChange={(e) => changeStatus(b, e.target.value as BidStatus)}
        onClick={(e) => e.stopPropagation()}
        className={'h-9 rounded-btn border px-2 text-body-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/20 ' + STATUS_SELECT_CLS[b.status]}
      >
        {STATUSES.map((s) => <option key={s} value={s} className="bg-card text-ink">{BID_STATUS_LABEL[s]}</option>)}
      </select>
    ) },
    { key: 'actions', header: '', align: 'right', render: (b) => (
      <div className="flex items-center justify-end gap-0.5">
        <button onClick={() => setEditFor(b)} className="rounded p-1.5 text-ink-muted hover:bg-slate-100 hover:text-primary-ink" aria-label="Edit">
          <Pencil size={15} />
        </button>
        <button onClick={() => remove(b)} className="rounded p-1.5 text-ink-muted hover:bg-danger/10 hover:text-danger-ink" aria-label="Delete">
          <Trash2 size={15} />
        </button>
      </div>
    ) },
  ]

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-headline-lg text-ink">Deal Tracker</h1>
          <p className="mt-0.5 text-body-md text-ink-muted">Track {deptName('ITAD', 'ITAD')} deals from opportunity to close. Won deals feed the financial report.</p>
        </div>
        <Button leadingIcon={<Plus size={16} />} onClick={() => setAddOpen(true)}>New deal</Button>
      </div>

      <div className="inline-flex rounded-btn border border-line bg-card p-1" role="tablist">
        <button role="tab" aria-selected={view === 'mine'} onClick={() => setView('mine')} className={'inline-flex items-center gap-1.5 rounded-btn px-3 py-1.5 text-body-sm font-semibold ' + (view === 'mine' ? 'bg-primary text-primary-on' : 'text-ink-muted hover:text-ink')}>
          <User size={15} /> {user?.role === 'MEMBER' ? 'My deals' : 'All deals'}
        </button>
        <button role="tab" aria-selected={view === 'team'} onClick={() => setView('team')} className={'inline-flex items-center gap-1.5 rounded-btn px-3 py-1.5 text-body-sm font-semibold ' + (view === 'team' ? 'bg-primary text-primary-on' : 'text-ink-muted hover:text-ink')}>
          <Users size={15} /> Team's active deals{teamDeals ? ` (${teamDeals.length})` : ''}
        </button>
      </div>

      {view === 'team' ? <TeamDeals deals={teamDeals} /> : <>

      {/* Interactive status filter cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <MetricCard label="Active Opportunities" {...cards.ACTIVE} tone="primary" active={filter === 'ACTIVE'} onClick={() => setFilter(filter === 'ACTIVE' ? null : 'ACTIVE')} />
        <MetricCard label="Submitted" {...cards.SUBMITTED} tone="warning" active={filter === 'SUBMITTED'} onClick={() => setFilter(filter === 'SUBMITTED' ? null : 'SUBMITTED')} />
        <MetricCard label="Won" {...cards.WON} tone="success" active={filter === 'WON'} onClick={() => setFilter(filter === 'WON' ? null : 'WON')} />
        <MetricCard label="Contract" {...cards.CONTRACT} tone="accent" active={filter === 'CONTRACT'} onClick={() => setFilter(filter === 'CONTRACT' ? null : 'CONTRACT')} />
        <MetricCard label="Lost" {...cards.LOST} tone="danger" active={filter === 'LOST'} onClick={() => setFilter(filter === 'LOST' ? null : 'LOST')} />
        <div className="rounded-card border border-line bg-card p-4 shadow-card" aria-live="polite">
          <div className="text-body-sm font-medium text-ink-muted">
            {filter || extraFilters || query.trim() ? 'Total amount · shown deals' : user?.role === 'MEMBER' ? 'Total amount · my deals' : 'Total amount · all deals'}
          </div>
          <div className="mt-1 text-display-lg tabular-nums text-ink">{usd(totals.all)}</div>
          <div className="text-body-sm text-ink-muted">
            Won <span className="font-semibold text-success-ink">{usd(totals.won)}</span> · {totals.withAmount} of {filtered.length} with an amount
          </div>
        </div>
      </div>

      <Card flush>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search deals by title, company, district or agent…"
              className="h-9 w-full rounded-btn border border-line bg-bg pl-9 pr-3 text-body-sm text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as BidType | '')} className={filterCls} aria-label="Filter by type">
            <option value="">All types</option>
            {TYPES.map((t) => <option key={t} value={t}>{BID_TYPE_LABEL[t]}</option>)}
          </select>
          <select value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} className={filterCls} aria-label="Filter by agent">
            <option value="">All agents</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <div className="flex flex-wrap items-center gap-1.5 text-body-sm text-ink-muted">
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={filterCls} aria-label="Closed from" title="Closed / due from" />
            <span>–</span>
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={filterCls} aria-label="Closed to" title="Closed / due to" />
          </div>
          {(filter || extraFilters) && (
            <span className="flex items-center gap-2 text-body-sm text-ink-muted">
              {filter && <Badge tone={STATUS_TONE[filter]}>{BID_STATUS_LABEL[filter]}</Badge>}
              <button
                onClick={() => { setFilter(null); setTypeFilter(''); setAgentFilter(''); setFrom(''); setTo('') }}
                className="font-semibold text-primary-ink hover:underline"
              >
                Clear filters
              </button>
            </span>
          )}
        </div>
        {!bids ? (
          <p className="px-4 py-8 text-center text-body-md text-ink-muted">Loading…</p>
        ) : (
          <DataTable columns={columns} rows={filtered} getRowId={(b) => b.id} emptyMessage={filter || extraFilters ? 'No deals match these filters.' : 'No deals yet. Add your first opportunity.'} />
        )}
      </Card>
      </>}

      {addOpen && <BidFormModal agentName={user?.name ?? ''} teamDeals={teamDeals ?? []} onClose={() => setAddOpen(false)} onSaved={() => { setAddOpen(false); reload() }} />}
      {editFor && <BidFormModal bid={editFor} agentName={user?.name ?? ''} teamDeals={teamDeals ?? []} onClose={() => setEditFor(null)} onSaved={() => { setEditFor(null); reload() }} />}
      {decideFor && (
        <DecisionModal
          bid={decideFor.bid}
          status={decideFor.status}
          onClose={() => setDecideFor(null)}
          onSaved={() => { setDecideFor(null); reload() }}
        />
      )}
    </div>
  )
}

/** A status card: its count, and under it the money of its deals as [label, amount] lines. */
function MetricCard({ label, count, money: lines, tone, active, onClick }: { label: string; count: number; money?: [string, string][]; tone: BadgeTone; active: boolean; onClick: () => void }) {
  const accent = { primary: 'text-primary-ink', warning: 'text-warning-ink', success: 'text-success-ink', danger: 'text-danger-ink', neutral: 'text-ink', accent: 'text-highlight-ink' }[tone]
  const ring = { primary: 'ring-primary', warning: 'ring-warning', success: 'ring-success', danger: 'ring-danger', neutral: 'ring-ink', accent: 'ring-accent' }[tone]
  return (
    <button
      type="button"
      onClick={onClick}
      className={'rounded-card border bg-card p-4 text-left shadow-card transition-all hover:border-primary/40 ' + (active ? `border-transparent ring-2 ${ring}` : 'border-line')}
      aria-pressed={active}
    >
      <div className="text-body-sm font-medium text-ink-muted">{label}</div>
      <div className={'mt-1 text-display-lg tabular-nums ' + accent}>{count}</div>
      {lines?.map(([k, v]) => (
        <div key={k} className="text-body-sm text-ink-muted">{k} <span className="font-semibold tabular-nums text-ink">{v}</span></div>
      ))}
    </button>
  )
}

/** Convert an ISO datetime to the `YYYY-MM-DDTHH:mm` a datetime-local input needs (local tz). */
function toLocalInput(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Create/edit form. Agent is auto-filled from the session (locked) on new bids. */
function BidFormModal({ bid, agentName, teamDeals, onClose, onSaved }: { bid?: Bid | null; agentName: string; teamDeals: TeamDeal[]; onClose: () => void; onSaved: () => void }) {
  const { addToast } = useToast()
  const editing = !!bid
  const [title, setTitle] = useState(bid?.title ?? '')
  const [company, setCompany] = useState(bid?.company ?? '')
  const [type, setType] = useState<BidType>(bid?.type ?? 'RFQ')
  const [district, setDistrict] = useState(bid?.district ?? '')
  const [status, setStatus] = useState<BidStatus>(bid?.status ?? 'ACTIVE')
  const [dueDate, setDueDate] = useState(bid ? toLocalInput(bid.dueDate) : '')
  const [reminderSet, setReminderSet] = useState(bid?.reminderSet ?? true)
  const [submissionType, setSubmissionType] = useState<BidSubmissionType | null>(bid?.submissionType ?? null)
  const [unit, setUnit] = useState<PriceUnit>(readUnit)
  const [priceQuoted, setPriceQuoted] = useState(() => toUnit(bid?.priceQuoted, readUnit()))
  const [awardedPrice, setAwardedPrice] = useState(() => toUnit(bid?.awardedPrice, readUnit()))
  const [totalAmount, setTotalAmount] = useState(bid?.totalAmount != null ? String(bid.totalAmount) : '')
  const [contractStart, setContractStart] = useState(bid?.contractStart ?? '')
  const [contractEnd, setContractEnd] = useState(bid?.contractEnd ?? '')
  const [bidBond, setBidBond] = useState(bid?.bidBond ?? false)
  const [bidBondAmount, setBidBondAmount] = useState(bid?.bidBondAmount != null ? String(bid.bidBondAmount) : '')
  const [closedDate, setClosedDate] = useState(bid?.closedDate ? bid.closedDate.slice(0, 10) : '')
  const [saving, setSaving] = useState(false)

  // Price is prominent once the bid is being Submitted (or beyond).
  const priceProminent = status !== 'ACTIVE'

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !company.trim() || !dueDate) {
      addToast({ type: 'error', message: 'Title, company and due date are required.' })
      return
    }
    if (status === 'CONTRACT' && contractStart && contractEnd && contractEnd < contractStart) {
      addToast({ type: 'error', message: 'The contract cannot end before it starts.' })
      return
    }
    if ((status === 'WON' || status === 'LOST') && !awardedPrice) {
      addToast({ type: 'error', message: `Awarded price is required to mark a bid as ${status === 'WON' ? 'Won' : 'Lost'}.` })
      return
    }
    setSaving(true)
    const input: BidInput = {
      title: title.trim(),
      company: company.trim(),
      type,
      district: district.trim() || null,
      status,
      dueDate: new Date(dueDate).toISOString(),
      reminderSet,
      submissionType,
      priceQuoted: fromUnit(priceQuoted, unit),
      awardedPrice: (status === 'WON' || status === 'LOST') ? fromUnit(awardedPrice, unit) : null,
      bidBond,
      bidBondAmount: bidBond && bidBondAmount ? Number(bidBondAmount) : null,
      totalAmount: toTotal(totalAmount),
      contractStart: status === 'CONTRACT' ? contractStart || null : null,
      contractEnd: status === 'CONTRACT' ? contractEnd || null : null,
      // Only send a closed date for decided deals; empty lets the server default it to now.
      closedDate: isDecided(status) && closedDate ? new Date(closedDate).toISOString() : undefined,
    }
    try {
      if (editing) await updateBid(bid!.id, input)
      else await createBid(input)
      addToast({ type: 'success', message: editing ? 'Bid updated.' : 'Bid added.' })
      onSaved()
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, editing ? 'Could not update bid.' : 'Could not add bid.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? `Edit deal #${bid!.number}` : 'New deal'}
      size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} disabled={saving}>{editing ? 'Save changes' : 'Add bid'}</Button></>}
    >
      <form onSubmit={submit} className="space-y-4">
        <SimilarDealsWarning deals={findSimilarDeals(teamDeals, { title, company }, bid?.id)} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Bid title" required>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. County IT asset liquidation" className={inputCls} />
          </Field>
          <Field label="Company" required>
            <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Target client / organization" className={inputCls} />
          </Field>
          <Field label="Type" required>
            <select value={type} onChange={(e) => setType(e.target.value as BidType)} className={inputCls}>
              {TYPES.map((t) => <option key={t} value={t}>{BID_TYPE_LABEL[t]}</option>)}
            </select>
          </Field>
          <Field label="District">
            <input value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="e.g. school / regional district" className={inputCls} />
          </Field>
          <Field label="Due date & time" required>
            <input type="datetime-local" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Status">
            <select value={status} onChange={(e) => setStatus(e.target.value as BidStatus)} className={inputCls}>
              {STATUSES.map((s) => <option key={s} value={s}>{BID_STATUS_LABEL[s]}</option>)}
            </select>
          </Field>
        </div>

        <Field label="Submission type">
          <div className="flex flex-wrap gap-2">
            {SUBMISSION_TYPES.map((s) => {
              const on = submissionType === s
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSubmissionType(on ? null : s)}
                  className={'rounded-btn border px-3 py-1.5 text-body-sm font-semibold transition-colors ' + (on ? 'border-primary bg-primary text-primary-on' : 'border-line bg-card text-ink-muted hover:border-primary/40')}
                >
                  {SUBMISSION_LABEL[s]}
                </button>
              )
            })}
          </div>
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={(priceProminent ? 'Price quoted (buyback rate)' : 'Price quoted (optional at this stage)') + (unit === 'cents' ? ' · in cents' : '')}>
            <PriceInput value={priceQuoted} onChange={setPriceQuoted} unit={unit} onUnit={setUnit} className={inputCls + (priceProminent ? ' border-primary ring-2 ring-primary/20' : '')} />
          </Field>
          {status === 'LOST' && (
            <Field label={'Awarded price (winning bid)' + (unit === 'cents' ? ' · in cents' : '')} required>
              <PriceInput value={awardedPrice} onChange={setAwardedPrice} unit={unit} onUnit={setUnit} className={inputCls} />
            </Field>
          )}
          {(status === 'WON' || status === 'CONTRACT') && (
            <Field label={'Awarded price' + (status === 'WON' && unit === 'cents' ? ' · in cents' : '')} required={status === 'WON'}>
              <AwardedOrContract contract={status === 'CONTRACT'} onContract={(on) => setStatus(on ? 'CONTRACT' : 'WON')}>
                <PriceInput value={awardedPrice} onChange={setAwardedPrice} unit={unit} onUnit={setUnit} className={inputCls} />
              </AwardedOrContract>
            </Field>
          )}
          <Field label={status === 'CONTRACT' ? 'Contract value ($, if known)' : 'Total deal amount ($)'}>
            <input type="number" min="0" step="0.01" inputMode="decimal" value={totalAmount} onChange={(e) => setTotalAmount(e.target.value)} placeholder="e.g. 14400" className={inputCls} aria-label={status === 'CONTRACT' ? 'Contract value in dollars' : 'Total deal amount in dollars'} />
            <span className="mt-1 block text-body-sm text-ink-muted">
              {status === 'CONTRACT' ? 'Optional. Leave empty when there is no fixed price; add it later if it becomes known.' : 'The full dollar figure of the deal, not the per-lb rate. Optional.'}
            </span>
          </Field>
          {status === 'CONTRACT' && (
            <>
              <Field label="Contract starts">
                <input type="date" value={contractStart} max={contractEnd || undefined} onChange={(e) => setContractStart(e.target.value)} className={inputCls} />
              </Field>
              <Field label="Contract ends">
                <input type="date" value={contractEnd} min={contractStart || undefined} onChange={(e) => setContractEnd(e.target.value)} className={inputCls} />
              </Field>
            </>
          )}
          {isDecided(status) && (
            <Field label={status === 'CONTRACT' ? 'Signed date' : 'Closed date'}>
              <input type="date" value={closedDate} onChange={(e) => setClosedDate(e.target.value)} className={inputCls} />
              <span className="mt-1 block text-body-sm text-ink-muted">Defaults to today. Drives the financial report period.</span>
            </Field>
          )}
        </div>

        {/* Bid bond — applies to any type; amount is optional when required. */}
        <div className="rounded-btn border border-line bg-bg px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-body-sm text-ink">
              <ShieldCheck size={16} className={bidBond ? 'text-highlight-ink' : 'text-ink-muted'} />
              Bid bond required
            </div>
            <button type="button" role="switch" aria-checked={bidBond} onClick={() => setBidBond((v) => !v)}
              className={'relative h-6 w-11 rounded-full transition-colors ' + (bidBond ? 'bg-accent' : 'bg-slate-300')}>
              <span className={'absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ' + (bidBond ? 'translate-x-5' : 'translate-x-0.5')} />
            </button>
          </div>
          {bidBond && (
            <div className="mt-3">
              <Field label="Bid bond amount (optional)">
                <input type="number" min="0" step="0.01" inputMode="decimal" value={bidBondAmount} onChange={(e) => setBidBondAmount(e.target.value)} placeholder="0.00" className={inputCls} />
              </Field>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-btn border border-line bg-bg px-3 py-2">
          <div className="flex items-center gap-2 text-body-sm text-ink">
            {reminderSet ? <Bell size={16} className="text-primary-ink" /> : <BellOff size={16} className="text-ink-muted" />}
            Send a reminder before the due date
          </div>
          <button type="button" role="switch" aria-checked={reminderSet} onClick={() => setReminderSet((v) => !v)}
            className={'relative h-6 w-11 rounded-full transition-colors ' + (reminderSet ? 'bg-primary' : 'bg-slate-300')}>
            <span className={'absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ' + (reminderSet ? 'translate-x-5' : 'translate-x-0.5')} />
          </button>
        </div>

        {/* Agent — auto-filled and locked (the bid owner when editing) */}
        <Field label="Agent">
          <input value={bid?.agentName ?? agentName} disabled readOnly className={inputCls + ' cursor-not-allowed bg-slate-100 text-ink-muted'} title="Auto-assigned to the submitting agent" />
        </Field>
      </form>
    </Modal>
  )
}

/**
 * Prompt shown when a bid is decided from the table.
 *  - Won: capture the final awarded price.
 *  - Lost: capture the winning price and the company it went to.
 */
function DecisionModal({ bid, status, onClose, onSaved }: { bid: Bid; status: Decision; onClose: () => void; onSaved: () => void }) {
  // Won can turn into Contract (a contract was sent, no price) and back, without closing the window.
  const [mode, setMode] = useState<Decision>(status)
  if (mode === 'CONTRACT') return <ContractModal bid={bid} onClose={onClose} onSaved={onSaved} onPrice={() => setMode('WON')} />
  return <WonLostModal bid={bid} status={mode} onClose={onClose} onSaved={onSaved} onContract={() => setMode('CONTRACT')} />
}

/** Where the awarded price goes: the price box, or "Contract (no price)" when a contract was sent and there is no fixed price. */
function AwardedOrContract({ contract, onContract, children }: { contract: boolean; onContract: (on: boolean) => void; children: React.ReactNode }) {
  const chip = (on: boolean) => 'rounded-btn px-3 py-1 text-body-sm font-semibold transition-colors ' + (on ? 'bg-ink text-card' : 'text-ink-muted hover:text-ink')
  return (
    <div className="space-y-2">
      <div className="inline-flex rounded-btn border border-line bg-card p-0.5" role="radiogroup" aria-label="Awarded price or contract">
        <button type="button" role="radio" aria-checked={!contract} onClick={() => onContract(false)} className={chip(!contract)}>Price</button>
        <button type="button" role="radio" aria-checked={contract} onClick={() => onContract(true)} className={chip(contract)}>Contract (no price)</button>
      </div>
      {contract
        ? <p className="rounded-btn border border-accent/40 bg-highlight-muted px-3 py-2 text-body-sm text-highlight-ink">A contract was sent: no awarded price needed. The deal is saved as <b>Contract</b>.</p>
        : children}
    </div>
  )
}

/** Mark a deal as Contract: won, a contract was sent, no fixed price. The contract value and dates are optional. */
function ContractModal({ bid, onClose, onSaved, onPrice }: { bid: Bid; onClose: () => void; onSaved: () => void; onPrice: () => void }) {
  const { addToast } = useToast()
  const [value, setValue] = useState(bid.totalAmount != null ? String(bid.totalAmount) : '')
  const [start, setStart] = useState(bid.contractStart ?? '')
  const [end, setEnd] = useState(bid.contractEnd ?? '')
  const [saving, setSaving] = useState(false)

  async function save() {
    const v = toTotal(value)
    if (start && end && end < start) { addToast({ type: 'error', message: 'The contract cannot end before it starts.' }); return }
    setSaving(true)
    try {
      await updateBid(bid.id, { status: 'CONTRACT', totalAmount: v, contractStart: start || null, contractEnd: end || null })
      addToast({ type: 'success', message: 'Deal marked Contract.' })
      onSaved()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not save.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Mark as Contract"
      size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving}>Save as Contract</Button></>}
    >
      <p className="mb-3 text-body-sm text-ink-muted">
        <b className="text-ink">{bid.title}</b> is won with a contract and no fixed price, so there is no awarded price to enter.
      </p>
      <div className="space-y-4">
        <Field label="Awarded price">
          <AwardedOrContract contract onContract={(on) => { if (!on) onPrice() }}>{null}</AwardedOrContract>
        </Field>
        <Field label="Contract value ($, if known)">
          <input type="number" min="0" step="0.01" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Optional" className={inputCls} aria-label="Contract value in dollars" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts">
            <input type="date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Ends">
            <input type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} className={inputCls} />
          </Field>
        </div>
      </div>
    </Modal>
  )
}

function WonLostModal({ bid, status, onClose, onSaved, onContract }: { bid: Bid; status: 'WON' | 'LOST'; onClose: () => void; onSaved: () => void; onContract: () => void }) {
  const { addToast } = useToast()
  const isLost = status === 'LOST'
  const [unit, setUnit] = useState<PriceUnit>(readUnit)
  const [price, setPrice] = useState(() => toUnit(bid.awardedPrice ?? bid.priceQuoted, readUnit()))
  const [company, setCompany] = useState(bid.company)
  const [total, setTotal] = useState(bid.totalAmount != null ? String(bid.totalAmount) : '')
  const [saving, setSaving] = useState(false)

  async function save() {
    if (!price || (fromUnit(price, unit) ?? 0) <= 0) {
      addToast({ type: 'error', message: 'Enter the awarded price.' })
      return
    }
    if (isLost && !company.trim()) {
      addToast({ type: 'error', message: 'Enter the company it was awarded to.' })
      return
    }
    setSaving(true)
    try {
      await updateBid(bid.id, { status, awardedPrice: fromUnit(price, unit) ?? 0, ...(isLost ? { company: company.trim() } : { totalAmount: toTotal(total) }) })
      addToast({ type: 'success', message: isLost ? 'Bid marked Lost.' : 'Bid marked Won.' })
      onSaved()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not save.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isLost ? 'Mark as Lost' : 'Mark as Won'}
      size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving}>{isLost ? 'Save as Lost' : 'Save as Won'}</Button></>}
    >
      <p className="mb-3 text-body-sm text-ink-muted">
        {isLost
          ? <>Record the winning price and the company that won <b className="text-ink">{bid.title}</b>.</>
          : <>Enter the final accepted price for <b className="text-ink">{bid.title}</b> before saving.</>}
      </p>
      <div className="space-y-4">
        <Field label={(isLost ? 'Awarded price (winning bid)' : 'Awarded price') + (unit === 'cents' ? ' · in cents' : '')} required>
          {isLost
            ? <PriceInput value={price} onChange={setPrice} unit={unit} onUnit={setUnit} autoFocus className={inputCls} />
            : (
              <AwardedOrContract contract={false} onContract={(on) => { if (on) onContract() }}>
                <PriceInput value={price} onChange={setPrice} unit={unit} onUnit={setUnit} autoFocus className={inputCls} />
              </AwardedOrContract>
            )}
        </Field>
        {!isLost && (
          <Field label="Total deal amount ($)">
            <input type="number" min="0" step="0.01" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="e.g. 14400" className={inputCls} aria-label="Total deal amount in dollars" />
            <span className="mt-1 block text-body-sm text-ink-muted">The full dollar figure of the deal. Optional.</span>
          </Field>
        )}
        {isLost && (
          <Field label="Awarded to (company)" required>
            <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Winning company" className={inputCls} />
          </Field>
        )}
      </div>
    </Modal>
  )
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-body-sm font-medium text-ink">
        {label}{required && <span className="text-danger-ink"> *</span>}
      </span>
      {children}
    </label>
  )
}

/** Someone already has an open deal that looks like this one: say who, before it is saved. */
function SimilarDealsWarning({ deals }: { deals: TeamDeal[] }) {
  if (!deals.length) return null
  return (
    <div className="rounded-btn border border-warning/40 bg-warning/10 p-3 text-body-sm text-ink" role="alert">
      <p className="flex items-center gap-1.5 font-semibold text-warning-ink"><TriangleAlert size={15} /> Someone may already be working on this</p>
      <ul className="mt-1.5 space-y-1">
        {deals.map((d) => (
          <li key={d.id}>
            <span className="font-medium">{d.title}</span> · {d.company}{d.district ? ` · ${d.district}` : ''}
            <span className="text-ink-muted"> · {d.mine ? 'your deal' : d.agentName} · {BID_STATUS_LABEL[d.status]} · due {fmtDate(d.dueDate)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-ink-muted">Check with them before adding it, so two people don't work on the same deal.</p>
    </div>
  )
}

/** Every open deal in the ITAD team and who owns it (read only). */
function TeamDeals({ deals }: { deals: TeamDeal[] | null }) {
  const [q, setQ] = useState('')
  const [agent, setAgent] = useState('')
  const agents = useMemo(() => [...new Map((deals ?? []).map((d) => [d.agentId, d.agentName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [deals])
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (deals ?? []).filter((d) => (!agent || d.agentId === agent) && (!t || [d.title, d.company, d.district, d.agentName, `#${d.number}`].some((f) => f.toLowerCase().includes(t))))
  }, [deals, q, agent])
  const cols: Column<TeamDeal>[] = [
    { key: 'title', header: 'Deal', wrap: true, render: (d) => (
      <div>
        <div className="font-medium text-ink">{d.title}</div>
        <div className="text-body-sm text-ink-muted"><span className="font-semibold uppercase">{BID_TYPE_LABEL[d.type]}</span> · #{d.number}</div>
      </div>
    ) },
    { key: 'company', header: 'Company', wrap: true, render: (d) => <span>{d.company}{d.district && d.district.trim().toLowerCase() !== d.company.trim().toLowerCase() ? <span className="block text-body-sm text-ink-muted">{d.district}</span> : null}</span> },
    { key: 'agent', header: 'Working on it', render: (d) => d.mine ? <Badge tone="primary">You</Badge> : <span className="font-medium text-ink">{d.agentName}</span> },
    { key: 'status', header: 'Status', render: (d) => <Badge tone={STATUS_TONE[d.status]}>{BID_STATUS_LABEL[d.status]}</Badge> },
    { key: 'due', header: 'Due', align: 'right', render: (d) => fmtDue(d.dueDate) },
  ]
  return (
    <Card flush>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <div className="relative min-w-[200px] flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Check if a deal is taken: search title, company, district or person…" className="h-9 w-full rounded-btn border border-line bg-bg pl-9 pr-3 text-body-sm text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20" />
        </div>
        <select value={agent} onChange={(e) => setAgent(e.target.value)} className={filterCls} aria-label="Filter by person">
          <option value="">Everyone</option>
          {agents.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <span className="text-body-sm text-ink-muted">Active and submitted deals of the whole {deptName('ITAD', 'ITAD')} team</span>
      </div>
      {!deals ? <p className="px-4 py-8 text-center text-body-md text-ink-muted">Loading…</p>
        : <DataTable columns={cols} rows={rows} getRowId={(d) => d.id} emptyMessage={q || agent ? 'Nobody is working on a deal like that.' : 'No open deals in the team.'} />}
    </Card>
  )
}

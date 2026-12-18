import { useEffect, useState } from 'react'
import { TeamRegister } from './TeamRegister'
import { useSearchParams } from 'react-router-dom'
import { TeamWfhInbox } from '../../../components/attendance/WfhRequests'
import { TeamFixInbox } from '../../../components/attendance/FixRequests'
import { LogIn, Coffee, LogOut, UserX, Settings2, Pencil, CalendarOff, Trash2, Download, MessageSquare, House, Eye, Lock } from 'lucide-react'
import { Card } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Badge, type BadgeTone } from '../../../components/ui/Badge'
import { Toggle } from '../../../components/ui/Toggle'
import { DataTable, type Column } from '../../../components/DataTable'
import { useRange } from '../../../components/layout/AppShell'
import { useToast } from '../../../components/ui/Toast'
import { useAuth } from '../../../lib/auth'
import { downloadAttendanceCsv } from '../../../lib/reports'
import { DEPARTMENTS, DEPARTMENT_LABEL, shownDepartments } from '../../../lib/departments'
import type { Department } from '../../../lib/types'
import {
  getAttendanceTeam,
  putAttendanceShift,
  getAttendanceHistory,
  correctAttendanceDay,
  getUserShift,
  putUserShift,
  clearUserShift,
  markLeave,
  removeLeave,
  setAttendanceRemote,
  formatMinutes,
  getDayBreaks,
  addDayBreak,
  updateBreak,
  deleteBreak,
  type DayBreaksResponse,
  type BreakType,
  type LeaveMarkType,
  type ClockState,
  type Shift,
  type TeamAttendanceResponse,
  type TeamAttendanceRow,
  type AttendanceDayRow,
} from '../../../lib/attendanceApi'

/** Minutes → decimal hours string for inputs, e.g. 480 → "8", 510 → "8.5". */
const minToHours = (min: number) => String(Math.round((min / 60) * 100) / 100)
const hoursToMin = (h: string) => Math.round((parseFloat(h) || 0) * 60)

const STATE_META: Record<ClockState, { tone: BadgeTone; label: string }> = {
  IN: { tone: 'success', label: 'Working' },
  ON_BREAK: { tone: 'warning', label: 'On break' },
  OUT: { tone: 'neutral', label: 'Checked out' },
  NOT_IN: { tone: 'danger', label: 'Not in' },
}

function errMsg(e: unknown, fallback: string): string {
  const m = (e as { message?: string })?.message
  if (!m) return fallback
  try {
    return (JSON.parse(m) as { error?: string }).error || fallback
  } catch {
    return m
  }
}

function fmtDate(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

function MiniStat({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone: string }) {
  return (
    <div className="flex items-center gap-3 rounded-card border border-line bg-card p-4 shadow-card">
      <span className={'flex h-9 w-9 items-center justify-center rounded-btn ' + tone}>{icon}</span>
      <div>
        <div className="text-headline-md font-bold tabular-nums text-ink">{value}</div>
        <div className="text-body-sm text-ink-muted">{label}</div>
      </div>
    </div>
  )
}

export default function TeamAttendance() {
  const { range, custom } = useRange()
  const { addToast } = useToast()
  const { user } = useAuth()
  const isAdmin = user?.role === 'SUPER_ADMIN'
  const [data, setData] = useState<TeamAttendanceResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [shiftOpen, setShiftOpen] = useState(false)
  const [selected, setSelected] = useState<TeamAttendanceRow | null>(null)
  const [dept, setDept] = useState<'ALL' | Department>('ALL')
  // Only Super Admins pick a department; when they view "All" the roster is grouped per department.
  const groupByDept = isAdmin && dept === 'ALL'
  // Opened from a "asks to work from home" notice: the requests card is outlined.
  const [params] = useSearchParams()
  const wfhFocus = params.get('wfh') === '1'
  const fixFocus = params.get('fixes') === '1'
  const [tab, setTab] = useState<'overview' | 'register'>(() => (params.get('view') === 'register' ? 'register' : 'overview'))

  async function endBreakNow(id: string, name: string) {
    try { await updateBreak(id, { end: 'now' }); addToast({ type: 'success', message: `${name.split(' ')[0]}'s break ended.` }); reload() }
    catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not end the break.') }) }
  }

  function reload() {
    setLoading(true)
    getAttendanceTeam(range, custom, dept)
      .then(setData)
      .catch(() => addToast({ type: 'error', message: 'Could not load team attendance.' }))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    let active = true
    setLoading(true)
    getAttendanceTeam(range, custom, dept)
      .then((r) => active && setData(r))
      .catch(() => active && addToast({ type: 'error', message: 'Could not load team attendance.' }))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [range, custom, dept, addToast])

  const columns: Column<TeamAttendanceRow>[] = [
    {
      key: 'name',
      header: 'Member',
      render: (r) => (
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-ink">{r.name}</span>
            {r.workModeToday && (
              <Badge tone="accent"><House size={11} className="mr-0.5 inline" />{r.workModeToday === 'REMOTE' ? 'Works from home' : 'WFH today'}</Badge>
            )}
            {r.hasOverride && <Badge tone="primary">Custom hours</Badge>}
            {r.graceLimitExceeded ? (
              <Badge tone="danger">Grace limit · {r.lateThisMonth}</Badge>
            ) : r.lateThisMonth > 0 ? (
              <Badge tone="warning">{r.lateThisMonth} late (mo)</Badge>
            ) : null}
            {r.breakOverToday && <Badge tone="danger">Break over</Badge>}
            {r.brbOverToday && <Badge tone="danger">BRB over</Badge>}
          </div>
          {data?.scope === 'COMPANY' && !groupByDept && <div className="text-body-sm text-ink-muted">{r.department}</div>}
        </div>
      ),
    },
    { key: 'today', header: 'Today', render: (r) => <Badge tone={STATE_META[r.todayState].tone} dot>{STATE_META[r.todayState].label}</Badge> },
    { key: 'present', header: 'Present', align: 'right', render: (r) => r.presentDays },
    {
      key: 'shifts',
      header: 'Shifts done',
      align: 'right',
      render: (r) => (
        <span className={r.presentDays > 0 && r.completedShifts === r.presentDays ? 'font-semibold text-success-ink' : r.completedShifts < r.presentDays ? 'text-warning-ink' : ''}>
          {r.completedShifts}/{r.presentDays}
        </span>
      ),
    },
    { key: 'late', header: 'Late', align: 'right', render: (r) => (r.lateDays ? <span className="font-semibold text-warning-ink">{r.lateDays}</span> : '0') },
    { key: 'leave', header: 'Leave', align: 'right', render: (r) => r.leaveDays },
    { key: 'worked', header: 'Worked', align: 'right', render: (r) => formatMinutes(r.totalWorkedMin) },
    { key: 'break', header: 'Break', align: 'right', render: (r) => formatMinutes(r.totalBreakMin) },
    { key: 'overtime', header: 'Overtime', align: 'right', render: (r) => (r.totalOvertimeMin ? <span className="font-medium text-primary-ink">{formatMinutes(r.totalOvertimeMin)}</span> : '—') },
    { key: 'avg', header: 'Avg in', align: 'right', render: (r) => r.avgCheckIn ?? '—' },
    {
      key: 'edit',
      header: '',
      align: 'right',
      render: (r) => (
        <button onClick={(e) => { e.stopPropagation(); setSelected(r) }} className="flex h-8 w-8 items-center justify-center rounded-btn text-ink-muted hover:bg-slate-100 hover:text-primary-ink" title={r.editLock ? `See ${r.name}'s attendance` : `Edit ${r.name}'s times`}>
          {r.editLock ? <Eye size={15} /> : <Pencil size={15} />}
        </button>
      ),
    },
  ]

  const s = data?.summary

  // When grouping by department, order rows by the canonical department order then name
  // so the sections render ITAD → Lead Generation → Marketing → CSR → Ecommerce.
  const deptOrder = DEPARTMENTS.map((d) => DEPARTMENT_LABEL[d.value])
  const tableRows = (() => {
    const rows = data?.rows ?? []
    if (!groupByDept) return rows
    return [...rows].sort((a, b) => {
      const ao = deptOrder.indexOf(a.department)
      const bo = deptOrder.indexOf(b.department)
      return (ao === -1 ? 999 : ao) - (bo === -1 ? 999 : bo) || a.name.localeCompare(b.name)
    })
  })()

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-headline-lg text-ink">Team Attendance</h1>
          <p className="mt-0.5 text-body-md text-ink-muted">
            Who's in now and hours over the period{data ? ` · shift ${data.shift.startTime}–${data.shift.endTime}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <div className="pt-tabs inline-flex flex-wrap gap-1.5">
              <button
                onClick={() => setDept('ALL')}
                className={'rounded-full px-3.5 py-1.5 text-body-sm font-medium transition-colors ' + (dept === 'ALL' ? 'bg-primary text-primary-on' : 'bg-slate-100 text-ink-muted hover:bg-slate-200')}
              >
                All
              </button>
              {shownDepartments().map((d) => (
                <button
                  key={d.value}
                  onClick={() => setDept(d.value)}
                  className={'rounded-full px-3.5 py-1.5 text-body-sm font-medium transition-colors ' + (dept === d.value ? 'bg-primary text-primary-on' : 'bg-slate-100 text-ink-muted hover:bg-slate-200')}
                >
                  {d.label}
                </button>
              ))}
            </div>
          )}
          <Button
            size="sm"
            variant="secondary"
            leadingIcon={<Download size={16} />}
            onClick={() =>
              downloadAttendanceCsv(range, custom, isAdmin && dept !== 'ALL' ? dept : undefined).catch(() =>
                addToast({ type: 'error', message: 'Export failed.' }),
              )
            }
          >
            Export CSV
          </Button>
          {data?.canEditShift && (
            <Button size="sm" variant="secondary" leadingIcon={<Settings2 size={16} />} onClick={() => setShiftOpen(true)}>
              Shift settings
            </Button>
          )}
        </div>
      </div>

      <TeamWfhInbox onDecided={reload} highlight={wfhFocus} />
      <TeamFixInbox onDecided={reload} highlight={fixFocus} />

      <div className="inline-flex rounded-btn border border-line bg-card p-0.5" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')} className={'h-8 rounded-md px-4 text-body-sm font-semibold ' + (tab === 'overview' ? 'bg-ink text-card' : 'text-ink-muted hover:text-ink')}>Overview</button>
        <button type="button" role="tab" aria-selected={tab === 'register'} onClick={() => setTab('register')} className={'h-8 rounded-md px-4 text-body-sm font-semibold ' + (tab === 'register' ? 'bg-ink text-card' : 'text-ink-muted hover:text-ink')}>Register: in and out by day</button>
      </div>

      {tab === 'register' ? (
        <TeamRegister department={isAdmin && dept !== 'ALL' ? dept : undefined} groupByDept={groupByDept} onOpenPerson={(id) => { const r = data?.rows.find((x) => x.userId === id); if (r) setSelected(r) }} />
      ) : (
      <>

      {s && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <MiniStat icon={<LogIn size={18} />} label="Working now" value={s.inNow} tone="bg-success/10 text-success-ink" />
          <MiniStat icon={<Coffee size={18} />} label="On break" value={s.onBreakNow} tone="bg-warning/10 text-warning-ink" />
          <MiniStat icon={<LogOut size={18} />} label="Checked out" value={s.outNow} tone="bg-slate-100 text-ink-muted" />
          <MiniStat icon={<UserX size={18} />} label="Not in yet" value={s.notInNow} tone="bg-danger/10 text-danger-ink" />
        </div>
      )}

      {data && (
        <Card title="Who's in now" subtitle={`${data.summary.members} people in view`}>
          {data.board.length === 0 ? (
            <p className="py-4 text-center text-body-sm text-ink-muted">No members in scope.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {[...data.board]
                .sort((a, b) => ['IN', 'ON_BREAK', 'OUT', 'NOT_IN'].indexOf(a.state) - ['IN', 'ON_BREAK', 'OUT', 'NOT_IN'].indexOf(b.state))
                .map((b) => (
                  <div key={b.userId} className="flex items-center gap-2 rounded-full border border-line bg-bg py-1 pl-1 pr-3">
                    <span className={'flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold text-ink ' + toneBg(b.state)}>
                      {initials(b.name)}
                    </span>
                    <span className="text-body-sm font-medium text-ink">{b.name.split(' ')[0]}</span>
                    {b.workMode && <span title="Working from home"><House size={13} className="text-highlight-ink" /></span>}
                    <span className={'h-2 w-2 rounded-full ' + dotColor(b.state)} title={STATE_META[b.state].label} />
                    {b.openBreak && (
                      <>
                        <span className={'text-[11px] font-semibold ' + (b.openBreak.minutes > (b.openBreak.type === 'BRB' ? 20 : 65) ? 'text-danger-ink' : 'text-warning-ink')} title={`On ${b.openBreak.type === 'BRB' ? 'BRB' : 'break'} since ${b.openBreak.since}`}>
                          {b.openBreak.type === 'BRB' ? 'BRB' : 'Break'} {b.openBreak.minutes}m
                        </span>
                        {!b.editLock && <button type="button" onClick={() => endBreakNow(b.openBreak!.id, b.name)} className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-ink-muted hover:border-primary hover:text-primary-ink" title="End this break now">End</button>}
                      </>
                    )}
                  </div>
                ))}
            </div>
          )}
        </Card>
      )}

      <Card flush>
        {loading ? (
          <div className="p-5 text-body-md text-ink-muted">Loading…</div>
        ) : (
          <DataTable
            columns={columns}
            rows={tableRows}
            getRowId={(r) => r.userId}
            onRowClick={(r) => setSelected(r)}
            groupBy={groupByDept ? (r) => r.department : undefined}
            renderGroupHeader={
              groupByDept
                ? (key, rows) => (
                    <div className="flex items-center gap-2">
                      <span className="text-label-md font-semibold uppercase text-ink">{key}</span>
                      <span className="text-body-sm text-ink-muted">· {rows.length}</span>
                    </div>
                  )
                : undefined
            }
            emptyMessage="No members to show."
          />
        )}
      </Card>

      </>
      )}

      {shiftOpen && data && (
        <ShiftModal current={data.shift} scope={data.scope} onClose={() => setShiftOpen(false)} onSaved={(shift) => { setData({ ...data, shift }); setShiftOpen(false) }} />
      )}
      {selected && (
        <MemberModal member={selected} range={range} custom={custom} onClose={() => setSelected(null)} onCorrected={reload} />
      )}
    </div>
  )
}

function initials(name: string): string {
  return name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()
}
function toneBg(state: ClockState): string {
  return { IN: 'bg-success/15', ON_BREAK: 'bg-warning/15', OUT: 'bg-slate-200', NOT_IN: 'bg-danger/15' }[state]
}
function dotColor(state: ClockState): string {
  return { IN: 'bg-success', ON_BREAK: 'bg-warning', OUT: 'bg-slate-400', NOT_IN: 'bg-danger' }[state]
}

// Day-of-week toggles (0=Sun … 6=Sat) and a curated IANA timezone list.
const WEEKDAYS = [
  { n: 0, label: 'Su' },
  { n: 1, label: 'Mo' },
  { n: 2, label: 'Tu' },
  { n: 3, label: 'We' },
  { n: 4, label: 'Th' },
  { n: 5, label: 'Fr' },
  { n: 6, label: 'Sa' },
]
// value = IANA zone, label = friendly name (so US Central/Pacific etc. are obvious).
const TIMEZONES: { value: string; label: string }[] = [
  { value: 'Asia/Karachi', label: 'Pakistan – Karachi (PKT)' },
  { value: 'Asia/Dubai', label: 'UAE – Dubai (GST)' },
  { value: 'Asia/Kolkata', label: 'India – Kolkata (IST)' },
  { value: 'Asia/Manila', label: 'Philippines – Manila (PHT)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT)' },
  { value: 'Europe/London', label: 'UK – London (GMT/BST)' },
  { value: 'Europe/Berlin', label: 'Europe – Berlin (CET/CEST)' },
  { value: 'America/New_York', label: 'US Eastern – New York (ET)' },
  { value: 'America/Chicago', label: 'US Central – Chicago (CT)' },
  { value: 'America/Denver', label: 'US Mountain – Denver (MT)' },
  { value: 'America/Los_Angeles', label: 'US Pacific – Los Angeles (PT)' },
  { value: 'Australia/Sydney', label: 'Australia – Sydney (AET)' },
  { value: 'UTC', label: 'UTC' },
]

/** Shared start/end/grace/required/working-days/timezone editor used by the shift + per-account modals. */
function ShiftFields({ value, onChange }: { value: Shift; onChange: (s: Shift) => void }) {
  const set = (patch: Partial<Shift>) => onChange({ ...value, ...patch })
  const overnight = value.endTime <= value.startTime
  const workingDays = value.workingDays ?? []
  const toggleDay = (n: number) =>
    set({ workingDays: workingDays.includes(n) ? workingDays.filter((d) => d !== n) : [...workingDays, n].sort((a, b) => a - b) })

  const [perDay, setPerDay] = useState(!!value.dayTimes && Object.keys(value.dayTimes).length > 0)
  function enablePerDay(on: boolean) {
    setPerDay(on)
    if (!on) { set({ dayTimes: null }); return }
    const dt: Record<string, { startTime: string; endTime: string }> = {}
    for (const n of workingDays) dt[String(n)] = value.dayTimes?.[String(n)] ?? { startTime: value.startTime, endTime: value.endTime }
    set({ dayTimes: dt })
  }
  const dayTimeFor = (n: number) => value.dayTimes?.[String(n)] ?? { startTime: value.startTime, endTime: value.endTime }
  function setDayTime(n: number, patch: Partial<{ startTime: string; endTime: string }>) {
    set({ dayTimes: { ...(value.dayTimes ?? {}), [String(n)]: { ...dayTimeFor(n), ...patch } } })
  }

  return (
    <div className="space-y-4">
      <label className="flex items-center justify-between rounded-btn border border-line bg-bg px-3 py-2">
        <span className="text-body-sm font-medium text-ink">Custom hours per day <span className="font-normal text-ink-muted">(different start/end each weekday)</span></span>
        <Toggle checked={perDay} onChange={enablePerDay} label="Custom hours per day" />
      </label>

      {!perDay ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start time"><input type="time" value={value.startTime} onChange={(e) => set({ startTime: e.target.value })} className={inputCls} /></Field>
          <Field label="End time"><input type="time" value={value.endTime} onChange={(e) => set({ endTime: e.target.value })} className={inputCls} /></Field>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-body-sm font-medium text-ink">Hours per working day</p>
          {workingDays.length === 0 ? (
            <p className="text-body-sm text-ink-muted">Select working days below first.</p>
          ) : (
            [...workingDays].sort((a, b) => a - b).map((n) => (
              <div key={n} className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-body-sm font-semibold text-ink">{WEEKDAYS.find((d) => d.n === n)?.label}</span>
                <input type="time" value={dayTimeFor(n).startTime} onChange={(e) => setDayTime(n, { startTime: e.target.value })} className={inputCls} />
                <span className="text-ink-muted">–</span>
                <input type="time" value={dayTimeFor(n).endTime} onChange={(e) => setDayTime(n, { endTime: e.target.value })} className={inputCls} />
              </div>
            ))
          )}
          <p className="text-[11px] text-ink-muted">The base Start/End above is used for any day without a custom time.</p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Grace (minutes)">
          <input type="number" min={0} max={120} value={value.graceMin} onChange={(e) => set({ graceMin: Number(e.target.value) })} className={inputCls} />
        </Field>
        <Field label="Required hours">
          <input type="number" min={0} max={24} step={0.5} value={minToHours(value.requiredMinutes)} onChange={(e) => set({ requiredMinutes: hoursToMin(e.target.value) })} className={inputCls} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="BRB allowance (minutes/day)">
          <input type="number" min={0} max={120} value={value.brbAllowanceMin} onChange={(e) => set({ brbAllowanceMin: Number(e.target.value) })} className={inputCls} />
        </Field>
        <Field label="Break allowance (minutes/day)">
          <input type="number" min={0} max={600} value={value.breakAllowanceMin} onChange={(e) => set({ breakAllowanceMin: Number(e.target.value) })} className={inputCls} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="End a forgotten BRB after (minutes)">
          <input type="number" min={0} max={240} value={value.brbCutoffMin ?? 30} onChange={(e) => set({ brbCutoffMin: Number(e.target.value) })} className={inputCls} />
        </Field>
        <Field label="End a forgotten break after (minutes)">
          <input type="number" min={0} max={600} value={value.breakCutoffMin ?? 90} onChange={(e) => set({ breakCutoffMin: Number(e.target.value) })} className={inputCls} />
        </Field>
        <p className="col-span-2 -mt-1 text-[11px] text-ink-muted">A single BRB or break still running after this is ended at that point and the person and their team lead are told. 0 = never.</p>
      </div>
      <Field label="Working days">
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((d) => {
            const on = workingDays.includes(d.n)
            return (
              <button
                key={d.n}
                type="button"
                onClick={() => toggleDay(d.n)}
                className={
                  'h-9 w-10 rounded-btn border text-body-sm font-semibold transition-colors ' +
                  (on ? 'border-primary bg-primary text-primary-on' : 'border-line bg-card text-ink-muted hover:border-primary/40')
                }
                aria-pressed={on}
              >
                {d.label}
              </button>
            )
          })}
        </div>
      </Field>
      <Field label="Time zone">
        <select value={value.timeZone ?? ''} onChange={(e) => set({ timeZone: e.target.value || null })} className={inputCls}>
          <option value="">Company default</option>
          {TIMEZONES.map((tz) => (
            <option key={tz.value} value={tz.value}>{tz.label}</option>
          ))}
        </select>
      </Field>
      <p className="text-body-sm text-ink-muted">
        {overnight && <span className="font-semibold text-primary-ink">Overnight shift (crosses midnight). </span>}
        Late after {value.startTime} + {value.graceMin} min · a day counts as a completed shift once {formatMinutes(value.requiredMinutes)} are worked.
      </p>
    </div>
  )
}

function ShiftModal({ current, scope, onClose, onSaved }: { current: Shift; scope: 'COMPANY' | 'DEPARTMENT'; onClose: () => void; onSaved: (s: Shift) => void }) {
  const { addToast } = useToast()
  const [draft, setDraft] = useState<Shift>(current)
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      const { shift } = await putAttendanceShift(draft)
      addToast({ type: 'success', message: 'Shift updated.' })
      onSaved(shift)
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not save shift.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Shift settings" size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving}>Save</Button></>}>
      <p className="mb-3 text-body-sm text-ink-muted">
        {scope === 'COMPANY' ? 'Company-wide default hours (applies to everyone without their own department or personal hours).' : 'Default hours for your department.'}
      </p>
      <ShiftFields value={draft} onChange={setDraft} />
    </Modal>
  )
}

function WorkingHoursCard({ userId, onChanged }: { userId: string; onChanged: () => void }) {
  const { addToast } = useToast()
  const [info, setInfo] = useState<import('../../../lib/attendanceApi').UserShiftResponse | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Shift | null>(null)
  const [saving, setSaving] = useState(false)

  function load() {
    getUserShift(userId).then(setInfo).catch(() => setInfo(null))
  }
  useEffect(load, [userId])

  async function save() {
    if (!draft) return
    setSaving(true)
    try {
      await putUserShift(userId, draft)
      addToast({ type: 'success', message: 'Personal hours saved.' })
      setEditing(false)
      load()
      onChanged()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not save.') })
    } finally {
      setSaving(false)
    }
  }

  async function clear() {
    setSaving(true)
    try {
      await clearUserShift(userId)
      addToast({ type: 'success', message: 'Reverted to department hours.' })
      setEditing(false)
      load()
      onChanged()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not clear.') })
    } finally {
      setSaving(false)
    }
  }

  if (!info) return null
  const eff = info.effective

  return (
    <div className="mb-4 rounded-card border border-line bg-bg p-3">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-body-md font-semibold text-ink">Working hours</span>
            <Badge tone={info.override ? 'primary' : 'neutral'}>{info.override ? 'Personal' : 'Department/company'}</Badge>
          </div>
          <p className="mt-0.5 text-body-sm text-ink-muted">
            {eff.startTime}–{eff.endTime}{eff.dayTimes && Object.keys(eff.dayTimes).length > 0 ? ' (varies by day)' : ''} · required {formatMinutes(eff.requiredMinutes)} · {eff.graceMin}m grace · BRB {eff.brbAllowanceMin}m · break {eff.breakAllowanceMin}m · cut-off BRB {eff.brbCutoffMin ?? 30}m, break {eff.breakCutoffMin ?? 90}m
          </p>
        </div>
        {!editing && (
          <Button size="sm" variant="secondary" onClick={() => { setDraft(info.override ?? info.fallback); setEditing(true) }}>
            {info.override ? 'Edit hours' : 'Set personal hours'}
          </Button>
        )}
      </div>
      {editing && draft && (
        <div className="mt-3 border-t border-line pt-3">
          <ShiftFields value={draft} onChange={setDraft} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={save} disabled={saving}>Save personal hours</Button>
            {info.override && <Button size="sm" variant="secondary" onClick={clear} disabled={saving}>Use department hours</Button>}
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  )
}

function todayISO(): string {
  // Local calendar date (company users are single-tz); good enough for a date picker default.
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function LeaveCard({ userId, onChanged }: { userId: string; onChanged: () => void }) {
  const { addToast } = useToast()
  const [date, setDate] = useState(todayISO())
  const [until, setUntil] = useState('')
  const [type, setType] = useState<LeaveMarkType>('ON_LEAVE')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  async function mark() {
    if (!date) return
    setSaving(true)
    try {
      const r = await markLeave(userId, date, { type, note: note.trim() || undefined, until: until && until !== date ? until : undefined })
      const typeLabel = type === 'ON_LEAVE' ? 'On Leave' : type === 'WFH' ? 'Work From Home' : 'Off'
      const n = r.dates?.length ?? 1
      addToast({ type: 'success', message: n > 1 ? `Marked ${typeLabel} for ${n} working days (${date} to ${until}).` : `Marked ${typeLabel} for ${date}.` })
      setNote('')
      setUntil('')
      onChanged()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not mark leave.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mb-4 rounded-card border border-line bg-bg p-3">
      <div className="mb-2 flex items-center gap-2">
        <CalendarOff size={16} className="text-ink-muted" />
        <span className="text-body-md font-semibold text-ink">Mark leave, off or work from home</span>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} /></Field>
        <Field label="Until (optional)"><input type="date" value={until} min={date} onChange={(e) => setUntil(e.target.value)} className={inputCls} /></Field>
        <Field label="Type">
          <select value={type} onChange={(e) => setType(e.target.value as LeaveMarkType)} className={inputCls}>
            <option value="ON_LEAVE">On Leave</option>
            <option value="OFF">Off</option>
            <option value="WFH">Work From Home</option>
          </select>
        </Field>
        <label className="block flex-1">
          <span className="mb-1 block text-body-sm font-semibold text-ink">Note (optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason…" className={inputCls} />
        </label>
        <Button size="sm" onClick={mark} disabled={saving}>Mark</Button>
      </div>
      <p className="mt-2 text-body-sm text-ink-muted">They can't clock in on a leave/off day, and it's excluded from worked-hours averages. Work From Home lets them check in and out from any network (not just the office) and counts as a worked day. With an "until" date, only their working days are marked.</p>
    </div>
  )
}

/** "Always works from home": check in from any network every day, until switched off. */
function RemoteCard({ userId, remote, onChanged }: { userId: string; remote: boolean; onChanged: () => void }) {
  const { addToast } = useToast()
  const [on, setOn] = useState(remote)
  const [saving, setSaving] = useState(false)
  async function flip() {
    setSaving(true)
    try {
      await setAttendanceRemote(userId, !on)
      setOn(!on)
      addToast({ type: 'success', message: !on ? 'They can now check in from anywhere, every day.' : 'Back to office rules: check in from the office network.' })
      onChanged()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not change the work from home setting.') })
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="mb-4 flex items-start gap-3 rounded-card border border-line bg-bg p-3">
      <House size={16} className="mt-0.5 shrink-0 text-highlight-ink" />
      <div className="min-w-0 flex-1">
        <p className="text-body-md font-semibold text-ink">Always works from home</p>
        <p className="text-body-sm text-ink-muted">On: they check in and out from any network, every day, and you see their hours here as usual. For a few days only, mark those days Work From Home below instead.</p>
      </div>
      <Toggle checked={on} onChange={flip} disabled={saving} label="Always works from home" />
    </div>
  )
}

function MemberModal({ member, range, custom, onClose, onCorrected }: { member: TeamAttendanceRow; range: import('../../../components/layout/RangeSelector').RangeKey; custom: import('../../../components/layout/RangeSelector').CustomRange | null; onClose: () => void; onCorrected: () => void }) {
  const { addToast } = useToast()
  const [rows, setRows] = useState<AttendanceDayRow[] | null>(null)
  const [editDate, setEditDate] = useState<string | null>(null)
  const [checkIn, setCheckIn] = useState('')
  const [checkOut, setCheckOut] = useState('')
  const [overtime, setOvertime] = useState('')
  const [overtimeLoaded, setOvertimeLoaded] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  // The department names who changes this person's attendance, and it is not the viewer: look only.
  const locked = !!member.editLock

  function loadRows() {
    getAttendanceHistory(range, custom, member.userId)
      .then((r) => setRows(r.rows))
      .catch(() => setRows([]))
  }
  useEffect(loadRows, [member.userId, range, custom])

  function startEdit(r: AttendanceDayRow) {
    setEditDate(r.date)
    setCheckIn(r.checkIn ?? '')
    setCheckOut(r.checkOut ?? '')
    setOvertime('')
    setOvertimeLoaded('')
    setNote(r.note ?? '')
  }

  async function save() {
    if (!editDate) return
    setSaving(true)
    try {
      await correctAttendanceDay(member.userId, editDate, { checkIn: checkIn || null, checkOut: checkOut || null, ...(overtime !== overtimeLoaded ? { overtime: overtime || null } : {}), note: note.trim() || null })
      addToast({ type: 'success', message: 'Day updated.' })
      const r = await getAttendanceHistory(range, custom, member.userId)
      setRows(r.rows)
      setEditDate(null)
      onCorrected()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not save.') })
    } finally {
      setSaving(false)
    }
  }

  async function unmarkLeave(date: string) {
    try {
      await removeLeave(member.userId, date)
      addToast({ type: 'success', message: 'Leave removed.' })
      loadRows()
      onCorrected()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not remove leave.') })
    }
  }

  return (
    <Modal open onClose={onClose} title={member.name} size="lg">
      {locked ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-card border border-line bg-bg px-3.5 py-3 text-body-sm text-ink">
          <Lock size={15} className="mt-0.5 shrink-0 text-primary-ink" />
          <span>{member.editLock} You can look, not change anything here.</span>
        </div>
      ) : (
        <>
          <WorkingHoursCard userId={member.userId} onChanged={() => { loadRows(); onCorrected() }} />
          <RemoteCard userId={member.userId} remote={member.remote} onChanged={onCorrected} />
          <LeaveCard userId={member.userId} onChanged={() => { loadRows(); onCorrected() }} />
        </>
      )}
      <p className="mb-3 text-body-sm text-ink-muted">{locked ? 'Attendance history.' : 'Attendance history — click a day to correct times, or remove a leave day.'}</p>
      {rows == null ? (
        <div className="py-6 text-center text-body-sm text-ink-muted">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="py-6 text-center text-body-sm text-ink-muted">No records in this period.</div>
      ) : (
        <div className="max-h-[60vh] space-y-1.5 overflow-y-auto">
          {rows.map((r) => (
            <div key={r.date} className="rounded-card border border-line">
              <div className="flex items-center gap-3 px-3 py-2.5">
                <div className="w-28 shrink-0 text-body-sm font-medium text-ink">{fmtDate(r.date)}</div>
                <Badge tone={r.label === 'PRESENT' ? 'success' : r.label === 'ABSENT' ? 'danger' : 'neutral'}>{r.label === 'PRESENT' ? 'Present' : r.label === 'ABSENT' ? 'Absent' : r.label === 'HOLIDAY' ? 'Holiday' : r.label === 'ON_LEAVE' ? 'Leave' : r.label === 'WFH' ? 'WFH' : r.label === 'WEEKLY_OFF' ? 'Weekly Off' : r.label === 'NOT_YET' ? 'Not checked in yet' : 'Off'}</Badge>
                {r.wfh && r.label !== 'WFH' && <Badge tone="accent">WFH</Badge>}
                <div className="flex-1 text-body-sm tabular-nums text-ink-muted">
                  {r.checkIn ?? '—'} → {r.checkOut ?? '—'} · {formatMinutes(r.workedMin)}
                  {r.late && <span className="ml-2 text-warning-ink">Late</span>}
                  {r.label === 'PRESENT' && r.completed && <span className="ml-2 text-success-ink">Full shift</span>}
                  {r.label === 'PRESENT' && !r.completed && r.shortMin != null && r.shortMin > 0 && <span className="ml-2 text-warning-ink">Short {formatMinutes(r.shortMin)}</span>}
                </div>
                {locked ? null : r.label === 'ON_LEAVE' || r.label === 'OFF' || r.label === 'WFH' ? (
                  <button onClick={() => unmarkLeave(r.date)} className="flex h-8 w-8 items-center justify-center rounded-btn text-ink-muted hover:bg-danger/10 hover:text-danger-ink" title="Remove leave">
                    <Trash2 size={14} />
                  </button>
                ) : r.label === 'HOLIDAY' ? null : (
                  <button onClick={() => startEdit(r)} className="flex h-8 w-8 items-center justify-center rounded-btn text-ink-muted hover:bg-slate-100 hover:text-primary-ink" title="Edit times / comment">
                    <Pencil size={14} />
                  </button>
                )}
              </div>
              {r.note && editDate !== r.date && (
                <div className="flex items-start gap-1.5 border-t border-line/70 bg-bg px-3 py-2 text-body-sm text-ink-muted">
                  <MessageSquare size={13} className="mt-0.5 shrink-0 text-primary-ink" />
                  <span className="text-ink">{r.note}</span>
                </div>
              )}
              {editDate === r.date && (
                <div className="flex flex-wrap items-end gap-3 border-t border-line bg-bg px-3 py-3">
                  <Field label="Check in"><input type="time" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} className={inputCls} /></Field>
                  <Field label="Check out"><input type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} className={inputCls} /></Field>
                  <Field label="Overtime started"><input type="time" value={overtime} onChange={(e) => setOvertime(e.target.value)} className={inputCls} /></Field>
                  <DayBreaks userId={member.userId} date={r.date} onOvertime={(v) => { setOvertime(v); setOvertimeLoaded(v) }} onChanged={() => { loadRows(); onCorrected() }} />
                  <div className="w-full">
                    <Field label="Comment / feedback">
                      <textarea
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        rows={2}
                        placeholder="Feedback for this day — visible to the member"
                        className="w-full rounded-btn border border-line bg-card p-2.5 text-body-sm text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10"
                      />
                    </Field>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={save} disabled={saving}>Save</Button>
                    <Button size="sm" variant="secondary" onClick={() => setEditDate(null)}>Cancel</Button>
                  </div>
                  <p className="w-full text-[11px] text-ink-muted">Leave a time empty to clear it (an empty Overtime started means no overtime that day). Times are in company time. The comment is visible to the member. Break changes save on their own.</p>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

/**
 * A day's breaks for a team lead (E-commerce, Oct 2026): end one still running, fix its times or
 * kind, delete a wrong one, add a missed one. Each change saves at once, is logged, and the person
 * is told.
 */
function DayBreaks({ userId, date, onOvertime, onChanged }: { userId: string; date: string; onOvertime: (v: string) => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [d, setD] = useState<DayBreaksResponse | null>(null)
  const [edit, setEdit] = useState<Record<string, { type: BreakType; start: string; end: string }>>({})
  const [adding, setAdding] = useState<{ type: BreakType; start: string; end: string } | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const load = () => getDayBreaks(userId, date).then((r) => { setD(r); setEdit({}) }).catch((e) => addToast({ type: 'error', message: errMsg(e, 'Could not load the breaks.') }))
  useEffect(() => { getDayBreaks(userId, date).then((r) => { setD(r); onOvertime(r.overtime ?? '') }).catch(() => setD(null)) }, [userId, date]) // eslint-disable-line react-hooks/exhaustive-deps
  async function run(p: Promise<unknown>, ok: string): Promise<boolean> {
    try { await p } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not save.') }); return false }
    addToast({ type: 'success', message: ok }); await load(); onChanged(); return true
  }
  if (!d) return <div className="w-full text-body-sm text-ink-muted">Loading breaks…</div>
  const used = (t: BreakType) => d.breaks.filter((b) => b.type === t).reduce((n, b) => n + b.minutes, 0)
  const small = 'h-8 rounded-btn border border-line bg-card px-2 text-body-sm text-ink focus:border-primary focus:outline-none'
  return (
    <div className="w-full rounded-btn border border-line bg-card p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-body-sm font-semibold text-ink">Breaks</span>
        <span className="text-[12px] text-ink-muted">
          Break <b className={used('BREAK') > d.allowance.breakMin ? 'text-danger-ink' : 'text-ink'}>{used('BREAK')}</b>/{d.allowance.breakMin}m · BRB <b className={used('BRB') > d.allowance.brbMin ? 'text-danger-ink' : 'text-ink'}>{used('BRB')}</b>/{d.allowance.brbMin}m
        </span>
      </div>
      {d.breaks.length === 0 && !adding && <p className="text-body-sm text-ink-muted">No breaks on this day.</p>}
      <ul className="space-y-1.5">
        {d.breaks.map((b) => {
          const e = edit[b.id]
          return (
            <li key={b.id} className="flex flex-wrap items-center gap-2 text-body-sm">
              {e ? (
                <>
                  <select value={e.type} onChange={(x) => setEdit({ ...edit, [b.id]: { ...e, type: x.target.value as BreakType } })} className={small}><option value="BREAK">Break</option><option value="BRB">BRB</option></select>
                  <input type="time" value={e.start} onChange={(x) => setEdit({ ...edit, [b.id]: { ...e, start: x.target.value } })} className={small} aria-label="Break start" />
                  <span className="text-ink-muted">to</span>
                  <input type="time" value={e.end} onChange={(x) => setEdit({ ...edit, [b.id]: { ...e, end: x.target.value } })} className={small} aria-label="Break end" />
                  <Button size="sm" onClick={() => run(updateBreak(b.id, { type: e.type, start: e.start, ...(e.end ? { end: e.end } : {}) }), 'Break updated.')}>Save</Button>
                  <button type="button" onClick={() => { const n = { ...edit }; delete n[b.id]; setEdit(n) }} className="text-ink-muted hover:text-ink">Cancel</button>
                </>
              ) : (
                <>
                  <Badge tone={b.type === 'BRB' ? 'neutral' : 'primary'}>{b.type === 'BRB' ? 'BRB' : 'Break'}</Badge>
                  <span className="tabular-nums text-ink">{b.start} to {b.end ?? 'still running'}</span>
                  <span className="text-ink-muted">· {b.minutes}m</span>
                  {b.autoEnded && <span className="rounded bg-warning/10 px-1.5 text-[11px] font-semibold text-warning-ink" title="Ended by the break cut-off: the person forgot to end it">cut off</span>}
                  {b.edited && <span className="text-[11px] text-ink-muted">edited</span>}
                  <span className="ml-auto flex items-center gap-1">
                    {b.running && <Button size="sm" variant="secondary" onClick={() => run(updateBreak(b.id, { end: 'now' }), 'Break ended.')}>End now</Button>}
                    <button type="button" onClick={() => setEdit({ ...edit, [b.id]: { type: b.type, start: b.start, end: b.end ?? '' } })} className="flex h-7 w-7 items-center justify-center rounded-btn text-ink-muted hover:bg-slate-100 hover:text-primary-ink" title="Change the times"><Pencil size={13} /></button>
                    {confirmDel === b.id ? (
                      <button type="button" onClick={() => { setConfirmDel(null); run(deleteBreak(b.id), 'Break removed.') }} onBlur={() => setConfirmDel(null)} autoFocus className="h-7 rounded-btn bg-danger/10 px-2 text-body-sm font-semibold text-danger-ink">Remove?</button>
                    ) : (
                      <button type="button" onClick={() => setConfirmDel(b.id)} className="flex h-7 w-7 items-center justify-center rounded-btn text-ink-muted hover:bg-danger/10 hover:text-danger-ink" title="Remove this break"><Trash2 size={13} /></button>
                    )}
                  </span>
                </>
              )}
            </li>
          )
        })}
      </ul>
      {adding ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-body-sm">
          <select value={adding.type} onChange={(x) => setAdding({ ...adding, type: x.target.value as BreakType })} className={small}><option value="BREAK">Break</option><option value="BRB">BRB</option></select>
          <input type="time" value={adding.start} onChange={(x) => setAdding({ ...adding, start: x.target.value })} className={small} aria-label="New break start" />
          <span className="text-ink-muted">to</span>
          <input type="time" value={adding.end} onChange={(x) => setAdding({ ...adding, end: x.target.value })} className={small} aria-label="New break end" />
          <Button size="sm" disabled={!adding.start || !adding.end} onClick={() => run(addDayBreak(userId, date, adding), 'Break added.').then((ok) => { if (ok) setAdding(null) })}>Add</Button>
          <button type="button" onClick={() => setAdding(null)} className="text-ink-muted hover:text-ink">Cancel</button>
        </div>
      ) : d.checkIn && (
        <button type="button" onClick={() => setAdding({ type: 'BREAK', start: '', end: '' })} className="mt-2 text-body-sm font-semibold text-primary-ink">+ Add a missed break</button>
      )}
    </div>
  )
}

const inputCls = 'h-10 w-full rounded-btn border border-line bg-card px-3 text-body-md text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-body-sm font-semibold text-ink">{label}</span>
      {children}
    </label>
  )
}

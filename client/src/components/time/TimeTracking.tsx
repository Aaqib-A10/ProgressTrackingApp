import { useCallback, useEffect, useState } from 'react'
import { Hourglass, Pencil, Play, Square, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { useToast } from '../ui/Toast'
import { fieldCls, fromLocalInput, toLocalInput } from '../projects/pmUi'
import { errMsg } from '../../lib/projectsApi'
import { formatDuration, parseDuration } from '../../lib/duration'
import { cn } from '../../lib/cn'

/**
 * Time tracking, the same on a project task and on a social post: the original estimate, the time people
 * logged (how long, when it began, what was done) and what is left. Lengths are typed as "2w 4d 6h 45m"
 * (lib/duration.ts: a week is 5 working days, a day is 8 hours). A task also has a timer.
 */

export interface TimeEntry { id: string; user: string; userId: string; mine: boolean; startedAt: string; endedAt: string | null; minutes: number; note: string; running: boolean; canChange: boolean }
export interface TimeState {
  entries: TimeEntry[]
  loggedMinutes: number
  estimateMinutes: number | null
  /** What is left: what someone said, or else the estimate less the time logged. null: neither is known. */
  remainingMinutes: number | null
  remainingSaid: boolean
  /** The id of my running timer here, if any. */
  running: string | null
  canLog: boolean
  /** May change the original estimate (on a task: whoever may edit the task). Not said: as canLog. */
  canEstimate?: boolean
}
export interface LogInput { minutes: number; note?: string; startedAt?: string; remainingMinutes?: number | null }
export interface TimeSource {
  key: string
  load: () => Promise<TimeState>
  log: (body: LogInput) => Promise<TimeState>
  setEstimate: (minutes: number | null) => Promise<TimeState>
  setRemaining: (minutes: number | null) => Promise<TimeState>
  update: (id: string, body: { minutes?: number; note?: string | null; startedAt?: string }) => Promise<TimeState>
  remove: (id: string) => Promise<TimeState>
  startTimer?: () => Promise<TimeState>
  stopTimer?: () => Promise<TimeState>
}

const e = encodeURIComponent

/** The time of a project task. */
export function taskTime(code: string): TimeSource {
  const base = `/projects/tasks/${e(code)}`
  const load = () => api.get<TimeState>(`${base}/time`)
  return {
    key: `task:${code}`,
    load,
    log: (body) => api.post<TimeState>(`${base}/time`, body),
    setEstimate: (minutes) => api.put<TimeState>(`${base}/time/estimate`, { minutes }),
    setRemaining: (minutes) => api.put<TimeState>(`${base}/time/remaining`, { minutes }),
    update: (id, body) => api.patch<TimeState>(`/projects/time/${e(id)}`, body),
    remove: async (id) => { await api.del(`/projects/time/${e(id)}`); return load() },
    startTimer: () => api.post<TimeState>(`${base}/timer/start`),
    stopTimer: () => api.post<TimeState>(`${base}/timer/stop`, {}),
  }
}

/** The time of a social post. */
export function postTime(postId: string): TimeSource {
  const base = `/social/posts/${e(postId)}/time`
  return {
    key: `post:${postId}`,
    load: () => api.get<TimeState>(base),
    log: (body) => api.post<TimeState>(base, body),
    setEstimate: (minutes) => api.put<TimeState>(`${base}/plan`, { estimateMinutes: minutes }),
    setRemaining: (minutes) => api.put<TimeState>(`${base}/plan`, { remainingMinutes: minutes }),
    update: (id, body) => api.patch<TimeState>(`/social/post-time/${e(id)}`, body),
    remove: (id) => api.del<TimeState>(`/social/post-time/${e(id)}`),
  }
}

export const FORMAT_HINT = 'Use the format: 2w 4d 6h 45m'
export const FORMAT_ERROR = 'Check your entry matches the time format'
const TOO_LONG = 'That is more than a working year (52w)'
const UNITS = 'w = weeks · d = days · h = hours · m = minutes'

/** What was typed, in minutes. Empty is null ("nothing said"); "0", "0m" and the like are 0; anything else not in the format is 'bad'. */
export function readLength(raw: string): number | null | 'bad' {
  const s = raw.trim()
  if (!s) return null
  if (/^0+(\.0+)?\s*[wdhm]?$/i.test(s)) return 0
  const m = parseDuration(s)
  if (m != null) return m
  // In the format and nothing all the same ("0h 0m"): nothing, not a mistake.
  const zeros = s.toLowerCase().replace(/,/g, '.').match(/\d+(?:\.\d+)?\s*[wdhm]/g)
  if (zeros && zeros.join('').replace(/\s+/g, '') === s.toLowerCase().replace(/,/g, '.').replace(/\s+/g, '') && zeros.every((z) => Number(z.slice(0, -1)) === 0)) return 0
  return 'bad'
}

/** Why what was typed was not taken: it is not in the format, or it is in the format and longer than an entry may be. */
export function whyBad(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/,/g, '.')
  const letters = s.match(/[wdhm]/g) ?? []
  const inFormat = /^\d+(\.\d+)?$/.test(s) || (/^(\s*\d+(\.\d+)?\s*[wdhm])+$/.test(s) && new Set(letters).size === letters.length)
  if (!inFormat) return FORMAT_ERROR
  // In the format and still refused: longer than an entry may be, or so short that it rounds to nothing.
  const total = /^\d+(\.\d+)?$/.test(s) ? Number(s) * 60 : (s.match(/\d+(?:\.\d+)?\s*[wdhm]/g) ?? []).reduce((n, part) => n + Number(part.slice(0, -1)) * ({ w: 2400, d: 480, h: 60, m: 1 }[part[part.length - 1]] ?? 0), 0)
  return total < 1 ? 'Give at least a minute' : TOO_LONG
}

/** The bar: how much is logged against what is left. Past the estimate it turns amber. */
export function TimeBar({ time, className }: { time: Pick<TimeState, 'loggedMinutes' | 'remainingMinutes' | 'estimateMinutes'>; className?: string }) {
  const logged = time.loggedMinutes
  const left = time.remainingMinutes ?? 0
  const whole = logged + left
  const over = time.estimateMinutes != null && logged > time.estimateMinutes
  return (
    <span className={cn('block', className)}>
      <span className="block h-1.5 w-full overflow-hidden rounded-full bg-slate-200" role="img" aria-label={logged ? `${formatDuration(logged)} logged${time.remainingMinutes != null ? `, ${formatDuration(left)} remaining` : ''}` : 'No time logged'}>
        <span className={cn('block h-full rounded-full', over ? 'bg-warning' : 'bg-primary')} style={{ width: `${whole ? Math.min(100, Math.round((logged / whole) * 100)) : 0}%` }} />
      </span>
      <span className="mt-1 flex items-baseline justify-between gap-2 text-[11.5px] tabular-nums text-ink-muted">
        <span>{logged ? `${formatDuration(logged)} logged` : 'No time logged'}</span>
        {time.remainingMinutes != null && <span>{formatDuration(left)} remaining</span>}
      </span>
    </span>
  )
}

/** One length, typed in the format: saved when the field is left, with the reason under it when it is not in the format. */
function LengthField({ value, disabled, label, placeholder, onSave, className }: { value: number | null; disabled?: boolean; label: string; placeholder?: string; onSave: (minutes: number | null) => Promise<void>; className?: string }) {
  const shown = value ? formatDuration(value) : ''
  const [text, setText] = useState(shown)
  const [bad, setBad] = useState('')
  useEffect(() => { setText(shown); setBad('') }, [shown])
  async function leave() {
    const m = readLength(text)
    if (m === 'bad') { setBad(whyBad(text)); return }
    setBad('')
    if ((m || null) === (value || null)) { setText(shown); return }
    await onSave(m || null)
  }
  return (
    <span className="block">
      <input value={text} onChange={(ev) => { setText(ev.target.value); setBad('') }} onBlur={() => void leave()} onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur() }} disabled={disabled}
        placeholder={placeholder ?? 'None'} aria-label={label} aria-invalid={!!bad} title={`${FORMAT_HINT} (${UNITS})`} className={cn(className, bad && 'border-danger')} />
      {bad && <span className="mt-0.5 block text-[11.5px] text-danger-ink" role="alert">{bad}</span>}
    </span>
  )
}

/**
 * The two rows of a properties list: "Original estimate" and "Time tracking" (the bar, which opens the window).
 * Renders <dt>/<dd> pairs, so it sits inside the <dl> of the task window and of the post window.
 */
export function TimeRows({ source, canEdit, dtCls, fieldClassName, onChanged }: { source: TimeSource; canEdit: boolean; dtCls?: string; fieldClassName?: string; /** The estimate or the time changed (the task window reads the task again). */ onChanged?: () => void }) {
  const { addToast } = useToast()
  const [time, setTime] = useState<TimeState | null>(null)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)
  const load = useCallback(() => setTick((n) => n + 1), [])
  useEffect(() => { setTime(null); setFailed(false); setOpen(false) }, [source.key])
  useEffect(() => {
    // The answer for the task or post that was open before does not land on this one.
    let on = true
    source.load().then((t) => { if (on) { setTime(t); setFailed(false) } }).catch(() => { if (on) setFailed(true) })
    return () => { on = false }
  }, [source.key, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  // While my timer runs here, the count moves.
  useEffect(() => { if (!time?.running) return; const t = window.setInterval(load, 60_000); return () => window.clearInterval(t) }, [time?.running, load])
  const took = (t: TimeState) => { setTime(t); onChanged?.() }
  if (!time) {
    // Not read (yet): said, so the rows do not just go missing.
    return failed ? <><dt className={dtCls}>Time tracking</dt><dd className="text-body-sm text-ink-muted">Could not be read. <button type="button" onClick={load} className="font-medium text-primary-ink hover:underline">Try again</button></dd></> : null
  }
  const may = canEdit && time.canLog
  const mayPlan = may && (time.canEstimate ?? true)
  return (
    <>
      <dt className={dtCls}>Original estimate</dt>
      <dd>
        <LengthField value={time.estimateMinutes} disabled={!mayPlan} label="Original estimate" placeholder={mayPlan ? '0m' : 'None'} className={cn(fieldClassName ?? fieldCls, 'w-28 tabular-nums')}
          onSave={async (m) => { try { took(await source.setEstimate(m)) } catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not save the estimate') }) } }} />
      </dd>
      <dt className={dtCls}>Time tracking</dt>
      <dd>
        <button type="button" onClick={() => setOpen(true)} className="block w-full rounded-md px-1 py-1 text-left hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40" title={may ? 'Log time' : 'See the time logged'}>
          <TimeBar time={time} />
          {time.running && <span className="mt-0.5 flex items-center gap-1 text-[11.5px] text-success-ink"><Hourglass size={11} /> Your timer is running</span>}
        </button>
      </dd>
      {open && <TimeDialog source={source} time={time} canEdit={may} onClose={() => setOpen(false)} onChanged={took} />}
    </>
  )
}

const dateTime = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const nowLocal = () => toLocalInput(new Date().toISOString())

/** The window: the bar, the estimate, a new entry (time spent, time remaining, when it began, what was done) and the work log. */
export function TimeDialog({ source, time, canEdit, onClose, onChanged }: { source: TimeSource; time: TimeState; canEdit: boolean; onClose: () => void; onChanged: (t: TimeState) => void }) {
  const { addToast } = useToast()
  const [spent, setSpent] = useState('')
  const [left, setLeft] = useState('')
  const [started, setStarted] = useState(nowLocal)
  const [note, setNote] = useState('')
  const [bad, setBad] = useState<{ spent?: string; left?: string; started?: string }>({})
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  /** The entry "Remove" was pressed on: asked about before it goes. */
  const [asking, setAsking] = useState<string | null>(null)
  const [acting, setActing] = useState(false)

  const typed = readLength(spent)
  // What will be left after this entry, shown in the empty "Time remaining" box.
  const leftAfter = time.remainingMinutes == null ? null : Math.max(0, time.remainingMinutes - (typeof typed === 'number' ? typed : 0))
  const nothingTyped = !spent.trim() && !left.trim() && !note.trim()

  async function save() {
    // Enter in a field while the first save is on its way would log the time twice.
    if (busy) return
    const s = readLength(spent)
    const l = readLength(left)
    const at = fromLocalInput(started)
    const wrong: typeof bad = {}
    if (s === 'bad' || (s == null && l == null) || s === 0) wrong.spent = s === 'bad' ? whyBad(spent) : l == null ? 'Give the time spent' : s === 0 ? 'Give more than nothing, or leave it empty' : undefined
    if (l === 'bad') wrong.left = whyBad(left)
    if (s && !at) wrong.started = 'Give the date the work started'
    if (s && at && new Date(at).getTime() > Date.now() + 5 * 60_000) wrong.started = 'The work cannot start in the future'
    if (wrong.spent || wrong.left || wrong.started) { setBad(wrong); return }
    setBad({})
    setBusy(true)
    try {
      // Time spent with (or without) a word about what is left; or only what is left, with nothing logged.
      const next = typeof s === 'number' && s > 0
        ? await source.log({ minutes: s, note: note.trim() || undefined, startedAt: at ?? undefined, ...(typeof l === 'number' ? { remainingMinutes: l } : {}) })
        : await source.setRemaining(l as number)
      onChanged(next)
      addToast({ type: 'success', message: typeof s === 'number' && s > 0 ? `${formatDuration(s)} logged` : 'Time remaining saved' })
      onClose()
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, 'Could not save the time') })
    } finally { setBusy(false) }
  }
  /** One thing at a time (a second press while the first is on its way does nothing). Says whether it worked. */
  const act = async (fn: () => Promise<TimeState>, said?: string): Promise<boolean> => {
    if (acting) return false
    setActing(true)
    try { onChanged(await fn()); if (said) addToast({ type: 'success', message: said }); return true } catch (err) { addToast({ type: 'error', message: errMsg(err, 'That did not work. Try again.') }); return false } finally { setActing(false) }
  }

  const label = 'mb-1 block text-body-sm font-medium text-ink'
  return (
    <Modal open onClose={onClose} title="Time tracking" size="md"
      footer={canEdit ? <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || nothingTyped} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button></> : <Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="space-y-4">
        <div>
          <TimeBar time={time} />
          <p className="mt-2 text-body-sm text-ink-muted">{time.estimateMinutes ? <>The original estimate for this work item was <b className="font-semibold text-ink">{formatDuration(time.estimateMinutes)}</b>.</> : 'This work item has no original estimate yet.'}</p>
        </div>

        {canEdit && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={label}>Time spent</span>
                <input autoFocus value={spent} onChange={(ev) => { setSpent(ev.target.value); setBad((b) => ({ ...b, spent: undefined })) }} placeholder="2h 30m" aria-invalid={!!bad.spent} className={cn(fieldCls, 'tabular-nums', bad.spent && 'border-danger')} onKeyDown={(ev) => { if (ev.key === 'Enter') void save() }} />
                {bad.spent && <span className="mt-0.5 block text-[11.5px] text-danger-ink" role="alert">{bad.spent}</span>}
              </label>
              <label className="block">
                <span className={label}>Time remaining</span>
                <input value={left} onChange={(ev) => { setLeft(ev.target.value); setBad((b) => ({ ...b, left: undefined })) }} placeholder={leftAfter != null ? formatDuration(leftAfter) : '0m'} aria-invalid={!!bad.left} className={cn(fieldCls, 'tabular-nums', bad.left && 'border-danger')} onKeyDown={(ev) => { if (ev.key === 'Enter') void save() }} />
                {bad.left && <span className="mt-0.5 block text-[11.5px] text-danger-ink" role="alert">{bad.left}</span>}
              </label>
            </div>
            <div className="-mt-2 text-[11.5px] text-ink-muted">
              <p>{FORMAT_HINT}</p>
              <ul className="mt-0.5 list-inside list-disc"><li>w = weeks</li><li>d = days</li><li>h = hours</li><li>m = minutes</li></ul>
              <p className="mt-0.5">A day is 8 working hours and a week is 5 days. Leave "Time remaining" empty and it goes down by the time you log.</p>
            </div>
            <label className="block">
              <span className={label}>Date started <span className="text-danger-ink" aria-hidden>*</span></span>
              <input type="datetime-local" required value={started} max={nowLocal()} onChange={(ev) => { setStarted(ev.target.value); setBad((b) => ({ ...b, started: undefined })) }} aria-invalid={!!bad.started} className={cn(fieldCls, 'sm:w-64', bad.started && 'border-danger')} />
              {bad.started && <span className="mt-0.5 block text-[11.5px] text-danger-ink" role="alert">{bad.started}</span>}
            </label>
            <label className="block">
              <span className={label}>Work description</span>
              <textarea value={note} onChange={(ev) => setNote(ev.target.value)} rows={3} maxLength={2000} placeholder="What did you work on?" className={cn(fieldCls, 'h-auto resize-y py-2')} />
            </label>
            {source.startTimer && source.stopTimer && (
              <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-slate-50 px-3 py-2">
                <span className="min-w-0 flex-1 text-body-sm text-ink-muted">{time.running ? 'Your timer is running here. Starting one on another task stops it here.' : 'Or let a timer count while you work.'}</span>
                {time.running
                  ? <Button size="sm" variant="secondary" leadingIcon={<Square size={13} />} disabled={acting} onClick={() => void act(source.stopTimer!, 'Timer stopped')}>Stop my timer</Button>
                  : <Button size="sm" variant="secondary" leadingIcon={<Play size={13} />} disabled={acting} onClick={() => void act(source.startTimer!, 'Timer started')}>Start timer</Button>}
              </div>
            )}
          </>
        )}

        <div>
          <p className="mb-1 flex items-baseline justify-between gap-2 text-body-sm font-medium text-ink">Work log<span className="text-[11.5px] font-normal tabular-nums text-ink-muted">{time.entries.length ? `${time.entries.length} ${time.entries.length === 1 ? 'entry' : 'entries'} · ${formatDuration(time.loggedMinutes)}` : ''}</span></p>
          {!time.entries.length ? <p className="rounded-btn border border-dashed border-line px-3 py-4 text-center text-body-sm text-ink-faint">Nobody has logged time here yet.</p> : (
            <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-btn border border-line">
              {time.entries.map((en) => (editing === en.id
                ? <EntryEdit key={en.id} entry={en} onCancel={() => setEditing(null)} onSave={async (body) => { if (await act(() => source.update(en.id, body), 'Entry changed')) setEditing(null) }} />
                : (
                  <li key={en.id} className="group flex items-start gap-2 px-3 py-2 text-body-sm">
                    <span className="w-16 shrink-0 font-medium tabular-nums text-ink">{formatDuration(en.minutes)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-ink">{en.user} <span className="text-[11.5px] text-ink-faint">· {en.running ? 'timer running now' : dateTime(en.startedAt)}</span></span>
                      {en.note && <span className="block whitespace-pre-wrap break-words text-ink-muted">{en.note}</span>}
                    </span>
                    {canEdit && en.canChange && !en.running && (asking === en.id ? (
                      <span className="flex shrink-0 items-center gap-1 text-[11.5px] text-ink-muted" role="group" aria-label={`Remove the ${formatDuration(en.minutes)} entry?`}>
                        Remove it?
                        <Button size="sm" variant="danger" disabled={acting} onClick={async () => { if (await act(() => source.remove(en.id), 'Entry removed')) setAsking(null) }}>Remove</Button>
                        <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Keep</Button>
                      </span>
                    ) : (
                      <span className="flex shrink-0 gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                        <button type="button" aria-label="Change this entry" title="Change" onClick={() => setEditing(en.id)} className="rounded p-1 text-ink-muted hover:bg-slate-100 hover:text-ink"><Pencil size={13} /></button>
                        <button type="button" aria-label="Remove this entry" title="Remove" onClick={() => setAsking(en.id)} className="rounded p-1 text-ink-muted hover:bg-slate-100 hover:text-danger-ink"><Trash2 size={13} /></button>
                      </span>
                    ))}
                  </li>
                )))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}

function EntryEdit({ entry, onSave, onCancel }: { entry: TimeEntry; onSave: (body: { minutes: number; note: string | null; startedAt?: string }) => Promise<void>; onCancel: () => void }) {
  const [spent, setSpent] = useState(formatDuration(entry.minutes))
  const [started, setStarted] = useState(toLocalInput(entry.startedAt))
  const [note, setNote] = useState(entry.note)
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    const m = readLength(spent)
    if (busy) return
    if (m === 'bad' || !m) { setBad(m === 'bad' ? whyBad(spent) : 'Give the time spent'); return }
    const at = fromLocalInput(started)
    if (!at) { setBad('Give the date the work started'); return }
    setBusy(true)
    try { await onSave({ minutes: m, note: note.trim() || null, ...(at !== entry.startedAt ? { startedAt: at } : {}) }) } finally { setBusy(false) }
  }
  const small = cn(fieldCls, 'h-8 text-[13px]')
  return (
    <li className="space-y-1.5 bg-slate-50 px-3 py-2">
      <div className="flex flex-wrap gap-1.5">
        <input autoFocus value={spent} onChange={(ev) => { setSpent(ev.target.value); setBad('') }} aria-label="Time spent" className={cn(small, 'w-24 tabular-nums', bad && 'border-danger')} />
        <input type="datetime-local" value={started} onChange={(ev) => setStarted(ev.target.value)} aria-label="Date started" className={cn(small, 'w-52')} />
      </div>
      <textarea value={note} onChange={(ev) => setNote(ev.target.value)} rows={2} maxLength={2000} aria-label="Work description" placeholder="What did you work on?" className={cn(fieldCls, 'h-auto resize-y py-1.5 text-[13px]')} />
      {bad && <p className="text-[11.5px] text-danger-ink" role="alert">{bad}</p>}
      <div className="flex justify-end gap-1.5"><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button><Button size="sm" disabled={busy} onClick={() => void save()}>Save</Button></div>
    </li>
  )
}

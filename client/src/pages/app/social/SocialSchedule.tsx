import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarClock, Clock, Plus, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { errMsg } from '../../../lib/projectsApi'
import { socialApi, type Schedule } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { dayLong, fieldBare, localDay } from './socialUi'
import { NoProject, PageHead, ProjectSelect, usePickedProject } from './suiteUi'
import { PostWindow } from './PostWindow'

/**
 * /app/social/schedule — the posting times of a project: the hours of each weekday on which posts go out.
 * "Add to queue" on an approved post puts it on the next free one, so nobody has to pick a time by hand. Below:
 * the next two weeks, each posting time with the post on it or "free".
 */

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
type Time = { weekday: number; minute: number }
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const clock = (m: number) => new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const keyOf = (t: Time) => t.weekday * 10000 + t.minute
const sorted = (list: Time[]) => [...list].sort((a, b) => keyOf(a) - keyOf(b))
const same = (a: Time[], b: Time[]) => a.length === b.length && sorted(a).every((t, i) => keyOf(t) === keyOf(sorted(b)[i]))

export default function SocialSchedule() {
  const { addToast } = useToast()
  const picked = usePickedProject()
  const { slug, params, set } = picked
  const postId = params.get('post')
  const [data, setData] = useState<Schedule | null>(null)
  const [slots, setSlots] = useState<Time[]>([])
  const [adding, setAdding] = useState<number | null>(null)
  const [time, setTime] = useState('09:00')
  const [busy, setBusy] = useState(false)

  const [broken, setBroken] = useState(false)
  const [tick, setTick] = useState(0)
  /** The project asked for while times are changed and not saved: asked about first. */
  const [leave, setLeave] = useState<string | null>(null)

  const take = (r: Schedule) => { setData(r); setSlots(r.slots.map((s) => ({ weekday: s.weekday, minute: s.minute }))) }
  const dirty = !!data && !same(slots, data.slots)
  const unsaved = useRef(false)
  unsaved.current = dirty
  /** The project on screen now: a save that ends after another one was picked does not land on it. */
  const here = useRef(slug)
  here.current = slug
  useEffect(() => { setData(null); setAdding(null); setBroken(false) }, [slug])
  useEffect(() => {
    if (!slug) return
    let on = true
    socialApi.schedule(slug)
      // Read again while times are changed and not saved (a post was scheduled from here): the queue is the new
      // one, the times being worked on stay.
      .then((r) => { if (!on) return; setBroken(false); if (unsaved.current) setData((cur) => (cur ? { ...r, slots: cur.slots } : r)); else take(r) })
      .catch((e) => { if (on) { setBroken(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the posting times') }) } })
    return () => { on = false }
  }, [slug, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(() => setTick((n) => n + 1), [])
  // Closing the tab, or loading the page again, with times not saved: the browser asks first.
  useEffect(() => {
    if (!dirty) return
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [dirty])

  const can = !!data?.canEdit
  function add(weekdays: number[]) {
    const [h, m] = time.split(':').map(Number)
    if (!Number.isFinite(h) || !Number.isFinite(m)) return
    const minute = h * 60 + m
    setSlots((cur) => { const next = [...cur]; for (const weekday of weekdays) if (!next.some((s) => s.weekday === weekday && s.minute === minute)) next.push({ weekday, minute }); return next.slice(0, 200) })
    setAdding(null)
  }
  async function save() {
    if (!slug || busy) return
    setBusy(true)
    const of = slug
    try { const r = await socialApi.saveSchedule(of, sorted(slots)); if (here.current === of) take(r); addToast({ type: 'success', message: 'Posting times saved' }) } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not save the posting times') }) } finally { setBusy(false) }
  }

  const days = useMemo(() => {
    const by = new Map<string, Schedule['queue']>()
    for (const q of data?.queue ?? []) { const k = localDay(new Date(q.at)); by.set(k, [...(by.get(k) ?? []), q]) }
    return [...by.entries()]
  }, [data])
  const free = (data?.queue ?? []).filter((q) => q.slot && !q.post).length

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <PageHead title="Posting Schedule" hint={'The times posts go out. "Add to queue" on an approved post takes the next free one.'}>
        <ProjectSelect picked={{ ...picked, pick: (to) => (can && dirty ? setLeave(to) : picked.pick(to)) }} />
        {can && dirty && <><Button variant="ghost" onClick={() => data && take(data)}>Undo</Button><Button disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save the times'}</Button></>}
      </PageHead>
      {NoProject({ picked }) ?? (broken && !data ? (
        <Card><EmptyState icon={<CalendarClock />} title="The posting times could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={load}>Try again</Button>} /></Card>
      ) : !data ? <div className="space-y-3"><div className="skeleton h-56 w-full" /><div className="skeleton h-40 w-full" /></div> : (
        <>
          <Card title="Posting times" subtitle={`On the company's clock: ${data.timezoneLabel || data.timezone}. ${can ? 'Add the hours you post at for each day.' : 'Whoever runs the project sets them.'}`}>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              {DAYS.map((name, i) => {
                const weekday = i + 1
                const mine = sorted(slots.filter((s) => s.weekday === weekday))
                return (
                  <section key={name} className="rounded-btn border border-line p-2.5" aria-label={name}>
                    <h3 className="mb-1.5 flex items-center justify-between text-body-sm font-semibold text-ink">{name}<span className="text-[11px] font-normal tabular-nums text-ink-faint">{mine.length || ''}</span></h3>
                    <div className="flex flex-wrap gap-1">
                      {mine.map((s) => (
                        <span key={s.minute} className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2 pr-1 text-[12px] font-medium tabular-nums text-primary-ink">
                          {clock(s.minute)}
                          {can && <button type="button" aria-label={`Take ${clock(s.minute)} off ${name}`} onClick={() => setSlots((cur) => cur.filter((x) => !(x.weekday === weekday && x.minute === s.minute)))} className="rounded-full p-0.5 hover:bg-primary/15"><X size={11} /></button>}
                        </span>
                      ))}
                      {!mine.length && <span className="py-0.5 text-[12px] text-ink-faint">No times</span>}
                    </div>
                    {can && (adding === weekday ? (
                      <form className="mt-2 space-y-1.5" onSubmit={(e) => { e.preventDefault(); add([weekday]) }}>
                        <input autoFocus type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label={`A posting time on ${name}`} className={cn(fieldBare, 'h-8 w-full px-2 text-body-sm')} />
                        <div className="flex flex-wrap gap-1">
                          <Button size="sm" type="submit">Add</Button>
                          <Button size="sm" variant="secondary" type="button" onClick={() => add([1, 2, 3, 4, 5])} title="Monday to Friday">Weekdays</Button>
                          <Button size="sm" variant="secondary" type="button" onClick={() => add([1, 2, 3, 4, 5, 6, 7])}>Every day</Button>
                          <Button size="sm" variant="ghost" type="button" onClick={() => setAdding(null)}>Cancel</Button>
                        </div>
                      </form>
                    ) : <button type="button" onClick={() => { setAdding(weekday); setTime(mine.length ? hhmm(Math.min(mine[mine.length - 1].minute + 180, 23 * 60)) : '09:00') }} className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-primary-ink hover:underline"><Plus size={12} /> Add a time</button>)}
                  </section>
                )
              })}
            </div>
            {dirty && can && <p className="mt-3 text-body-sm text-warning-ink">The times are changed but not saved yet.</p>}
          </Card>

          <Card title="The queue" subtitle={data.slots.length ? `The next two weeks · ${free} posting time${free === 1 ? '' : 's'} still free${data.next ? ` · next free: ${dayLong(localDay(new Date(data.next)))}, ${new Date(data.next).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}` : 'What is scheduled in the next two weeks'}>
            {!days.length ? <EmptyState compact icon={<CalendarClock />} title={data.slots.length ? 'Nothing in the next two weeks' : 'No posting times yet'} hint={data.slots.length ? undefined : can ? 'Add the hours you post at above. Approved posts can then be added to the queue with one press.' : 'Whoever runs the project has not set posting times yet.'} />
              : (
                <div className="space-y-3">
                  {days.map(([d, items]) => (
                    <section key={d}>
                      <h3 className="mb-1 text-body-sm font-semibold text-ink">{dayLong(d)}</h3>
                      <ul className="divide-y divide-line rounded-btn border border-line">
                        {items.map((q) => (
                          <li key={q.at + (q.post?.id ?? '')} className="flex items-center gap-3 px-3 py-2 text-body-md">
                            <span className="inline-flex w-[84px] shrink-0 items-center gap-1 tabular-nums text-ink-muted"><Clock size={12} />{new Date(q.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                            {q.post ? <button type="button" onClick={() => set({ post: q.post!.id })} className="min-w-0 truncate text-left font-medium text-ink hover:text-primary-ink hover:underline">{q.post.title}</button> : <span className="text-ink-faint">Free</span>}
                            {!q.slot && <span className="ml-auto shrink-0 rounded-full bg-slate-100 px-2 py-px text-[11px] text-ink-muted" title="Scheduled at a time of its own, not on a posting time">own time</span>}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
          </Card>
        </>
      ))}
      {leave != null && (
        <Modal open onClose={() => setLeave(null)} title="The times are not saved" size="sm"
          footer={<><Button variant="secondary" onClick={() => setLeave(null)}>Stay here</Button><Button variant="danger" onClick={() => { const to = leave; setLeave(null); if (data) take(data); picked.pick(to) }}>Leave without saving</Button></>}>
          <p className="text-body-md text-ink">The posting times of this project were changed and not saved. Going to another project now leaves them as they were.</p>
        </Modal>
      )}
      {postId && <PostWindow key={postId} postId={postId} project={picked.project} onClose={() => set({ post: null })} onChanged={load} onOpen={(id) => set({ post: id })} />}
    </div>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, Copy, History, KeyRound, Pencil, Plus, RotateCcw, Send, Trash2, Webhook } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls, fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { socialApi, type Hook, type HookDelivery } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { Chip, Tabs, when } from './socialUi'
import { NoProject, PageHead, ProjectSelect, usePickedProject } from './suiteUi'

/**
 * /app/social/webhooks — addresses of other systems that Metriq tells when something happens to a post of the
 * project (scheduled, went out, failed…). Each message is signed with the webhook's secret, kept in a log, and
 * can be sent again. For whoever runs the project.
 */

type Event = { key: string; label: string }
const code = 'rounded bg-slate-100 px-1 py-px text-[12px] text-ink'

export default function SocialWebhooks() {
  const { addToast } = useToast()
  const picked = usePickedProject()
  const { slug, project } = picked
  const [hooks, setHooks] = useState<Hook[] | null>(null)
  const [events, setEvents] = useState<Event[]>([])
  const [max, setMax] = useState(10)
  const [edit, setEdit] = useState<Hook | 'new' | null>(null)
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null)
  const [log, setLog] = useState<Hook | null>(null)
  const [gone, setGone] = useState<Hook | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const can = !!project?.me.manages

  const [broken, setBroken] = useState(false)
  const [tick, setTick] = useState(0)
  const [fresh, setFresh] = useState<Hook | null>(null)
  const load = useCallback(() => setTick((n) => n + 1), [])

  // Another project: nothing of the one before stays on screen, also not a window open on one of its webhooks.
  useEffect(() => { setHooks(null); setBroken(false); setEdit(null); setLog(null); setGone(null); setFresh(null) }, [slug])
  useEffect(() => {
    if (!slug || !can) return
    let on = true
    socialApi.hooks(slug).then((r) => { if (on) { setHooks(r.webhooks); setEvents(r.events); setMax(r.max); setBroken(false) } })
      .catch((e) => { if (on) { setBroken(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the webhooks') }) } })
    return () => { on = false }
  }, [slug, can, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  const labelOf = (key: string) => events.find((e) => e.key === key)?.label ?? key
  async function test(h: Hook) {
    if (busy) return
    setBusy(h.id)
    try {
      const r = await socialApi.testHook(h.id)
      addToast(r.ok ? { type: 'success', message: `${h.name} answered${r.status ? ` (${r.status})` : ''}` } : { type: 'error', message: `${h.name} did not take the test: ${r.error ?? (r.status ? `it answered ${r.status}` : 'no answer')}` })
      load()
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The test could not be sent') }) } finally { setBusy(null) }
  }
  async function toggle(h: Hook) {
    if (busy) return
    setBusy(h.id)
    try { await socialApi.updateHook(h.id, { active: !h.active }); load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(null) }
  }
  async function renew(h: Hook) {
    if (busy) return
    setBusy(h.id)
    try { const r = await socialApi.newHookSecret(h.id); setFresh(null); setSecret({ name: h.name, value: r.secret }); load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(null) }
  }
  async function remove(h: Hook) {
    if (busy) return
    setBusy(h.id)
    try { await socialApi.dropHook(h.id); addToast({ type: 'success', message: 'Webhook removed' }); setGone(null); load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(null) }
  }

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <PageHead title="Webhooks" hint="Tell another system the moment a post is scheduled, goes out or fails.">
        <ProjectSelect picked={picked} />
        {can && hooks && hooks.length < max && <Button leadingIcon={<Plus size={16} />} onClick={() => setEdit('new')}>New webhook</Button>}
      </PageHead>
      {NoProject({ picked }) ?? (!project ? <div className="skeleton h-48 w-full" />
        : !can ? <Card><EmptyState icon={<Webhook />} title="For whoever runs the project" hint="Webhooks send what happens in the project to another system, so only the people who run it set them up." /></Card>
        : broken ? <Card><EmptyState icon={<Webhook />} title="The webhooks could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={load}>Try again</Button>} /></Card>
        : !hooks ? <div className="space-y-3"><div className="skeleton h-24 w-full" /><div className="skeleton h-24 w-full" /></div>
        : (
          <>
            {!hooks.length ? (
              <Card><EmptyState guide icon={<Webhook />} title="No webhooks yet" hint="A webhook is a web address of another system (Zapier, Make, n8n, your own server). Metriq posts a short signed message to it when something happens to a post of this project."
                action={<Button variant="secondary" leadingIcon={<Plus size={14} />} onClick={() => setEdit('new')}>New webhook</Button>} /></Card>
            ) : (
              <div className="space-y-2.5">
                {hooks.map((h) => (
                  <article key={h.id} className="rounded-card border border-line bg-card p-3.5 shadow-xs">
                    <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                      <div className="min-w-0 flex-1">
                        <h2 className="flex flex-wrap items-center gap-2 text-body-md font-semibold text-ink">{h.name}
                          {h.active ? <Chip tone="success">On</Chip> : <Chip tone={h.failCount ? 'danger' : 'neutral'} title={h.failCount ? 'Switched off after it failed too many times in a row. Put the address right, then switch it on.' : undefined}>{h.failCount ? 'Switched off after failures' : 'Off'}</Chip>}
                          {h.active && h.failCount > 0 && <Chip tone="warning"><AlertTriangle size={11} /> {h.failCount} failed in a row</Chip>}
                        </h2>
                        <p className="truncate text-body-sm text-ink-muted" title={h.url}>{h.url}</p>
                        <p className="mt-1.5 flex flex-wrap gap-1">{h.events.map((e) => <span key={e} className="rounded-full bg-slate-100 px-2 py-px text-[11.5px] text-ink-muted">{labelOf(e)}</span>)}</p>
                        <p className="mt-1.5 text-[11.5px] text-ink-faint">{h.lastAt ? `Last message ${fmtAgo(h.lastAt)}${h.lastStatus ? ` · answered ${h.lastStatus}` : ' · no answer'}` : 'No message sent yet'}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Button size="sm" variant="secondary" leadingIcon={<Send size={13} />} disabled={busy === h.id} onClick={() => void test(h)}>{busy === h.id ? 'Sending…' : 'Send a test'}</Button>
                        <Button size="sm" variant="ghost" leadingIcon={<History size={13} />} onClick={() => setLog(h)}>Log</Button>
                        <Button size="sm" variant="ghost" disabled={busy === h.id} onClick={() => void toggle(h)}>{h.active ? 'Switch off' : 'Switch on'}</Button>
                        <IconBtn label={`Change ${h.name}`} onClick={() => setEdit(h)}><Pencil size={14} /></IconBtn>
                        <IconBtn label={`New secret for ${h.name}`} onClick={() => setFresh(h)}><KeyRound size={14} /></IconBtn>
                        <IconBtn label={`Remove ${h.name}`} onClick={() => setGone(h)}><Trash2 size={14} /></IconBtn>
                      </div>
                    </div>
                  </article>
                ))}
                <p className="text-body-sm text-ink-muted">{hooks.length} of {max} webhooks.</p>
              </div>
            )}
            <Card title="How a message looks" subtitle="For whoever sets up the other system">
              <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink-muted">
                <li>Metriq sends a <span className={code}>POST</span> with a JSON body: <span className={code}>{'{ id, event, createdAt, data }'}</span>. The event is also in the header <span className={code}>X-Metriq-Event</span>.</li>
                <li>The header <span className={code}>X-Metriq-Signature</span> is <span className={code}>sha256=</span> followed by the HMAC-SHA256 of the body with the webhook's secret. Check it to know the message is from Metriq.</li>
                <li>Answer with any 2xx within eight seconds; a message that fails is tried twice more. A webhook that fails 20 times in a row is switched off and shown here.</li>
                <li>The address must start with <span className={code}>https://</span> and be reachable from the internet.</li>
              </ul>
            </Card>
          </>
        ))}
      {edit && <HookForm slug={slug} hook={edit === 'new' ? null : edit} events={events} onClose={() => setEdit(null)} onSaved={(s) => { setEdit(null); if (s) setSecret(s); load() }} />}
      {secret && <SecretWindow secret={secret} onClose={() => setSecret(null)} />}
      {log && <LogWindow hook={log} labelOf={labelOf} onClose={() => { setLog(null); load() }} />}
      {fresh && (
        <Modal open onClose={() => setFresh(null)} title="Make a new secret?" size="sm"
          footer={<><Button variant="secondary" onClick={() => setFresh(null)}>Keep the old one</Button><Button variant="danger" disabled={!!busy} onClick={() => void renew(fresh)}>{busy ? 'Making it…' : 'Make a new secret'}</Button></>}>
          <p className="text-body-md text-ink">The secret of <b className="font-medium">{fresh.name}</b> stops working at once, so the other system has to be given the new one before it trusts a message again.</p>
        </Modal>
      )}
      {gone && (
        <Modal open onClose={() => setGone(null)} title="Remove this webhook?" size="sm"
          footer={<><Button variant="secondary" onClick={() => setGone(null)}>Keep it</Button><Button variant="danger" disabled={!!busy} onClick={() => void remove(gone)}>{busy ? 'Removing…' : 'Remove'}</Button></>}>
          <p className="text-body-md text-ink"><b className="font-medium">{gone.name}</b> gets no more messages, and its log goes with it.</p>
        </Modal>
      )}
    </div>
  )
}

const IconBtn = ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className="rounded-md p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink">{children}</button>
)

function HookForm({ slug, hook, events, onClose, onSaved }: { slug: string; hook: Hook | null; events: Event[]; onClose: () => void; onSaved: (secret: { name: string; value: string } | null) => void }) {
  const { addToast } = useToast()
  const [name, setName] = useState(hook?.name ?? '')
  const [url, setUrl] = useState(hook?.url ?? '')
  const [picked, setPicked] = useState<string[]>(hook?.events ?? events.map((e) => e.key))
  const [busy, setBusy] = useState(false)
  const ok = !!name.trim() && !!url.trim() && picked.length > 0
  async function save() {
    if (!ok || busy) return
    setBusy(true)
    try {
      if (hook) { await socialApi.updateHook(hook.id, { name: name.trim(), url: url.trim(), events: picked }); addToast({ type: 'success', message: 'Webhook saved' }); onSaved(null) }
      else { const r = await socialApi.createHook(slug, { name: name.trim(), url: url.trim(), events: picked }); onSaved({ name: r.webhook.name, value: r.secret }) }
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not save the webhook') }) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={hook ? 'Change the webhook' : 'New webhook'} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ok || busy} onClick={() => void save()}>{busy ? 'Saving…' : hook ? 'Save' : 'Add the webhook'}</Button></>}>
      <div className="space-y-3">
        <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">Name</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Zapier, our website…" className={fieldCls} /></label>
        <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">Address</span><input value={url} onChange={(e) => setUrl(e.target.value)} maxLength={500} placeholder="https://" inputMode="url" className={fieldCls} /></label>
        <fieldset>
          <legend className="mb-1 flex w-full items-baseline justify-between text-body-sm font-medium text-ink">Tell it when
            <button type="button" onClick={() => setPicked(picked.length === events.length ? [] : events.map((e) => e.key))} className="text-[11.5px] font-medium text-primary-ink hover:underline">{picked.length === events.length ? 'None' : 'All'}</button>
          </legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {events.map((e) => {
              const on = picked.includes(e.key)
              return <label key={e.key} className={cn('flex cursor-pointer items-center gap-2 rounded-btn border px-2.5 py-1.5 text-body-sm', on ? 'border-primary/50 bg-primary/5 text-ink' : 'border-line text-ink-muted')}><input type="checkbox" checked={on} onChange={() => setPicked(on ? picked.filter((x) => x !== e.key) : [...picked, e.key])} className="h-4 w-4 accent-primary" />{e.label}</label>
            })}
          </div>
        </fieldset>
      </div>
    </Modal>
  )
}

function SecretWindow({ secret, onClose }: { secret: { name: string; value: string }; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <Modal open onClose={onClose} title={`The secret of "${secret.name}"`} size="md" footer={<Button onClick={onClose}>I have copied it</Button>}>
      <p className="text-body-md text-ink">Give this secret to the other system so it can check that a message is from Metriq. <b className="font-medium">It is shown this once only.</b> If it is lost, make a new one with the key button.</p>
      <div className="mt-3 flex items-center gap-2">
        <input readOnly value={secret.value} aria-label="The secret" onFocus={(e) => e.currentTarget.select()} className={cn(fieldCls, 'font-mono text-[12.5px]')} />
        <Button variant="secondary" leadingIcon={copied ? <Check size={14} /> : <Copy size={14} />} onClick={() => { void navigator.clipboard.writeText(secret.value).then(() => setCopied(true)).catch(() => undefined) }}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
    </Modal>
  )
}

function LogWindow({ hook, labelOf, onClose }: { hook: Hook; labelOf: (key: string) => string; onClose: () => void }) {
  const { addToast } = useToast()
  const [state, setState] = useState<'all' | 'ok' | 'failed'>('all')
  const [rows, setRows] = useState<HookDelivery[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const load = useCallback(() => setTick((n) => n + 1), [])
  const [failed, setFailed] = useState(false)
  useEffect(() => { setRows(null) }, [hook.id, state])
  useEffect(() => {
    // The answer to the tab that was picked before does not land in this one.
    let on = true
    setFailed(false)
    socialApi.hookDeliveries(hook.id, state === 'all' ? null : state).then((r) => { if (on) setRows(r.deliveries) })
      .catch((e) => { if (on) { setFailed(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the log') }) } })
    return () => { on = false }
  }, [hook.id, state, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  async function again(d: HookDelivery) {
    if (busy) return
    setBusy(d.id)
    try {
      const r = await socialApi.resendDelivery(d.id)
      addToast(r.ok ? { type: 'success', message: `Sent again${r.status ? `: answered ${r.status}` : ''}` } : { type: 'error', message: `Sent again, and it failed: ${r.error ?? (r.status ? `answered ${r.status}` : 'no answer')}` })
      load()
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not send it again') }) } finally { setBusy(null) }
  }
  const pretty = (body: string) => { try { return JSON.stringify(JSON.parse(body), null, 2) } catch { return body } }
  return (
    <Modal open onClose={onClose} title={`Messages sent to "${hook.name}"`} size="lg" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <Tabs label="Which messages" value={state} onChange={setState} options={[{ value: 'all', label: 'All' }, { value: 'ok', label: 'Delivered' }, { value: 'failed', label: 'Failed' }]} />
      <div className="mt-3">
        {failed ? <EmptyState compact icon={<History />} title="The log could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={load}>Try again</Button>} />
          : !rows ? <div className="space-y-2"><div className="skeleton h-10 w-full" /><div className="skeleton h-10 w-full" /></div>
          : !rows.length ? <EmptyState compact icon={<History />} title="No messages here" hint={state === 'all' ? 'Press "Send a test" to send the first.' : undefined} />
          : (
            <ul className="divide-y divide-line rounded-btn border border-line">
              {rows.map((d) => (
                <li key={d.id} className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2 text-body-sm">
                    <Chip tone={d.ok ? 'success' : 'danger'}>{d.ok ? 'Delivered' : 'Failed'}</Chip>
                    <b className="font-medium text-ink">{d.event === 'test' ? 'Test' : labelOf(d.event)}</b>
                    <span className="tabular-nums text-ink-muted">{when(d.createdAt)}{d.status ? ` · ${d.status}` : ''}{d.durationMs != null ? ` · ${d.durationMs} ms` : ''}</span>
                    <span className="ml-auto flex items-center gap-1">
                      {d.body && <Button size="sm" variant="ghost" onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? 'Hide' : 'Show'}</Button>}
                      {d.canResend && <Button size="sm" variant="ghost" leadingIcon={<RotateCcw size={13} />} disabled={busy === d.id} onClick={() => void again(d)}>{busy === d.id ? 'Sending…' : 'Send again'}</Button>}
                    </span>
                  </div>
                  {d.error && <p className="mt-0.5 break-words text-[12px] text-danger-ink">{d.error}</p>}
                  {open === d.id && d.body && <pre className="mt-1.5 max-h-56 overflow-auto rounded-md bg-slate-50 p-2 text-[11.5px] leading-[1.45] text-ink">{pretty(d.body)}</pre>}
                </li>
              ))}
            </ul>
          )}
        <p className="mt-2 text-[11.5px] text-ink-faint">The last 100 messages are kept.</p>
      </div>
    </Modal>
  )
}

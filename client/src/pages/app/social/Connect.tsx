import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Link2, Plug, Plus, RefreshCw, Unplug } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls, fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { PLATFORMS, socialApi, type Account, type ConnectSetup, type NetPage, type Project, type SyncResult } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { Chip, NetworkMark, fieldBare, networkLabel, num } from './socialUi'

/**
 * The accounts of a social project and how each is tied to its network. An account is added with its
 * name and link; "Connect" then signs in to the network once (Facebook and Instagram together,
 * LinkedIn, YouTube), the person picks which page is this account, and from then on Metriq reads its
 * followers and posts by itself and can post to it. The networks Metriq does not sign in to (X,
 * TikTok, Reddit, Google Business) keep typed counts. No key is ever shown here.
 */

type Reload = () => Promise<void>

const readSays = (r: SyncResult): string => (r.ok
  ? `Read: ${r.followers != null ? `${num(r.followers)} followers` : 'followers not given'}, ${r.posts} post${r.posts === 1 ? '' : 's'}`
  : `Connected, but it could not be read yet: ${r.error ?? 'try "Read now" in a minute'}`)

const code = 'rounded bg-slate-100 px-1 text-[12px] text-ink'

export function Accounts({ project, can, onReload }: { project: Project; can: boolean; onReload: Reload }) {
  const { addToast } = useToast()
  const [params, setParams] = useSearchParams()
  const [setup, setSetup] = useState<ConnectSetup | null>(null)
  const [pages, setPages] = useState<{ connectionId: string; forAccount?: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [platform, setPlatform] = useState<string>('INSTAGRAM')
  const [handle, setHandle] = useState('')
  const [url, setUrl] = useState('')
  const ok = (handle.trim() || url.trim()) && (!url.trim() || /^https?:\/\/\S+$/i.test(url.trim()))
  const live = can && !project.archived

  const [setupFailed, setSetupFailed] = useState(false)
  const loadSetup = useCallback(() => socialApi.connectSetup().then((s) => { setSetup(s); setSetupFailed(false) }).catch(() => { setSetup(null); setSetupFailed(true) }), [])
  useEffect(() => { void loadSetup() }, [loadSetup, project.id])

  // Back from the network's sign-in page: say what happened, and show the pages that were found.
  const told = useRef('')
  useEffect(() => {
    const state = params.get('connect')
    if (!state || told.current === params.toString()) return
    told.current = params.toString() // said once, also where an effect runs twice
    const id = params.get('id')
    if (state === 'ok') {
      const linked = Number(params.get('linked') ?? 0), found = Number(params.get('found') ?? 0)
      addToast({ type: 'success', message: found === 0 ? 'Signed in, but that sign-in runs no page or channel' : linked ? `Signed in: ${linked} of this project's accounts connected by itself` : `Signed in: ${found} page${found === 1 ? '' : 's'} found. Pick which one is which account.` })
      if (id && found > 0) setPages({ connectionId: id })
      void onReload()
      void loadSetup()
    } else if (state === 'cancelled') addToast({ type: 'info', message: 'The sign-in was cancelled. Nothing was connected.' })
    else addToast({ type: 'error', message: params.get('why') || 'The sign-in did not work. Press Connect again.' })
    setParams((prev) => { const p = new URLSearchParams(prev); for (const k of ['connect', 'network', 'id', 'linked', 'found', 'why']) p.delete(k); return p }, { replace: true })
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  const signIn = async (network: string) => {
    setBusy(`in:${network}`)
    try { window.location.assign((await socialApi.connectStart(project.slug, network)).url) } catch (e) { addToast({ type: 'error', message: errMsg(e) }); setBusy(null) }
  }
  /** Connect one account: through a sign-in that is already there, or by signing in first. */
  const connect = (a: Account) => {
    const net = a.link.network
    if (!net) return
    const have = setup?.connections.find((c) => c.network === net.key && c.status === 'OK')
    if (have && !a.link.reconnect) setPages({ connectionId: have.id, forAccount: a.id })
    else void signIn(net.key)
  }
  const act = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key)
    try { const said = await fn(); await onReload(); await loadSetup(); if (said) addToast({ type: 'success', message: said }) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(null) }
  }

  const nets = setup?.networks ?? []
  const signedIn = setup?.connections ?? []
  const notReady = nets.filter((n) => !n.ready)

  return (
    <Card title="Accounts" subtitle="Where this project posts. Connect an account and Metriq reads its followers and posts by itself, and can post to it." className="xl:col-span-2">
      {setup?.on && live && nets.some((n) => n.ready) && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-body-sm text-ink-muted">Sign in once per network:</span>
          {nets.filter((n) => n.ready).map((n) => (
            <Button key={n.key} size="sm" variant="secondary" leadingIcon={<Plug size={14} />} disabled={busy === `in:${n.key}`} onClick={() => void signIn(n.key)}>{busy === `in:${n.key}` ? 'Opening…' : `Connect ${n.label}`}</Button>
          ))}
        </div>
      )}

      <div className="divide-y divide-line">
        {project.accounts.map((a) => {
          const l = a.link
          const name = a.handle || networkLabel(a.platform)
          return (
            <div key={a.id} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5', a.status === 'ARCHIVED' && 'opacity-60')}>
              <NetworkMark platform={a.platform} size={30} live={l.connected && !l.error} liveLabel="connected" />
              <div className="min-w-0 flex-1 basis-56">
                <p className="truncate text-body-md font-medium text-ink">{name}</p>
                <p className="truncate text-[11.5px] text-ink-muted">{networkLabel(a.platform)}{a.url && <> · <a href={a.url} target="_blank" rel="noreferrer noopener" className="text-primary-ink hover:underline">open</a></>}</p>
              </div>
              <div className="min-w-0 flex-1 basis-64 text-body-sm">
                {l.connected ? (
                  <>
                    <p className="flex flex-wrap items-center gap-1.5">
                      <Chip tone={l.error ? 'danger' : 'success'}>{l.error ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}{l.error ? (l.reconnect ? 'Sign in again' : 'Could not be read') : 'Connected'}</Chip>
                      {l.name && <span className="truncate text-ink-muted">as {l.name}</span>}
                    </p>
                    <p className={cn('mt-0.5 text-[11.5px]', l.error ? 'text-danger-ink' : 'text-ink-muted')}>{l.error ?? (l.syncedAt ? `Read ${fmtAgo(l.syncedAt)} · read again about every 6 hours` : 'Not read yet')}{!l.error && l.expiresAt && ` · sign in again before ${new Date(l.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}</p>
                  </>
                ) : !setup ? (setupFailed ? <span className="text-ink-muted">Could not be checked. <button type="button" onClick={() => void loadSetup()} className="font-medium text-primary-ink hover:underline">Try again</button></span> : <span className="text-ink-faint">…</span>)
                  : !setup.on ? <span className="text-ink-muted">Counts are typed</span>
                  : !l.network ? <span className="text-ink-muted" title="Metriq does not sign in to this network">Counts are typed · posted by hand</span>
                  : !l.network.ready ? <span className="text-ink-muted">Counts are typed: {l.network.label} cannot be connected on this server yet</span>
                  : <span className="text-ink-muted">Not connected: counts are typed</span>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {live && setup?.on && l.connected && !l.reconnect && <Button size="sm" variant="ghost" leadingIcon={<RefreshCw size={13} className={busy === `sync:${a.id}` ? 'animate-spin' : undefined} />} disabled={busy === `sync:${a.id}`} onClick={() => void act(`sync:${a.id}`, async () => { const r = (await socialApi.syncAccount(a.id)).read; if (!r.ok) throw new Error(r.error ?? 'It could not be read'); return readSays(r) })}>Read now</Button>}
                {live && setup?.on && l.network?.ready && (!l.connected || l.reconnect) && a.status !== 'ARCHIVED' && <Button size="sm" leadingIcon={<Plug size={13} />} disabled={busy === `in:${l.network.key}`} onClick={() => connect(a)}>{l.reconnect ? 'Sign in again' : 'Connect'}</Button>}
                {live && l.connected && <Button size="sm" variant="ghost" leadingIcon={<Unplug size={13} />} disabled={busy === `off:${a.id}`} onClick={() => { if (window.confirm(`Disconnect ${name}? Metriq stops reading and posting to it. Its counts and posts are kept.`)) void act(`off:${a.id}`, async () => { await socialApi.unlinkAccount(a.id); return `${name} disconnected` }) }}>Disconnect</Button>}
                {live ? (
                  <select value={a.status} onChange={(e) => { const status = e.target.value as 'ACTIVE' | 'PAUSED' | 'ARCHIVED'; if (status === 'ARCHIVED' && l.connected && !window.confirm(`${name} is connected. "Not used any more" also disconnects it.`)) return; void act(`st:${a.id}`, async () => { await socialApi.updateAccount(a.id, { status }) }) }} aria-label={`Status of ${name}`} className={cn(fieldBare, 'h-8 w-auto px-3 text-[12.5px]')}>
                    <option value="ACTIVE">In use</option><option value="PAUSED">Paused</option><option value="ARCHIVED">Not used any more</option>
                  </select>
                ) : <span className="text-[12px] text-ink-muted">{a.status === 'ACTIVE' ? 'In use' : a.status === 'PAUSED' ? 'Paused' : 'Not used'}</span>}
              </div>
            </div>
          )
        })}
        {!project.accounts.length && <p className="py-3 text-body-sm text-ink-muted">No account yet. Add the project&apos;s Instagram, Facebook, LinkedIn, YouTube and the others it posts on, each with its link. Then connect them.</p>}
      </div>

      {live && (
        <form className="mt-3 grid gap-2 sm:grid-cols-[170px_minmax(0,1fr)_minmax(0,1.3fr)_auto]" onSubmit={(e) => {
          e.preventDefault()
          if (!ok) return
          void act('add', async () => { await socialApi.addAccount(project.slug, { platform, handle: handle.trim() || null, url: url.trim() || null }); setHandle(''); setUrl(''); return 'Account added' })
        }}>
          <select value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Network" className={fieldCls}>{PLATFORMS.map((p) => <option key={p} value={p}>{networkLabel(p)}</option>)}</select>
          <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@name" aria-label="Account name" maxLength={120} className={fieldCls} />
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link to the account — https://" aria-label="Link to the account" maxLength={500} className={fieldCls} />
          <Button type="submit" disabled={!ok || busy === 'add'} leadingIcon={<Plus size={14} />}>Add</Button>
        </form>
      )}

      {setup?.on && signedIn.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <p className="mb-1.5 text-body-sm font-medium text-ink">Sign-ins you can use</p>
          <div className="space-y-1.5">
            {signedIn.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-2 text-body-sm">
                <Chip tone={c.status === 'OK' ? 'success' : 'danger'}>{c.label}</Chip>
                <span className="min-w-0 truncate text-ink">{c.name}</span>
                <span className="text-ink-muted">{c.status === 'OK' ? `${c.accounts} account${c.accounts === 1 ? '' : 's'} connected` : c.error ?? 'Sign in again'}{c.by && !c.mine ? ` · signed in by ${c.by.name}` : ''}</span>
                <span className="ml-auto flex items-center gap-1">
                  {live && c.status === 'OK' && <Button size="sm" variant="ghost" leadingIcon={<Link2 size={13} />} onClick={() => setPages({ connectionId: c.id })}>Its pages</Button>}
                  {live && c.status !== 'OK' && <Button size="sm" variant="secondary" onClick={() => void signIn(c.network)}>Sign in again</Button>}
                  {can && <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(`Take out the ${c.label} sign-in "${c.name}"? ${c.accounts ? `${c.accounts} account${c.accounts === 1 ? ' is' : 's are'} disconnected, in every project that uses it. ` : ''}Counts and posts are kept.`)) void act(`rm:${c.id}`, async () => { const r = await socialApi.removeConnection(c.id); return `Sign-in taken out${r.disconnected ? `, ${r.disconnected} account${r.disconnected === 1 ? '' : 's'} disconnected` : ''}` }) }}>Remove</Button>}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {setup?.on && notReady.length > 0 && (
        <div className="mt-4 border-t border-line pt-3 text-body-sm text-ink-muted">
          <p><b className="font-medium text-ink">Cannot be connected on this server yet:</b> {notReady.map((n) => n.label).join(', ')}. Until then their counts are typed and their posts are put out by hand.</p>
          {notReady.some((n) => n.env) && (
            <details className="mt-1.5">
              <summary className="cursor-pointer text-primary-ink hover:underline">What the server needs (for whoever runs Metriq)</summary>
              <ul className="mt-1.5 space-y-1.5">
                {notReady.filter((n) => n.env).map((n) => (
                  <li key={n.key}>
                    <b className="font-medium text-ink">{n.label}:</b> the lines {n.env!.map((name, i) => <span key={name}>{i > 0 && ' and '}<code className={code}>{name}</code></span>)} in the server&apos;s .env, and this address as the redirect address of the network&apos;s developer app: <code className={cn(code, 'break-all')}>{n.redirect}</code>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {setup && !setup.on && <p className="mt-3 text-body-sm text-ink-muted">Connecting accounts is switched off for this company: counts are typed in Growth.</p>}

      {pages && <PagesDialog project={project} connectionId={pages.connectionId} forAccount={pages.forAccount} onClose={() => setPages(null)} onLinked={async () => { await onReload(); await loadSetup() }} />}
    </Card>
  )
}

/** The pages, profiles and channels a sign-in runs: which is which account of this project. */
function PagesDialog({ project, connectionId, forAccount, onClose, onLinked }: { project: Project; connectionId: string; forAccount?: string; onClose: () => void; onLinked: Reload }) {
  const { addToast } = useToast()
  const [data, setData] = useState<{ connection: { id: string; network: string; name: string }; accounts: NetPage[] } | null>(null)
  const [failed, setFailed] = useState('')
  const [pick, setPick] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const want = forAccount ? project.accounts.find((a) => a.id === forAccount) : undefined

  const load = useCallback(() => socialApi.connectionPages(connectionId, project.slug).then((r) => { setData(r); setFailed('') }).catch((e) => setFailed(errMsg(e, 'The pages could not be read'))), [connectionId, project.slug])
  useEffect(() => { void load() }, [load])

  const free = useMemo(() => project.accounts.filter((a) => a.status !== 'ARCHIVED' && !a.link.connected), [project.accounts])
  const keyOf = (p: NetPage) => `${p.platform}:${p.externalId}`
  const shown = (data?.accounts ?? []).filter((p) => !want || p.platform === want.platform)
  const choiceOf = (p: NetPage): string => {
    const asked = pick[keyOf(p)]
    const options = free.filter((a) => a.platform === p.platform)
    // A pick counts while it can still be picked (the account may have been tied to another page meanwhile).
    if (asked && (asked === 'new' || options.some((a) => a.id === asked))) return asked
    if (want && want.platform === p.platform && options.some((a) => a.id === want.id)) return want.id
    return p.suggest && options.some((a) => a.id === p.suggest) ? p.suggest : 'new'
  }

  async function tie(p: NetPage) {
    const to = choiceOf(p)
    setBusy(keyOf(p))
    try {
      const r = await socialApi.linkAccount(project.slug, { connectionId, platform: p.platform, externalId: p.externalId, accountId: to === 'new' ? null : to })
      addToast({ type: r.read.ok ? 'success' : 'info', message: `${p.name}: ${readSays(r.read)}` })
      await onLinked()
      await load()
      if (want) onClose()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(null) }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={want ? `Which one is ${want.handle || networkLabel(want.platform)}?` : data ? `Pages of ${data.connection.name}` : 'Pages'}
      footer={<Button variant="secondary" onClick={onClose}>Done</Button>}>
      {failed ? <p className="py-6 text-center text-body-md text-danger-ink">{failed}</p>
        : !data ? <div className="space-y-2"><div className="skeleton h-12 w-full" /><div className="skeleton h-12 w-full" /></div>
        : !shown.length ? <p className="py-6 text-center text-body-md text-ink-muted">{want ? `This sign-in runs no ${networkLabel(want.platform)} account. Sign in with the person who runs it, or make them an admin of it on ${networkLabel(want.platform)} first.` : 'This sign-in runs no page, profile or channel Metriq can read.'}</p>
        : (
          <div className="space-y-3">
            <p className="text-body-md text-ink-muted">These are the pages, profiles and channels this sign-in runs. Tie each one you want to an account of {project.name}; from then on Metriq reads its followers and posts, and can post to it.</p>
            <div className="divide-y divide-line rounded-btn border border-line">
              {shown.map((p) => {
                const here = p.linkedTo?.here
                const options = free.filter((a) => a.platform === p.platform)
                return (
                  <div key={keyOf(p)} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                    <NetworkMark platform={p.platform} size={28} live={!!here} liveLabel="connected" />
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="truncate text-body-md font-medium text-ink">{p.name}</p>
                      <p className="truncate text-[11.5px] tabular-nums text-ink-muted">{networkLabel(p.platform)}{p.handle ? ` · ${p.handle.startsWith('@') ? p.handle : `@${p.handle}`}` : ''}{p.followers != null ? ` · ${num(p.followers)} followers` : ''}</p>
                    </div>
                    {p.linkedTo ? <Chip tone={here ? 'success' : 'neutral'}>{here ? <><CheckCircle2 size={12} /> Connected here</> : `Connected in ${p.linkedTo.project ?? 'another project'}`}</Chip> : (
                      <>
                        <select value={choiceOf(p)} onChange={(e) => setPick({ ...pick, [keyOf(p)]: e.target.value })} aria-label={`Account for ${p.name}`} className={cn(fieldBare, 'h-8 w-auto max-w-[220px] px-3 text-[12.5px]')}>
                          {options.map((a) => <option key={a.id} value={a.id}>is {a.handle || networkLabel(a.platform)}</option>)}
                          <option value="new">add it as a new account</option>
                        </select>
                        <Button size="sm" disabled={busy === keyOf(p)} onClick={() => void tie(p)}>{busy === keyOf(p) ? 'Connecting…' : 'Connect'}</Button>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
            <p className="text-body-sm text-ink-muted">A page that is missing here is one this sign-in does not run, or one that was not ticked on the network&apos;s sign-in page. Instagram shows only for a professional account tied to a Facebook Page.</p>
          </div>
        )}
    </Modal>
  )
}

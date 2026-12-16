import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, CheckCheck, CornerDownRight, ExternalLink, Heart, MessagesSquare, RefreshCw, RotateCcw, Search } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { socialApi, type Engagement, type NetComment } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { NetworkMark, Tabs, accountName, fieldBare, networkLabel } from './socialUi'
import { NoProject, PageHead, ProjectSelect, usePickedProject } from './suiteUi'

/**
 * /app/social/engagement — the comments people leave on the posts of the connected Facebook Pages and
 * Instagram accounts, in one inbox: read them, answer on the network from here, and mark them done. Metriq
 * reads them when it reads the accounts, and on "Read now".
 */

type State = 'open' | 'done' | 'all'

export default function SocialEngagement() {
  const { addToast } = useToast()
  const picked = usePickedProject({ all: true })
  const { slug, params, set } = picked
  const state = (['open', 'done', 'all'].includes(params.get('state') ?? '') ? params.get('state') : 'open') as State
  const account = params.get('account') ?? ''
  const [data, setData] = useState<Engagement | null>(null)
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [reading, setReading] = useState(false)
  const [tick, setTick] = useState(0)
  /** The inbox could not be read: said as that, not as "nothing waits". */
  const [broken, setBroken] = useState(false)
  const [askAll, setAskAll] = useState(false)
  const [marking, setMarking] = useState(false)
  const again = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => { const t = window.setTimeout(() => setTerm(q.trim()), 300); return () => window.clearTimeout(t) }, [q])
  useEffect(() => {
    // Not before the picked project is known: "every project" would be read first and thrown away.
    if (!picked.ready) return
    let on = true
    socialApi.engagement({ project: slug || null, state, account: account || null, q: term })
      .then((r) => { if (on) { setData(r); setBroken(false) } })
      .catch((e) => { if (on) { setBroken(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the comments') }) } })
    return () => { on = false }
  }, [slug, state, account, term, tick, picked.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  // An account picked in one project is not an account of the next: the filter goes with it, so the list is not
  // empty for a reason nobody can see.
  useEffect(() => { if (data && !broken && account && !data.accounts.some((a) => a.id === account)) set({ account: null }) }, [data, broken, account, set])

  async function readNow() {
    setReading(true)
    try {
      const r = await socialApi.refreshEngagement(slug || null)
      if (r.errors.length) addToast({ type: 'error', message: `${r.errors[0].account} could not be read: ${r.errors[0].error}` })
      else addToast({ type: 'success', message: r.read ? `Read ${r.read} account${r.read === 1 ? '' : 's'}${r.later ? `. ${r.later} more ${r.later === 1 ? 'is' : 'are'} read by itself within the hour` : ''}` : r.later ? 'The accounts are read by themselves within the hour' : 'No connected account whose comments Metriq can read' })
      again()
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not read the comments') }) } finally { setReading(false) }
  }
  async function allDone() {
    if (marking) return
    setMarking(true)
    try {
      const r = await socialApi.allCommentsDone({ project: slug || null, account: account || null })
      addToast({ type: 'success', message: r.done ? `${r.done} comment${r.done === 1 ? '' : 's'} marked done` : 'Nothing was open' })
      setAskAll(false)
      again()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setMarking(false) }
  }

  const readable = (data?.accounts ?? []).filter((a) => a.reads)
  const linked = readable.filter((a) => a.connected)
  const others = [...new Set((data?.accounts ?? []).filter((a) => !a.reads).map((a) => networkLabel(a.platform)))]
  const many = !slug && (picked.projects?.length ?? 0) > 1
  const lastRead = linked.map((a) => a.readAt).filter((x): x is string => !!x).sort().pop()

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <PageHead title="Engagement" hint="What people write under your posts, in one inbox. Answer on the network from here.">
        <ProjectSelect picked={picked} all />
        {data?.canRead && linked.length > 0 && <Button variant="secondary" leadingIcon={<RefreshCw size={14} className={cn(reading && 'animate-spin')} />} disabled={reading} onClick={() => void readNow()}>{reading ? 'Reading…' : 'Read now'}</Button>}
      </PageHead>
      {NoProject({ picked }) ?? (broken ? (
        <Card><EmptyState icon={<MessagesSquare />} title="The comments could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={again}>Try again</Button>} /></Card>
      ) : !data ? <div className="space-y-3"><div className="skeleton h-10 w-full" /><div className="skeleton h-40 w-full" /></div> : (
        <>
          {!data.canRead ? (
            <Card><EmptyState icon={<MessagesSquare />} title="Connecting accounts is switched off" hint="Comments are read from accounts that are connected to Metriq. An administrator can switch connecting on for the company." /></Card>
          ) : !linked.length ? (
            <Card><EmptyState guide icon={<MessagesSquare />} title={readable.length ? 'No Facebook Page or Instagram account is connected yet' : 'No account whose comments can be read yet'}
              hint={<>Metriq reads the comments of connected Facebook Pages and Instagram accounts. Add and connect them on the <Link to={`/app/social/accounts${slug ? `?project=${encodeURIComponent(slug)}` : ''}`} className="font-medium text-primary-ink hover:underline">Social Accounts</Link> screen.{others.length > 0 && ` The comments of ${others.join(', ')} cannot be read by Metriq yet.`}</>} /></Card>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Tabs label="Which comments" value={state} onChange={(s) => set({ state: s === 'open' ? null : s })} options={[{ value: 'open', label: 'Open', count: data.counts.open }, { value: 'done', label: 'Done', count: data.counts.done }, { value: 'all', label: 'All' }]} />
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  {readable.length > 1 && (
                    <select value={account} onChange={(e) => set({ account: e.target.value || null })} aria-label="Account" className={cn(fieldBare, 'h-9 w-auto max-w-[240px] px-3 text-body-md')}>
                      <option value="">Every account</option>
                      {readable.map((a) => <option key={a.id} value={a.id}>{accountName(a)}{many ? ` · ${a.project.name}` : ''}{a.connected ? '' : ' (not connected)'}</option>)}
                    </select>
                  )}
                  <label className="relative w-full sm:w-56">
                    <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search comments" aria-label="Search comments" className={cn(fieldBare, 'h-9 w-full pl-8 pr-3 text-body-md')} />
                  </label>
                  {/* Everything that is open, so it is offered on the list of everything that is open: not on a search, which shows a part of it. */}
                  {state === 'open' && !term && data.counts.open > 0 && <Button variant="ghost" leadingIcon={<CheckCheck size={15} />} onClick={() => setAskAll(true)}>Mark all done</Button>}
                </span>
              </div>
              <p className="-mt-1 text-body-sm text-ink-muted">
                Comments of the last 30 days on {linked.length} connected account{linked.length === 1 ? '' : 's'}{lastRead ? ` · read ${fmtAgo(lastRead)}` : ' · not read yet: press "Read now"'}.
                {others.length > 0 && ` Metriq cannot read the comments of ${others.join(', ')} yet.`}
              </p>
              {!data.comments.length ? (
                <Card><EmptyState icon={<MessagesSquare />} title={term ? 'No comment matches' : state === 'open' ? 'Nothing waits for an answer' : 'No comments here'} hint={term ? 'Try other words.' : state === 'open' ? 'New comments show here when Metriq reads the accounts.' : undefined} /></Card>
              ) : (
                <div className="space-y-2.5">
                  {data.comments.map((c) => <CommentCard key={c.id} c={c} many={many} onChanged={again} />)}
                  {data.more && <p className="text-center text-body-sm text-ink-muted">The newest comments are shown. Search, or pick an account, to find older ones.</p>}
                </div>
              )}
            </>
          )}
        </>
      ))}
      {askAll && data && (
        <Modal open onClose={() => setAskAll(false)} title="Mark all done?" size="sm"
          footer={<><Button variant="secondary" onClick={() => setAskAll(false)}>Cancel</Button><Button disabled={marking} onClick={() => void allDone()}>{marking ? 'Marking…' : `Mark ${data.counts.open} done`}</Button></>}>
          <p className="text-body-md text-ink">
            {data.counts.open === 1 ? 'The one open comment' : `All ${data.counts.open} open comments`} {account ? 'of this account' : slug ? 'of this project' : 'of every project you work in'} will be marked done, also the ones further down than this page shows.
            Nothing is written on the networks, and a comment can be opened again from the Done list.
          </p>
        </Modal>
      )}
    </div>
  )
}

function CommentCard({ c, many, onChanged }: { c: NetComment; many: boolean; onChanged: () => void }) {
  const { addToast } = useToast()
  const [answering, setAnswering] = useState(false)
  const [text, setText] = useState('')
  const [done, setDone] = useState(true)
  const [busy, setBusy] = useState(false)
  const act = async (fn: () => Promise<unknown>, said: string) => {
    setBusy(true)
    try { await fn(); addToast({ type: 'success', message: said }); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  async function answer() {
    if (!text.trim() || busy) return
    setBusy(true)
    try {
      await socialApi.replyComment(c.id, text.trim(), done)
      addToast({ type: 'success', message: `Answered on ${networkLabel(c.account.platform)}` })
      setAnswering(false); setText('')
      onChanged()
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'The answer could not be posted') }) } finally { setBusy(false) }
  }
  return (
    <article className={cn('rounded-card border border-line bg-card p-3.5 shadow-xs', c.state === 'DONE' && 'opacity-80')}>
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm">
        <NetworkMark platform={c.account.platform} size={22} className="rounded-full" />
        <b className="font-semibold text-ink">{c.author || 'Someone'}</b>
        <span className="text-ink-muted">on {c.account.name || c.account.handle || networkLabel(c.account.platform)}{many && ` · ${c.project.name}`}</span>
        <span className="text-[11.5px] text-ink-faint">{fmtAgo(c.postedAt)}</span>
        {c.likes != null && c.likes > 0 && <span className="inline-flex items-center gap-0.5 text-[11.5px] tabular-nums text-ink-muted"><Heart size={11} />{c.likes}</span>}
        {c.state === 'DONE' && <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-success-muted px-2 py-px text-[11px] font-medium text-success-ink"><Check size={11} /> Done{c.doneBy ? ` · ${c.doneBy.split(' ')[0]}` : ''}</span>}
      </header>
      {c.parent && <p className="mt-1.5 flex gap-1.5 rounded-md bg-slate-50 px-2.5 py-1.5 text-body-sm text-ink-muted"><CornerDownRight size={13} className="mt-0.5 shrink-0" /><span className="min-w-0"><b className="font-medium text-ink">{c.parent.authorName || 'Someone'}</b>: <span className="break-words">{c.parent.text}</span></span></p>}
      <p className="mt-1.5 whitespace-pre-wrap break-words text-body-md text-ink">{c.text}</p>
      {(c.post.text || c.post.url) && (
        <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-ink-muted">
          <span className="shrink-0">Under the post:</span>
          <span className="min-w-0 truncate">{c.post.text || 'a post without words'}</span>
          {c.post.url && <a href={c.post.url} target="_blank" rel="noreferrer noopener" className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary-ink hover:underline"><ExternalLink size={11} /> Open</a>}
        </p>
      )}
      {c.reply && (
        <p className="mt-2 rounded-md border border-line bg-slate-50 px-2.5 py-1.5 text-body-sm text-ink">
          <span className="block text-[11.5px] text-ink-muted">Answered{c.reply.by ? ` by ${c.reply.by}` : ''}{c.reply.at ? ` · ${fmtAgo(c.reply.at)}` : ''}</span>
          <span className="whitespace-pre-wrap break-words">{c.reply.text}</span>
        </p>
      )}
      {answering ? (
        <div className="mt-2.5 space-y-1.5">
          <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000} placeholder={`Answer ${c.author || 'this comment'} on ${networkLabel(c.account.platform)}`} aria-label="Your answer"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void answer() }} className={cn(fieldBare, 'w-full resize-y px-3 py-2 text-body-md')} />
          <div className="flex flex-wrap items-center gap-2">
            <label className="mr-auto inline-flex items-center gap-1.5 text-body-sm text-ink-muted"><input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} className="h-4 w-4 accent-primary" /> Mark it done</label>
            <Button size="sm" variant="ghost" onClick={() => setAnswering(false)}>Cancel</Button>
            <Button size="sm" disabled={busy || !text.trim()} onClick={() => void answer()}>{busy ? 'Posting…' : 'Post the answer'}</Button>
          </div>
          <p className="text-[11.5px] text-ink-faint">The answer is posted on {networkLabel(c.account.platform)} as the account, where everyone can see it.</p>
        </div>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {c.canAnswer && <Button size="sm" variant="secondary" onClick={() => setAnswering(true)}>{c.reply ? 'Answer again' : 'Answer'}</Button>}
          {c.canAnswer && (c.state === 'OPEN'
            ? <Button size="sm" variant="ghost" leadingIcon={<Check size={13} />} disabled={busy} onClick={() => void act(() => socialApi.setCommentState(c.id, 'DONE'), 'Marked done')}>Mark done</Button>
            : <Button size="sm" variant="ghost" leadingIcon={<RotateCcw size={13} />} disabled={busy} onClick={() => void act(() => socialApi.setCommentState(c.id, 'OPEN'), 'Open again')}>Open again</Button>)}
        </div>
      )}
    </article>
  )
}

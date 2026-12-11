import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, ExternalLink, Hand, Loader2, Send, Wand2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls, fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { socialApi, type Account, type Format, type PostDetail, type PostTarget, type Problem, type Project, type TargetOptions } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { Chip, NetworkMark, accountName, fieldBare, networkLabel, num, when } from './socialUi'
import { applyFix, whyNot } from './PostMedia'

/**
 * How a post goes out, account by account: the kind of post (post, reel, story, short, document),
 * who posts it (Metriq at the time, for a connected account; a person otherwise), what that network
 * takes of its own (a title, who sees it, tags, collaborators), where it stands (waiting, being
 * posted, out, failed and why), and what the network would refuse, with the fix where there is one.
 */

/** The kind an account gets when nobody chose: from the post's format (as the server decides it). */
export function kindFor(project: Project, platform: string, format: Format, chosen?: string): string {
  const keys = (project.networks[platform]?.kinds ?? []).map((k) => k.key)
  if (chosen && keys.includes(chosen)) return chosen
  if (format === 'REEL' && keys.includes('REEL')) return 'REEL'
  if (format === 'STORY' && keys.includes('STORY')) return 'STORY'
  if (platform === 'YOUTUBE') return format === 'REEL' || format === 'STORY' ? 'SHORT' : 'VIDEO'
  return keys[0] ?? 'POST'
}

/** Options without their empty parts, so "nothing chosen" is always the same thing. */
export function tidy(o: TargetOptions | undefined): TargetOptions {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o ?? {})) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue
    out[k] = typeof v === 'string' ? v.trim() : v
    if (out[k] === '') delete out[k]
  }
  return out as TargetOptions
}

const YT_CATEGORIES: [string, string][] = [['22', 'People & Blogs'], ['28', 'Science & Technology'], ['27', 'Education'], ['26', 'Howto & Style'], ['24', 'Entertainment'], ['25', 'News & Politics'], ['29', 'Nonprofits & Activism'], ['1', 'Film & Animation'], ['2', 'Autos & Vehicles'], ['10', 'Music'], ['15', 'Pets & Animals'], ['17', 'Sports'], ['19', 'Travel & Events'], ['20', 'Gaming'], ['23', 'Comedy']]
const list = (s: string, max: number) => s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, max)

export function HowItGoesOut({ post, project, accounts, format, options, autos, dirty, canEdit, onOptions, onAuto, onChanged }: {
  post: PostDetail; project: Project; accounts: Account[]; format: Format
  options: Record<string, TargetOptions>; autos: Record<string, boolean>
  /** Something on screen is not saved yet: the warnings below are about what is saved. */
  dirty: boolean; canEdit: boolean
  onOptions: (accountId: string, o: TargetOptions) => void; onAuto: (accountId: string, auto: boolean) => void; onChanged: (p: PostDetail) => void
}) {
  if (!accounts.length) return null
  const stopping = post.problems.filter((p) => p.stops).length
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-body-sm font-medium text-ink">How it goes out</span>
        <span className="text-[11.5px] text-ink-muted">{dirty ? 'Save to check it against the networks again' : stopping ? `${stopping} thing${stopping === 1 ? '' : 's'} a network would refuse` : post.problems.length ? `Nothing a network would refuse · ${post.problems.length} thing${post.problems.length === 1 ? '' : 's'} to look at` : 'Checked against each network'}</span>
      </div>
      <div className="space-y-2">
        {accounts.map((a) => (
          <AccountOut key={a.id} post={post} project={project} account={a} format={format} options={options[a.id] ?? {}} asked={autos[a.id]} canEdit={canEdit}
            onOptions={(o) => onOptions(a.id, o)} onAuto={(v) => onAuto(a.id, v)} onChanged={onChanged} />
        ))}
      </div>
    </div>
  )
}

function AccountOut({ post, project, account: a, format, options: o, asked, canEdit, onOptions, onAuto, onChanged }: {
  post: PostDetail; project: Project; account: Account; format: Format; options: TargetOptions; asked: boolean | undefined; canEdit: boolean
  onOptions: (o: TargetOptions) => void; onAuto: (auto: boolean) => void; onChanged: (p: PostDetail) => void
}) {
  const { addToast } = useToast()
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const net = project.networks[a.platform]
  const kinds = net?.kinds ?? []
  const kind = kindFor(project, a.platform, format, o.kind)
  const target = post.targets.find((t) => t.profileId === a.id)
  const able = project.publish && a.link.connected && (net?.auto ?? []).includes(kind)
  const auto = able && (asked ?? target?.auto ?? true)
  const out = target?.state === 'SENT' || target?.state === 'SENDING' || !!target?.publishedUrl
  const lock = !canEdit || out
  const problems = post.problems.filter((p) => p.accountId === a.id)
  const set = (patch: Partial<TargetOptions>) => onOptions({ ...o, ...patch })
  const setKind = (next: string) => {
    set({ kind: next })
    // From a kind only a person can post to one Metriq posts: Metriq posts it again (the switch beside it says so and takes it back).
    const can = (k: string) => (net?.auto ?? []).includes(k)
    if (project.publish && a.link.connected && !can(kind) && can(next)) onAuto(true)
  }
  // Scheduled and changed since it was approved: Metriq holds it until the changes are approved.
  const held = post.changedAfterApproval && target?.state === 'WAITING'
  const hint = kinds.find((k) => k.key === kind)?.hint
  const has = optionFields(a.platform, kind)
  const chosen = Object.keys(tidy(o)).filter((k) => k !== 'kind').length

  const fix = async (p: Problem) => {
    setBusy(p.message)
    try { onChanged(await applyFix(post, p)); addToast({ type: 'success', message: p.fix?.do === 'JPEG' ? 'Made into a JPEG' : 'Cut to the shape it takes. Open the file to move the cut.' }) } catch (e) { addToast({ type: 'error', message: whyNot(e) }) } finally { setBusy(null) }
  }
  const send = async () => {
    if (!target) return
    setBusy('send')
    try { onChanged((await socialApi.sendTarget(target.id)).post); addToast({ type: 'success', message: `${accountName(a)} is being posted` }) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(null) }
  }

  return (
    <div className="rounded-btn border border-line p-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <NetworkMark platform={a.platform} size={22} live={a.link.connected && !a.link.error} liveLabel="connected" />
        <span className="min-w-0 flex-1 basis-32 truncate text-body-md font-medium text-ink">{a.handle || networkLabel(a.platform)}</span>
        {kinds.length > 1 ? (
          <select value={kind} disabled={lock} onChange={(e) => setKind(e.target.value)} aria-label={`Kind of post for ${accountName(a)}`} className={cn(fieldBare, 'h-8 w-auto px-3 text-[12.5px]')}>
            {kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
        ) : <span className="text-[12.5px] text-ink-muted">{kinds[0]?.label ?? 'Post'}</span>}
        {able ? (
          <span className="inline-flex overflow-hidden rounded-btn border border-line text-[12px] font-medium" role="group" aria-label={`Who posts to ${accountName(a)}`}>
            <button type="button" aria-pressed={auto} disabled={lock} onClick={() => onAuto(true)} className={cn('inline-flex h-8 items-center gap-1 px-2.5', auto ? 'bg-primary/10 text-primary-ink' : 'bg-card text-ink-muted hover:text-ink')}><Wand2 size={12} /> Metriq posts it</button>
            <button type="button" aria-pressed={!auto} disabled={lock} onClick={() => onAuto(false)} className={cn('inline-flex h-8 items-center gap-1 border-l border-line px-2.5', !auto ? 'bg-primary/10 text-primary-ink' : 'bg-card text-ink-muted hover:text-ink')}><Hand size={12} /> By hand</button>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[12px] text-ink-muted" title={!project.publish ? 'Posting from Metriq is switched off for this company' : !a.link.connected ? 'Connect the account in the project Settings and Metriq posts it at the time' : `Metriq cannot post a ${kinds.find((k) => k.key === kind)?.label.toLowerCase() ?? 'post of this kind'} on ${networkLabel(a.platform)}`}>
            <Hand size={12} /> Posted by hand{project.publish && !a.link.connected && a.link.network ? ' · not connected' : ''}
          </span>
        )}
      </div>
      {hint && <p className="mt-1 text-[11.5px] text-ink-muted">{hint}{!auto && ' · Metriq reminds whoever wrote it at the time; mark it published with its link once it is out.'}</p>}

      {target && (target.state || target.publishedUrl) && (
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-body-sm">
          {target.state === 'SENT' || (!target.state && target.publishedUrl) ? <Chip tone="success"><CheckCircle2 size={12} /> Out{target.sentAt ? ` · ${fmtAgo(target.sentAt)}` : ''}</Chip>
            : target.state === 'SENDING' ? <Chip tone="primary"><Loader2 size={12} className="animate-spin" /> Being posted</Chip>
            : target.state === 'FAILED' ? <Chip tone="danger"><AlertTriangle size={12} /> Not posted</Chip>
            : held ? <Chip tone="warning"><AlertTriangle size={12} /> Held: changed after approval</Chip>
            : <Chip tone="neutral"><Clock size={12} /> Waits for {post.scheduledAt ? when(post.scheduledAt) : 'its time'}</Chip>}
          {held && <span className="basis-full text-warning-ink">Metriq posts it once the changes are approved. Left unapproved for 3 hours past its time, it is not posted and says so here.</span>}
          {target.publishedUrl && <a href={target.publishedUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary-ink hover:underline"><ExternalLink size={12} /> Open it</a>}
          {target.state === 'FAILED' && target.error && <span className="basis-full text-danger-ink">{target.error}</span>}
          {target.state !== 'FAILED' && target.error && <span className="basis-full text-warning-ink">{target.error}</span>}
          {canEdit && post.stage === 'SCHEDULED' && target.state === 'FAILED' && a.link.connected && project.publish && <Button size="sm" variant="secondary" leadingIcon={<Send size={13} />} disabled={busy === 'send'} onClick={() => void send()}>{busy === 'send' ? 'Sending…' : 'Send again'}</Button>}
        </p>
      )}

      {problems.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {problems.map((p, i) => (
            <li key={i} className={cn('flex flex-wrap items-start gap-1.5 text-body-sm', p.stops ? 'text-danger-ink' : 'text-warning-ink')}>
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">{p.message}</span>
              {p.fix && p.fileId && canEdit && !out && <button type="button" disabled={!!busy} onClick={() => void fix(p)} className="shrink-0 rounded-md bg-card px-1.5 py-px text-[11.5px] font-medium text-primary-ink ring-1 ring-line hover:bg-slate-50">{busy === p.message ? 'Working…' : p.fix.do === 'JPEG' ? 'Make it a JPEG' : `Cut to ${p.fix.shape}`}</button>}
            </li>
          ))}
        </ul>
      )}

      {has.length > 0 && (
        <>
          <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-primary-ink hover:underline">
            <ChevronDown size={13} className={cn('transition-transform', more && 'rotate-180')} /> {networkLabel(a.platform)} options{chosen ? ` · ${chosen} set` : ''}
          </button>
          {more && (
            <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
              {has.includes('title') && (
                <Field label={a.platform === 'YOUTUBE' ? 'Title' : a.platform === 'LINKEDIN' ? 'Title of the document, video or link' : 'Title of the video'} hint={a.platform === 'YOUTUBE' ? `${[...(o.title ?? '')].length} / 100` : undefined} wide>
                  <input value={o.title ?? ''} disabled={lock} maxLength={a.platform === 'YOUTUBE' ? 100 : 200} onChange={(e) => set({ title: e.target.value })} placeholder={post.title} className={fieldCls} />
                </Field>
              )}
              {has.includes('link') && (
                <Field label="Link in this post" hint="Instead of the post's own link" wide>
                  <input value={o.link ?? ''} disabled={lock} maxLength={1000} onChange={(e) => set({ link: e.target.value })} placeholder={post.link ?? 'https://'} className={fieldCls} />
                </Field>
              )}
              {has.includes('privacy') && (
                <Field label="Who can see it">
                  <select value={o.privacy ?? 'public'} disabled={lock} onChange={(e) => set({ privacy: e.target.value as TargetOptions['privacy'] })} className={fieldCls}><option value="public">Everyone (public)</option><option value="unlisted">Anyone with the link (unlisted)</option><option value="private">Only the channel (private)</option></select>
                </Field>
              )}
              {has.includes('category') && (
                <Field label="Category">
                  <select value={o.category ?? '22'} disabled={lock} onChange={(e) => set({ category: e.target.value })} className={fieldCls}>{YT_CATEGORIES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
                </Field>
              )}
              {has.includes('tags') && (
                <Field label="Tags" hint="Separated by commas" wide>
                  <ListInput value={o.tags ?? []} max={60} disabled={lock} placeholder="itad, data destruction, recycling" onChange={(tags) => set({ tags })} />
                </Field>
              )}
              {has.includes('collaborators') && (
                <Field label="Collaborators" hint="Up to 3 Instagram names; each has to accept" wide>
                  <ListInput value={o.collaborators ?? []} max={3} disabled={lock} placeholder="@partner, @client" onChange={(collaborators) => set({ collaborators: collaborators.map((c) => c.replace(/^@/, '')) })} />
                </Field>
              )}
              {has.includes('coverAtMs') && (
                <Field label="Cover from the video" hint="Used when no cover picture is uploaded">
                  <span className="flex items-center gap-1.5 text-body-sm text-ink-muted">the frame at second
                    <input inputMode="numeric" value={o.coverAtMs == null ? '' : String(Math.round(o.coverAtMs / 1000))} disabled={lock} onChange={(e) => { const s = e.target.value.replace(/[^\d]/g, ''); set({ coverAtMs: s === '' ? null : Math.min(Number(s), 86400) * 1000 }) }} aria-label="Second of the video used as the cover" className={cn(fieldBare, 'h-8 w-20 px-2 text-[13px] tabular-nums')} /></span>
                </Field>
              )}
              {has.includes('shareToFeed') && <Tick label="Also show it in the feed" hint="Off: it shows in the Reels tab only" checked={o.shareToFeed !== false} disabled={lock} onChange={(v) => set({ shareToFeed: v ? undefined : false })} />}
              {has.includes('notifySubscribers') && <Tick label="Tell the subscribers" hint="Off: no notification goes out" checked={o.notifySubscribers !== false} disabled={lock} onChange={(v) => set({ notifySubscribers: v ? undefined : false })} />}
              {has.includes('madeForKids') && <Tick label="Made for kids" hint="YouTube asks this for every video" checked={!!o.madeForKids} disabled={lock} onChange={(v) => set({ madeForKids: v || undefined })} />}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** What each network takes of its own, for the kind of post picked. */
function optionFields(platform: string, kind: string): (keyof TargetOptions)[] {
  if (platform === 'YOUTUBE') return ['title', 'privacy', 'category', 'tags', 'notifySubscribers', 'madeForKids']
  if (platform === 'INSTAGRAM') return kind === 'REEL' ? ['collaborators', 'coverAtMs', 'shareToFeed'] : kind === 'POST' ? ['collaborators'] : []
  if (platform === 'LINKEDIN') return kind === 'DOCUMENT' ? ['title'] : ['title', 'link']
  if (platform === 'FACEBOOK') return kind === 'POST' ? ['title', 'link'] : kind === 'REEL' ? ['title'] : []
  return []
}

const Field = ({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: React.ReactNode }) => (
  <label className={cn('block', wide && 'sm:col-span-2')}>
    <span className="mb-1 flex items-baseline justify-between gap-2 text-[12px] font-medium text-ink">{label}{hint && <span className="font-normal tabular-nums text-ink-muted">{hint}</span>}</span>
    {children}
  </label>
)

const Tick = ({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-start gap-2 text-body-sm text-ink">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-line accent-primary" />
    <span>{label}<span className="block text-[11.5px] text-ink-muted">{hint}</span></span>
  </label>
)

/** A list typed with commas: kept as typed while the field has the cursor, so a comma can be typed at all. */
function ListInput({ value, max, disabled, placeholder, onChange }: { value: string[]; max: number; disabled: boolean; placeholder: string; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(', '))
  const [typing, setTyping] = useState(false)
  useEffect(() => { if (!typing) setText(value.join(', ')) }, [value, typing])
  return <input value={text} disabled={disabled} placeholder={placeholder} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} onChange={(e) => { setText(e.target.value); onChange(list(e.target.value, max)) }} className={fieldCls} />
}

// ---------- Numbers of a live post ----------

const METRICS = ['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const

export function Numbers({ post, canEdit, onSaved }: { post: PostDetail; canEdit: boolean; onSaved: (p: PostDetail) => void }) {
  const read = post.targets.filter((t) => t.metricsBy === 'NETWORK').length
  return (
    <div>
      <p className="mb-1 text-body-sm font-medium text-ink">How it did <span className="font-normal text-ink-muted">· {read === post.targets.length ? 'read by Metriq from each network' : read ? 'read by Metriq where the account is connected; type the others' : 'type the numbers from each network'}</span></p>
      <div className="space-y-2">{post.targets.map((t) => <TargetRow key={t.id} target={t} canEdit={canEdit} onSaved={onSaved} />)}</div>
    </div>
  )
}

function TargetRow({ target, canEdit, onSaved }: { target: PostTarget; canEdit: boolean; onSaved: (p: PostDetail) => void }) {
  const { addToast } = useToast()
  const start = () => ({ publishedUrl: target.publishedUrl ?? '', ...Object.fromEntries(METRICS.map((k) => [k, target[k] == null ? '' : String(target[k])])) }) as Record<string, string>
  const [v, setV] = useState(start)
  const [busy, setBusy] = useState(false)
  // Only when what is saved changes: the window reads the post again while Metriq is posting, and that must not wipe what is being typed.
  const saved = JSON.stringify(start())
  useEffect(() => { setV(start()) }, [target.id, saved]) // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(v) !== JSON.stringify(start())
  // Numbers Metriq reads from the network are not typed over: the next read would put them back.
  const read = target.metricsBy === 'NETWORK'
  async function save() {
    if (METRICS.some((k) => v[k].trim() !== '' && !Number.isFinite(Number(v[k])))) { addToast({ type: 'error', message: 'The numbers have to be whole numbers' }); return }
    setBusy(true)
    try {
      const body = { publishedUrl: v.publishedUrl.trim() || null, ...Object.fromEntries(METRICS.map((k) => [k, v[k].trim() === '' ? null : Math.max(0, Math.round(Number(v[k])))])) }
      onSaved((await socialApi.saveTarget(target.id, body)).post)
      addToast({ type: 'success', message: 'Numbers saved' })
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  return (
    <div className="rounded-btn border border-line p-2.5">
      <div className="mb-2 flex items-center gap-2">
        <NetworkMark platform={target.platform} size={22} live={!!target.publishedUrl} />
        <span className="truncate text-body-md font-medium text-ink">{accountName(target)}</span>
        {target.publishedUrl && <a href={target.publishedUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-body-sm text-primary-ink hover:underline"><ExternalLink size={12} /> Open</a>}
        <span className="ml-auto text-[11px] text-ink-faint">{read ? `read by Metriq${target.metricsAt ? ` ${fmtAgo(target.metricsAt)}` : ''}` : target.metricsAt ? `typed ${fmtAgo(target.metricsAt)}` : target.connected ? 'Metriq reads them within a few hours' : ''}</span>
      </div>
      {canEdit && !read ? (
        <>
          <input value={v.publishedUrl} onChange={(e) => setV({ ...v, publishedUrl: e.target.value })} placeholder="Link to the post — https://" aria-label="Link to the post" className={cn(fieldBare, 'mb-2 h-8 w-full px-3 text-[13px]')} />
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
            {METRICS.map((k) => (
              <label key={k} className="block">
                <span className="mb-0.5 block text-[11px] capitalize text-ink-muted">{k}</span>
                <input inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d]/g, '') })} className={cn(fieldBare, 'h-8 w-full px-2 text-[13px] tabular-nums')} />
              </label>
            ))}
          </div>
          {dirty && <div className="mt-2 flex justify-end"><Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save numbers'}</Button></div>}
        </>
      ) : (
        <div className="grid grid-cols-4 gap-1.5 text-body-sm sm:grid-cols-7">{METRICS.map((k) => <div key={k}><span className="block text-[11px] capitalize text-ink-muted">{k}</span><span className="tabular-nums text-ink">{num(target[k])}</span></div>)}</div>
      )}
    </div>
  )
}

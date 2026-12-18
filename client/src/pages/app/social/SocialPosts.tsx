import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArchiveRestore, Copy, FileText, ImageIcon, MessageSquare, Search, Send, Trash2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { useToast } from '../../../components/ui/Toast'
import { fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { assetHref, socialApi, type PostCard, type Stage } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { Chip, FORMAT_LABEL, NetworkRow, StageChip, Tabs, fieldBare, when } from './socialUi'
import { CreatePost, NoProject, PageHead, ProjectSelect, usePickedProject } from './suiteUi'
import { PostWindow } from './PostWindow'

/**
 * /app/social/posts — every post as a list: all of them, the drafts, what waits for approval, what is
 * approved, scheduled, published, what did not go out, and the trash (archived posts, which can be brought
 * back). Search, pick several and archive or bring them back in one go.
 */

type Tab = 'all' | 'drafts' | 'review' | 'approved' | 'scheduled' | 'published' | 'failed' | 'trash'
const DRAFTS: Stage[] = ['DRAFT', 'DESIGN', 'CHANGES']
const IN_TAB: Record<Exclude<Tab, 'trash'>, (p: PostCard) => boolean> = {
  all: () => true,
  drafts: (p) => DRAFTS.includes(p.stage),
  review: (p) => p.stage === 'REVIEW' || (p.changedAfterApproval && (p.stage === 'APPROVED' || p.stage === 'SCHEDULED')),
  approved: (p) => p.stage === 'APPROVED',
  scheduled: (p) => p.stage === 'SCHEDULED',
  published: (p) => p.stage === 'PUBLISHED',
  failed: (p) => !!p.sendFailed,
}
const TABS: { value: Tab; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'drafts', label: 'Drafts' }, { value: 'review', label: 'Needs approval' }, { value: 'approved', label: 'Approved' },
  { value: 'scheduled', label: 'Scheduled' }, { value: 'published', label: 'Published' }, { value: 'failed', label: 'Failed' }, { value: 'trash', label: 'Trash' },
]
const stamp = (p: PostCard) => new Date(p.publishedAt ?? p.scheduledAt ?? p.updatedAt).getTime()

export default function SocialPosts() {
  const { addToast } = useToast()
  const picked = usePickedProject({ all: true })
  const { slug, set, params } = picked
  const postId = params.get('post')
  const tab = (TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'all') as Tab
  const [live, setLive] = useState<PostCard[] | null>(null)
  const [trash, setTrash] = useState<PostCard[] | null>(null)
  const [q, setQ] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  /** The list could not be read: said as that, not as "no posts yet". */
  const [broken, setBroken] = useState(false)

  useEffect(() => {
    // Not before the picked project is known: "every project" would be read first and thrown away.
    if (!picked.ready) return
    let on = true
    Promise.all([socialApi.posts({ project: slug || null, all: true }), socialApi.posts({ project: slug || null, archived: true })])
      .then(([a, b]) => { if (on) { setLive(a.posts); setTrash(b.posts); setBroken(false) } })
      .catch((e) => { if (on) { setLive([]); setTrash([]); setBroken(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the posts') }) } })
    return () => { on = false }
  }, [slug, tick, picked.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setIds([]) }, [tab, slug])
  const again = useCallback(() => setTick((n) => n + 1), [])

  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.value, t.value === 'trash' ? trash?.length : live?.filter(IN_TAB[t.value as Exclude<Tab, 'trash'>]).length])) as Record<Tab, number | undefined>, [live, trash])
  const shown = useMemo(() => {
    const base = tab === 'trash' ? trash ?? [] : (live ?? []).filter(IN_TAB[tab])
    const term = q.trim().toLowerCase()
    return [...(term ? base.filter((p) => `${p.title} ${p.preview} ${p.owner?.name ?? ''} ${p.project.name}`.toLowerCase().includes(term)) : base)].sort((a, b) => stamp(b) - stamp(a))
  }, [live, trash, tab, q])
  const allOn = shown.length > 0 && shown.every((p) => ids.includes(p.id))
  // Only what is on screen is acted on: a post ticked before a search hid it is left alone until it shows again.
  const chosen = useMemo(() => ids.filter((id) => shown.some((p) => p.id === id)), [ids, shown])
  const many = !slug && (picked.projects?.length ?? 0) > 1

  async function bulk(action: 'archive' | 'restore', which = chosen) {
    if (!which.length || busy) return
    setBusy(true)
    let done = 0
    const skipped: { id: string; title: string; why: string }[] = []
    try {
      // The server takes a hundred at a time: a longer pick goes in turns, all of it.
      for (let i = 0; i < which.length; i += 100) {
        const r = await socialApi.bulk(which.slice(i, i + 100), action)
        done += r.done.length
        skipped.push(...r.skipped)
      }
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally {
      const word = action === 'archive' ? 'moved to the trash' : 'brought back'
      if (done) addToast({ type: 'success', message: `${done} post${done === 1 ? '' : 's'} ${word}` })
      if (skipped.length) addToast({ type: 'error', message: `${skipped.length} left as ${skipped.length === 1 ? 'it was' : 'they were'}: "${skipped[0].title || 'a post'}": ${skipped[0].why}` })
      setIds([])
      again()
      setBusy(false)
    }
  }
  const copying = useRef(false)
  async function copy(p: PostCard) {
    if (copying.current) return
    copying.current = true
    try { const r = await socialApi.duplicatePost(p.id); addToast({ type: 'success', message: 'A copy is in Draft: this is the copy' }); again(); set({ post: r.post.id }) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { copying.current = false }
  }

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <PageHead title="Posts" hint="Every post in one list, from the first draft to what went out.">
        <ProjectSelect picked={picked} all />
        <CreatePost picked={picked} onCreated={(p) => { again(); set({ post: p.id }) }} />
      </PageHead>
      {NoProject({ picked }) ?? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Tabs label="Which posts" value={tab} onChange={(t) => set({ tab: t === 'all' ? null : t })} options={TABS.map((t) => ({ ...t, count: counts[t.value] }))} />
            <label className="relative ml-auto w-full sm:w-64">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search posts" aria-label="Search posts" className={cn(fieldBare, 'h-9 w-full pl-8 pr-3 text-body-md')} />
            </label>
          </div>

          <Card flush>
            {chosen.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-line bg-primary/5 px-4 py-2 text-body-sm text-ink">
                <b className="font-medium">{chosen.length} picked</b>
                {tab === 'trash'
                  ? <Button size="sm" variant="secondary" leadingIcon={<ArchiveRestore size={13} />} disabled={busy} onClick={() => void bulk('restore')}>Bring back</Button>
                  : <Button size="sm" variant="secondary" leadingIcon={<Trash2 size={13} />} disabled={busy} onClick={() => void bulk('archive')}>Move to the trash</Button>}
                <Button size="sm" variant="ghost" onClick={() => setIds([])}>Clear</Button>
              </div>
            )}
            {broken ? <EmptyState icon={<Send />} title="The posts could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={again}>Try again</Button>} />
              : !live || !trash ? <div className="space-y-2 p-4"><div className="skeleton h-12 w-full" /><div className="skeleton h-12 w-full" /><div className="skeleton h-12 w-full" /></div>
              : !shown.length ? (
                <EmptyState guide={!q.trim() && tab !== 'trash' && tab !== 'failed'} icon={tab === 'trash' ? <Trash2 /> : <Send />} title={q.trim() ? 'No post matches' : tab === 'trash' ? 'The trash is empty' : tab === 'failed' ? 'Nothing failed' : 'No posts here yet'}
                  hint={q.trim() ? 'Try other words, or another tab.' : tab === 'trash' ? 'Archived posts are kept here and can be brought back.' : tab === 'failed' ? 'A post that Metriq could not put on an account shows here, with the reason on the post.' : 'Press "Create post" to write the first one.'} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-body-md">
                    <thead className="border-b border-line text-[11.5px] uppercase tracking-wide text-ink-faint">
                      <tr>
                        <th className="w-10 py-2 pl-4"><input type="checkbox" checked={allOn} onChange={() => setIds(allOn ? [] : shown.map((p) => p.id))} aria-label="Pick every post shown" className="h-4 w-4 accent-primary" /></th>
                        <th className="py-2 pr-3 font-medium">Post</th>
                        {many && <th className="py-2 pr-3 font-medium">Project</th>}
                        <th className="py-2 pr-3 font-medium">Goes to</th>
                        <th className="py-2 pr-3 font-medium">Stage</th>
                        <th className="py-2 pr-3 font-medium">When</th>
                        <th className="py-2 pr-4 font-medium"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {shown.map((p) => {
                        const on = ids.includes(p.id)
                        return (
                          <tr key={p.id} className={cn('group align-middle', on ? 'bg-primary/5' : 'hover:bg-slate-50')}>
                            <td className="py-2 pl-4"><input type="checkbox" checked={on} onChange={() => setIds(on ? ids.filter((x) => x !== p.id) : [...ids, p.id])} aria-label={`Pick ${p.title}`} className="h-4 w-4 accent-primary" /></td>
                            <td className="max-w-[420px] py-2 pr-3">
                              <button type="button" onClick={() => set({ post: p.id })} className="flex w-full items-center gap-2.5 text-left">
                                {p.cover ? <img src={`${assetHref(p.cover)}?inline=1&w=160`} alt="" loading="lazy" decoding="async" className="h-10 w-10 shrink-0 rounded-md border border-line object-cover" />
                                  : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-line bg-slate-50 text-ink-faint">{p.assetCount ? <ImageIcon size={15} /> : <FileText size={15} />}</span>}
                                <span className="min-w-0">
                                  <span className="block truncate font-medium text-ink group-hover:text-primary-ink">{p.title}</span>
                                  <span className="flex items-center gap-1.5 truncate text-[12px] text-ink-muted">{FORMAT_LABEL[p.format]}{p.owner && <> · {p.owner.name}</>}{p.comments > 0 && <span className="inline-flex items-center gap-0.5"><MessageSquare size={11} />{p.comments}</span>}{p.preview && <span className="truncate">· {p.preview}</span>}</span>
                                </span>
                              </button>
                            </td>
                            {many && <td className="py-2 pr-3 text-body-sm text-ink-muted">{p.project.name}</td>}
                            <td className="py-2 pr-3">{p.accounts.length ? <NetworkRow accounts={p.accounts} /> : <span className="text-body-sm text-ink-faint">No account</span>}</td>
                            <td className="py-2 pr-3"><span className="flex flex-wrap items-center gap-1"><StageChip stage={p.stage} />{p.sendFailed && <Chip tone="danger" title="An account Metriq was to post did not go out: open the post for the reason"><AlertTriangle size={11} /> Failed</Chip>}{p.changedAfterApproval && <Chip tone="warning">Changed</Chip>}</span></td>
                            <td className="whitespace-nowrap py-2 pr-3 text-body-sm tabular-nums text-ink-muted">{p.publishedAt ? `Went out ${when(p.publishedAt)}` : p.scheduledAt ? `Goes out ${when(p.scheduledAt)}` : `Changed ${fmtAgo(p.updatedAt)}`}</td>
                            <td className="py-2 pr-4">
                              <span className="flex justify-end gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                                {tab === 'trash'
                                  ? <RowBtn label="Bring back" onClick={() => void bulk('restore', [p.id])}><ArchiveRestore size={14} /></RowBtn>
                                  : <>{p.canEdit && <RowBtn label="Duplicate" onClick={() => void copy(p)}><Copy size={14} /></RowBtn>}{p.canEdit && <RowBtn label="Move to the trash" onClick={() => void bulk('archive', [p.id])}><Trash2 size={14} /></RowBtn>}</>}
                              </span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
          </Card>
          {live && live.length >= 1500 && <p className="text-body-sm text-ink-muted">The newest 1,500 posts are listed. Pick one project to see the rest of it.</p>}
        </>
      )}
      {postId && <PostWindow key={postId} postId={postId} project={picked.project} onClose={() => set({ post: null })} onChanged={again} onOpen={(id) => set({ post: id })} />}
    </div>
  )
}

const RowBtn = ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className="rounded-md p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink">{children}</button>
)

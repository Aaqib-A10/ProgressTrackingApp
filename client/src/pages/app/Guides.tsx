import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, ChevronRight, Search } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useAuth } from '../../lib/auth'
import { useFlags } from '../../lib/flags'
import { cn } from '../../lib/cn'
import type { CurrentUser } from '../../lib/types'
import { GUIDES, START_HERE, guideById, menuOf, offered, sectionOf, wordsOf } from '../../guides'
import type { Guide, GuideSection } from '../../guides/types'

/**
 * Guides: how each part of Metriq works, in plain words. /app/guide lists the guides of the parts a person has in
 * their menu; /app/guide/<id> is one guide. The Help button at the top opens the guide of the screen that is open.
 * The text is in src/guides.
 */

type Menu = ReturnType<typeof menuOf>

/** The words of a guide: a name in double quotes is a name on the screen, drawn in bold without the quotes. */
function Words({ children }: { children: string }) {
  const parts = children.split(/"([^"]+)"/g)
  return <>{parts.map((p, i) => (i % 2 ? <b key={i} className="font-semibold text-ink">{p}</b> : p))}</>
}

function Mark({ guide, size = 40 }: { guide: Guide; size?: number }) {
  const Icon = guide.icon
  return (
    <span style={{ width: size, height: size }} className={cn(`tone-${guide.tone}`, 'g-fill inline-flex shrink-0 items-center justify-center rounded-lg')}>
      <Icon size={Math.round(size * 0.5)} strokeWidth={1.9} />
    </span>
  )
}

const para = 'text-body-md leading-relaxed text-ink-muted'

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="space-y-2.5">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-3">
          <span aria-hidden className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold tabular-nums text-primary-ink">{i + 1}</span>
          <span className={para}><Words>{s}</Words></span>
        </li>
      ))}
    </ol>
  )
}

/** One task of a guide: what it is, the steps, who can do it, and a way to the screen it happens on. */
function SectionBody({ s, menu }: { s: GuideSection; menu: Menu }) {
  const open = s.to ? menu.label.get(s.to) : undefined
  return (
    <div className="space-y-3.5">
      {s.text && <p className={para}><Words>{s.text}</Words></p>}
      {s.steps && s.steps.length > 0 && <Steps steps={s.steps} />}
      {(s.who || open) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-0.5">
          {open && s.to && (
            <Link to={s.to} className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-line bg-card px-3 text-body-sm font-semibold text-primary-ink shadow-xs hover:bg-slate-50">
              Open {open} <ArrowRight size={14} />
            </Link>
          )}
          {s.who && <span className="text-body-sm text-ink-muted">Who can do this: <Words>{s.who}</Words></span>}
        </div>
      )}
    </div>
  )
}

const anchor = (i: number) => `how-${i + 1}`

function GuidePage({ guide, user }: { guide: Guide; user: CurrentUser }) {
  const menu = useMemo(() => menuOf(user), [user])
  const { hash } = useLocation()
  const mine = offered(guide, menu)
  const section = sectionOf(guide, menu)
  const at = GUIDES.indexOf(guide)
  const near = [GUIDES[at - 1], GUIDES[at + 1]].filter((g): g is Guide => !!g && offered(g, menu))
  // A link to one task of the guide (from the search) opens on that task; a guide opened plainly starts at its top.
  useEffect(() => {
    const el = hash ? document.getElementById(hash.slice(1)) : null
    if (el) el.scrollIntoView({ block: 'start' })
    else document.getElementById('guide-top')?.scrollIntoView({ block: 'start' })
  }, [guide.id, hash])
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div id="guide-top" className="mx-auto w-full max-w-[1800px] scroll-mt-4">
      <Link to="/app/guide" className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-ink-muted hover:text-ink"><ArrowLeft size={14} /> All guides</Link>
      <div className="mt-3 flex items-start gap-4">
        <Mark guide={guide} size={48} />
        <div className="min-w-0">
          <h1 className="text-headline-lg text-ink">{guide.title}</h1>
          <p className="mt-0.5 max-w-3xl text-body-md text-ink-muted"><Words>{guide.summary}</Words></p>
          {(section && section !== guide.title) || !mine ? (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-body-sm text-ink-muted">
              {section && section !== guide.title && <span className="rounded-full border border-line bg-card px-2.5 py-0.5">In your menu: <b className="font-semibold text-ink">{section}</b></span>}
              {!mine && <span className="rounded-full border border-yellow-ring bg-yellow-subtle px-2.5 py-0.5 text-yellow-ink">This part is not in your menu</span>}
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_250px]">
        <div className="min-w-0 max-w-4xl space-y-4">
          <Card title="What it is for">
            <p className={para}><Words>{guide.what}</Words></p>
            <p className="mb-1 mt-4 text-body-sm font-semibold text-ink">Who uses it</p>
            <p className={para}><Words>{guide.who}</Words></p>
          </Card>

          {guide.setup && (
            <Card id="setup" className={cn(`tone-${guide.tone}`, 'g-wash g-ring scroll-mt-4')} title="Before the first use" subtitle={guide.setup.title}>
              <SectionBody s={guide.setup} menu={menu} />
            </Card>
          )}

          <h2 className="pt-2 text-body-lg font-semibold text-ink">How to</h2>
          {guide.sections.map((s, i) => (
            <Card key={i} id={anchor(i)} className="scroll-mt-4" title={s.title}>
              <SectionBody s={s} menu={menu} />
            </Card>
          ))}

          {guide.tips && guide.tips.length > 0 && (
            <Card id="tips" className="scroll-mt-4" title="Good to know">
              <ul className="space-y-2.5">
                {guide.tips.map((t, i) => (
                  <li key={i} className="flex gap-3"><span aria-hidden className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary/50" /><span className={para}><Words>{t}</Words></span></li>
                ))}
              </ul>
            </Card>
          )}

          {guide.faq && guide.faq.length > 0 && (
            <Card id="questions" className="scroll-mt-4" title="Questions people ask">
              <dl className="space-y-4">
                {guide.faq.map((f, i) => (
                  <div key={i}>
                    <dt className="text-body-md font-semibold text-ink"><Words>{f.q}</Words></dt>
                    <dd className={cn(para, 'mt-1')}><Words>{f.a}</Words></dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}

          {near.length > 0 && (
            <div className="grid gap-3 pt-2 sm:grid-cols-2">
              {near.map((g) => (
                <Link key={g.id} to={`/app/guide/${g.id}`} className={cn(`tone-${g.tone}`, 'g-wash g-ring g-lift flex items-center gap-3 rounded-card border bg-card p-3.5 shadow-card')}>
                  <Mark guide={g} size={34} />
                  <span className="min-w-0 flex-1"><span className="block text-[11.5px] text-ink-muted">{GUIDES.indexOf(g) < at ? 'The guide before' : 'The next guide'}</span><span className="block text-body-md font-semibold text-ink">{g.title}</span></span>
                  <ChevronRight size={16} className="shrink-0 text-ink-faint" />
                </Link>
              ))}
            </div>
          )}
        </div>

        <nav aria-label="On this page" className="hidden lg:block">
          <div className="sticky top-2 rounded-card border border-line bg-card p-3 shadow-card">
            <p className="px-2 pb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-ink-faint">On this page</p>
            {guide.setup && <button type="button" onClick={() => go('setup')} className={tocBtn}>Before the first use</button>}
            {guide.sections.map((s, i) => <button key={i} type="button" onClick={() => go(anchor(i))} className={tocBtn}>{s.title}</button>)}
            {guide.tips && guide.tips.length > 0 && <button type="button" onClick={() => go('tips')} className={tocBtn}>Good to know</button>}
            {guide.faq && guide.faq.length > 0 && <button type="button" onClick={() => go('questions')} className={tocBtn}>Questions people ask</button>}
          </div>
        </nav>
      </div>
    </div>
  )
}
const tocBtn = 'block w-full rounded-md px-2 py-1.5 text-left text-body-sm text-ink-muted hover:bg-slate-100 hover:text-ink'

function GuideCard({ guide, menu, hits, dim }: { guide: Guide; menu: Menu; hits?: { title: string; id: string }[]; dim?: boolean }) {
  const section = sectionOf(guide, menu)
  const tasks = guide.sections.length
  return (
    <div className={cn(`tone-${guide.tone}`, 'g-wash g-ring g-bar g-lift flex flex-col rounded-card border bg-card p-4 shadow-card', dim && 'opacity-80')}>
      <Link to={`/app/guide/${guide.id}`} className="flex flex-1 items-start gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        <Mark guide={guide} />
        <span className="min-w-0 flex-1">
          {section && section !== guide.title && <span className="block text-[11.5px] font-medium text-ink-muted">In your menu: {section}</span>}
          <span className="block text-[15px] font-semibold leading-6 tracking-[-0.01em] text-ink">{guide.title}</span>
          <span className="mt-0.5 block text-body-sm text-ink-muted">{guide.summary}</span>
        </span>
      </Link>
      {hits && hits.length > 0 ? (
        <div className="mt-3 space-y-1 border-t border-line pt-2.5">
          {hits.map((h) => <Link key={h.id} to={`/app/guide/${guide.id}#${h.id}`} className="flex items-center gap-1.5 text-body-sm font-medium text-primary-ink hover:underline"><ChevronRight size={13} className="shrink-0" />{h.title}</Link>)}
        </div>
      ) : (
        <p className="mt-3 text-[11.5px] tabular-nums text-ink-faint">{tasks} how-to{tasks === 1 ? '' : 's'}{guide.setup ? ' · what to set up first' : ''}{guide.faq?.length ? ` · ${guide.faq.length} question${guide.faq.length === 1 ? '' : 's'}` : ''}</p>
      )}
    </div>
  )
}

/** The tasks of a guide that hold every typed word, for the links under a found guide. */
function tasksWith(g: Guide, words: string[]): { title: string; id: string }[] {
  const has = (s: GuideSection) => { const t = [s.title, s.text ?? '', ...(s.steps ?? [])].join(' ').toLowerCase(); return words.every((w) => t.includes(w)) }
  const out: { title: string; id: string }[] = []
  if (g.setup && has(g.setup)) out.push({ title: g.setup.title, id: 'setup' })
  g.sections.forEach((s, i) => { if (has(s)) out.push({ title: s.title, id: anchor(i) }) })
  return out.slice(0, 3)
}

function GuideList({ user }: { user: CurrentUser }) {
  const menu = useMemo(() => menuOf(user), [user])
  const [term, setTerm] = useState('')
  const words = term.toLowerCase().split(/\s+/).filter(Boolean)
  const texts = useMemo(() => new Map(GUIDES.map((g) => [g.id, wordsOf(g)])), [])
  const found = (g: Guide) => words.every((w) => texts.get(g.id)!.includes(w))
  const mine = GUIDES.filter((g) => offered(g, menu))
  // Whoever runs the company also sees the parts that are not in their menu: some are switched on in Company Settings.
  const runs = user.role === 'SUPER_ADMIN' || !!user.permissions?.includes('company.settings')
  const rest = runs ? GUIDES.filter((g) => !offered(g, menu)) : []
  const start = mine.filter((g) => START_HERE.includes(g.id))
  const parts = mine.filter((g) => !START_HERE.includes(g.id))
  const grid = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-headline-lg text-ink">Guides</h1>
          <p className="mt-0.5 text-body-md text-ink-muted">How each part of Metriq works, in plain words: what it is for, what to set up first, and how to do each thing.</p>
        </div>
        <label className="relative block w-full sm:w-80">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search the guides" aria-label="Search the guides"
            className="h-9 w-full rounded-btn border border-line bg-card pl-9 pr-3 text-body-md text-ink shadow-xs placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15" />
        </label>
      </div>

      {words.length > 0 ? (
        (() => {
          const hits = [...mine, ...rest].filter(found)
          return hits.length === 0
            ? <Card><EmptyState icon={<Search />} title="No guide says that" hint="Try one word, such as attendance, approve or invoice." /></Card>
            : <div className={grid}>{hits.map((g) => <GuideCard key={g.id} guide={g} menu={menu} hits={tasksWith(g, words)} />)}</div>
        })()
      ) : (
        <>
          {start.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-body-lg font-semibold text-ink">Start here</h2>
              <div className={grid}>{start.map((g) => <GuideCard key={g.id} guide={g} menu={menu} />)}</div>
            </section>
          )}
          <section className="space-y-2.5">
            <h2 className="text-body-lg font-semibold text-ink">The parts in your menu</h2>
            <div className={grid}>{parts.map((g) => <GuideCard key={g.id} guide={g} menu={menu} />)}</div>
          </section>
          {rest.length > 0 && (
            <section className="space-y-2.5">
              <div>
                <h2 className="text-body-lg font-semibold text-ink">Parts that are not in your menu</h2>
                <p className="text-body-sm text-ink-muted">Some belong to a kind of department your company does not have. Others are switched on in Company Settings.</p>
              </div>
              <div className={grid}>{rest.map((g) => <GuideCard key={g.id} guide={g} menu={menu} dim />)}</div>
            </section>
          )}
        </>
      )}
    </div>
  )
}

export default function Guides() {
  const { id } = useParams()
  const { user } = useAuth()
  // The menu depends on the company's switches: draw again when they arrive.
  useFlags()
  if (!user) return null
  const guide = guideById(id)
  if (id && !guide) return <Navigate to="/app/guide" replace />
  return guide ? <GuidePage key={guide.id} guide={guide} user={user} /> : <GuideList user={user} />
}

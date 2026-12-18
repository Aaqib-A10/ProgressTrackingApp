import { PictureEditor } from '../../../components/ui/Pictures'
import { avatarUrl, useAvatarIndex } from '../../../lib/avatars'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Plus, Trash2, Pencil, Check, X, Building2, Users, ShieldCheck, Layers, SlidersHorizontal, LayoutGrid, Sparkles, Plug, Lock } from 'lucide-react'
import { ApiSettings } from './ApiSettings'
import { SsoSettings } from '../../../components/account/SsoSettings'
import { useNavigate } from 'react-router-dom'
import { flagOn } from '../../../lib/flags'
import { Card } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Badge } from '../../../components/ui/Badge'
import { Modal } from '../../../components/ui/Modal'
import { Toggle } from '../../../components/ui/Toggle'
import { useToast } from '../../../components/ui/Toast'
import { useAuth } from '../../../lib/auth'
import { cn } from '../../../lib/cn'
import { ROLE_LABEL, type Department, type Role } from '../../../lib/types'
import {
  companyApi, type CompanyInfo, type CompanyUsage, type CompanyDepartment, type DepartmentKind, type RolesData, type CompanyRoleRow, type CompanyPerson,
} from '../../../lib/companyApi'
import { kindFromName } from '../../../lib/sections'
import { MetraAdmin } from '../../../components/metra/MetraAdmin'
import { useFlags } from '../../../lib/flags'

/**
 * Company settings (Phase 1, step 4): the company's name and time zone, its departments, its
 * own roles (what each one sees, and extra powers) and who has which role.
 */

function errMsg(e: unknown, fallback: string): string {
  const m = (e as { message?: string })?.message
  if (!m) return fallback
  try { return (JSON.parse(m) as { error?: string }).error || fallback } catch { return m }
}
const inputCls = 'h-10 w-full rounded-btn border border-line bg-card px-3 text-body-md text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10'
const TABS = [
  { key: 'general', label: 'Company', icon: Building2 },
  { key: 'departments', label: 'Departments', icon: Layers },
  { key: 'roles', label: 'Roles', icon: ShieldCheck },
  { key: 'people', label: 'People', icon: Users },
  { key: 'api', label: 'API', icon: Plug },
  { key: 'metra', label: 'Metra', icon: Sparkles },
] as const
type Tab = (typeof TABS)[number]['key']

export default function CompanySettings() {
  // A link can open one tab directly (the "feedback on Metra" notification opens ?tab=metra).
  const [tab, setTab] = useState<Tab>(() => {
    const asked = new URLSearchParams(window.location.search).get('tab')
    return TABS.some((t) => t.key === asked) ? (asked as Tab) : 'general'
  })
  const { user } = useAuth()
  useFlags()
  // Metra's index and use: Super Admins, while the switch is on for the company.
  // API keys and webhooks: people with the Company settings power.
  const tabs = TABS.filter((t) => (t.key !== 'metra' || (user?.role === 'SUPER_ADMIN' && flagOn('metra'))) && (t.key !== 'api' || !!user?.permissions?.includes('company.settings')))
  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-5">
      <div>
        <h1 className="text-headline-lg text-ink">Company Settings</h1>
        <p className="mt-0.5 text-body-md text-ink-muted">Your company's name and time zone, its departments, and roles of your own on top of the built-in ones.</p>
      </div>
      <div role="tablist" className="pt-tabs flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} type="button" onClick={() => setTab(t.key)}
            className={cn('-mb-px inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-body-md font-medium transition-colors', tab === t.key ? 'border-primary text-primary-ink' : 'border-transparent text-ink-muted hover:text-ink')}>
            <t.icon size={16} />{t.label}
          </button>
        ))}
      </div>
      {tab === 'general' && <GeneralTab />}
      {tab === 'departments' && <DepartmentsTab />}
      {tab === 'roles' && <RolesTab />}
      {tab === 'people' && <PeopleTab />}
      {tab === 'api' && tabs.some((t) => t.key === 'api') && <ApiSettings />}
      {tab === 'metra' && tabs.some((t) => t.key === 'metra') && <MetraAdmin />}
    </div>
  )
}

// ------------------------------------------------------------------ company

function zones(): string[] {
  try { return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone') } catch { return ['Asia/Karachi', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'UTC'] }
}

function GeneralTab() {
  const { addToast } = useToast()
  const { refresh } = useAuth()
  const [data, setData] = useState<{ company: CompanyInfo; canEdit: boolean; timeZoneLocked: boolean; usage: CompanyUsage | null } | null>(null)
  const [name, setName] = useState('')
  const [tz, setTz] = useState('')
  const [saving, setSaving] = useState(false)
  const all = useMemo(zones, [])
  useEffect(() => { companyApi.get().then((r) => { setData(r); setName(r.company.name); setTz(r.company.timeZone) }).catch(() => addToast({ type: 'error', message: 'Could not load the company.' })) }, [addToast])
  if (!data) return <Card><p className="text-body-md text-ink-muted">Loading…</p></Card>
  const c = data.company
  async function save(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      const r = await companyApi.update({ name: name.trim(), ...(data!.timeZoneLocked ? {} : { timeZone: tz }) })
      setData({ ...data!, company: r.company })
      addToast({ type: 'success', message: 'Saved.' })
      void refresh?.()
    } catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not save.') }) } finally { setSaving(false) }
  }
  const changed = name.trim() !== c.name || tz !== c.timeZone
  async function allow(hours: 0 | 24 | 72 | 168) {
    try { const r = await companyApi.supportAccess(hours); setData({ ...data!, company: { ...c, supportAccessUntil: r.supportAccessUntil } }); addToast({ type: 'success', message: hours ? 'Metriq support can sign in to help.' : 'Help sign-in stopped.' }) }
    catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not change it.') }) }
  }
  const u = data.usage
  return (
    <>
    <Card title="Company" subtitle={c.kind === 'PERSONAL' ? 'Your own workspace' : `On Metriq since ${new Date(c.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`}>
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-body-sm font-semibold text-ink">Name</span>
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} disabled={!data.canEdit} />
        </label>
        <label className="block">
          <span className="mb-1 block text-body-sm font-semibold text-ink">Time zone</span>
          <select className={inputCls} value={tz} onChange={(e) => setTz(e.target.value)} disabled={!data.canEdit || data.timeZoneLocked}>
            {!all.includes(tz) && <option value={tz}>{tz}</option>}
            {all.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
          </select>
          <span className="mt-1 block text-body-sm text-ink-muted">
            {data.timeZoneLocked ? 'Set on the server for 99 Technologies.' : 'Which day a check-in, daily log or report belongs to. A person on other hours can have their own in Working hours.'}
          </span>
        </label>
        {data.canEdit && <div className="sm:col-span-2"><Button type="submit" disabled={saving || !changed || name.trim().length < 2}>{saving ? 'Saving…' : 'Save'}</Button></div>}
      </form>
    </Card>
    <CompanyLook company={c} canEdit={data.canEdit} onSaved={(company) => { setData({ ...data, company }); void refresh?.() }} />
    {data.canEdit && <CompanySecurity company={c} onSaved={(company) => { setData({ ...data, company: { ...c, ...company } }); void refresh?.() }} />}
    {data.canEdit && <SsoSettings />}
    {data.canEdit && <CompanyData company={c} />}
    {u && (
      <Card title="Your plan" subtitle={c.home ? 'Internal: no limits.' : 'Change it in Billing.'}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Use label="People" used={String(u.people.used)} limit={u.people.limit === null ? null : String(u.people.limit)} pct={u.people.limit ? u.people.used / u.people.limit : 0} />
          <Use label="Files" used={gb(u.storage.usedBytes)} limit={u.storage.limitBytes === null ? null : gb(u.storage.limitBytes)} pct={u.storage.limitBytes ? u.storage.usedBytes / u.storage.limitBytes : 0} />
          <Use label="AI meeting notes this month" used={`${u.aiHours.used} h`} limit={u.aiHours.limit === null ? null : `${u.aiHours.limit} h`} pct={u.aiHours.limit ? u.aiHours.used / u.aiHours.limit : 0} />
        </div>
      </Card>
    )}
    {data.canEdit && !c.home && (
      <Card title="Help from Metriq support" subtitle="When you ask us for help, you can let us see Metriq as one of your people for a while. You see it in your activity log, and they see a banner the whole time. Finance stays closed to us.">
        <div className="pt-filters flex flex-wrap items-center gap-2">
          {c.supportAccessUntil ? (
            <>
              <Badge tone="warning">Allowed until {new Date(c.supportAccessUntil).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Badge>
              <Button size="sm" variant="secondary" onClick={() => allow(0)}>Stop now</Button>
            </>
          ) : ([[24, 'Allow for a day'], [72, 'For 3 days'], [168, 'For a week']] as const).map(([h, l]) => <Button key={h} size="sm" variant={h === 24 ? 'primary' : 'secondary'} onClick={() => allow(h)}>{l}</Button>)}
        </div>
      </Card>
    )}
    </>
  )
}

const gb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(0)} MB` : `${Math.round(n / 1024)} KB`)
function Use({ label, used, limit, pct }: { label: string; used: string; limit: string | null; pct: number }) {
  return (
    <div>
      <p className="text-body-sm text-ink-muted">{label}</p>
      <p className="mt-0.5 text-body-lg font-semibold tabular-nums text-ink">{used}<span className="text-body-sm font-normal text-ink-muted">{limit === null ? '' : ` of ${limit}`}</span></p>
      {limit !== null && <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={cn('h-full rounded-full', pct >= 1 ? 'bg-danger' : pct >= 0.8 ? 'bg-warning' : 'bg-primary')} style={{ width: `${Math.min(100, pct * 100)}%` }} /></div>}
    </div>
  )
}

/** The accent colour showing now, as #rrggbb (what a colour input needs as its starting value). */
function accentHex(): string {
  const ch = getComputedStyle(document.documentElement).getPropertyValue('--c-accent').trim().split(/\s+/).map(Number)
  const rgb = ch.length === 3 && ch.every((n) => Number.isFinite(n)) ? ch : [0, 0, 0]
  return `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

/**
 * Your data: take everything the company has in Metriq as one file, any time; and (the Super Admin of a company that
 * is not 99 Technologies) remove the company for good.
 */
function CompanyData({ company }: { company: CompanyInfo }) {
  const { user } = useAuth()
  const { addToast } = useToast()
  const [removing, setRemoving] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  async function remove() {
    setBusy(true)
    try {
      await companyApi.remove({ confirm, password })
      // The company and this session are gone: a full load to the public site.
      window.location.assign('/')
    } catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not remove the company.') }); setBusy(false) }
  }
  return (
    <Card title="Your data" subtitle="Everything your company puts into Metriq is yours.">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-body-md font-semibold text-ink">Download everything</p>
            <p className="mt-0.5 text-body-sm text-ink-muted">One file (JSON) with every record: people, reports, attendance, tasks, chats, leads and the rest. Passwords and sign-in secrets are left out. Uploaded files are not in it.</p>
          </div>
          <a href="/api/company/export" download className="inline-flex h-10 items-center rounded-btn border border-line bg-card px-4 text-body-md font-semibold text-ink hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">Download my data</a>
        </div>
        {!company.home && user?.role === 'SUPER_ADMIN' && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div className="min-w-0">
              <p className="text-body-md font-semibold text-danger-ink">Remove {company.name} from Metriq</p>
              <p className="mt-0.5 text-body-sm text-ink-muted">Removes the company, every person's account and every record and file, for good. It cannot be brought back. Download your data first.</p>
            </div>
            <Button variant="danger" onClick={() => { setConfirm(''); setPassword(''); setRemoving(true) }}>Remove company</Button>
          </div>
        )}
      </div>
      {removing && (
        <Modal open onClose={() => setRemoving(false)} title={`Remove ${company.name}`} size="sm"
          footer={<><Button variant="secondary" onClick={() => setRemoving(false)}>Cancel</Button><Button variant="danger" disabled={busy || confirm.trim() !== company.name} onClick={() => void remove()}>{busy ? 'Removing…' : 'Remove for good'}</Button></>}>
          <p className="mb-3 text-body-sm text-ink">This removes <b>{company.name}</b>, everyone's accounts and everything in it, straight away and for good. Nobody will be able to sign in.</p>
          <label className="mb-3 block text-body-sm font-semibold text-ink">Type the company's name to confirm
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={company.name} className={inputCls + ' mt-1 font-normal'} autoFocus />
          </label>
          <label className="block text-body-sm font-semibold text-ink">Your password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className={inputCls + ' mt-1 font-normal'} />
          </label>
        </Modal>
      )}
    </Card>
  )
}

/** The company's logo: shown at the top of everyone's sidebar in place of Metriq's own. A square picture works best. */
function CompanyLogo({ company, canEdit }: { company: CompanyInfo; canEdit: boolean }) {
  const url = avatarUrl(useAvatarIndex(), 'company', company.id)
  const preview = url
    ? <img src={url} alt={`${company.name} logo`} className="h-16 w-16 rounded-btn border border-line object-cover" />
    : <div className="flex h-16 w-16 items-center justify-center rounded-btn border border-dashed border-line bg-bg text-headline-md font-semibold text-ink-muted" aria-hidden>{company.name.slice(0, 1).toUpperCase()}</div>
  return (
    <div>
      <span className="mb-2 block text-body-sm font-semibold text-ink">Logo</span>
      <div className="flex flex-wrap items-center gap-4">
        <PictureEditor kind="company" id={company.id} label="Company logo" preview={preview} canEdit={canEdit} />
        <p className="max-w-md text-body-sm text-ink-muted">{url ? 'Shown at the top of the sidebar for everyone in your company.' : 'Add your logo and it replaces the Metriq mark at the top of the sidebar for everyone in your company. A square picture works best.'}</p>
      </div>
    </div>
  )
}

/** Security: require two-step sign-in for everyone. The person turning it on must have their own on first (the server checks). */
function CompanySecurity({ company, onSaved }: { company: CompanyInfo; onSaved: (c: CompanyInfo) => void }) {
  const { addToast } = useToast()
  const [saving, setSaving] = useState(false)
  const on = !!company.requireTwoStep
  async function set(next: boolean) {
    if (next && !window.confirm('Require two-step sign-in for everyone?\n\nFrom their next page, each person must set it up with an authenticator app before they can use Metriq. Tell your team first.')) return
    setSaving(true)
    try {
      const r = await companyApi.update({ requireTwoStep: next })
      onSaved(r.company)
      addToast({ type: 'success', message: next ? 'Two-step sign-in is now required for everyone.' : 'Two-step sign-in is optional again.' })
    } catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not save.') }) } finally { setSaving(false) }
  }
  return (
    <Card title="Security" subtitle="Two-step sign-in: after the password, a 6-digit code from an app on the person's phone.">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-body-md font-semibold text-ink"><ShieldCheck size={17} className={on ? 'text-success-ink' : 'text-ink-muted'} /> Require two-step sign-in for everyone</p>
          <p className="mt-0.5 text-body-sm text-ink-muted">{on ? 'On: nobody uses Metriq without it. If someone loses their phone, turn theirs off under Admin → Users and they set it up again.' : 'Off: each person chooses in their own Settings. Turn your own on first, then you can require it.'}</p>
        </div>
        <Button variant={on ? 'secondary' : 'primary'} disabled={saving} onClick={() => void set(!on)}>{on ? 'Make it optional' : 'Require it'}</Button>
      </div>
    </Card>
  )
}

/**
 * The company's look: the colour theme everyone sees unless they pick their own (Settings), and a brand colour for
 * buttons, links and selection in place of the theme's own. Applied to this page straight away so it can be judged.
 */
function CompanyLook({ company, canEdit, onSaved }: { company: CompanyInfo; canEdit: boolean; onSaved: (c: CompanyInfo) => void }) {
  const { addToast } = useToast()
  const [saving, setSaving] = useState(false)
  const [brand, setBrand] = useState(company.brandColor ?? '')
  useEffect(() => { setBrand(company.brandColor ?? '') }, [company.brandColor])
  const valid = brand === '' || /^#[0-9a-fA-F]{6}$/.test(brand)
  async function save(input: { theme?: string | null; brandColor?: string | null }, message: string) {
    setSaving(true)
    try {
      const r = await companyApi.update(input)
      onSaved(r.company)
      addToast({ type: 'success', message })
    } catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not save.') }) } finally { setSaving(false) }
  }
  const brandChanged = (brand || null) !== (company.brandColor ?? null)
  return (
    <Card title="Look" subtitle={canEdit ? 'Your logo, and your brand colour for buttons and links.' : "Set by your company's admins."}>
      <div className="space-y-6">
        <CompanyLogo company={company} canEdit={canEdit} />
        <div className="border-t border-line pt-5">
          <span className="mb-1 block text-body-sm font-semibold text-ink">Brand colour</span>
          <p className="mb-3 text-body-sm text-ink-muted">Buttons, links, the selected menu item and focus rings. Metriq adjusts it a little where needed so text on it always reads.</p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative inline-flex h-10 w-12 cursor-pointer items-center justify-center overflow-hidden rounded-btn border border-line bg-card" title="Pick a colour">
              <span className="h-6 w-8 rounded-[4px] border border-line" style={{ background: valid && brand ? brand : 'rgb(var(--c-accent))' }} />
              <input type="color" aria-label="Brand colour" className="absolute inset-0 cursor-pointer opacity-0" value={valid && brand ? brand : accentHex()} disabled={!canEdit || saving} onChange={(e) => setBrand(e.target.value)} />
            </label>
            <input
              className={cn(inputCls.replace('w-full', 'w-32'), 'font-mono uppercase', !valid && 'border-danger focus:border-danger focus:ring-danger/10')}
              value={brand}
              placeholder="#RRGGBB"
              maxLength={7}
              aria-invalid={!valid}
              disabled={!canEdit || saving}
              onChange={(e) => { const v = e.target.value.trim(); setBrand(v && !v.startsWith('#') ? `#${v}` : v) }}
            />
            {canEdit && <Button type="button" disabled={saving || !valid || !brandChanged} onClick={() => void save({ brandColor: brand || null }, brand ? 'Brand colour saved.' : 'Brand colour removed.')}>Save colour</Button>}
            {canEdit && company.brandColor && <Button type="button" variant="ghost" disabled={saving} onClick={() => { setBrand(''); void save({ brandColor: null }, "Back to the theme's own colour.") }}>Use the theme's colour</Button>}
          </div>
          {!valid && <p className="mt-1.5 text-body-sm text-danger-ink">Six hex digits after #, like the colour code from your logo.</p>}
        </div>
      </div>
    </Card>
  )
}

// ------------------------------------------------------------------ departments

function DepartmentsTab() {
  const { addToast } = useToast()
  const { refresh } = useAuth()
  const [list, setList] = useState<CompanyDepartment[] | null>(null)
  const [kinds, setKinds] = useState<DepartmentKind[]>([])
  const [name, setName] = useState('')
  const [type, setType] = useState<Department>('GENERAL')
  const [typePicked, setTypePicked] = useState(false)
  const [startOff, setStartOff] = useState<string[]>([])
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Attendance lock: who alone changes a department's attendance, breaks and leave (Super Admin only).
  const { user } = useAuth()
  const isSuper = user?.role === 'SUPER_ADMIN'
  const [lockOpen, setLockOpen] = useState<string | null>(null)
  const [leads, setLeads] = useState<CompanyPerson[] | null>(null)
  useEffect(() => {
    if (!lockOpen || leads) return
    companyApi.people().then((r) => setLeads(r.people.filter((p) => p.role === 'TEAM_LEAD' || p.role === 'SUPER_ADMIN'))).catch(() => setLeads([]))
  }, [lockOpen, leads])
  const navigate = useNavigate()
  const studio = flagOn('department-studio')
  useEffect(() => { companyApi.departments().then((r) => { setList(r.departments); setKinds(r.kinds) }).catch(() => addToast({ type: 'error', message: 'Could not load departments.' })) }, [addToast])

  async function run(p: Promise<{ departments: CompanyDepartment[] }>, ok: string) {
    setBusy(true)
    try { setList((await p).departments); addToast({ type: 'success', message: ok }); void refresh?.(); return true }
    catch (err) { addToast({ type: 'error', message: errMsg(err, 'Something went wrong.') }); return false }
    finally { setBusy(false) }
  }
  const taken = new Set((list ?? []).filter((d) => d.type !== 'GENERAL').map((d) => d.type))
  const kindOf = (t: Department) => kinds.find((k) => k.type === t)
  // While someone types the name, guess the kind ("Lead generation" → Lead Generation) until they pick one.
  const onName = (v: string) => {
    setName(v)
    if (!typePicked) { const g = kindFromName(v); setType(taken.has(g) ? 'GENERAL' : g); setStartOff([]) }
  }
  const pickType = (t: Department) => { setType(t); setTypePicked(true); setStartOff([]) }
  const kind = kindOf(type)
  const choosable = kinds.filter((k) => k.type !== 'TALKLOOP')

  return (
    <div className="space-y-5">
      <Card title="Departments" subtitle={studio ? "People belong to a department. Open its studio to choose the menu and dashboard its members and team leads get, and to add blocks of your own." : "People belong to a department. Each kind comes with its own screens; turn the ones a team does not use off."} flush>
        {!list ? <p className="px-5 py-4 text-body-md text-ink-muted">Loading…</p> : list.length === 0 ? <p className="px-5 py-4 text-body-md text-ink-muted">No departments yet. Add your first one below.</p> : (
          <ul className="divide-y divide-line">
            {list.map((d) => {
              const k = kindOf(d.type)
              const sections = k?.sections ?? []
              const on = sections.filter((x) => !d.sectionsOff.includes(x.key)).length
              return (
                <li key={d.id} className="px-5 py-3.5">
                  <div className="flex flex-wrap items-center gap-3">
                    {editing?.id === d.id ? (
                      <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run(companyApi.renameDepartment(d.id, editing.name.trim()), 'Renamed.')) setEditing(null) }}>
                        <input autoFocus className={inputCls + ' !h-9'} value={editing.name} onChange={(e) => setEditing({ id: d.id, name: e.target.value })} maxLength={60} />
                        <Button size="sm" type="submit" disabled={busy || editing.name.trim().length < 2} aria-label="Save name"><Check size={15} /></Button>
                        <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(null)} aria-label="Cancel"><X size={15} /></Button>
                      </form>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-body-md font-semibold text-ink">{d.name}</p>
                        <p className="text-body-sm text-ink-muted">{d.kind} · {d.people === 1 ? '1 person' : `${d.people} people`}{sections.length ? ` · ${on} of ${sections.length} sections on` : ''}</p>
                      </div>
                    )}
                    {editing?.id !== d.id && (
                      <div className="flex items-center gap-1">
                        {studio && <Button size="sm" variant="secondary" leadingIcon={<LayoutGrid size={15} />} onClick={() => navigate(`/app/admin/company/departments/${d.id}`)}>{d.layout ? 'Studio · own menus' : 'Open studio'}</Button>}
                        {sections.length > 0 && <Button size="sm" variant={open === d.id ? 'secondary' : 'ghost'} leadingIcon={<SlidersHorizontal size={15} />} onClick={() => setOpen(open === d.id ? null : d.id)}>Sections</Button>}
                        {isSuper && <Button size="sm" variant={lockOpen === d.id ? 'secondary' : 'ghost'} leadingIcon={<Lock size={15} />} onClick={() => setLockOpen(lockOpen === d.id ? null : d.id)}>{d.attendanceEditors.length ? 'Attendance · locked' : 'Attendance'}</Button>}
                        <Button size="sm" variant="ghost" onClick={() => setEditing({ id: d.id, name: d.name })} aria-label={`Rename ${d.name}`}><Pencil size={15} /></Button>
                        <Button size="sm" variant="ghost" disabled={busy || d.people > 0} title={d.people > 0 ? 'Move its people to another department first' : 'Remove'} onClick={() => run(companyApi.removeDepartment(d.id), `${d.name} removed.`)} aria-label={`Remove ${d.name}`}><Trash2 size={15} /></Button>
                      </div>
                    )}
                  </div>
                  {lockOpen === d.id && isSuper && (
                    <div className="mt-3 rounded-card border border-line bg-slate-50/60 p-4">
                      <p className="text-body-md font-medium text-ink">Who can change attendance in {d.name}</p>
                      <p className="mt-0.5 text-body-sm text-ink-muted">
                        {d.attendanceEditors.length
                          ? `Only the people below can change the check-in and check-out times, breaks, leave and off days, work from home and shifts of the people in ${d.name}, or approve their requests for these. Everyone else, Super Admins too, can only look.`
                          : `Nobody is named, so the team leads of ${d.name} and the Super Admins can change its attendance, breaks and leave. Name someone to keep these changes to them alone.`}
                      </p>
                      {d.attendanceEditors.length > 0 && (
                        <ul className="mt-3 flex flex-wrap gap-2">
                          {d.attendanceEditors.map((p) => (
                            <li key={p.id} className="inline-flex items-center gap-1.5 rounded-pill border border-line bg-card py-1 pl-3 pr-1 text-body-sm text-ink">
                              {p.name}
                              <button type="button" disabled={busy} aria-label={`Take ${p.name} off`} className="grid h-6 w-6 place-items-center rounded-pill text-ink-muted hover:bg-slate-100 hover:text-ink"
                                onClick={() => run(companyApi.setAttendanceEditors(d.id, d.attendanceEditors.filter((x) => x.id !== p.id).map((x) => x.id)), d.attendanceEditors.length === 1 ? `Attendance in ${d.name} is no longer locked.` : `${p.name} can no longer change attendance in ${d.name}.`)}>
                                <X size={14} />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <select className={inputCls + ' !h-9 max-w-xs'} value="" disabled={busy || !leads}
                          aria-label={`Add someone who can change attendance in ${d.name}`}
                          onChange={(e) => { const id = e.target.value; if (id) void run(companyApi.setAttendanceEditors(d.id, [...d.attendanceEditors.map((x) => x.id), id]), `${leads?.find((p) => p.id === id)?.name ?? 'They'} can change attendance in ${d.name}.`) }}>
                          <option value="">{leads ? 'Add a team lead or Super Admin…' : 'Loading…'}</option>
                          {(leads ?? []).filter((p) => !d.attendanceEditors.some((x) => x.id === p.id)).map((p) => (
                            <option key={p.id} value={p.id}>{p.name} · {p.roleLabel}{p.department ? ` · ${p.department}` : ''}</option>
                          ))}
                        </select>
                        {d.attendanceEditors.length > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(companyApi.setAttendanceEditors(d.id, []), `Attendance in ${d.name} is no longer locked.`)}>Lift the lock</Button>}
                      </div>
                    </div>
                  )}
                  {open === d.id && k && (
                    <div className="mt-3 rounded-card border border-line bg-slate-50/60 p-4">
                      <p className="mb-3 text-body-sm text-ink-muted">What {d.name} uses. A section that is off is hidden and takes no new entries; what is already there is kept and comes back when you turn it on.</p>
                      <ul className="grid gap-2 md:grid-cols-2">
                        {sections.map((x) => {
                          const isOn = !d.sectionsOff.includes(x.key)
                          return (
                            <li key={x.key} className="flex items-start gap-3 rounded-btn border border-line bg-card px-3 py-2.5">
                              <div className="min-w-0 flex-1"><p className="text-body-md font-medium text-ink">{x.label}</p><p className="text-body-sm text-ink-muted">{x.description}</p></div>
                              <Toggle checked={isOn} disabled={busy} label={`${x.label} for ${d.name}`}
                                onChange={(v) => run(companyApi.setSections(d.id, v ? d.sectionsOff.filter((y) => y !== x.key) : [...d.sectionsOff, x.key]), `${x.label} ${v ? 'on' : 'off'} for ${d.name}.`)} />
                            </li>
                          )
                        })}
                      </ul>
                      <p className="mt-3 text-[12.5px] text-ink-faint">Always there: team view and analytics, and the shared tools (attendance, projects, chat, to-dos). Which daily form this team fills in is set in Daily Report, Report Forms.</p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      <Card title="Add a department" subtitle="Name it, then pick what kind of work it does. The kind gives it its screens.">
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await run(companyApi.addDepartment({ name: name.trim(), type, sectionsOff: startOff }), `${name.trim()} added.`)) { setName(''); setType('GENERAL'); setTypePicked(false); setStartOff([]) } }}>
          <label className="block max-w-md"><span className="mb-1 block text-body-sm font-semibold text-ink">Name</span><input className={inputCls} value={name} onChange={(e) => onName(e.target.value)} placeholder="e.g. Lead generation" maxLength={60} /></label>
          <div>
            <span className="mb-1.5 block text-body-sm font-semibold text-ink">Kind of work</span>
            <div role="radiogroup" aria-label="Kind of work" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {choosable.map((k) => {
                const used = taken.has(k.type)
                return (
                  <button key={k.type} type="button" role="radio" aria-checked={type === k.type} disabled={used} onClick={() => pickType(k.type)}
                    className={cn('relative rounded-card border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50', type === k.type ? 'border-primary bg-primary/5 ring-2 ring-primary/15' : 'border-line bg-card hover:border-primary/40')}>
                    {type === k.type && <Check size={14} className="absolute right-2.5 top-2.5 text-primary-ink" />}
                    <span className="block pr-5 text-body-md font-semibold text-ink">{k.label}</span>
                    <span className="mt-0.5 block text-body-sm text-ink-muted">{used ? 'You have one already. Make a General department, or rename the one you have.' : k.description}</span>
                  </button>
                )
              })}
            </div>
          </div>
          {kind && kind.sections.length > 0 && (
            <div>
              <span className="mb-1.5 block text-body-sm font-semibold text-ink">Sections to start with</span>
              <div className="flex flex-wrap gap-2">
                {kind.sections.map((x) => {
                  const isOn = !startOff.includes(x.key)
                  return (
                    <button key={x.key} type="button" aria-pressed={isOn} title={x.description} onClick={() => setStartOff(isOn ? [...startOff, x.key] : startOff.filter((y) => y !== x.key))}
                      className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-body-sm', isOn ? 'border-primary bg-primary/10 text-primary-ink' : 'border-line text-ink-muted hover:text-ink')}>
                      {isOn && <Check size={13} />}{x.label}
                    </button>
                  )
                })}
              </div>
              <p className="mt-1.5 text-body-sm text-ink-muted">You can change these any time with Sections.</p>
            </div>
          )}
          <Button type="submit" leadingIcon={<Plus size={16} />} disabled={busy || name.trim().length < 2}>Add department</Button>
        </form>
      </Card>

      <Card title="How departments work">
        <ul className="grid gap-x-8 gap-y-2 text-body-sm text-ink-muted md:grid-cols-2">
          <li>• The kind is chosen when a department is made and does not change. A team that works differently gets a new department; move its people across in People.</li>
          <li>• Make as many General departments as you need; each other kind once, since its screens are shared by that one team.</li>
          <li>• Turning a section off hides it and stops new entries. Nothing is deleted, and turning it back on brings everything back.</li>
          <li>• A department can be removed only when nobody is in it and it holds no records.</li>
          <li>• Team views, analytics and the shared tools are always there.</li>
          <li>• Only people with the Company settings power change departments and sections.</li>
        </ul>
      </Card>
    </div>
  )
}

// ------------------------------------------------------------------ roles

function RolesTab() {
  const { addToast } = useToast()
  const { user } = useAuth()
  const [data, setData] = useState<RolesData | null>(null)
  const [editing, setEditing] = useState<CompanyRoleRow | 'new' | null>(null)
  useEffect(() => { companyApi.roles().then(setData).catch(() => addToast({ type: 'error', message: 'Could not load roles.' })) }, [addToast])
  if (!data) return <Card><p className="text-body-md text-ink-muted">Loading…</p></Card>
  const powerLabel = (k: string) => data.powers.find((p) => p.key === k)?.label ?? k
  return (
    <div className="space-y-5">
      <Card title="Your roles" subtitle="Start from a built-in role, switch off the parts of Metriq it should not see, and add extra powers." action={<Button size="sm" leadingIcon={<Plus size={15} />} onClick={() => setEditing('new')}>New role</Button>} flush>
        {data.roles.length === 0 ? <p className="px-5 py-4 text-body-md text-ink-muted">None yet. Everyone has one of the built-in roles below.</p> : (
          <ul className="divide-y divide-line">
            {data.roles.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-body-md font-semibold text-ink">{r.name}</p>
                    <Badge tone="neutral">from {r.baseLabel}</Badge>
                    {r.powers.map((p) => <Badge key={p} tone="accent">{powerLabel(p)}</Badge>)}
                  </div>
                  <p className="mt-0.5 text-body-sm text-ink-muted">
                    {r.areasOff.length ? `Does not see: ${r.areasOff.map((a) => data.areas.find((x) => x.key === a)?.label ?? a).join(', ')}` : 'Sees everything its built-in role sees'} · {r.people === 1 ? '1 person' : `${r.people} people`}
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setEditing(r)}>Edit</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Built-in roles" subtitle="Always there, and they do not change." flush>
        <ul className="divide-y divide-line">
          {data.builtIn.map((b) => (
            <li key={b.role} className="flex flex-wrap items-center gap-2 px-5 py-3">
              <span className="min-w-[160px] text-body-md font-medium text-ink">{b.label}</span>
              {b.powers.map((p) => <Badge key={p} tone="neutral">{powerLabel(p)}</Badge>)}
            </li>
          ))}
        </ul>
      </Card>
      {editing && <RoleModal data={data} role={editing === 'new' ? null : editing} myPowers={user?.permissions ?? []} isSuperAdmin={user?.role === 'SUPER_ADMIN'} onClose={() => setEditing(null)} onSaved={(roles) => { setData({ ...data, roles }); setEditing(null) }} />}
    </div>
  )
}

function RoleModal({ data, role, myPowers, isSuperAdmin, onClose, onSaved }: { data: RolesData; role: CompanyRoleRow | null; myPowers: string[]; isSuperAdmin: boolean; onClose: () => void; onSaved: (roles: CompanyRoleRow[]) => void }) {
  const { addToast } = useToast()
  const [name, setName] = useState(role?.name ?? '')
  const [baseRole, setBaseRole] = useState<Role>(role?.baseRole ?? 'MEMBER')
  const [off, setOff] = useState<string[]>(role?.areasOff ?? [])
  const [powers, setPowers] = useState<string[]>(role?.powers ?? [])
  const [busy, setBusy] = useState(false)
  const flip = (list: string[], k: string, on: boolean) => (on ? [...new Set([...list, k])] : list.filter((x) => x !== k))
  async function save() {
    setBusy(true)
    try {
      const r = role ? await companyApi.updateRole(role.id, { name: name.trim(), areasOff: off, powers }) : await companyApi.addRole({ name: name.trim(), baseRole, areasOff: off, powers })
      addToast({ type: 'success', message: role ? 'Role saved.' : 'Role made.' })
      onSaved(r.roles)
    } catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not save the role.') }) } finally { setBusy(false) }
  }
  async function remove() {
    if (!role) return
    setBusy(true)
    try { onSaved((await companyApi.removeRole(role.id)).roles); addToast({ type: 'success', message: `${role.name} removed. Its people keep their built-in role.` }) }
    catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not remove the role.') }) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={role ? `Edit ${role.name}` : 'New role'}
      footer={<>
        {role && <Button variant="ghost" className="mr-auto text-danger-ink" onClick={remove} disabled={busy}>Remove role</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={busy || name.trim().length < 2}>{busy ? 'Saving…' : 'Save'}</Button>
      </>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="mb-1 block text-body-sm font-semibold text-ink">Name</span><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Caller" maxLength={40} /></label>
          <label className="block"><span className="mb-1 block text-body-sm font-semibold text-ink">Starts from</span>
            <select className={inputCls} value={baseRole} onChange={(e) => setBaseRole(e.target.value as Role)} disabled={!!role}>
              {data.builtIn.filter((b) => b.role !== 'SUPER_ADMIN' || isSuperAdmin).map((b) => <option key={b.role} value={b.role}>{b.label}</option>)}
            </select>
          </label>
        </div>
        <div>
          <p className="mb-1.5 text-body-sm font-semibold text-ink">What it sees</p>
          <div className="grid gap-x-6 gap-y-1 rounded-btn border border-line p-3 sm:grid-cols-2">
            {data.areas.map((a) => (
              <div key={a.key} className="flex items-center justify-between gap-3 py-1">
                <span className="text-body-md text-ink">{a.label}</span>
                <Toggle checked={!off.includes(a.key)} onChange={(v) => setOff(flip(off, a.key, !v))} label={`${a.label} for ${name || 'this role'}`} />
              </div>
            ))}
          </div>
          <p className="mt-1 text-body-sm text-ink-muted">A part that is on is still only shown when the built-in role and department would show it.</p>
        </div>
        <div>
          <p className="mb-1.5 text-body-sm font-semibold text-ink">Extra powers</p>
          <div className="space-y-2">
            {data.powers.map((p) => {
              const mine = myPowers.includes(p.key) || powers.includes(p.key)
              return (
                <label key={p.key} className={cn('flex items-start gap-3 rounded-btn border border-line p-3', !mine && 'opacity-60')}>
                  <input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={powers.includes(p.key)} disabled={!mine} onChange={(e) => setPowers(flip(powers, p.key, e.target.checked))} />
                  <span><span className="block text-body-md font-medium text-ink">{p.label}</span><span className="block text-body-sm text-ink-muted">{p.description}{!mine ? ' (you do not have this power)' : ''}</span></span>
                </label>
              )
            })}
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ people

function PeopleTab() {
  const { addToast } = useToast()
  const { user } = useAuth()
  const [people, setPeople] = useState<CompanyPerson[] | null>(null)
  const [roles, setRoles] = useState<RolesData | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    Promise.all([companyApi.people(), companyApi.roles()]).then(([p, r]) => { setPeople(p.people); setRoles(r) }).catch(() => addToast({ type: 'error', message: 'Could not load people.' }))
  }, [addToast])
  if (!people || !roles) return <Card><p className="text-body-md text-ink-muted">Loading…</p></Card>
  async function set(p: CompanyPerson, input: { customRoleId?: string | null; permissions?: string[] }) {
    const before = people
    setPeople(people!.map((x) => (x.id === p.id ? { ...x, ...input } : x)))
    try { await companyApi.updatePerson(p.id, input); addToast({ type: 'success', message: `${p.name} updated.` }) }
    catch (err) { setPeople(before); addToast({ type: 'error', message: errMsg(err, 'Could not update.') }) }
  }
  const shown = people.filter((p) => !q.trim() || `${p.name} ${p.email} ${p.department ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <Card title="People" subtitle="Give someone one of your roles (made from their built-in role) or an extra power. Their built-in role and departments are set in Users." flush>
      <div className="border-b border-line px-5 py-3"><input className={inputCls + ' !h-9 max-w-xs'} placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <ul className="divide-y divide-line">
        {shown.map((p) => {
          const fits = roles.roles.filter((r) => r.baseRole === p.role)
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-[180px] flex-1">
                <p className="truncate text-body-md font-medium text-ink">{p.name}</p>
                <p className="truncate text-body-sm text-ink-muted">{ROLE_LABEL[p.role]}{p.department ? ` · ${p.department}` : ''}</p>
              </div>
              <select className={inputCls + ' !h-9 !w-auto min-w-[150px]'} value={p.customRoleId ?? ''} onChange={(e) => set(p, { customRoleId: e.target.value || null })} aria-label={`Role for ${p.name}`}>
                <option value="">{ROLE_LABEL[p.role]} (built-in)</option>
                {fits.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <div className="flex flex-wrap gap-1.5">
                {roles.powers.map((w) => {
                  const on = p.permissions.includes(w.key)
                  const can = (user?.permissions ?? []).includes(w.key)
                  return (
                    <button key={w.key} type="button" disabled={!can} onClick={() => set(p, { permissions: on ? p.permissions.filter((x) => x !== w.key) : [...p.permissions, w.key] })}
                      title={can ? w.description : 'You do not have this power'}
                      className={cn('rounded-full border px-2.5 py-1 text-body-sm transition-colors disabled:opacity-50', on ? 'border-primary bg-primary/10 text-primary-ink' : 'border-line text-ink-muted hover:text-ink')}>
                      {w.label}
                    </button>
                  )
                })}
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

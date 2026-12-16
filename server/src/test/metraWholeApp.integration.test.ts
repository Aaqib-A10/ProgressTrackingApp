import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { app, prisma, seedWorld, type SeededWorld } from './helpers'
import { setAuditBaseUrl } from '../lib/health/audit'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { runAsCompany } from '../lib/tenancy'
import { companyTz, companyToday } from '../lib/time'
import { askerOf, forgetAsker } from '../lib/metra/access'
import { readData, readable } from '../lib/metra/catalog'
import { seedMore, MORE_FLAGS, MORE_TRUTH as M } from '../scripts/metraSeedMore'

// The parts of the app the full audit added to Metra (docs/metra/ROADMAP.md §8), read the way Metra reads them: as the
// person, through the app's own API. The rule is the same as everywhere: Metra can never show a person what the app
// would not. A rep reads their own leads, a manager the business, a person outside it nothing.

type Who = { id: string }
let w: SeededWorld
let server: Server

const inCompany = <T>(f: () => Promise<T>) => runAsCompany(HOME_COMPANY_ID, f)
const read = (u: Who, what: string, more: Record<string, unknown> = {}) => inCompany(async () => {
  forgetAsker(u.id)
  const me = await prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { id: true, role: true, name: true } })
  return (await readData(await askerOf(u.id), me, { what, ...more })).text
})
const offered = (u: Who) => inCompany(async () => { forgetAsker(u.id); return readable(await askerOf(u.id)).map((e) => e.key) })
const switches = async (on: boolean, keys: readonly string[] = MORE_FLAGS) => { for (const k of keys) await setCompanyFlag(k as never, HOME_COMPANY_ID, on, 'test'); resetFlagCache() }

beforeAll(async () => {
  w = await seedWorld()
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  setAuditBaseUrl(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  await setCompanyFlag('metra', HOME_COMPANY_ID, true, 'test')
  await switches(true)
  // The social project of the seed is made under the Marketing department.
  await inCompany(() => prisma.department.create({ data: { type: 'MARKETING', name: 'Marketing' } }))
  // The Lead Gen lead manages the business and leads the form's department; the Lead Gen member is the rep.
  await inCompany(() => seedMore(prisma as never, { admin: w.superAdmin, manager: w.leadgenLead, rep: w.leadgenMember, dialer: w.itadMember }, companyTz()))
}, 120_000)

afterAll(async () => { server.close(); await prisma.$disconnect() })

describe('Metra reads the rest of the app as the person', () => {
  it('Lead Management: a manager reads the business, a rep only their own leads and calls', async () => {
    const all = M.leads.map((l) => l.name), own = M.leads.filter((l) => l.mine).map((l) => l.name), others = M.leads.filter((l) => !l.mine).map((l) => l.name)
    const manager = await read(w.leadgenLead, 'leads.contacts')
    for (const n of all) expect(manager, n).toContain(n)
    const rep = await read(w.leadgenMember, 'leads.contacts', { item: M.business })
    for (const n of own) expect(rep, n).toContain(n)
    for (const n of others) expect(rep, n).not.toContain(n)

    // The dashboard counts what each of them can see.
    expect(await read(w.leadgenLead, 'leads.dashboard', { range: 'all', item: M.business })).toContain(`leads that came in during the period | ${all.length}`)
    expect(await read(w.leadgenMember, 'leads.dashboard', { range: 'all', item: M.business })).toContain(`leads that came in during the period | ${own.length}`)
    // With no business named: every business the person works (the two leads of the second one are the rep's too).
    expect(await read(w.leadgenMember, 'leads.dashboard', { range: 'all' })).toContain(`leads that came in during the period | ${own.length + M.review.length}`)

    // The deal board: the open deals of the business for the manager, the rep's own for the rep.
    const worth = (list: typeof M.leads) => list.filter((l) => l.status !== 'CLOSED_WON').reduce((s, l) => s + (l.value ?? 0), 0)
    // Two businesses: the board is one business's, so Metra is told to ask which.
    expect(await read(w.leadgenLead, 'leads.board')).toMatch(/^Say which business/)
    expect(await read(w.leadgenLead, 'leads.board', { item: M.business })).toContain(`worth ${worth(M.leads)} `)
    expect(await read(w.leadgenMember, 'leads.board', { item: M.business })).toContain(`worth ${worth(M.leads.filter((l) => l.mine))} `)

    // A call the manager made on the rep's lead is the manager's: the rep's list does not hold its summary.
    const calls = await read(w.leadgenMember, 'leads.calls')
    expect(calls).toContain('Wants a quote for 6 pallets a week to Phoenix.')
    expect(calls).not.toContain('Agreed to a site visit next week.')
    expect(await read(w.leadgenLead, 'leads.calls')).toContain('Agreed to a site visit next week.')

    // Follow-up tasks, with the state the screen gives each.
    const tasks = await read(w.leadgenMember, 'leads.tasks')
    expect(tasks).toContain('Send the rate sheet')
    expect(tasks).toMatch(/Send the rate sheet \|[^\n]*\| Overdue \|/)
    expect(tasks).toMatch(/Confirm the first order \|[^\n]*\| Done \|/)
  })

  it('the lead daily report', async () => {
    // The daily report is counted from the calls of the day; the rep reads their own, a manager each rep's.
    const r = M.leadReport
    const line = `| ${r.dials} | ${r.connected} | ${r.voicemails} | ${r.emails} | ${r.interested} | 0 | Sent | ${r.note}`
    expect(await read(w.leadgenMember, 'leads.report')).toContain(line)
    const team = await read(w.leadgenLead, 'leads.report')
    expect(team).toContain(line)
    expect(team).toContain('For the manager to look at:')
    // With the review flow switched off for the company there is no such report to read.
    await switches(false, ['cmr'])
    expect(await read(w.leadgenMember, 'leads.report')).not.toContain(r.note)
    await switches(true, ['cmr'])
  })

  it('Lead Management: a person outside it is offered none of it and reads none of it; switched off, nobody is offered it', async () => {
    for (const u of [w.itadMember, w.inventoryLead]) {
      expect((await offered(u)).filter((k) => k.startsWith('leads.'))).toEqual([])
      for (const what of ['leads.contacts', 'leads.calls', 'leads.tasks', 'leads.board', 'leads.dashboard']) {
        const text = await read(u, what)
        for (const l of M.leads) expect(text, `${what}: ${l.name}`).not.toContain(l.name)
        expect(text).not.toContain(M.business)
      }
    }
    // Seven since the review queue (Jesse Queue) was removed, 25 Nov 2026.
    expect((await offered(w.leadgenMember)).filter((k) => k.startsWith('leads.')).length).toBe(7)
    await switches(false, ['lead-management'])
    expect((await offered(w.leadgenMember)).filter((k) => k.startsWith('leads.'))).toEqual([])
    expect((await offered(w.superAdmin)).filter((k) => k.startsWith('leads.'))).toEqual([])
    expect(await read(w.leadgenMember, 'leads.contacts')).not.toContain(M.leads[0].name)
    await switches(true, ['lead-management'])
  })

  it('the Daily Report: a member reads their own day, their team lead the whole team, and another team nothing', async () => {
    const mine = await read(w.leadgenMember, 'daily_report.entries')
    expect(mine).toContain(`${M.fields[0]} | ${M.reports[0].calls}`)
    expect(mine).toContain(M.reports[0].blockers)
    expect(mine).toContain('sent the report for that day')

    const team = await read(w.leadgenLead, 'daily_report.entries')
    expect(team).toMatch(/\d+ people fill it in: 1 sent, \d+ not sent, 0 on leave\./)
    expect(team).toContain(`| Sent | ${M.reports[0].calls} | ${M.reports[0].quotes} |`)
    expect(team).toContain(`${M.fields[0]} ${M.reports.reduce((s, r) => s + r.calls, 0)}`) // the last 30 days added up

    for (const u of [w.itadMember, w.itadLead]) {
      const text = await read(u, 'daily_report.entries')
      expect(text).not.toContain(M.fields[0])
      expect(text).not.toContain(M.reports[0].blockers)
    }
  })

  it('a custom block: the Super Admin reads its records in the block\'s own field order with the total; a team without it reads nothing', async () => {
    const text = await read(w.superAdmin, 'custom.records', { item: 'Vendors' })
    for (const v of M.vendors) expect(text, v.vendor).toContain(v.vendor)
    expect(text).toContain('vendor | amount | note')
    expect(text).toContain(`total amount ${M.vendors.reduce((s, v) => s + v.amount, 0).toLocaleString('en-US')}`)
    for (const u of [w.itadMember, w.leadgenMember]) expect(await read(u, 'custom.records', { item: 'Vendors' })).not.toContain(M.vendors[0].vendor)
  })

  it('the Lead Dialer import list: an agent\'s own, the whole team\'s for their lead, and not offered to another team', async () => {
    expect(await read(w.itadMember, 'dialer.imports')).toContain(M.importFile)
    expect(await read(w.itadLead, 'dialer.imports')).toContain(M.importFile)
    expect(await offered(w.leadgenMember)).not.toContain('dialer.imports')
    expect(await read(w.leadgenMember, 'dialer.imports')).not.toContain(M.importFile)
  })

  it('the Social workspace: whoever runs a project reads everyone in it, its designer their own work, a person outside nothing', async () => {
    const S = M.social
    const every = ['social.connections', 'social.counts', 'social.engagement', 'social.growth', 'social.media', 'social.networks', 'social.post', 'social.posts', 'social.project', 'social.projects', 'social.results', 'social.schedule', 'social.templates', 'social.work']
    // The Lead Gen lead runs the project, the Lead Gen member is its designer, the Super Admin runs every project.
    for (const u of [w.superAdmin, w.leadgenLead, w.leadgenMember]) expect((await offered(u)).filter((k) => k.startsWith('social.')).sort()).toEqual(every)
    for (const u of [w.itadMember, w.inventoryLead]) {
      expect((await offered(u)).filter((k) => k.startsWith('social.'))).toEqual([])
      for (const what of every) {
        const text = await read(u, what)
        expect(text, what).not.toContain(S.project)
        for (const p of S.posts) expect(text, `${what}: ${p.title}`).not.toContain(p.title)
      }
    }

    // The projects page: the same gain as the Growth screen, the posts per stage, and what waits for the person.
    const home = await read(w.leadgenLead, 'social.projects')
    expect(home).toContain(S.project)
    expect(home).toContain(`followers gained +${S.gainedMonth}`)
    expect(home).toContain('followers now 1,605')
    expect(await read(w.superAdmin, 'social.projects')).toContain(`Waiting for`)
    expect(await read(w.superAdmin, 'social.projects')).toContain(`"${S.posts[1].title}" (${S.project}, to approve)`)
    expect(await read(w.leadgenMember, 'social.projects')).toContain(`"${S.posts[2].title}" (${S.project}, to design)`)

    // Growth: the last 30 days unless dates are given; the last 7 days when they are.
    const month = await read(w.leadgenLead, 'social.growth')
    expect(month).toContain(`In total: followers gained +${S.gainedMonth}`)
    expect(month).toContain('counted on 2 of 2 accounts; followers now 1,605')
    expect(month).toContain('measured from its first count')
    const today = companyToday()
    const back = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10)
    const week = await read(w.leadgenLead, 'social.growth', { from: back(6), to: today })
    expect(week).toContain(`From ${back(6)} to ${today} (7 days)`)
    expect(week).toContain(`In total: followers gained +${S.gainedWeek}`)
    expect(week).toContain('1,040 on ' + back(7))
    // The designer reads the same accounts (growth is the project's, not a person's).
    expect(await read(w.leadgenMember, 'social.growth', { item: S.project })).toContain(`In total: followers gained +${S.gainedMonth}`)
    expect(await read(w.leadgenLead, 'social.growth', { item: 'No such project' })).toContain('Nothing here: no social project')
    // A network or an account where a project was expected (models pass "Instagram" as the item): those accounts only.
    const insta = await read(w.leadgenLead, 'social.growth', { item: 'Instagram', from: back(6), to: today })
    expect(insta).toContain(`The account that fits "instagram": followers gained +${S.instagramWeek}; followers now 1,125.`)
    expect(insta).toContain(`Every account: followers gained +${S.gainedWeek}`)
    expect(insta).not.toContain('LinkedIn Metra Check Co')
    expect(await read(w.leadgenLead, 'social.growth', { item: `${S.project} linkedin` })).toContain(`The account that fits "linkedin": followers gained ${S.linkedinMonth}; followers now 480.`)
    // Every count of one account.
    const counts = await read(w.leadgenLead, 'social.counts', { item: 'Instagram @metracheck' })
    for (const n of ['940', '1040', '1090', '1125']) expect(counts.replace(/,/g, ''), n).toContain(n)
    expect(await read(w.leadgenLead, 'social.counts')).toContain('Say which account')

    // The posts, and the conditions people ask for.
    const posts = await read(w.leadgenLead, 'social.posts')
    for (const p of S.posts) expect(posts, p.title).toContain(p.title)
    const waiting = await read(w.leadgenLead, 'social.posts', { only: 'waiting for approval' })
    expect(waiting).toContain(S.posts[1].title)
    expect(waiting).not.toContain(S.posts[2].title)
    const designing = await read(w.leadgenMember, 'social.posts', { person: 'me', only: 'with the designer' })
    expect(designing).toContain(S.posts[2].title)
    expect(designing).not.toContain(S.posts[3].title)
    // Between two days: what was planned or published in them (the draft has no day).
    const lately = await read(w.leadgenLead, 'social.posts', { from: back(2), to: today })
    expect(lately).toContain(S.posts[0].title)
    expect(lately).not.toContain(S.posts[3].title)

    // The numbers typed for a published post are in the list; a title given as the item narrows the list to that post.
    expect(posts).toContain(S.reach.toLocaleString('en-US'))
    const byTitle = await read(w.leadgenLead, 'social.posts', { item: S.posts[0].title })
    expect(byTitle).toContain(S.posts[0].title)
    expect(byTitle).toContain(String(S.likes))
    expect(byTitle).not.toContain(S.posts[1].title)
    expect(await read(w.leadgenLead, 'social.posts', { item: 'No such thing at all' })).toContain('Nothing here: no social project and no post')
    // A person where a project was expected.
    const hers = await read(w.leadgenLead, 'social.work', { item: 'Test LeadGen Member' })
    expect(hers).toContain('LeadGen Member')
    // One post in full: its words, its numbers, its creative, its comments and its history.
    const one = await read(w.leadgenLead, 'social.post', { item: S.posts[0].title })
    for (const part of ['Published', 'Think deleting a file is enough? Swipe.', `reach ${S.reach.toLocaleString('en-US')}`, `likes ${S.likes}`, 'myths-slide-1.png', 'Good to go.', 'sent for approval', 'design ready']) expect(one, part).toContain(part)
    expect(await read(w.leadgenLead, 'social.post')).toContain('Say which post')

    // Network by network and all together: the same followers as Growth, the typed numbers of the post that is out, and what nobody knows is not zero.
    const nets = await read(w.leadgenLead, 'social.networks')
    expect(nets).toContain(`All networks together: followers gained +${S.gainedMonth}`)
    expect(nets).toContain(`followers now 1,605; 1 post, reach ${S.reach.toLocaleString('en-US')}, views not known, interactions (likes + comments + shares + saves) ${S.likes}, engagement rate 7.4%`)
    expect(nets).toContain(`Instagram | 1 | 0 | 1,125 | ${S.instagramMonth} | 19.7%`)
    expect(nets).toContain(`LinkedIn | 1 | 0 | 480 | ${S.linkedinMonth} | -4%`)
    expect(nets).toContain('total views not known')
    expect(nets).toContain(`total reach ${S.reach.toLocaleString('en-US')}`)
    expect(nets).not.toContain('total views 0')
    expect(nets).toContain('no post went out')
    const oneNet = await read(w.leadgenLead, 'social.networks', { item: 'LinkedIn' })
    expect(oneNet).toContain('The table below holds only what fits "linkedin" (LinkedIn); the line above is every network.')
    expect(oneNet).toContain('The networks (1 of 1)')
    expect(oneNet).not.toContain('Instagram | 1 |')
    expect(oneNet).toContain('total reach not known')
    // Post by post: the post that is out, once, with where its numbers come from. The ones still on their way are not in it.
    const results = await read(w.leadgenLead, 'social.results')
    expect(results).toContain(`Instagram @metracheck | Carousel | ${S.posts[0].title} | ${S.reach.toLocaleString('en-US')} | - | ${S.likes}`)
    expect(results).toContain('| typed | https://instagram.com/p/metra-check')
    for (const p of S.posts.slice(1)) expect(results, p.title).not.toContain(p.title)
    const none = await read(w.leadgenLead, 'social.results', { from: back(60), to: back(40) })
    expect(none).toContain('All of them together: no post went out.')
    expect(none).toContain('All: 0 posts.')
    // Which accounts are connected: none here, and the server has no keys for any network (whatever this
    // machine's .env or a test file before this one left in the process).
    const netKeys = ['META_APP_ID', 'META_APP_SECRET', 'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET']
    const kept = netKeys.map((k) => process.env[k])
    for (const k of netKeys) delete process.env[k]
    const links = await read(w.leadgenLead, 'social.connections').finally(() => netKeys.forEach((k, i) => { if (kept[i] !== undefined) process.env[k] = kept[i] }))
    expect(links).toContain('0 of 2 accounts connected')
    expect(links).toContain('Not set up yet: Facebook and Instagram, LinkedIn, YouTube')
    expect(links).toContain('Instagram @metracheck | METRA-CHECK Social | Instagram | No | typed by the team')
    expect(links).not.toMatch(/tokenBox|access_token|secret/i)

    // One project: its team with their jobs, its accounts and its pillars.
    const project = await read(w.leadgenLead, 'social.project', { item: S.project })
    for (const part of ['Designer', 'Runs the project', 'Instagram @metracheck', 'LinkedIn Metra Check Co', 'Education (4 posts)']) expect(project, part).toContain(part)

    // Work: whoever runs the project sees everyone; the designer their own numbers.
    const W = S.work
    const all = await read(w.leadgenLead, 'social.work')
    expect(all).toContain('Everyone in these projects.')
    expect(all).toContain(`In total: posts written ${W.written}, handed to a designer ${W.briefs}, designs delivered ${W.designs} (100% of those with a due date on time), sent for approval ${W.sent}, reviews done ${W.reviews}, sent back 0, approved ${W.approved}, published ${W.published}`)
    const own = await read(w.leadgenMember, 'social.work')
    expect(own).toContain('runs no social project, so these are their own numbers only')
    expect(own).toContain(`In total: posts written 0, handed to a designer 0, designs delivered ${W.designs}`)

    // Switched off: nobody is offered it, and nothing of it is read.
    await switches(false, ['social-studio'])
    expect((await offered(w.superAdmin)).filter((k) => k.startsWith('social.'))).toEqual([])
    expect(await read(w.leadgenLead, 'social.growth')).not.toContain(S.project)
    await switches(true, ['social-studio'])
  })

  it('what only leads see stays with leads: the register, a profile, the trend screens and the tags', async () => {
    const member = await offered(w.itadMember), lead = await offered(w.itadLead)
    for (const k of ['attendance.register', 'people.profile', 'itad.trend', 'admin.tags']) { expect(member, k).not.toContain(k); expect(lead, k).toContain(k) }
    // A lead of one team cannot open the profile of a person of another team.
    const other = await prisma.user.findUniqueOrThrow({ where: { id: w.leadgenMember.id }, select: { name: true } })
    expect(await read(w.itadLead, 'people.profile', { item: other.name })).not.toContain('Profile of')
    const own = await prisma.user.findUniqueOrThrow({ where: { id: w.itadMember.id }, select: { name: true } })
    expect(await read(w.itadLead, 'people.profile', { item: own.name })).toContain(`Profile of ${own.name.trim()}`)
  })
})

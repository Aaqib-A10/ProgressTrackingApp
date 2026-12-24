import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import type { Role } from '@prisma/client'
import { app, prisma, auth, seedWorld, type SeededWorld, phonePhoto, wholeBody } from './helpers'
import { hashPassword } from '../lib/auth'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { companyToday } from '../lib/time'
import { ffmpeg, lightsDone } from '../lib/videoLight'
import { imageSize } from '../lib/social/media'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The Social workspace: social projects (a brand with its accounts and its team), a post from the
// first words to live (written, handed to a designer, sent to a chosen person for approval, sent
// back, approved, scheduled, published), the counts the team types and the growth read from them,
// and who did how much.
//
// Roles:  lead = Marketing team lead (runs every project)      sam = social team (starts the project, runs it)
//         dana = ITAD member, added as the designer            rev = Lead Gen lead, added as a viewer who approves
//         cora = Marketing content (not in the project)        w.inventoryMember = nobody here

type Who = { id: string; role: Role }
let w: SeededWorld
let lead: Who, sam: Who, cora: Who, dana: Who, rev: Who
const S = 'rti'

const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const patch = (who: Who, url: string, body: object) => request(app).patch(url).set(...auth(who)).send(body)
const del = (who: Who, url: string) => request(app).delete(url).set(...auth(who))
const step = (who: Who, id: string, body: object) => post(who, `/api/social/posts/${id}/step`, body)
const notes = (who: Who, type: string) => prisma.notification.findMany({ where: { userId: who.id, type: type as never }, orderBy: { createdAt: 'asc' } })
const upload = (who: Who, id: string, name: string, bytes = Buffer.from('not really a picture')) =>
  request(app).post(`/api/social/posts/${id}/assets?name=${encodeURIComponent(name)}`).set(...auth(who)).set('Content-Type', 'image/png').send(bytes)
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const inAnHour = () => new Date(Date.now() + 3600000).toISOString()

let insta = ''
let fb = ''
/** Two people answer the same request in the same moment: which of the two answers got through. */
let copyApproved = false

beforeAll(async () => {
  w = await seedWorld()
  await setCompanyFlag('social-studio', HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  const mkt = await prisma.department.create({ data: { type: 'MARKETING', name: 'Marketing' } })
  const [social, content] = await Promise.all([
    prisma.subDepartment.create({ data: { name: 'Social Media', slug: 'social', departmentId: mkt.id } }),
    prisma.subDepartment.create({ data: { name: 'Content', slug: 'content', departmentId: mkt.id } }),
  ])
  const passwordHash = await hashPassword('Password123!')
  const mk = async (name: string, role: Role, subDepartmentId?: string): Promise<Who> => {
    const u = await prisma.user.create({ data: { name, email: `${name.replace(/\s+/g, '.').toLowerCase()}@test.local`, role, status: 'ACTIVE', isActive: true, passwordHash, departmentId: mkt.id, subDepartmentId } })
    return { id: u.id, role: u.role }
  }
  lead = await mk('Mona Lead', 'TEAM_LEAD')
  sam = await mk('Sam Social', 'MEMBER', social.id)
  cora = await mk('Cora Content', 'MEMBER', content.id)
  dana = w.itadMember
  rev = w.leadgenLead
})
afterAll(async () => {
  await setCompanyFlag('social-studio', HOME_COMPANY_ID, null, 'test')
  await prisma.$disconnect()
})

describe('social projects', () => {
  it('the social team and Marketing leads start a project; it comes with its accounts and its maker runs it', async () => {
    await post(cora, '/api/social/projects', { name: 'RTI' }).expect(403)
    await post(dana, '/api/social/projects', { name: 'RTI' }).expect(403)
    await post(sam, '/api/social/projects', { name: 'R' }).expect(422)
    const r = await post(sam, '/api/social/projects', {
      name: 'RTI', about: 'Recycling for businesses', color: 'emerald',
      accounts: [{ platform: 'INSTAGRAM', handle: '@rti' }, { platform: 'FACEBOOK', handle: 'RTI Recycling', url: 'https://facebook.com/rti' }],
    }).expect(201)
    expect(r.body.project).toMatchObject({ slug: S, name: 'RTI' })
    await post(lead, '/api/social/projects', { name: 'rti' }).expect(409)

    const p = (await get(sam, `/api/social/projects/${S}`).expect(200)).body.project
    expect(p).toMatchObject({ name: 'RTI', color: 'emerald', archived: false, me: { role: 'MANAGER', job: 'SOCIAL', manages: true, works: true, lead: false } })
    expect(p.members).toEqual([expect.objectContaining({ id: sam.id, role: 'MANAGER', job: 'SOCIAL' })])
    expect(p.accounts.map((a: { platform: string }) => a.platform).sort()).toEqual(['FACEBOOK', 'INSTAGRAM'])
    insta = p.accounts.find((a: { platform: string }) => a.platform === 'INSTAGRAM').id
    fb = p.accounts.find((a: { platform: string }) => a.platform === 'FACEBOOK').id
    // The Marketing lead can be asked to approve without being added.
    expect(p.approvers.map((a: { id: string }) => a.id)).toEqual(expect.arrayContaining([sam.id, lead.id, w.superAdmin.id]))
    expect(p.networks.INSTAGRAM).toMatchObject({ caption: 2200 })
  })

  it('a project is seen by its team and by the people who run every project, and by nobody else', async () => {
    for (const who of [dana, rev, cora, w.inventoryMember]) {
      await get(who, `/api/social/projects/${S}`).expect(404)
      expect((await get(who, '/api/social/projects').expect(200)).body.projects).toEqual([])
    }
    const mine = (await get(lead, '/api/social/projects').expect(200)).body
    expect(mine.projects.map((p: { slug: string }) => p.slug)).toEqual([S])
    expect(mine.me).toMatchObject({ lead: true, canCreate: true })
    expect((await get(w.superAdmin, `/api/social/projects/${S}`).expect(200)).body.project.me).toMatchObject({ role: 'MANAGER', lead: true })
    expect((await get(dana, '/api/social/projects').expect(200)).body.me).toMatchObject({ lead: false, canCreate: false })
    // The menu: /auth/me says whether the person is in a social project.
    expect((await get(dana, '/api/auth/me').expect(200)).body.user.socialMember).toBe(false)
  })

  it('whoever runs it builds the team: a designer from another department, an approver who only reads', async () => {
    await post(dana, `/api/social/projects/${S}/members`, { userId: dana.id }).expect(404)
    expect((await get(sam, '/api/social/people').expect(200)).body.people.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([dana.id, rev.id, cora.id]))
    await get(cora, '/api/social/people').expect(403)
    await post(sam, `/api/social/projects/${S}/members`, { userId: dana.id, role: 'MEMBER', job: 'DESIGN' }).expect(201)
    const r = await post(sam, `/api/social/projects/${S}/members`, { userId: rev.id, role: 'MEMBER', job: 'REVIEW' }).expect(201)
    expect(r.body.project.members.map((m: { id: string; job: string }) => [m.id, m.job])).toEqual(expect.arrayContaining([[dana.id, 'DESIGN'], [rev.id, 'REVIEW']]))
    const v = await patch(sam, `/api/social/projects/${S}/members/${rev.id}`, { role: 'VIEWER' }).expect(200)
    expect(v.body.project.members.find((m: { id: string }) => m.id === rev.id)).toMatchObject({ role: 'VIEWER', job: 'REVIEW' })
    await post(sam, `/api/social/projects/${S}/members`, { userId: 'nobody' }).expect(404)

    // The designer now sees the project (and the menu knows), works in it, and does not run it.
    expect((await get(dana, '/api/auth/me').expect(200)).body.user.socialMember).toBe(true)
    expect((await get(dana, `/api/social/projects/${S}`).expect(200)).body.project.me).toMatchObject({ role: 'MEMBER', job: 'DESIGN', manages: false, works: true })
    expect((await get(rev, `/api/social/projects/${S}`).expect(200)).body.project.me).toMatchObject({ role: 'VIEWER', manages: false, works: false })
    await patch(dana, `/api/social/projects/${S}`, { name: 'Mine now' }).expect(403)
    await post(dana, `/api/social/projects/${S}/members`, { userId: cora.id }).expect(403)
    await post(dana, `/api/social/projects/${S}/accounts`, { platform: 'TIKTOK', handle: '@rti' }).expect(403)
  })

  it('accounts and pillars: added, paused, renamed; a pillar cannot be there twice', async () => {
    await post(sam, `/api/social/projects/${S}/accounts`, { platform: 'LINKEDIN' }).expect(422)
    await post(sam, `/api/social/projects/${S}/accounts`, { platform: 'LINKEDIN', url: 'ftp://x' }).expect(422)
    const a = await post(sam, `/api/social/projects/${S}/accounts`, { platform: 'LINKEDIN', handle: 'RTI', url: 'https://linkedin.com/company/rti' }).expect(201)
    const li = a.body.project.accounts.find((x: { platform: string }) => x.platform === 'LINKEDIN')
    const paused = await patch(sam, `/api/social/accounts/${li.id}`, { status: 'ARCHIVED' }).expect(200)
    expect(paused.body.project.accounts.find((x: { id: string }) => x.id === li.id).status).toBe('ARCHIVED')
    await patch(cora, `/api/social/accounts/${li.id}`, { status: 'ACTIVE' }).expect(404)

    const p = await post(dana, `/api/social/projects/${S}/pillars`, { name: 'Education', color: 'green' }).expect(201)
    const pillar = p.body.project.pillars[0]
    expect(pillar).toMatchObject({ name: 'Education', color: 'green', posts: 0 })
    await post(sam, `/api/social/projects/${S}/pillars`, { name: 'education' }).expect(409)
    await post(rev, `/api/social/projects/${S}/pillars`, { name: 'Viewer pillar' }).expect(403)
    const renamed = await patch(sam, `/api/social/pillars/${pillar.id}`, { name: 'Tips', color: 'teal' }).expect(200)
    expect(renamed.body.project.pillars[0]).toMatchObject({ name: 'Tips', color: 'teal' })
  })
})

describe('a social post, from the first words to live', () => {
  let id = ''
  let pillarId = ''

  it('the social person writes it: accounts, words, words of its own for one account', async () => {
    pillarId = (await get(sam, `/api/social/projects/${S}`)).body.project.pillars[0].id
    await post(rev, `/api/social/projects/${S}/posts`, { title: 'Viewer post' }).expect(403)
    await post(cora, `/api/social/projects/${S}/posts`, { title: 'Outsider post' }).expect(404)
    await post(sam, `/api/social/projects/${S}/posts`, { title: '   ' }).expect(422)
    await post(sam, `/api/social/projects/${S}/posts`, { title: 'Bad account', accountIds: ['nope'] }).expect(422)
    const r = await post(sam, `/api/social/projects/${S}/posts`, {
      title: 'Five myths about data destruction', format: 'CAROUSEL', accountIds: [insta, fb], pillarId,
      caption: 'Think deleting is enough? Swipe.', hashtags: '#itad #recycling', captions: { [fb]: 'A longer caption for Facebook.' },
    }).expect(201)
    id = r.body.post.id
    expect(r.body.post).toMatchObject({
      stage: 'DRAFT', format: 'CAROUSEL', round: 0, canEdit: true, steps: ['BRIEF', 'SUBMIT', 'APPROVE'],
      owner: { id: sam.id }, pillar: { name: 'Tips' }, caption: 'Think deleting is enough? Swipe.', preview: 'Think deleting is enough? Swipe.',
    })
    expect(r.body.post.targets.map((t: { profileId: string; caption: string | null }) => [t.profileId, t.caption])).toEqual(expect.arrayContaining([[insta, null], [fb, 'A longer caption for Facebook.']]))
    expect(r.body.post.history.map((h: { type: string }) => h.type)).toEqual(['CREATED'])

    const saved = await patch(sam, `/api/social/posts/${id}`, { caption: 'Think deleting a file is enough? Swipe.', accountIds: [insta], firstComment: 'Link in bio.' }).expect(200)
    expect(saved.body.post.targets.map((t: { profileId: string }) => t.profileId)).toEqual([insta])
    expect(saved.body.post).toMatchObject({ firstComment: 'Link in bio.', changedAfterApproval: false })
    await patch(sam, `/api/social/posts/${id}`, { accountIds: [insta, fb], captions: { [fb]: 'For Facebook.' } }).expect(200)
    await patch(rev, `/api/social/posts/${id}`, { title: 'Viewer was here' }).expect(403)
    await patch(cora, `/api/social/posts/${id}`, { title: 'Outsider was here' }).expect(404)
    await get(cora, `/api/social/posts/${id}`).expect(404)
    // What the designer and the viewer may do with a draft.
    expect((await get(dana, `/api/social/posts/${id}`).expect(200)).body.post).toMatchObject({ steps: ['BRIEF', 'SUBMIT'], canEdit: true })
    expect((await get(rev, `/api/social/posts/${id}`).expect(200)).body.post).toMatchObject({ steps: [], canEdit: false })
  })

  it('it is handed to the designer, who is told, uploads the creative and says it is ready', async () => {
    await step(sam, id, { step: 'BRIEF' }).expect(422)
    await step(sam, id, { step: 'BRIEF', designerId: rev.id }).expect(422) // a viewer does not design
    await step(sam, id, { step: 'BRIEF', designerId: cora.id }).expect(422) // not in the project
    await step(rev, id, { step: 'BRIEF', designerId: dana.id }).expect(403)
    await step(sam, id, { step: 'READY' }).expect(403) // nothing to say ready yet
    const due = new Date(Date.now() + 2 * 86400000).toISOString()
    const r = await step(sam, id, { step: 'BRIEF', designerId: dana.id, designDueAt: due, brief: 'Five slides, one myth each. Brand green.', briefSize: '1080 x 1350' }).expect(200)
    expect(r.body.post).toMatchObject({ stage: 'DESIGN', round: 1, designer: { id: dana.id }, brief: 'Five slides, one myth each. Brand green.', briefSize: '1080 x 1350', designReadyAt: null })
    expect(new Date(r.body.post.designDueAt).toISOString()).toBe(due)
    const told = await notes(dana, 'SOCIAL_POST_ASSIGNED')
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ title: 'A post to design', link: `/app/social/p/${S}?post=${id}` })
    expect(told[0].body).toContain('Five myths about data destruction')

    // It waits for the designer, and for nobody else.
    expect((await get(dana, '/api/social/projects').expect(200)).body.queue.map((p: { id: string }) => p.id)).toEqual([id])
    expect((await get(sam, '/api/social/projects').expect(200)).body.queue).toEqual([])
    expect((await get(dana, `/api/social/posts?project=${S}&mine=1`).expect(200)).body.posts.map((p: { id: string }) => p.id)).toEqual([id])

    await step(dana, id, { step: 'READY' }).expect(422) // no creative yet
    await upload(rev, id, 'viewer.png').expect(403)
    await upload(dana, id, 'virus.exe').expect(415)
    const one = await upload(dana, id, 'slide-1.png').expect(201)
    const two = await upload(dana, id, 'slide-2.png').expect(201)
    expect(two.body.post.assets.map((a: { name: string; round: number; position: number; file: boolean }) => [a.name, a.round, a.position, a.file])).toEqual([['slide-1.png', 1, 0, true], ['slide-2.png', 1, 1, true]])
    const link = await post(dana, `/api/social/posts/${id}/links`, { url: 'https://figma.com/file/abc', name: 'Figma file' }).expect(201)
    expect(link.body.post).toMatchObject({ assetCount: 3, cover: one.body.post.assets[0].id })
    await post(dana, `/api/social/posts/${id}/links`, { url: 'javascript:alert(1)' }).expect(422)
    // The file comes back to someone of the project, and to nobody else.
    const fileId = one.body.post.assets[0].id
    const file = await get(sam, `/api/social/assets/${fileId}/file?inline=1`).expect(200)
    expect(file.headers['content-type']).toContain('image/png')
    await get(cora, `/api/social/assets/${fileId}/file`).expect(404)
    await get(dana, `/api/social/assets/${link.body.post.assets[2].id}/file`).expect(404) // a link has no file
    // The order of a carousel.
    const ids = link.body.post.assets.map((a: { id: string }) => a.id)
    const moved = await request(app).put(`/api/social/posts/${id}/assets/order`).set(...auth(dana)).send({ ids: [ids[1], ids[0], ids[2]] }).expect(200)
    expect(moved.body.post.assets.map((a: { name: string }) => a.name)).toEqual(['slide-2.png', 'slide-1.png', 'Figma file'])
    expect(moved.body.post.cover).toBe(ids[1])
    await request(app).put(`/api/social/posts/${id}/assets/order`).set(...auth(dana)).send({ ids: [ids[0]] }).expect(422)

    const ready = await step(dana, id, { step: 'READY', note: 'Used the new green.' }).expect(200)
    expect(ready.body.post.stage).toBe('DESIGN')
    expect(ready.body.post.designReadyAt).toBeTruthy()
    expect((await notes(sam, 'SOCIAL_POST_UPDATE')).map((n) => n.title)).toEqual(['The design is ready'])
    expect((await get(dana, '/api/social/projects').expect(200)).body.queue).toEqual([])
  })

  it('it is sent for approval to a chosen person: never to oneself, never to someone who cannot open the project', async () => {
    await step(sam, id, { step: 'SUBMIT', reviewerId: sam.id }).expect(422)
    await step(sam, id, { step: 'SUBMIT', reviewerId: cora.id }).expect(422)
    await step(rev, id, { step: 'SUBMIT', reviewerId: lead.id }).expect(403)
    const r = await step(sam, id, { step: 'SUBMIT', reviewerId: rev.id, note: 'Goes out Friday.' }).expect(200)
    expect(r.body.post).toMatchObject({ stage: 'REVIEW', reviewer: { id: rev.id } })
    expect(r.body.post.sentAt).toBeTruthy()
    const asked = await notes(rev, 'SOCIAL_REVIEW_REQUESTED')
    expect(asked).toHaveLength(1)
    expect(asked[0].body).toContain('Goes out Friday.')
    expect(await notes(lead, 'SOCIAL_REVIEW_REQUESTED')).toHaveLength(0)
    // Only the person asked (and whoever runs the project) may answer.
    expect((await get(rev, `/api/social/posts/${id}`)).body.post.steps).toEqual(['APPROVE', 'CHANGES'])
    expect((await get(dana, `/api/social/posts/${id}`)).body.post.steps).toEqual(['SUBMIT', 'REOPEN'])
    await step(dana, id, { step: 'APPROVE' }).expect(403)
    expect((await get(rev, '/api/social/projects').expect(200)).body.queue.map((p: { id: string }) => p.id)).toEqual([id])
  })

  it('the approver asks for changes with a note; the creative is made again in a new round', async () => {
    await step(rev, id, { step: 'CHANGES' }).expect(422)
    const r = await step(rev, id, { step: 'CHANGES', note: 'Slide 3 has a typo.', redo: true }).expect(200)
    expect(r.body.post).toMatchObject({ stage: 'CHANGES', changesNote: 'Slide 3 has a typo.', round: 2, reviewer: null, designReadyAt: null })
    expect((await notes(sam, 'SOCIAL_REVIEWED')).map((n) => n.title)).toEqual(['Changes needed'])
    expect((await notes(dana, 'SOCIAL_REVIEWED')).map((n) => n.title)).toEqual(['Changes needed'])
    // It waits for the designer again (to make it) and for the writer (it came back).
    expect((await get(dana, '/api/social/projects')).body.queue.map((p: { id: string }) => p.id)).toEqual([id])
    expect((await get(sam, '/api/social/projects')).body.queue.map((p: { id: string }) => p.id)).toEqual([id])
    await step(dana, id, { step: 'READY' }).expect(422) // the new round is empty
    const up = await upload(dana, id, 'slide-3-fixed.png').expect(201)
    // Round 2 on top, round 1 kept below it.
    expect(up.body.post.assets.map((a: { round: number }) => a.round)).toEqual([2, 1, 1, 1])
    expect(up.body.post.cover).toBe(up.body.post.assets[0].id)
    await step(dana, id, { step: 'READY' }).expect(200)
    // The designer sends it on themselves this time, to the Marketing lead (who is not in the team).
    const sent = await step(dana, id, { step: 'SUBMIT', reviewerId: lead.id }).expect(200)
    expect(sent.body.post).toMatchObject({ stage: 'REVIEW', reviewer: { id: lead.id }, changesNote: null })
    expect(await notes(lead, 'SOCIAL_REVIEW_REQUESTED')).toHaveLength(1)
    // The earlier approver was not asked this time: they may no longer answer.
    await step(rev, id, { step: 'APPROVE' }).expect(403)
  })

  it('it is approved, scheduled and published; each step tells the right people', async () => {
    const ok = await step(lead, id, { step: 'APPROVE', note: 'Good to go.' }).expect(200)
    expect(ok.body.post).toMatchObject({ stage: 'APPROVED', approvedBy: { id: lead.id }, reviewer: null, changedAfterApproval: false })
    expect((await notes(dana, 'SOCIAL_REVIEWED')).map((n) => n.title)).toEqual(['Changes needed', 'Post approved'])
    expect((await notes(sam, 'SOCIAL_REVIEWED')).map((n) => n.title)).toEqual(['Changes needed', 'Post approved'])
    await step(lead, id, { step: 'APPROVE' }).expect(403) // nothing to approve twice

    await step(sam, id, { step: 'SCHEDULE' }).expect(422)
    await step(sam, id, { step: 'SCHEDULE', scheduledAt: new Date(Date.now() - 3600000).toISOString() }).expect(422)
    await step(rev, id, { step: 'SCHEDULE', scheduledAt: inAnHour() }).expect(403)
    const at = inAnHour()
    const sch = await step(sam, id, { step: 'SCHEDULE', scheduledAt: at }).expect(200)
    expect(sch.body.post.stage).toBe('SCHEDULED')
    expect(new Date(sch.body.post.scheduledAt).toISOString()).toBe(at)
    expect((await get(sam, '/api/social/projects')).body.projects[0].next).toMatchObject({ id, stage: 'SCHEDULED' })

    // The words change after approval: the post is marked and the approver is told, once.
    const edited = await patch(sam, `/api/social/posts/${id}`, { caption: 'Think deleting a file is enough? Think again.' }).expect(200)
    expect(edited.body.post).toMatchObject({ stage: 'SCHEDULED', changedAfterApproval: true })
    await patch(sam, `/api/social/posts/${id}`, { hashtags: '#itad' }).expect(200)
    expect((await notes(lead, 'SOCIAL_POST_UPDATE')).map((n) => n.title)).toEqual(['Changed after you approved it'])
    expect((await get(lead, `/api/social/posts/${id}`)).body.post.steps).toContain('APPROVE')
    expect((await get(dana, `/api/social/posts/${id}`)).body.post.steps).not.toContain('APPROVE')
    const again = await step(lead, id, { step: 'APPROVE' }).expect(200)
    expect(again.body.post).toMatchObject({ stage: 'SCHEDULED', changedAfterApproval: false })
    // A change that is not the words or the creative (its pillar) does not mark it.
    expect((await patch(sam, `/api/social/posts/${id}`, { pillarId: null }).expect(200)).body.post.changedAfterApproval).toBe(false)

    await step(sam, id, { step: 'PUBLISH', publishedAt: new Date(Date.now() + 3600000).toISOString() }).expect(422)
    const live = await step(sam, id, { step: 'PUBLISH', links: [{ accountId: insta, url: 'https://instagram.com/p/abc' }] }).expect(200)
    expect(live.body.post.stage).toBe('PUBLISHED')
    expect(live.body.post.publishedAt).toBeTruthy()
    expect(live.body.post.targets.find((t: { profileId: string }) => t.profileId === insta).publishedUrl).toBe('https://instagram.com/p/abc')
    expect(live.body.post.accounts.find((a: { id: string }) => a.id === insta).live).toBe(true)
    expect(live.body.post.steps).toEqual(['REOPEN'])
    expect((await notes(lead, 'SOCIAL_POST_UPDATE')).map((n) => n.title)).toEqual(['Changed after you approved it', 'Post published'])
    expect((await get(dana, `/api/social/posts/${id}`)).body.post.steps).toEqual([])
    expect(live.body.post.history.map((h: { type: string }) => h.type).reverse()).toEqual(['CREATED', 'BRIEFED', 'DELIVERED', 'SUBMITTED', 'CHANGES', 'BRIEFED', 'DELIVERED', 'SUBMITTED', 'APPROVED', 'SCHEDULED', 'EDITED', 'APPROVED', 'PUBLISHED'])
  })

  it('its numbers are typed per account once it is live; comments tell the people named', async () => {
    const t = (await get(sam, `/api/social/posts/${id}`)).body.post.targets.find((x: { profileId: string }) => x.profileId === insta)
    await request(app).put(`/api/social/targets/${t.id}`).set(...auth(rev)).send({ reach: 10 }).expect(403)
    await request(app).put(`/api/social/targets/${t.id}`).set(...auth(sam)).send({ reach: -1 }).expect(422)
    const r = await request(app).put(`/api/social/targets/${t.id}`).set(...auth(sam)).send({ reach: 4200, likes: 310, comments: 12, saves: 44 }).expect(200)
    const saved = r.body.post.targets.find((x: { id: string }) => x.id === t.id)
    expect(saved).toMatchObject({ reach: 4200, likes: 310, comments: 12, saves: 44, shares: null, publishedUrl: 'https://instagram.com/p/abc' })
    expect(saved.metricsAt).toBeTruthy()
    // The card of the post carries the numbers too, added over its accounts; a number nobody typed stays unknown.
    expect(r.body.post.results).toEqual({ reach: 4200, views: null, likes: 310, comments: 12, shares: null, saves: 44, clicks: null })
    const fbTarget = r.body.post.targets.find((x: { profileId: string }) => x.profileId === fb)
    await request(app).put(`/api/social/targets/${fbTarget.id}`).set(...auth(dana)).send({ reach: 800, views: 0 }).expect(200)
    const card = (await get(sam, `/api/social/posts?project=${S}`)).body.posts.find((x: { id: string }) => x.id === id)
    expect(card.results).toEqual({ reach: 5000, views: 0, likes: 310, comments: 12, shares: null, saves: 44, clicks: null })
    expect((await get(sam, `/api/social/posts?project=${S}&stage=DRAFT`)).body.posts.every((x: { results: unknown }) => x.results === null)).toBe(true)

    const before = (await notes(lead, 'SOCIAL_COMMENT')).length
    const c = await post(rev, `/api/social/posts/${id}/comments`, { body: 'Nice result on this one.', mentions: [lead.id, cora.id] }).expect(201)
    expect(c.body.post.thread).toHaveLength(1)
    expect(c.body.post.thread[0]).toMatchObject({ body: 'Nice result on this one.', author: { id: rev.id }, mentions: [lead.id] }) // cora cannot open the project
    expect(c.body.post.comments).toBe(1)
    expect(await notes(lead, 'SOCIAL_COMMENT')).toHaveLength(before + 1)
    expect(await notes(cora, 'SOCIAL_COMMENT')).toHaveLength(0)
    expect((await notes(sam, 'SOCIAL_COMMENT')).length).toBeGreaterThan(0) // the owner follows the post
    await post(cora, `/api/social/posts/${id}/comments`, { body: 'Let me in' }).expect(404)
    await del(dana, `/api/social/comments/${c.body.post.thread[0].id}`).expect(403)
    expect((await del(rev, `/api/social/comments/${c.body.post.thread[0].id}`).expect(200)).body.post.thread).toEqual([])
  })

  it('a copy is a new draft; an archived post leaves the board and comes back; two answers at once: one wins', async () => {
    const copy = await post(dana, `/api/social/posts/${id}/duplicate`).expect(201)
    expect(copy.body.post).toMatchObject({ title: 'Five myths about data destruction (copy)', stage: 'DRAFT', round: 0, assetCount: 0, owner: { id: dana.id }, approvedBy: null })
    expect(copy.body.post.targets).toHaveLength(2)
    const cid = copy.body.post.id
    // Its owner archives a draft; past draft only whoever runs the project does.
    await del(rev, `/api/social/posts/${cid}`).expect(403)
    await del(dana, `/api/social/posts/${cid}`).expect(200)
    expect((await get(sam, `/api/social/posts?project=${S}`)).body.posts.map((p: { id: string }) => p.id)).not.toContain(cid)
    expect((await get(sam, `/api/social/posts?project=${S}&archived=1`)).body.posts.map((p: { id: string }) => p.id)).toEqual([cid])
    await patch(dana, `/api/social/posts/${cid}`, { title: 'x' }).expect(409)
    await step(dana, cid, { step: 'SUBMIT', reviewerId: lead.id }).expect(409)
    await post(dana, `/api/social/posts/${cid}/restore`).expect(200)
    await del(dana, `/api/social/posts/${id}`).expect(403)

    // Sent without a person: whoever runs the project is told. Two of them answer in the same moment.
    const sent = await step(dana, cid, { step: 'SUBMIT' }).expect(200)
    expect(sent.body.post).toMatchObject({ stage: 'REVIEW', reviewer: null })
    expect((await notes(sam, 'SOCIAL_REVIEW_REQUESTED')).length).toBe(1)
    const [a, b] = await Promise.all([step(sam, cid, { step: 'APPROVE' }), step(lead, cid, { step: 'CHANGES', note: 'Not yet.' })])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    copyApproved = a.status === 200
    expect((await get(sam, `/api/social/posts/${cid}`)).body.post.stage).toBe(copyApproved ? 'APPROVED' : 'CHANGES')
    // A project manager takes a published post back to draft; nobody else does.
    await step(dana, id, { step: 'REOPEN' }).expect(403)
    await del(sam, `/api/social/posts/${cid}`).expect(200)
  })
})

describe('growth of the accounts', () => {
  const today = companyToday()
  const from = addDays(today, -6)

  it('the team types the counts of a day; a day typed again is corrected; never a day that has not come', async () => {
    const body = (date: string, a: number, b?: number) => ({ date, rows: [{ accountId: insta, followers: a }, ...(b == null ? [] : [{ accountId: fb, followers: b, reach: 900, engagements: 45 }])] })
    await post(rev, `/api/social/projects/${S}/stats`, body(today, 1)).expect(403)
    await post(cora, `/api/social/projects/${S}/stats`, body(today, 1)).expect(404)
    await post(sam, `/api/social/projects/${S}/stats`, body(addDays(today, 1), 1)).expect(422)
    await post(sam, `/api/social/projects/${S}/stats`, { date: today, rows: [{ accountId: 'nope', followers: 1 }] }).expect(422)
    await post(sam, `/api/social/projects/${S}/stats`, { date: today, rows: [{ accountId: insta, followers: 1 }, { accountId: insta, followers: 2 }] }).expect(422)
    await post(sam, `/api/social/projects/${S}/stats`, { date: today, rows: [{ accountId: insta, followers: -5 }] }).expect(422)
    await post(sam, `/api/social/projects/${S}/stats`, body(addDays(today, -14), 1000, 500)).expect(201)
    await post(sam, `/api/social/projects/${S}/stats`, body(addDays(today, -7), 1040)).expect(201)
    await post(dana, `/api/social/projects/${S}/stats`, body(addDays(today, -3), 1999)).expect(201)
    await post(dana, `/api/social/projects/${S}/stats`, body(addDays(today, -3), 1090)).expect(201) // a typo, corrected
    await post(sam, `/api/social/projects/${S}/stats`, body(today, 1125, 480)).expect(201)
    expect(await prisma.socialAccountStat.count({ where: { profileId: insta } })).toBe(4)
  })

  it('followers gained in the last week, against the week before, account by account', async () => {
    const r = (await get(sam, `/api/social/growth?from=${from}&to=${today}&project=${S}`).expect(200)).body
    expect(r.period).toMatchObject({ from, to: today, days: 7 })
    expect(r.before).toEqual({ from: addDays(today, -13), to: addDays(today, -7) })
    const ig = r.accounts.find((a: { id: string }) => a.id === insta)
    // Instagram: 1,040 a week ago, 1,125 today.
    expect(ig).toMatchObject({ platform: 'INSTAGRAM', beforeNet: 40, daysSince: 0, stale: false, project: { slug: S } })
    expect(ig.growth).toMatchObject({ net: 85, sinceFirst: false, entries: 2, start: { date: addDays(today, -7), followers: 1040 }, end: { date: today, followers: 1125 }, latest: { followers: 1125 } })
    expect(ig.growth.rate).toBeCloseTo(85 / 1040, 10)
    // Facebook: 500 two weeks ago, 480 today: a loss, and nothing to compare for the week before.
    const f = r.accounts.find((a: { id: string }) => a.id === fb)
    expect(f.growth).toMatchObject({ net: -20, reach: 900, engagements: 45, start: { followers: 500 }, end: { followers: 480 } })
    expect(f.beforeNet).toBeNull()
    expect(r.total).toMatchObject({ net: 65, startFollowers: 1540, followers: 1605, accounts: 2, compared: 2, uncounted: 0, reach: 900, engagements: 45 })
    expect(r.beforeNet).toBe(40)
    expect(r.projects).toEqual([expect.objectContaining({ slug: S, canEnter: true, beforeNet: 40, total: expect.objectContaining({ net: 65 }) })])
    // The archived LinkedIn account is not in the report. The chart adds up to the same gain.
    expect(r.accounts).toHaveLength(2)
    expect(r.series.bucket).toBe('day')
    expect(r.series.points).toHaveLength(7)
    expect(r.series.points.reduce((n: number, p: { gained: number }) => n + p.gained, 0)).toBe(65)

    // A custom period, a month: measured from the first count there is.
    const month = (await get(lead, `/api/social/growth?from=${addDays(today, -29)}&to=${today}`).expect(200)).body
    expect(month.accounts.find((a: { id: string }) => a.id === insta).growth).toMatchObject({ net: 125, sinceFirst: true, entries: 4 })
    expect(month.total.net).toBe(105)
    // The projects page shows the same number on the card.
    const home = (await get(sam, `/api/social/projects?from=${from}&to=${today}`).expect(200)).body
    expect(home.projects[0].growth).toMatchObject({ net: 65, followers: 1605 })
    expect(home.total.net).toBe(65)
    // A viewer reads the growth and may not type counts; an outsider sees nothing.
    expect((await get(rev, `/api/social/growth?from=${from}&to=${today}`).expect(200)).body.projects[0]).toMatchObject({ canEnter: false })
    expect((await get(cora, `/api/social/growth?from=${from}&to=${today}`).expect(200)).body).toMatchObject({ accounts: [], projects: [], total: { net: null, accounts: 0 } })
    await get(cora, `/api/social/growth?project=${S}`).expect(404)
    await get(sam, '/api/social/growth?from=2026-13-45&to=2026-12-01').expect(400)
    await get(sam, `/api/social/growth?from=${today}&to=${from}`).expect(400)
  })

  it('every count of an account can be read; whoever typed one, or whoever runs the project, takes it out', async () => {
    const h = (await get(rev, `/api/social/accounts/${insta}/stats`).expect(200)).body
    expect(h).toMatchObject({ account: { platform: 'INSTAGRAM', handle: '@rti', project: { slug: S } }, canEnter: false })
    expect(h.rows.map((r: { followers: number; gained: number | null }) => [r.followers, r.gained])).toEqual([[1125, 35], [1090, 50], [1040, 40], [1000, null]])
    await get(cora, `/api/social/accounts/${insta}/stats`).expect(404)
    const mine = (await get(dana, `/api/social/accounts/${insta}/stats`)).body.rows
    expect(mine.map((r: { canRemove: boolean }) => r.canRemove)).toEqual([false, true, false, false])
    await del(dana, `/api/social/stats/${mine[0].id}`).expect(403)
    await del(dana, `/api/social/stats/${mine[1].id}`).expect(200)
    const after = (await get(sam, `/api/social/growth?from=${from}&to=${today}&project=${S}`)).body
    expect(after.accounts.find((a: { id: string }) => a.id === insta).growth).toMatchObject({ net: 85, entries: 1 })
  })
})

describe('who did how much', () => {
  const today = companyToday()
  const q = `from=${addDays(today, -6)}&to=${today}`

  it('whoever runs the project sees everyone; the numbers come from what happened to the posts', async () => {
    const r = (await get(sam, `/api/social/work?${q}&project=${S}`).expect(200)).body
    expect(r.everyone).toBe(true)
    const of = (id: string) => r.people.find((p: { userId: string }) => p.userId === id)
    // Sam: wrote the post, briefed it, sent it once, was sent back once, published it. (The copy was Dana's.)
    expect(of(sam.id)).toMatchObject({ name: 'Sam Social', job: 'SOCIAL', created: 1, briefed: 1, submitted: 1, sentBack: 1, published: 1, delivered: 0 })
    // Dana: two designs (on time), one copy started, two posts sent, her creative sent back once, the post she sent approved
    // once (approving again what changed after approval does not count twice). Her copy: approved or sent back, whichever answer won.
    const won = copyApproved ? 1 : 0
    expect(of(dana.id)).toMatchObject({ job: 'DESIGN', created: 1, delivered: 2, dueCount: 1, onTime: 1, onTimeRate: 1, submitted: 2, sentBack: 2 - won, approved: 1 + won })
    expect(of(dana.id).designHours).not.toBeNull()
    // The approvers: one review each; approving what changed after approval is not a second review.
    expect(of(rev.id)).toMatchObject({ job: 'REVIEW', reviews: 1 })
    expect(of(lead.id)).toMatchObject({ job: null, reviews: 2 - won })
    expect(of(sam.id).reviews).toBe(won)
    expect(r.totals).toMatchObject({ created: 2, briefed: 1, delivered: 2, submitted: 3, reviews: 3, sentBack: 3 - won, approved: 1 + won, published: 1, onTimeRate: 1 })
    expect(r.before).toMatchObject({ created: 0, published: 0 })
    expect(r.projects).toEqual([expect.objectContaining({ slug: S, everyone: true, totals: expect.objectContaining({ published: 1 }) })])
    expect(r.lines[0]).toMatchObject({ project: { slug: S } })
    expect(r.lines.map((l: { type: string }) => l.type)).toEqual(expect.arrayContaining(['CREATED', 'BRIEFED', 'DELIVERED', 'SUBMITTED', 'CHANGES', 'APPROVED', 'SCHEDULED', 'PUBLISHED']))
    expect(r.lines.some((l: { type: string }) => l.type === 'EDITED' || l.type === 'MOVED')).toBe(false)
    // The Marketing lead sees the same, across every project.
    expect((await get(lead, `/api/social/work?${q}`).expect(200)).body.totals).toMatchObject({ created: 2, published: 1 })
  })

  it('anyone else sees their own work only; an outsider sees nothing', async () => {
    const mine = (await get(dana, `/api/social/work?${q}`).expect(200)).body
    expect(mine.everyone).toBe(false)
    expect(mine.people.map((p: { userId: string }) => p.userId)).toEqual([dana.id])
    expect(mine.people[0]).toMatchObject({ delivered: 2, submitted: 2, created: 1 })
    expect(mine.totals).toMatchObject({ delivered: 2, published: 0, reviews: 0 })
    expect(mine.lines.every((l: { actor: { id: string }; subject: { id: string } | null }) => l.actor.id === dana.id || l.subject?.id === dana.id)).toBe(true)
    const viewer = (await get(rev, `/api/social/work?${q}`).expect(200)).body
    expect(viewer.people.map((p: { userId: string }) => p.userId)).toEqual([rev.id])
    expect(viewer.people[0]).toMatchObject({ reviews: 1 })
    expect((await get(cora, `/api/social/work?${q}`).expect(200)).body).toMatchObject({ everyone: false, people: [], lines: [], totals: { created: 0 } })
    await get(cora, `/api/social/work?${q}&project=${S}`).expect(404)
  })
})

describe('the calendar, archiving a project, and the switch', () => {
  it('the calendar reads the posts planned or published between two days', async () => {
    const today = companyToday()
    const planned = await post(sam, `/api/social/projects/${S}/posts`, { title: 'Planned for next week', accountIds: [insta], scheduledAt: new Date(Date.now() + 7 * 86400000).toISOString() }).expect(201)
    const week = (await get(dana, `/api/social/posts?project=${S}&from=${addDays(today, -1)}&to=${addDays(today, 1)}`).expect(200)).body.posts
    expect(week.map((p: { title: string }) => p.title)).toEqual(['Five myths about data destruction'])
    const month = (await get(dana, `/api/social/posts?from=${addDays(today, -1)}&to=${addDays(today, 30)}`).expect(200)).body.posts
    expect(month.map((p: { id: string }) => p.id)).toContain(planned.body.post.id)
    expect(month[0].project).toMatchObject({ slug: S, name: 'RTI' })
    expect((await get(cora, `/api/social/posts?from=${addDays(today, -1)}&to=${addDays(today, 30)}`).expect(200)).body.posts).toEqual([])
    expect((await get(sam, `/api/social/posts?project=${S}&stage=DRAFT`).expect(200)).body.posts.map((p: { id: string }) => p.id)).toEqual([planned.body.post.id])
  })

  it('a member taken off the project no longer sees it; what waited for them goes back to whoever runs it', async () => {
    const p = await post(sam, `/api/social/projects/${S}/posts`, { title: 'Waiting for the viewer' }).expect(201)
    await step(sam, p.body.post.id, { step: 'SUBMIT', reviewerId: rev.id }).expect(200)
    await del(dana, `/api/social/projects/${S}/members/${rev.id}`).expect(403)
    await del(sam, `/api/social/projects/${S}/members/${rev.id}`).expect(200)
    await get(rev, `/api/social/projects/${S}`).expect(404)
    await get(rev, `/api/social/posts/${p.body.post.id}`).expect(404)
    expect((await get(sam, `/api/social/posts/${p.body.post.id}`)).body.post).toMatchObject({ stage: 'REVIEW', reviewer: null })
    expect((await get(sam, '/api/social/projects')).body.queue.map((x: { id: string }) => x.id)).toContain(p.body.post.id)
  })

  it('an archived project can be read, not changed, and is brought back', async () => {
    await patch(dana, `/api/social/projects/${S}`, { archived: true }).expect(403)
    const off = await patch(sam, `/api/social/projects/${S}`, { archived: true }).expect(200)
    expect(off.body.project).toMatchObject({ archived: true, me: { works: false } })
    expect((await get(sam, '/api/social/projects')).body.projects).toEqual([])
    expect((await get(sam, '/api/social/projects?archived=1')).body.projects.map((p: { slug: string; archived: boolean }) => [p.slug, p.archived])).toEqual([[S, true]])
    await post(sam, `/api/social/projects/${S}/posts`, { title: 'In an archived project' }).expect(409)
    await post(sam, `/api/social/projects/${S}/stats`, { date: companyToday(), rows: [{ accountId: insta, followers: 1 }] }).expect(409)
    expect((await get(dana, '/api/auth/me')).body.user.socialMember).toBe(false)
    const on = await patch(sam, `/api/social/projects/${S}`, { archived: false, name: 'RTI Global' }).expect(200)
    expect(on.body.project).toMatchObject({ archived: false, name: 'RTI Global', slug: S })
  })

  it('with the workspace switched off, nothing of it answers, and the old numbers are used again', async () => {
    await setCompanyFlag('social-studio', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    try {
      for (const url of ['/api/social/projects', `/api/social/projects/${S}`, '/api/social/growth', '/api/social/work', '/api/social/posts'])
        await get(sam, url).expect(404)
      await post(sam, '/api/social/projects', { name: 'Off' }).expect(404)
      expect((await get(dana, '/api/auth/me').expect(200)).body.user.socialMember).toBe(false)
    } finally {
      await setCompanyFlag('social-studio', HOME_COMPANY_ID, true, 'test')
      resetFlagCache()
    }
    await get(sam, '/api/social/projects').expect(200)
  })
})

describe('faults a second read of the code found', () => {
  const B = 'beta'
  let eve: Who
  let betaId = ''
  let acct = ''
  const today = companyToday()

  it('a project named like the id of another project is never taken for it', async () => {
    const social = await prisma.subDepartment.findFirstOrThrow({ where: { slug: 'social' } })
    const u = await prisma.user.create({ data: { name: 'Eve Social', email: 'eve.social@test.local', role: 'MEMBER', status: 'ACTIVE', isActive: true, passwordHash: await hashPassword('Password123!'), departmentId: social.departmentId, subDepartmentId: social.id } })
    eve = { id: u.id, role: u.role }
    betaId = (await post(sam, '/api/social/projects', { name: 'Beta', accounts: [{ platform: 'INSTAGRAM', handle: '@beta' }] }).expect(201)).body.project.id
    acct = (await get(sam, `/api/social/projects/${B}`).expect(200)).body.project.accounts[0].id
    await post(sam, `/api/social/projects/${B}/members`, { userId: dana.id, role: 'MEMBER', job: 'DESIGN' }).expect(201)
    await post(sam, `/api/social/projects/${B}/stats`, { date: today, rows: [{ accountId: acct, followers: 300 }] }).expect(201)

    // Eve is in the social team, not in Beta. She makes a project whose name is Beta's id.
    await get(eve, `/api/social/projects/${B}`).expect(404)
    const hers = (await post(eve, '/api/social/projects', { name: betaId }).expect(201)).body.project
    expect(hers.slug).toBe(betaId)
    // Whatever is reached through Beta's id stays Beta's: its account, its counts, its posts.
    await get(eve, `/api/social/accounts/${acct}/stats`).expect(404)
    await patch(eve, `/api/social/accounts/${acct}`, { handle: '@taken' }).expect(404)
    await post(eve, `/api/social/projects/${betaId}/stats`, { date: today, rows: [{ accountId: acct, followers: 1 }] }).expect(422)
    const p = (await post(sam, `/api/social/projects/${B}/posts`, { title: 'Beta only' }).expect(201)).body.post
    await get(eve, `/api/social/posts/${p.id}`).expect(404)
    await patch(eve, `/api/social/posts/${p.id}`, { title: 'Taken' }).expect(404)
    expect((await prisma.socialAccountStat.findFirstOrThrow({ where: { profileId: acct } })).followers).toBe(300)
    // And Beta still opens by its id for its own people.
    expect((await get(sam, `/api/social/projects/${betaId}`).expect(200)).body.project.slug).toBe(B)
    expect((await get(eve, `/api/social/projects/${betaId}`).expect(200)).body.project.name).toBe(betaId)
  })

  it('"Design is ready" is said once for a round, and counts once', async () => {
    const p = (await post(sam, `/api/social/projects/${B}/posts`, { title: 'Ready once' }).expect(201)).body.post
    await step(sam, p.id, { step: 'BRIEF', designerId: dana.id }).expect(200)
    await upload(dana, p.id, 'one.png').expect(201)
    const ready = (await step(dana, p.id, { step: 'READY' }).expect(200)).body.post
    expect(ready.steps).not.toContain('READY')
    await step(dana, p.id, { step: 'READY' }).expect(403)
    expect(await prisma.socialPostEvent.count({ where: { postId: p.id, type: 'DELIVERED' } })).toBe(1)
    // A new round (handed over again) can be said ready again.
    await step(sam, p.id, { step: 'BRIEF', designerId: dana.id }).expect(200)
    expect((await get(dana, `/api/social/posts/${p.id}`).expect(200)).body.post.steps).toContain('READY')
  })

  it('a post past draft is brought back by whoever runs the project only, like archiving it', async () => {
    const p = (await post(dana, `/api/social/projects/${B}/posts`, { title: 'Dana writes' }).expect(201)).body.post
    await del(dana, `/api/social/posts/${p.id}`).expect(200)
    await post(dana, `/api/social/posts/${p.id}/restore`).expect(200) // her own draft
    await step(dana, p.id, { step: 'BRIEF', designerId: dana.id }).expect(200)
    await del(dana, `/api/social/posts/${p.id}`).expect(403)
    await del(sam, `/api/social/posts/${p.id}`).expect(200)
    await post(dana, `/api/social/posts/${p.id}/restore`).expect(403)
    await post(sam, `/api/social/posts/${p.id}/restore`).expect(200)
  })

  it('counts: a day that does not exist is refused; someone who only reads takes none out; "last counted" is about today', async () => {
    const year = Number(today.slice(0, 4)) - 1
    await post(sam, `/api/social/projects/${B}/stats`, { date: `${year}-02-30`, rows: [{ accountId: acct, followers: 5 }] }).expect(422)
    await post(sam, `/api/social/projects/${B}/stats`, { date: `${year}-13-01`, rows: [{ accountId: acct, followers: 5 }] }).expect(422)
    // Dana typed a count while she worked here; made a reader, she no longer takes it out.
    await post(dana, `/api/social/projects/${B}/stats`, { date: addDays(today, -40), rows: [{ accountId: acct, followers: 250 }] }).expect(201)
    const hers = await prisma.socialAccountStat.findFirstOrThrow({ where: { profileId: acct, enteredById: dana.id } })
    await patch(sam, `/api/social/projects/${B}/members/${dana.id}`, { role: 'VIEWER' }).expect(200)
    await del(dana, `/api/social/stats/${hers.id}`).expect(403)
    await patch(sam, `/api/social/projects/${B}/members/${dana.id}`, { role: 'MEMBER' }).expect(200)
    // Looking at a month that ended a month ago: the account was counted today, so it is not "not counted lately".
    const r = (await get(sam, `/api/social/growth?from=${addDays(today, -60)}&to=${addDays(today, -30)}&project=${B}`).expect(200)).body
    expect(r.accounts.find((a: { id: string }) => a.id === acct)).toMatchObject({ daysSince: 0, stale: false })
  })

  it('the old Profiles screen does not take out an account that has counts or posts', async () => {
    const r = await del(lead, `/api/marketing/profiles/${acct}`).expect(409)
    expect(r.body.error).toMatch(/Archived instead/)
    expect(await prisma.socialAccountStat.count({ where: { profileId: acct } })).toBe(2)
    // One with nothing on it still goes.
    const made = (await post(sam, `/api/social/projects/${B}/accounts`, { platform: 'FACEBOOK', handle: 'Beta page' }).expect(201)).body
    const fresh = (await prisma.brandProfile.findFirstOrThrow({ where: { brand: { slug: B }, platform: 'FACEBOOK' } })).id
    expect(made).toBeTruthy()
    await del(lead, `/api/marketing/profiles/${fresh}`).expect(204)
  })

  it('a lead who sends a post to nobody and approves it has approved a post, not done a review', async () => {
    const p = (await post(sam, `/api/social/projects/${B}/posts`, { title: 'Own approval' }).expect(201)).body.post
    await step(sam, p.id, { step: 'SUBMIT' }).expect(200)
    await step(sam, p.id, { step: 'APPROVE' }).expect(200)
    const e = await prisma.socialPostEvent.findFirstOrThrow({ where: { postId: p.id, type: 'APPROVED' } })
    expect(e.data).toMatchObject({ direct: true })
    const work = (await get(sam, `/api/social/work?from=${today}&to=${today}&project=${B}`).expect(200)).body
    const mine = work.people.find((x: { userId: string }) => x.userId === sam.id)
    expect(mine).toMatchObject({ reviews: 0 })
    expect(mine.approved).toBeGreaterThanOrEqual(1)
  })
})

describe('a clean start: a brand is a social project only once someone starts it in Social', () => {
  let oldId = ''

  it('a brand of the old Brands screen is not a social project, and nothing of it shows in Social', async () => {
    oldId = (await post(lead, '/api/marketing/brands', { name: 'Old Brand' }).expect(201)).body.brand.id
    await post(lead, '/api/marketing/profiles', { brandId: oldId, platform: 'FACEBOOK' }).expect(201)
    const slug = (await prisma.brand.findUniqueOrThrow({ where: { id: oldId } })).slug
    expect((await prisma.brand.findUniqueOrThrow({ where: { id: oldId } })).socialOn).toBe(false)
    for (const who of [lead, sam]) {
      await get(who, `/api/social/projects/${slug}`).expect(404)
      await get(who, `/api/social/projects/${oldId}`).expect(404)
      expect((await get(who, '/api/social/projects').expect(200)).body.projects.map((p: { id: string }) => p.id)).not.toContain(oldId)
      expect((await get(who, '/api/social/projects?archived=1').expect(200)).body.projects.map((p: { id: string }) => p.id)).not.toContain(oldId)
    }
    const today = companyToday()
    const growth = (await get(lead, `/api/social/growth?from=${today}&to=${today}`).expect(200)).body
    expect(growth.projects.map((p: { id: string }) => p.id)).not.toContain(oldId)
    expect(growth.accounts.map((a: { project: { id: string } }) => a.project.id)).not.toContain(oldId)
    // Nothing is written to it through Social either.
    await post(lead, `/api/social/projects/${slug}/posts`, { title: 'No' }).expect(404)
    await post(lead, `/api/social/projects/${slug}/accounts`, { platform: 'INSTAGRAM' }).expect(404)
  })

  it('a project started under that name is that brand: one brand, and whoever starts it runs it', async () => {
    const made = (await post(sam, '/api/social/projects', { name: 'old brand', about: 'Now in Social', accounts: [{ platform: 'INSTAGRAM', handle: '@old' }] }).expect(201)).body.project
    expect(made.id).toBe(oldId)
    const b = await prisma.brand.findUniqueOrThrow({ where: { id: oldId } })
    expect(b).toMatchObject({ socialOn: true, isActive: true, name: 'Old Brand', about: 'Now in Social' })
    expect(await prisma.brand.count({ where: { name: { equals: 'old brand', mode: 'insensitive' } } })).toBe(1)
    const p = (await get(sam, `/api/social/projects/${made.slug}`).expect(200)).body.project
    expect(p.me).toMatchObject({ role: 'MANAGER', manages: true })
    expect(p.accounts.map((a: { platform: string }) => a.platform).sort()).toEqual(['FACEBOOK', 'INSTAGRAM'])
    expect((await get(lead, '/api/social/projects').expect(200)).body.projects.map((x: { id: string }) => x.id)).toContain(oldId)
    // Started once: the name is taken now.
    await post(sam, '/api/social/projects', { name: 'Old Brand' }).expect(409)
  })
})

describe('the picture of a post', () => {
  it('is downloaded exactly as it was uploaded; the page shows a small copy of it', async () => {
    const photo = await phonePhoto()
    const id = (await post(sam, `/api/social/projects/${S}/posts`, { title: 'With a photo', accountIds: [insta] }).expect(201)).body.post.id as string
    const up = await request(app).post(`/api/social/posts/${id}/assets?name=site.jpg`).set(...auth(sam)).set('Content-Type', 'image/jpeg').send(photo).expect(201)
    const asset = up.body.post.assets.find((a: { name: string }) => a.name === 'site.jpg') as { id: string }
    const small = await get(lead, `/api/social/assets/${asset.id}/file?inline=1&w=480`).buffer(true).parse(wholeBody as never).expect(200)
    expect(small.headers['content-type']).toContain('image/webp')
    expect((small.body as Buffer).length).toBeLessThan(photo.length / 5)
    for (const q of ['', '?w=480', '?inline=1']) {
      const saved = await get(lead, `/api/social/assets/${asset.id}/file${q}`).buffer(true).parse(wholeBody as never).expect(200)
      expect(saved.headers['content-disposition'], q).toMatch(/^(attachment|inline); filename="site\.jpg"/)
      expect(Buffer.compare(saved.body as Buffer, photo), q).toBe(0)
    }
  }, 60_000)
})

describe('the video of a post', () => {
  it('plays as a light copy; its cover is a frame of the video itself, taken here', async () => {
    const bin = await ffmpeg()
    const id = (await post(sam, `/api/social/projects/${S}/posts`, { title: 'With a video', accountIds: [insta] }).expect(201)).body.post.id as string
    const made = path.join(os.tmpdir(), `metriq-social-${process.pid}.mp4`)
    if (bin) await new Promise<void>((done, fail) => execFile(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=duration=5:size=1920x1080:rate=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '9M', '-minrate', '9M', '-maxrate', '9M', '-bufsize', '9M', '-pix_fmt', 'yuv420p', made], (e) => (e ? fail(e) : done())))
    const bytes = bin ? await fs.readFile(made) : Buffer.from('not a video')
    await fs.rm(made, { force: true })
    const up = await request(app).post(`/api/social/posts/${id}/assets?name=promo.mp4`).set(...auth(sam)).set('Content-Type', 'video/mp4').send(bytes).expect(201)
    const asset = up.body.post.assets.find((a: { name: string }) => a.name === 'promo.mp4') as { id: string; size: number }
    const url = `/api/social/assets/${asset.id}/file?inline=1&v=${asset.size}`
    await get(cora, `${url}&light=1`).expect(404)
    await get(cora, `${url}&frame=1`).expect(404)
    if (!bin) { await get(sam, `${url}&light=1`).expect(404); await get(sam, `${url}&frame=1`).expect(404); return }
    await lightsDone()
    const light = await get(sam, `${url}&light=1`).expect(200)
    expect(light.headers['content-type']).toContain('video/mp4')
    expect(light.headers['cache-control']).toBe('private, max-age=604800')
    expect(Number(light.headers['content-length'])).toBeLessThan(bytes.length * 0.5)
    // A teammate's download is the video as it was uploaded, byte for byte.
    const saved = await get(lead, `/api/social/assets/${asset.id}/file`).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))) }).expect(200)
    expect(saved.headers['content-disposition']).toMatch(/^attachment; filename="promo\.mp4"/)
    expect(Buffer.compare(saved.body as Buffer, bytes)).toBe(0)
    // The frame has the size of the video itself, not of the light copy.
    const frame = await get(sam, `${url}&frame=2.5`).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))) }).expect(200)
    expect(frame.headers['content-type']).toContain('image/jpeg')
    expect(imageSize(frame.body as Buffer)).toMatchObject({ width: 1920, height: 1080 })
    // Stopped at the very end: the last frame, not nothing.
    expect((await get(sam, `${url}&frame=5`).expect(200)).headers['content-type']).toContain('image/jpeg')
    // Past the end, before the start, or not a number: said so, and the page uses the frame that shows.
    for (const at of ['999', '-1', 'x', '']) expect((await get(sam, `${url}&frame=${at}`)).status, `frame=${at}`).toBe(at === '' ? 200 : 404)
  }, 120_000)
})

describe('the posts board', () => {
  it('a post that changes stage goes to the top of its new column, for everyone', async () => {
    const mk = async (title: string) => (await post(sam, `/api/social/projects/${S}/posts`, { title, accountIds: [insta] }).expect(201)).body.post.id as string
    const first = await mk('Sent first'), second = await mk('Sent second')
    await step(sam, first, { step: 'SUBMIT', reviewerId: lead.id }).expect(200)
    await step(sam, second, { step: 'SUBMIT', reviewerId: lead.id }).expect(200)
    const order = (await get(lead, `/api/social/posts?project=${S}`).expect(200)).body.posts
      .filter((p: { stage: string }) => p.stage === 'REVIEW').map((p: { id: string }) => p.id)
    expect(order.slice(0, 2)).toEqual([second, first])
  })
})

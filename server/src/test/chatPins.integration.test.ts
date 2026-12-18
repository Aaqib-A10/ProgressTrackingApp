import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app, auth, prisma, seedWorld, type SeededWorld } from './helpers'

// Pins in chat: a message pinned for everyone in its chat, and a chat pinned to the top of one person's own list.

let w: SeededWorld
beforeAll(async () => { w = await seedWorld() })
afterAll(async () => { await prisma.$disconnect() })

type Person = SeededWorld['itadMember']
const dm = async (from: Person, to: Person) => (await request(app).post('/api/chat/conversations').set(...auth(from)).send({ type: 'DIRECT', userId: to.id })).body.conversation.id as string
const send = async (who: Person, conv: string, body: string) => (await request(app).post(`/api/chat/conversations/${conv}/messages`).set(...auth(who)).send({ body }).expect(201)).body.message.id as string
const group = async (who: Person, name: string, others: Person[]) => (await request(app).post('/api/chat/conversations').set(...auth(who)).send({ type: 'GROUP', name, userIds: others.map((o) => o.id) }).expect(201)).body.conversation.id as string

describe('pinned messages', () => {
  it('anyone in the chat pins and unpins a message; everyone sees it through the poll they already make', async () => {
    const conv = await dm(w.itadMember, w.itadLead)
    const first = await send(w.itadMember, conv, 'The price list for Acme is in the shared folder')
    await send(w.itadLead, conv, 'Thanks')

    // The other person pins my message.
    const pinned = await request(app).post(`/api/chat/messages/${first}/pin`).set(...auth(w.itadLead)).send({ pinned: true }).expect(200)
    expect(pinned.body.pins).toHaveLength(1)
    expect(pinned.body.pins[0]).toMatchObject({ id: first, body: 'The price list for Acme is in the shared folder', user: { id: w.itadMember.id }, pinnedBy: { id: w.itadLead.id } })
    const version = pinned.body.pinsVersion as number
    expect(version).toBeGreaterThan(0)

    // I see it on opening the chat...
    const open = (await request(app).get(`/api/chat/conversations/${conv}/messages`).set(...auth(w.itadMember)).expect(200)).body
    expect(open.pins.map((p: { id: string }) => p.id)).toEqual([first])
    expect(open.pinsVersion).toBe(version)
    // ...and a poll that already has this version gets no list (nothing changed).
    const poll = (await request(app).get(`/api/chat/conversations/${conv}/messages?after=0&pinsVersion=${version}`).set(...auth(w.itadMember)).expect(200)).body
    expect(poll.pins).toBeUndefined()
    // Older history pages do not carry it either.
    expect((await request(app).get(`/api/chat/conversations/${conv}/messages?before=999999`).set(...auth(w.itadMember)).expect(200)).body.pins).toBeUndefined()

    // Pinning again changes nothing.
    const again = await request(app).post(`/api/chat/messages/${first}/pin`).set(...auth(w.itadMember)).send({ pinned: true }).expect(200)
    expect(again.body.pinsVersion).toBe(version)

    // I unpin it: the other person's next poll brings the empty list.
    await request(app).post(`/api/chat/messages/${first}/pin`).set(...auth(w.itadMember)).send({ pinned: false }).expect(200)
    const after = (await request(app).get(`/api/chat/conversations/${conv}/messages?after=0&pinsVersion=${version}`).set(...auth(w.itadLead)).expect(200)).body
    expect(after.pins).toEqual([])
    expect(after.pinsVersion).toBeGreaterThan(version)
  })

  it('someone outside the chat can neither pin its messages nor pin the chat', async () => {
    const conv = await dm(w.itadMember, w.itadLead)
    const id = await send(w.itadMember, conv, 'Private between us')
    await request(app).post(`/api/chat/messages/${id}/pin`).set(...auth(w.leadgenMember)).send({ pinned: true }).expect(404)
    await request(app).post(`/api/chat/conversations/${conv}/pin`).set(...auth(w.leadgenMember)).send({ pinned: true }).expect(404)
    // Not even a Super Admin: no back door into direct messages.
    await request(app).post(`/api/chat/messages/${id}/pin`).set(...auth(w.superAdmin)).send({ pinned: true }).expect(404)
    expect((await prisma.chatMessage.findUniqueOrThrow({ where: { id } })).pinnedAt).toBeNull()
  })

  it('a deleted message stops being pinned, and an edited one shows its new words', async () => {
    const conv = await dm(w.itadMember, w.itadLead)
    const keep = await send(w.itadMember, conv, 'Meeting at 3')
    const gone = await send(w.itadMember, conv, 'Wrong number: 555-0100')
    for (const id of [keep, gone]) await request(app).post(`/api/chat/messages/${id}/pin`).set(...auth(w.itadLead)).send({ pinned: true }).expect(200)

    await request(app).patch(`/api/chat/messages/${keep}`).set(...auth(w.itadMember)).send({ body: 'Meeting at 4' }).expect(200)
    await request(app).delete(`/api/chat/messages/${gone}`).set(...auth(w.itadMember)).expect(204)
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: gone } })
    expect(row.pinnedAt).toBeNull()
    expect(row.pinnedById).toBeNull()

    const open = (await request(app).get(`/api/chat/conversations/${conv}/messages`).set(...auth(w.itadLead)).expect(200)).body
    expect(open.pins).toHaveLength(1)
    expect(open.pins[0]).toMatchObject({ id: keep, body: 'Meeting at 4' })
    // A deleted message cannot be pinned again.
    await request(app).post(`/api/chat/messages/${gone}/pin`).set(...auth(w.itadLead)).send({ pinned: true }).expect(404)
  })

  it('holds up to 20 pinned messages in a chat', async () => {
    const conv = await group(w.inventoryLead, 'Pins cap', [w.inventoryMember])
    const ids: string[] = []
    for (let i = 0; i < 21; i++) ids.push(await send(i % 2 ? w.inventoryMember : w.inventoryLead, conv, `Note ${i}`))
    for (const id of ids.slice(0, 20)) await request(app).post(`/api/chat/messages/${id}/pin`).set(...auth(w.inventoryMember)).send({ pinned: true }).expect(200)
    const full = await request(app).post(`/api/chat/messages/${ids[20]}/pin`).set(...auth(w.inventoryMember)).send({ pinned: true }).expect(422)
    expect(full.body.error).toMatch(/20/)
    // Unpin one, and there is room again; the one pinned last comes first.
    await request(app).post(`/api/chat/messages/${ids[0]}/pin`).set(...auth(w.inventoryLead)).send({ pinned: false }).expect(200)
    const ok = await request(app).post(`/api/chat/messages/${ids[20]}/pin`).set(...auth(w.inventoryLead)).send({ pinned: true }).expect(200)
    expect(ok.body.pins).toHaveLength(20)
    expect(ok.body.pins[0].id).toBe(ids[20])
  })
})

describe('pinned chats', () => {
  it('a pinned chat stays at the top of my own list only; my own chat and a group can be pinned too', async () => {
    const me = w.leadgenLead
    const self = await dm(me, me)
    await send(me, self, 'Remember: invoices on Friday')
    const withLead = await dm(me, w.itadLead)
    const grp = await group(me, 'Lead team', [w.leadgenMember])
    await send(me, withLead, 'Hi')
    await send(w.leadgenMember, grp, 'Newest message of all')

    const order = async (who: Person) => ((await request(app).get('/api/chat/conversations').set(...auth(who)).expect(200)).body.conversations as { id: string; pinned: boolean }[])
    expect((await order(me))[0].id).toBe(grp) // newest activity first

    await request(app).post(`/api/chat/conversations/${self}/pin`).set(...auth(me)).send({ pinned: true }).expect(200)
    let list = await order(me)
    expect(list[0]).toMatchObject({ id: self, pinned: true })
    expect((await request(app).get(`/api/chat/conversations/${self}`).set(...auth(me)).expect(200)).body.conversation.pinned).toBe(true)

    // Pinned last goes on top of the pinned ones; the rest keep their activity order.
    await new Promise((ok) => setTimeout(ok, 5))
    await request(app).post(`/api/chat/conversations/${withLead}/pin`).set(...auth(me)).send({ pinned: true }).expect(200)
    list = await order(me)
    expect(list.slice(0, 3).map((c) => c.id)).toEqual([withLead, self, grp])

    // Only I see my pins: the other person's list is as before.
    const theirs = await order(w.itadLead)
    expect(theirs.find((c) => c.id === withLead)?.pinned).toBe(false)

    await request(app).post(`/api/chat/conversations/${withLead}/pin`).set(...auth(me)).send({ pinned: false }).expect(200)
    list = await order(me)
    expect(list[0].id).toBe(self)
    expect(list.find((c) => c.id === withLead)?.pinned).toBe(false)
  })

  it('pins up to 10 chats per person', async () => {
    const me = w.inventoryMember
    const ids: string[] = []
    for (let i = 0; i < 11; i++) ids.push(await group(me, `Cap ${i}`, [w.inventoryLead]))
    for (const id of ids.slice(0, 10)) await request(app).post(`/api/chat/conversations/${id}/pin`).set(...auth(me)).send({ pinned: true }).expect(200)
    const full = await request(app).post(`/api/chat/conversations/${ids[10]}/pin`).set(...auth(me)).send({ pinned: true }).expect(422)
    expect(full.body.error).toMatch(/up to 10 chats/)
    // The other person in those groups has pinned nothing.
    expect(await prisma.chatMember.count({ where: { userId: w.inventoryLead.id, pinnedAt: { not: null } } })).toBe(0)
    await request(app).post(`/api/chat/conversations/${ids[0]}/pin`).set(...auth(me)).send({ pinned: false }).expect(200)
    await request(app).post(`/api/chat/conversations/${ids[10]}/pin`).set(...auth(me)).send({ pinned: true }).expect(200)
  })
})

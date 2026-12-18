import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app, auth, prisma, seedWorld, type SeededWorld } from './helpers'

let w: SeededWorld
let convId = ''
beforeAll(async () => {
  w = await seedWorld()
  const g = await request(app).post('/api/chat/conversations').set(...auth(w.itadLead)).send({ type: 'GROUP', name: 'Video team', userIds: [w.itadMember.id] }).expect(201)
  convId = g.body.conversation.id
})
afterAll(async () => { await prisma.$disconnect() })

describe('sending big files in pieces', () => {
  it('a video arrives in pieces, retries are safe, and it plays in the browser', async () => {
    const data = Buffer.from('0123456789AB')
    const s = await request(app).post(`/api/chat/conversations/${convId}/uploads`).set(...auth(w.itadMember)).send({ name: 'clip.mov', mime: 'video/quicktime', size: data.length }).expect(201)
    const id = s.body.uploadId
    // someone else cannot add to it
    await request(app).post(`/api/chat/uploads/${id}/piece?index=0`).set(...auth(w.itadLead)).set('Content-Type', 'application/octet-stream').send(data.subarray(0, 7)).expect(404)
    await request(app).post(`/api/chat/uploads/${id}/piece?index=0`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(data.subarray(0, 7)).expect(200)
    await request(app).post(`/api/chat/uploads/${id}/piece?index=0`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(data.subarray(0, 7)).expect(200) // retry
    await request(app).post(`/api/chat/uploads/${id}/piece?index=2`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(data.subarray(7)).expect(409)
    // not complete yet
    await request(app).post(`/api/chat/uploads/${id}/finish`).set(...auth(w.itadMember)).send({}).expect(409)
    await request(app).post(`/api/chat/uploads/${id}/piece?index=1`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(data.subarray(7)).expect(200)
    const f = await request(app).post(`/api/chat/uploads/${id}/finish`).set(...auth(w.itadMember)).send({ caption: 'site visit' }).expect(201)
    expect(f.body.message.body).toBe('site visit')
    expect(f.body.message.file.name).toBe('clip.mov')
    const dl = await request(app).get(`${f.body.message.file.url.replace(/^\/api/, '/api')}?inline=1`).set(...auth(w.itadLead)).buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))) }).expect(200)
    expect(dl.headers['content-type']).toContain('video/quicktime')
    expect(dl.headers['content-disposition']).toMatch(/^inline/)
    expect(Buffer.compare(dl.body as Buffer, data)).toBe(0)
  })

  it('refuses blocked types, files over 500 MB, and outsiders', async () => {
    await request(app).post(`/api/chat/conversations/${convId}/uploads`).set(...auth(w.itadMember)).send({ name: 'x.exe', size: 10 }).expect(415)
    await request(app).post(`/api/chat/conversations/${convId}/uploads`).set(...auth(w.itadMember)).send({ name: 'big.mp4', mime: 'video/mp4', size: 501 * 1024 * 1024 }).expect(413)
    const r = await request(app).post(`/api/chat/conversations/${convId}/uploads`).set(...auth(w.leadgenMember)).send({ name: 'a.mp4', mime: 'video/mp4', size: 10 })
    expect([403, 404]).toContain(r.status)
  })

  it('a cancelled upload is gone', async () => {
    const s = await request(app).post(`/api/chat/conversations/${convId}/uploads`).set(...auth(w.itadMember)).send({ name: 'a.mp4', mime: 'video/mp4', size: 4 }).expect(201)
    await request(app).delete(`/api/chat/uploads/${s.body.uploadId}`).set(...auth(w.itadMember)).expect(204)
    await request(app).post(`/api/chat/uploads/${s.body.uploadId}/finish`).set(...auth(w.itadMember)).send({}).expect(404)
  })
})

describe('pieces sent several at once, and small previews of pictures', () => {
  const bin = (res: import('superagent').Response, cb: (e: Error | null, b: Buffer) => void) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))) }
  const put = (id: string, at: number, index: number, part: Buffer) => request(app).post(`/api/chat/uploads/${id}/piece?index=${index}&at=${at}`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(part)

  it('pieces that say where they belong can come in any order, a retry is safe, and the file is whole', async () => {
    const data = Buffer.from('ABCDEFGHIJKLMNOPQRST') // 20 bytes, pieces of 8
    const s = await request(app).post(`/api/chat/conversations/${convId}/uploads`).set(...auth(w.itadMember)).send({ name: 'notes.txt', mime: 'text/plain', size: data.length }).expect(201)
    const id = s.body.uploadId
    await put(id, 16, 2, data.subarray(16)).expect(200)
    await put(id, 0, 0, data.subarray(0, 8)).expect(200)
    await put(id, 0, 0, data.subarray(0, 8)).expect(200) // the same piece again
    await request(app).post(`/api/chat/uploads/${id}/finish`).set(...auth(w.itadMember)).send({}).expect(409) // a gap is left
    await put(id, 4, 9, data.subarray(4, 12)).expect(409) // overlaps what is there
    await put(id, 18, 3, data.subarray(0, 8)).expect(400) // past the end of the file
    await request(app).post(`/api/chat/uploads/${id}/piece?index=1`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(data.subarray(8, 16)).expect(409) // no mixing the two ways
    await put(id, 8, 1, data.subarray(8, 16)).expect(200)
    const f = await request(app).post(`/api/chat/uploads/${id}/finish`).set(...auth(w.itadMember)).send({}).expect(201)
    const dl = await request(app).get(f.body.message.file.url).set(...auth(w.itadLead)).buffer(true).parse(bin).expect(200)
    expect(Buffer.compare(dl.body as Buffer, data)).toBe(0)
  })

  it('a picture asked with a width comes back as a small webp, made once; other widths and files are sent as they are', async () => {
    const sharp = (await import('sharp')).default
    const png = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: 200, g: 40, b: 90 } } }).png().toBuffer()
    const s = await request(app).post(`/api/chat/conversations/${convId}/uploads`).set(...auth(w.itadMember)).send({ name: 'photo.png', mime: 'image/png', size: png.length }).expect(201)
    await put(s.body.uploadId, 0, 0, png).expect(200)
    const f = await request(app).post(`/api/chat/uploads/${s.body.uploadId}/finish`).set(...auth(w.itadMember)).send({}).expect(201)
    const url = f.body.message.file.url
    const small = await request(app).get(`${url}?inline=1&w=160`).set(...auth(w.itadLead)).buffer(true).parse(bin).expect(200)
    expect(small.headers['content-type']).toContain('image/webp')
    const meta = await sharp(small.body as Buffer).metadata()
    expect(meta.width).toBe(160)
    expect((small.body as Buffer).length).toBeLessThan(png.length)
    const again = await request(app).get(`${url}?inline=1&w=160`).set(...auth(w.itadLead)).buffer(true).parse(bin).expect(200)
    expect(Buffer.compare(again.body as Buffer, small.body as Buffer)).toBe(0)
    const odd = await request(app).get(`${url}?inline=1&w=333`).set(...auth(w.itadLead)).buffer(true).parse(bin).expect(200)
    expect(odd.headers['content-type']).toContain('image/png')
    expect(Buffer.compare(odd.body as Buffer, png)).toBe(0)
    const whole = await request(app).get(`${url}?w=160`).set(...auth(w.itadLead)).buffer(true).parse(bin).expect(200) // a download is never shrunk
    expect(Buffer.compare(whole.body as Buffer, png)).toBe(0)
    // someone outside the chat gets nothing, small or not
    const r = await request(app).get(`${url}?inline=1&w=160`).set(...auth(w.leadgenMember))
    expect([403, 404]).toContain(r.status)
  })
})

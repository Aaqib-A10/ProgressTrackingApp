import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Read first (1 Dec 2026): when a question plainly needs one data set, Metra reads it before asking the model and
// hands it over as the model's own lookup, so most answers take one model turn instead of two. The catalog's choice
// and its read are simulated here (no database); the model is a simulated streamed API.
const { read, entry } = vi.hoisted(() => ({
  read: vi.fn(async () => ({ ok: true, text: 'NOTES: 3 in all.\n| Title | Updated |\n| Call Acme back | Mon 1 Dec |' })),
  entry: { key: 'notes.my', label: 'Notes', area: 'Personal' },
}))
vi.mock('./catalog', async (importOriginal) => {
  const real = await importOriginal<typeof import('./catalog')>()
  return { ...real, clear: vi.fn(() => entry), unclear: vi.fn(() => null), readData: read }
})

import { answer, readAhead } from './agent'
import { resetModelBusy } from './llm'
import type { Asker } from './access'

const sse = (chunks: unknown[]) => new Response(new ReadableStream({
  start(c) {
    const enc = new TextEncoder()
    c.enqueue(enc.encode(chunks.map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n'))
    c.close()
  },
}), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })

const asker: Asker = { id: 'agent', name: 'Danyal Ahmed', role: 'MEMBER', companyId: 'company-1', departmentId: 'd1', departmentName: 'ITAD', kinds: ['ITAD'], principals: new Set(['u:agent']), sources: new Set(['DIALER_NOTE']) }

// One model only here, whatever a developer's server/.env says (the two-model router has its own tests).
beforeEach(() => { delete process.env.METRA_HARD_MODEL; delete process.env.METRA_HARD_API_KEY; delete process.env.OPENROUTER_API_KEY })
afterEach(() => { vi.unstubAllGlobals(); delete process.env.GROQ_API_KEY; delete process.env.METRA_PREFETCH; resetModelBusy(); read.mockClear() })

type Body = { model: string; messages: { role: string; content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string }[] }

describe('what is read ahead', () => {
  const tasks = { key: 'ecommerce.tasks', label: 'E-commerce board', area: 'E-commerce', takes: ['range'], table: { date: 'due', flags: { overdue: { label: 'overdue', says: ['late', 'past due'] }, open: { label: 'not done', says: ['pending'] } } } } as never
  it('the whole data set for a question about all of it', () => {
    expect(readAhead(tasks, 'how many tasks are on the ecommerce board', false)).toEqual({ what: 'ecommerce.tasks' })
  })
  it('narrowed to the condition the person named', () => {
    expect(readAhead(tasks, 'which tasks on the ecommerce board are overdue', false)).toEqual({ what: 'ecommerce.tasks', only: 'overdue' })
    expect(readAhead(tasks, 'koi task pending hai', false)).toEqual({ what: 'ecommerce.tasks', only: 'open' })
  })
  it('nothing for "which..." with no condition it knows, or a day the code did not work out', () => {
    expect(readAhead(tasks, 'which tasks did Sara get', false)).toBeNull()
    expect(readAhead(tasks, 'what is due tomorrow afternoon', false)).toBeNull()
    expect(readAhead(tasks, 'what is due tomorrow', true)).toEqual({ what: 'ecommerce.tasks' })
    // A question naming the Lead Dialer goes to its own tools, unless the data set is the Lead Dialer's.
    expect(readAhead(tasks, 'how many tasks does the team have in the lead dialer', false)).toBeNull()
    expect(readAhead({ ...(tasks as object), key: 'dialer.imports' } as never, 'when was my lead dialer file imported', false)).toEqual({ what: 'dialer.imports' })
  })
})

describe('Metra reads the plain data set first', () => {
  it('reads it before the model is asked, hands it over as a lookup, and answers in one model turn', async () => {
    process.env.GROQ_API_KEY = 'test-key'
    const bodies: Body[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return sse([
        { choices: [{ delta: { content: 'You have **3** notes; the latest is "Call Acme back".' }, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 1500, completion_tokens: 20 } },
      ])
    }))
    const r = await answer(asker, [], 'what is in my notes?', () => undefined)

    expect(read).toHaveBeenCalledTimes(1)
    expect(bodies).toHaveLength(1) // one model turn
    const m = bodies[0].messages
    const call = m.find((x) => x.role === 'assistant' && x.tool_calls?.length)
    expect(call?.tool_calls?.[0]).toMatchObject({ id: 'call_ahead', function: { name: 'metriq_data', arguments: '{"what":"notes.my"}' } })
    expect(m.find((x) => x.role === 'tool' && x.tool_call_id === 'call_ahead')?.content).toContain('Read ahead by Metriq')
    // The question comes before the lookup, as if the model had asked for it.
    expect(m.findIndex((x) => x.role === 'user')).toBeLessThan(m.findIndex((x) => x.tool_call_id === 'call_ahead'))
    expect(r.tools).toEqual([expect.objectContaining({ name: 'metriq_data', args: { what: 'notes.my' }, ok: true })])
    expect(r.content).toContain('3')
    // The model that served the answer is the answer's own.
    expect(r.model).toBe(bodies[0].model)
  })

  it('METRA_PREFETCH=off: nothing is read before the model asks', async () => {
    process.env.GROQ_API_KEY = 'test-key'
    process.env.METRA_PREFETCH = 'off'
    vi.stubGlobal('fetch', vi.fn(async () => sse([{ choices: [{ delta: { content: 'Ok.' }, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 10, completion_tokens: 1 } }])))
    const r = await answer(asker, [], 'what is in my notes?', () => undefined)
    expect(read).not.toHaveBeenCalled()
    expect(r.tools).toEqual([])
  })

  it('a request to change something is not read ahead (the model asks what it needs)', async () => {
    process.env.GROQ_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async () => sse([{ choices: [{ delta: { content: 'Which note?' }, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } }])))
    await answer(asker, [], 'add a to-do from my notes for tomorrow', () => undefined)
    expect(read).not.toHaveBeenCalled()
  })
})

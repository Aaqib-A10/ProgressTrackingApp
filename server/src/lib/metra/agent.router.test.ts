import { afterEach, describe, expect, it, vi } from 'vitest'

// Two models (1 Dec 2026): a hard question goes to the stronger model (METRA_HARD_MODEL, Claude Haiku through
// OpenRouter), every other one to the fast model (gpt-oss-120b); a weak fast answer is answered again by the stronger
// model. The models are simulated streamed APIs; nothing reaches the network.
import { answer, isHard } from './agent'
import { resetModelBusy } from './llm'
import type { Asker } from './access'

const sse = (chunks: unknown[]) => new Response(new ReadableStream({
  start(c) {
    const enc = new TextEncoder()
    c.enqueue(enc.encode(chunks.map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n'))
    c.close()
  },
}), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
const says = (text: string) => sse([{ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } }])

const asker: Asker = { id: 'agent', name: 'Danyal Ahmed', role: 'MEMBER', companyId: 'company-1', departmentId: 'd1', departmentName: 'ITAD', kinds: ['ITAD'], principals: new Set(['u:agent']), sources: new Set(['DIALER_NOTE']) }
type Call = { url: string; body: { model: string; temperature?: number; parallel_tool_calls?: boolean; max_tokens?: number } }

function models(reply: (c: Call, n: number) => Response): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => { const c = { url, body: JSON.parse(String(init.body)) }; calls.push(c); return reply(c, calls.length) }))
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals(); resetModelBusy()
  for (const k of ['GROQ_API_KEY', 'METRA_HARD_MODEL', 'OPENROUTER_API_KEY', 'METRA_PREFETCH']) delete process.env[k]
})
const setUp = (hard = true) => {
  process.env.GROQ_API_KEY = 'test-fast'
  process.env.METRA_PREFETCH = 'off'
  if (hard) { process.env.METRA_HARD_MODEL = 'anthropic/claude-haiku-5.5'; process.env.OPENROUTER_API_KEY = 'test-strong' }
}

describe('which questions are hard', () => {
  it('two questions in one, judgement, a change, a long question: hard; a plain lookup: simple', () => {
    expect(isHard(asker, 'how many leads do we have in all, and how many open ones are not assigned to anyone?')).toBe('two questions in one')
    expect(isHard(asker, 'why did my calls drop this week?')).toBe('asks for judgement')
    expect(isHard(asker, 'compare this month with last month')).toBe('asks for judgement')
    expect(isHard(asker, 'add a to-do for tomorrow: call Acme')).toBe('asks for a change')
    expect(isHard(asker, 'how many leads do i have in total?')).toBe('')
    expect(isHard(asker, 'what is on my calendar this week?')).toBe('')
    expect(isHard(asker, 'mere tasks dikhao')).toBe('')
    // A question with a change word in it is still a question (31 of 202 were sent to the stronger model for that).
    expect(isHard(asker, 'how many listings did I add this month?')).toBe('')
    expect(isHard(asker, 'can you add a to-do for tomorrow: call Acme')).toBe('asks for a change')
  })
})

describe('the two models', () => {
  it('a hard question goes to the stronger model on OpenRouter, without the settings Claude does not take', async () => {
    setUp()
    const calls = models(() => says('Calls fell because two agents were on leave.'))
    const r = await answer(asker, [], 'why did my calls drop this week?', () => undefined)
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(calls[0].body.model).toBe('anthropic/claude-haiku-5.5')
    expect(calls[0].body.temperature).toBeUndefined()
    expect(calls[0].body.parallel_tool_calls).toBeUndefined()
    expect(calls[0].body.max_tokens).toBeGreaterThanOrEqual(4000)
    expect(r.model).toBe('anthropic/claude-haiku-5.5')
    expect(r.tier).toBe('hard: asks for judgement')
  })

  it('a simple question goes to the fast model, as before', async () => {
    setUp()
    const calls = models(() => says('You have 12 leads.'))
    const r = await answer(asker, [], 'hello, what can you do for me', () => undefined)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('api.groq.com')
    expect(calls[0].body.model).toBe('openai/gpt-oss-120b')
    expect(r.tier).toBe('simple')
  })

  it('a weak fast answer is answered again by the stronger model, and the person gets that one', async () => {
    setUp()
    const calls = models((c) => (c.body.model.startsWith('anthropic/') ? says('You have 2,500 leads.') : says("I couldn't find a count of your leads.")))
    const shown: string[] = []
    const r = await answer(asker, [], 'hello, what can you do for me', (e, d) => { if (e === 'status') shown.push(String(d)) })
    // The fast model gave up without looking anything up: it is told to look it up once, then the stronger model answers.
    expect(calls.map((c) => c.body.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-120b', 'anthropic/claude-haiku-5.5'])
    expect(r.content).toBe('You have 2,500 leads.')
    expect(r.tier).toBe('escalated: gave up')
    expect(shown).toContain('Checking with a stronger model')
    expect(r.tools.some((t) => t.name === 'stronger_model')).toBe(true)
  })

  it('when the stronger model refuses (402: no credit left), the fast model answers instead of the question failing', async () => {
    setUp()
    const calls = models((c) => (c.body.model.startsWith('anthropic/')
      ? new Response(JSON.stringify({ error: { message: 'This request would exceed your available credits', code: 402 } }), { status: 402 })
      : says('Calls fell because two agents were on leave.')))
    const r = await answer(asker, [], 'why did my calls drop this week?', () => undefined)
    expect(calls.map((c) => c.body.model)).toEqual(['anthropic/claude-haiku-5.5', 'openai/gpt-oss-120b'])
    expect(r.content).toBe('Calls fell because two agents were on leave.')
    expect(r.model).toBe('openai/gpt-oss-120b')
    // Left alone for a while: the next hard question goes straight to the fast model.
    await answer(asker, [], 'why did my calls drop last week?', () => undefined)
    expect(calls.slice(2).map((c) => c.body.model)).toEqual(['openai/gpt-oss-120b'])
  })

  it('with no stronger model set up, every question goes to the fast model', async () => {
    setUp(false)
    const calls = models(() => says("I couldn't find that."))
    const r = await answer(asker, [], 'why did my calls drop this week?', () => undefined)
    // Asked once more to look it up (it gave up without a lookup), never sent to another model.
    expect(calls).toHaveLength(2)
    expect(calls.every((c) => c.body.model === 'openai/gpt-oss-120b')).toBe(true)
    expect(r.content).toBe("I couldn't find that.")
    expect(r.tier).toBeUndefined()
  })
})

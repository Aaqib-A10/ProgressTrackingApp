import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { affordable, completeText, endpoints, refusedSays, resetModelBusy } from './llm'

const OR = 'https://openrouter.ai/api/v1'
const GROQ = 'https://api.groq.com/openai/v1'
const said = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`
const out = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': status === 200 ? 'text/event-stream' : 'application/json' } })
const credit = (left: number) => JSON.stringify({ error: { message: `This request requires more credits, or fewer max_tokens. You requested up to 1200 tokens, but can only afford ${left}.`, code: 402 } })

describe('Metra when the AI account is out of credit', () => {
  const env = { ...process.env }
  let calls: { url: string; body: { model: string; max_tokens?: number } }[] = []
  beforeEach(() => {
    resetModelBusy(); calls = []
    process.env.METRA_LLM_BASE_URL = OR
    process.env.METRA_LLM_API_KEY = 'or-test'
    process.env.METRA_MODEL = 'openai/gpt-oss-120b'
    process.env.METRA_FALLBACK_MODELS = ''
    delete process.env.METRA_BACKUP_ENDPOINTS
    delete process.env.GROQ_API_KEY
  })
  afterEach(() => { process.env = { ...env }; vi.unstubAllGlobals(); resetModelBusy() })
  const net = (answer: (url: string, body: { model: string; max_tokens?: number }) => Response) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => { const body = JSON.parse(init.body); calls.push({ url, body }); return answer(url, body) }))

  it('reads what is left from OpenRouter\'s answer, and says it in plain words', () => {
    expect(affordable(credit(641))).toBe(641)
    expect(affordable('nothing')).toBeNull()
    expect(refusedSays(402)).toMatch(/run out of credit/)
    expect(refusedSays(401)).toMatch(/refused its key/)
  })

  it('the free Groq models are the last backup when the server has a Groq key, once each', () => {
    expect(endpoints().map((e) => e.base)).toEqual([OR])
    process.env.GROQ_API_KEY = 'gq-test'
    expect(endpoints().map((e) => `${e.base}#${e.model}`)).toEqual([`${OR}#openai/gpt-oss-120b`, `${GROQ}#openai/gpt-oss-120b`, `${GROQ}#openai/gpt-oss-20b`])
    process.env.METRA_LLM_BASE_URL = GROQ
    expect(endpoints().map((e) => e.base)).toEqual([GROQ])
  })

  it('with some credit left it asks again for a shorter answer', async () => {
    net((_u, b) => (b.max_tokens && b.max_tokens > 700 ? out(402, credit(641)) : out(200, said('Yes, 4 in stock.'))))
    expect(await completeText([{ role: 'user', content: 'dell 6th gen sff?' }], 1200)).toBe('Yes, 4 in stock.')
    expect(calls.map((c) => c.body.max_tokens)).toEqual([1200, 621])
  })

  it('out of credit: Groq answers when the server has its key', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    net((u) => (u.startsWith(OR) ? out(402, credit(10)) : out(200, said('From Groq.'))))
    expect(await completeText([{ role: 'user', content: 'hi' }])).toBe('From Groq.')
    expect(calls.map((c) => c.url.startsWith(GROQ))).toEqual([false, true])
  })

  it('out of credit with no backup: a plain message, never the provider\'s raw answer', async () => {
    net(() => out(402, credit(10)))
    const e = await completeText([{ role: 'user', content: 'hi' }]).catch((x: Error) => x)
    expect((e as Error).message).toBe(refusedSays(402))
    expect((e as Error).message).not.toMatch(/openrouter_credits|max_tokens/)
  })

  it('the next question in the same minute says the same, not "busy, try again"', async () => {
    net(() => out(402, credit(10)))
    await completeText([{ role: 'user', content: 'hi' }]).catch(() => null)
    const e = await completeText([{ role: 'user', content: 'again' }]).catch((x: Error) => x)
    expect((e as Error).message).toBe(refusedSays(402))
    expect(calls).toHaveLength(1)
  })

  it('a Claude model is not asked for a short answer; the next model answers', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    process.env.METRA_MODEL = 'anthropic/claude-haiku-5.5'
    net((u) => (u.startsWith(OR) ? out(402, credit(641)) : out(200, said('From Groq.'))))
    expect(await completeText([{ role: 'user', content: 'hi' }])).toBe('From Groq.')
    expect(calls.map((c) => c.url.startsWith(GROQ))).toEqual([false, true])
  })
})

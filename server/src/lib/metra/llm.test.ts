import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { affordable, answerWait, BACKUP_BUSY, completeText, endpoints, refusedSays, resetModelBusy, streamChat } from './llm'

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

  const limited = (after: string) => new Response('{}', { status: 429, headers: { 'retry-after': after } })

  it('the free backup is busy: it waits for its minute, says so as it counts down, and answers', async () => {
    vi.useFakeTimers()
    try {
      process.env.GROQ_API_KEY = 'gq-test'
      const start = Date.now()
      net((u) => (u.startsWith(OR) ? out(402, credit(10)) : Date.now() - start < 40_000 ? limited('40') : out(200, said('Yes, 7 in stock.'))))
      const waits: number[] = []
      const run = (async () => { let t = ''; for await (const e of streamChat({ messages: [{ role: 'user', content: '1030?' }], wait: answerWait(), onWait: (s) => waits.push(s) })) if (e.type === 'delta') t += e.text; return t })()
      await vi.advanceTimersByTimeAsync(45_000)
      expect(await run).toBe('Yes, 7 in stock.')
      expect(waits).toEqual([41, 31, 21, 11, 1])
      expect(calls.filter((c) => c.url.startsWith(OR))).toHaveLength(1)
    } finally { vi.useRealTimers() }
  })

  const ask = async (o: Partial<Parameters<typeof streamChat>[0]> = {}) => { let t = ''; for await (const e of streamChat({ messages: [{ role: 'user', content: 'hi' }], ...o })) if (e.type === 'delta') t += e.text; return t }

  it('the turns of one answer share the waiting: it ends after it, never minute after minute', async () => {
    vi.useFakeTimers()
    try {
      process.env.GROQ_API_KEY = 'gq-test'
      net((u) => (u.startsWith(OR) ? out(402, credit(10)) : limited('40')))
      const start = Date.now(), wait = answerWait()
      let after = 0
      const run = (async () => { for (let i = 0; i < 3; i++) await expect(ask({ wait })).rejects.toThrow(BACKUP_BUSY); after = Date.now() - start })()
      await vi.advanceTimersByTimeAsync(400_000)
      await run
      expect(after).toBeGreaterThanOrEqual(40_000)
      expect(after).toBeLessThanOrEqual(90_000)
    } finally { vi.useRealTimers() }
  })

  it('a side call (a summary, a brief) does not wait for a busy model', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    net((u) => (u.startsWith(OR) ? out(402, credit(10)) : limited('20')))
    const start = Date.now()
    await expect(completeText([{ role: 'user', content: 'hi' }])).rejects.toThrow(BACKUP_BUSY)
    expect(Date.now() - start).toBeLessThan(2000)
  })

  it('credit runs out while the backup is busy from before: the backup is still waited for', async () => {
    vi.useFakeTimers()
    try {
      process.env.GROQ_API_KEY = 'gq-test'
      const start = Date.now()
      let credited = false
      net((u) => (u.startsWith(OR) ? (credited ? out(402, credit(10)) : limited('8')) : Date.now() - start < 20_000 ? limited('20') : out(200, said('From Groq.'))))
      await expect(ask()).rejects.toThrow(/busy/)
      credited = true
      await vi.advanceTimersByTimeAsync(9_000) // OpenRouter can be asked again, Groq cannot yet
      const run = ask({ wait: answerWait() })
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await run).toBe('From Groq.')
    } finally { vi.useRealTimers() }
  })

  it('the backup cannot be reached: not waited for, and not called busy', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    net((u) => { if (u.startsWith(OR)) return out(402, credit(10)); throw new TypeError('fetch failed') })
    const start = Date.now()
    await expect(ask({ wait: answerWait() })).rejects.toThrow(refusedSays(402))
    expect(Date.now() - start).toBeLessThan(2000)
  })

  it('stopped by the person while it waits: it ends at once', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    net((u) => (u.startsWith(OR) ? out(402, credit(10)) : limited('40')))
    const ctl = new AbortController(), start = Date.now()
    setTimeout(() => ctl.abort(), 100)
    await expect(ask({ wait: answerWait(), signal: ctl.signal })).rejects.toThrow('Stopped.')
    expect(Date.now() - start).toBeLessThan(2000)
    expect(calls).toHaveLength(3)
  })

  it('busy for longer than it waits: says to try again in a minute, not that credit is the reason', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    net((u) => (u.startsWith(OR) ? out(402, credit(10)) : limited('90')))
    const e = await completeText([{ role: 'user', content: 'hi' }]).catch((x: Error) => x)
    expect((e as Error).message).toBe(BACKUP_BUSY)
  })

  it('the backup is used up for the day: credit is what helps, and that is said', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    net((u) => (u.startsWith(OR) ? out(402, credit(10)) : limited('9000')))
    const e = await completeText([{ role: 'user', content: 'hi' }]).catch((x: Error) => x)
    expect((e as Error).message).toBe(refusedSays(402))
  })

  it('a question too big for the free models is not waited for: credit is what helps, and that is said', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    net((u) => (u.startsWith(OR) ? out(402, credit(10)) : out(413, '{"error":{"message":"Request too large: Limit 8000, Requested 8836"}}')))
    const e = await completeText([{ role: 'user', content: 'hi' }], 1200).catch((x: Error) => x)
    expect((e as Error).message).toBe(refusedSays(402))
    expect(calls).toHaveLength(3)
  })

  it('a Claude model is not asked for a short answer; the next model answers', async () => {
    process.env.GROQ_API_KEY = 'gq-test'
    process.env.METRA_MODEL = 'anthropic/claude-haiku-5.5'
    net((u) => (u.startsWith(OR) ? out(402, credit(641)) : out(200, said('From Groq.'))))
    expect(await completeText([{ role: 'user', content: 'hi' }])).toBe('From Groq.')
    expect(calls.map((c) => c.url.startsWith(GROQ))).toEqual([false, true])
  })
})

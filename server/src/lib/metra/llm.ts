/**
 * Metra's one service layer for the language model (ITAD update 12 Nov, section 5: "behind one service layer so
 * GPT or Claude can be chosen later"). It speaks the OpenAI-compatible chat API with streaming and tool calls,
 * which Groq (the default: openai/gpt-oss-120b), OpenAI and Anthropic's compatibility endpoint all serve.
 *
 * Env (server/.env):
 *   GROQ_API_KEY            the key (already used by the meeting note taker)
 *   METRA_MODEL             default openai/gpt-oss-120b
 *   METRA_LLM_BASE_URL      default https://api.groq.com/openai/v1  (OpenAI: https://api.openai.com/v1,
 *                           Claude: https://api.anthropic.com/v1/ with METRA_LLM_API_KEY and a Claude model id)
 *   METRA_LLM_API_KEY       overrides GROQ_API_KEY for another provider
 *   METRA_HARD_MODEL        a stronger model for hard questions (agent.ts isHard), e.g. anthropic/claude-haiku-5.5;
 *                           empty = every question goes to METRA_MODEL as before
 *   METRA_HARD_BASE_URL     where it is served, default https://openrouter.ai/api/v1
 *   METRA_HARD_API_KEY      its key, default OPENROUTER_API_KEY (or METRA_LLM_API_KEY when METRA_LLM_BASE_URL is the same)
 *
 * When Metra runs on another provider (OpenRouter) and the server also has GROQ_API_KEY, Groq's free models are the
 * last backup: an account out of credit (402) or refusing the key does not leave Metra without an answer.
 */

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export type LlmMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }

export const llmBase = () => (process.env.METRA_LLM_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, '')
export const llmKey = () => process.env.METRA_LLM_API_KEY || process.env.GROQ_API_KEY || ''
export const llmModel = () => process.env.METRA_MODEL || 'openai/gpt-oss-120b'
export const llmReady = (): boolean => !!llmKey()

/** The stronger model for hard questions, when one is set up with a key (null: every question uses METRA_MODEL). */
export function hardEndpoint(): { id: string; base: string; key: string; model: string } | null {
  const model = (process.env.METRA_HARD_MODEL ?? '').trim()
  if (!model) return null
  const base = (process.env.METRA_HARD_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '')
  const key = process.env.METRA_HARD_API_KEY || process.env.OPENROUTER_API_KEY || (base === llmBase() ? llmKey() : '')
  return key ? { id: `${base}#${model}`, base, key, model } : null
}
/** Claude models (through OpenRouter) take no temperature and think before answering, so they get room for both. */
const isClaude = (model: string) => /claude|^anthropic\//i.test(model)

export class LlmError extends Error { constructor(message: string, public status = 0) { super(message) } }

export type LlmEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool_calls'; calls: ToolCall[] }
  | { type: 'done'; finish: string | null; tokensIn: number; tokensOut: number; /** The model that served this turn. */ model: string; /** Prompt tokens the provider served from its cache (when it says). */ cached: number }

/**
 * The model that served the last turn, anywhere in the server. Two answers at once share it, so an answer takes its
 * own model from its turns' `done` events instead (agent.ts); this stays for anything that only wants a hint.
 */
export let modelUsed = ''

/**
 * Models to fall back on when the main one is rate limited (Groq limits each model separately, so a busy
 * gpt-oss-120b does not make gpt-oss-20b busy). METRA_FALLBACK_MODELS="a,b"; empty = no fallback.
 */
export const fallbackModels = (): string[] => (process.env.METRA_FALLBACK_MODELS ?? 'openai/gpt-oss-20b').split(',').map((s) => s.trim()).filter((m) => m && m !== llmModel())
/**
 * Where an answer can come from, in order: the main model, the other models on the same provider (Groq limits each
 * model separately), then backup servers on other providers, e.g. the team's own Ollama server:
 *   METRA_BACKUP_ENDPOINTS="http://ollama-host:11434/v1|gpt-oss:20b"   (base|model|key, comma-separated; key optional)
 * A busy (429), failing (5xx) or unreachable endpoint is skipped for a while, so nobody waits on it.
 */
interface Endpoint { id: string; base: string; key: string; model: string }
export function endpoints(): Endpoint[] {
  const main = [llmModel(), ...fallbackModels()].map((model) => ({ id: `${llmBase()}#${model}`, base: llmBase(), key: llmKey(), model }))
  const backups = (process.env.METRA_BACKUP_ENDPOINTS ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const [base, model, key] = s.split('|').map((x) => x?.trim())
    return { id: `${base}#${model}`, base: (base ?? '').replace(/\/+$/, ''), key: key || 'none', model: model ?? '' }
  }).filter((e) => e.base && e.model)
  // The free Groq models as the last backup, when Metra runs elsewhere and the server has a Groq key (the note taker's).
  const groq = (process.env.GROQ_API_KEY ?? '').trim()
  const groqBase = 'https://api.groq.com/openai/v1'
  const last = groq && llmBase() !== groqBase
    ? ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'].map((model) => ({ id: `${groqBase}#${model}`, base: groqBase, key: groq, model }))
    : []
  const all = [...main, ...backups, ...last]
  return all.filter((e, i) => all.findIndex((x) => x.id === e.id) === i)
}

/** OpenRouter's "can only afford 641" (tokens): what is left on the account for this answer. */
export function affordable(text: string): number | null {
  const m = /can only afford (\d+)/i.exec(text)
  return m ? Number(m[1]) : null
}

/**
 * How long one answer may wait for busy models, in all its turns together (Groq's free limit is counted by the minute,
 * and an answer takes two turns or more). Each wait takes from it. A call that brings none waits 5 seconds at most:
 * a summary, a brief or a tidied answer is not worth keeping a person waiting for.
 */
export interface WaitBudget { left: number }
export const answerWait = (): WaitBudget => ({ left: 90_000 })
/** Waits, or stops at once when the person stops the answer. */
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((ok) => {
  if (signal?.aborted) return ok()
  const end = () => { clearTimeout(t); signal?.removeEventListener('abort', end); ok() }
  const t = setTimeout(end, ms)
  signal?.addEventListener('abort', end)
})
/** Said when the paid account refuses us and the free backup is only busy: asking again soon does help. */
export const BACKUP_BUSY = 'Metra is on its free backup now, which takes only a few questions a minute. Please try again in a minute.'

/** In plain words, why no model would answer (never the provider's raw answer). */
export function refusedSays(status: number): string {
  if (status === 402) return 'Metra cannot answer now: the AI account it uses has run out of credit. Tell whoever runs Metriq.'
  if (status === 401 || status === 403) return 'Metra cannot answer now: the AI account refused its key. Tell whoever runs Metriq.'
  return ''
}

/** Endpoints that were busy or down recently, and until when (the next question goes straight to one that is free). */
const busyUntil = new Map<string, number>()
/** Endpoints that refused us (401/402/403) and are left alone for it, so a later question says why, not "busy". */
const refusedBy = new Map<string, number>()
/** Endpoints that could not be reached at all: waiting for them is not waiting for a limit to pass. */
const unreachable = new Set<string>()
let usedId = ''
/** Tests: forget which models were busy. */
export function resetModelBusy(): void { busyUntil.clear(); refusedBy.clear(); unreachable.clear() }

/** One streamed model turn. On a rate limit or an outage it moves to the next endpoint; when all are busy it waits (up to 30 s). */
export async function* streamChat(o: { messages: LlmMessage[]; tools?: ToolSpec[]; toolChoice?: 'auto' | 'none'; maxTokens?: number; signal?: AbortSignal; onWait?: (seconds: number) => void; /** The answer's shared waiting time (answerWait); none = 5 s at most. */ wait?: WaitBudget; /** Ask this model first (same provider), then the usual ones. */ model?: string; /** Ask only `model`, never the usual ones or their backups (follow-up suggestions must not use the answers' budget). */ alone?: boolean; /** A hard question: the stronger model first (METRA_HARD_MODEL), then the usual ones if it is busy or down. */ hard?: boolean }): AsyncGenerator<LlmEvent> {
  const strong = o.hard ? hardEndpoint() : null
  const own = o.model ? { id: `${llmBase()}#${o.model}`, base: llmBase(), key: llmKey(), model: o.model } : null
  const list = o.alone && own ? [own] : strong ? [strong, ...endpoints()] : own && o.model !== llmModel() ? [own, ...endpoints()] : endpoints()
  // An endpoint whose account can only pay for a shorter answer is asked again for that much (once).
  const cap = new Map<string, number>()
  const bodyFor = (e: { id: string; model: string }) => { const model = e.model; const most = cap.get(e.id); const size = (n: number) => (most ? Math.min(n, most) : n); return JSON.stringify({
    model, messages: o.messages, stream: true,
    ...(isClaude(model) ? { max_tokens: size(Math.max(4000, o.maxTokens ?? 1800)) } : { temperature: 0.2, max_completion_tokens: size(o.maxTokens ?? 1800), max_tokens: size(o.maxTokens ?? 1800) }),
    ...(o.tools?.length ? { tools: o.tools, tool_choice: o.toolChoice ?? 'auto', ...(isClaude(model) ? {} : { parallel_tool_calls: true }) } : {}),
    ...(/gpt-oss/.test(model) ? { reasoning_effort: process.env.METRA_REASONING || 'low' } : {}),
    stream_options: { include_usage: true },
  }) }
  let res: Response | null = null
  let refused = 0
  let used = list[0]
  // Models this very question is too big for: waiting does not help, so they are not asked again for it.
  const tooBig = new Set<string>()
  const budget = o.wait ?? { left: 5_000 }
  /** Only busy: it takes us and this question, once its limit has passed. */
  const worthWaiting = (e: Endpoint) => !tooBig.has(e.id) && !refusedBy.has(e.id) && !unreachable.has(e.id)
  for (let attempt = 0; attempt < list.length + 4; attempt++) {
    // The first endpoint that is not known to be busy; if all are, the one free soonest.
    if (o.signal?.aborted) throw new LlmError('Stopped.')
    const free = list.find((e) => !tooBig.has(e.id) && (busyUntil.get(e.id) ?? 0) <= Date.now())
    if (free) used = free
    else {
      // A model that is only busy is waited for; one that refused us (no credit) will not be better in a minute.
      const next = list.filter(worthWaiting).sort((a, b) => (busyUntil.get(a.id) ?? 0) - (busyUntil.get(b.id) ?? 0))[0]
      if (!next) break
      const wait = Math.max(500, (busyUntil.get(next.id) ?? 0) - Date.now())
      if (wait > budget.left) break
      used = next
      budget.left -= wait
      // Said again every 10 seconds: the person sees it count down, and the open answer is not taken for a dead one.
      for (let left = wait; left > 0 && !o.signal?.aborted; left -= 10_000) {
        o.onWait?.(Math.ceil(left / 1000))
        await pause(Math.min(left, 10_000), o.signal)
      }
      if (o.signal?.aborted) throw new LlmError('Stopped.')
    }
    // What stopped the last try (a refusal is said in plain words only when it was the last thing that happened).
    refused = 0
    // An endpoint gets 90 s to start answering (a local model may be loading); then it counts as down.
    const ctl = new AbortController()
    const stopTimer = setTimeout(() => ctl.abort(), 90_000)
    const onAbort = () => ctl.abort()
    o.signal?.addEventListener('abort', onAbort)
    try {
      res = await fetch(`${used.base}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${used.key}`, 'Content-Type': 'application/json' }, body: bodyFor(used), signal: ctl.signal })
    } catch (e) {
      if (o.signal?.aborted) throw e
      res = null
      busyUntil.set(used.id, Date.now() + 60_000) // unreachable: skip it for a minute
      unreachable.add(used.id)
      continue
    } finally {
      clearTimeout(stopTimer)
      o.signal?.removeEventListener('abort', onAbort)
    }
    unreachable.delete(used.id)
    // 413: this question is too big for that model's per-minute size limit (free Groq: 8K tokens); another can take it.
    if (res.status === 413) {
      await res.text().catch(() => '')
      res = null
      tooBig.add(used.id)
      continue
    }
    // 401/402/403: this provider will not serve us now (a wrong key, no credit left: OpenRouter answered 402 to the
    // stronger model on 1 Dec 2026). It is left alone for 10 minutes and the next model answers, so a hard question
    // falls back to the usual model instead of failing.
    if (res.status === 401 || res.status === 402 || res.status === 403) {
      const said = await res.text().catch(() => '')
      refused = res.status
      // Credit for a shorter answer is left: that answer is better than none.
      // (A Claude model thinks before it answers: a few hundred tokens would leave it empty, so it is not asked.)
      const left = res.status === 402 && !isClaude(used.model) ? affordable(said) : null
      if (left && left >= 300 && !cap.has(used.id)) { cap.set(used.id, left - 20); res = null; continue }
      // With another model to go to this one is left for 10 minutes; when it is the only one, for a minute (credit added
      // or a passing refusal must not keep Metra down).
      const others = list.some((e) => e.id !== used.id)
      busyUntil.set(used.id, Date.now() + (others ? 10 * 60_000 : 60_000))
      refusedBy.set(used.id, res.status)
      // eslint-disable-next-line no-console
      console.warn(`[metra] ${used.model} at ${used.base.replace(/^https?:\/\//, '')} refused (${res.status}): ${said.slice(0, 200)}`)
      res = null
      if (others) continue // another one is free, or only busy: the top of the loop picks it or waits
      break
    }
    if (res.status !== 429 && res.status < 500) break
    refusedBy.delete(used.id) // it takes our key and account again; it is only busy or down
    const ra = Number(res.headers.get('retry-after'))
    busyUntil.set(used.id, Date.now() + (Number.isFinite(ra) && ra > 0 ? ra * 1000 + 250 : 4000 * 2 ** Math.min(attempt, 3)))
    await res.text().catch(() => '')
    res = null
  }
  modelUsed = used.model
  usedId = used.id
  // eslint-disable-next-line no-console
  if (process.env.METRA_DEBUG) console.log(`[metra] answered by ${used.model} at ${used.base.replace(/^https?:\/\//, '')}`)
  if (res?.ok) refusedBy.delete(used.id)
  // Nothing answered: if the models were left alone because they refused us, say that (not "busy, try in a minute").
  const why = refused || (!res ? list.map((e) => ((busyUntil.get(e.id) ?? 0) > Date.now() ? refusedBy.get(e.id) : undefined)).find(Boolean) ?? 0 : 0)
  // The paid account refused us, but a backup is only busy for a moment: that is what the person can act on.
  const soon = list.some((e) => worthWaiting(e) && (busyUntil.get(e.id) ?? 0) > Date.now() && (busyUntil.get(e.id) ?? 0) - Date.now() <= 2 * 60_000)
  if (!res && why && soon) throw new LlmError(BACKUP_BUSY, 429)
  if (!res && why) throw new LlmError(refusedSays(why), why)
  if (!res || !res.ok || !res.body) {
    const t = res ? (await res.text().catch(() => '')).slice(0, 300) : ''
    throw new LlmError(!res || res.status === 429 ? 'The AI model is busy (rate limit). Try again in a minute.' : `The AI model answered ${res?.status ?? 'nothing'}${t ? `: ${t}` : ''}`, res?.status ?? 0)
  }

  const calls = new Map<number, ToolCall>()
  let finish: string | null = null, tokensIn = 0, tokensOut = 0, cached = 0
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') continue
      type Usage = { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
      let j: { choices?: { delta?: { content?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[]; usage?: Usage; x_groq?: { usage?: Usage; error?: { message?: string } }; error?: { message?: string; code?: string } }
      try { j = JSON.parse(data) } catch { continue }
      // An error sent inside the stream (Groq does this for limits hit mid-answer): mark the model busy and report it.
      const streamErr = j.error ?? j.x_groq?.error
      if (streamErr) {
        busyUntil.set(usedId, Date.now() + 20_000)
        throw new LlmError(`The AI model stopped: ${streamErr.message ?? 'error'}`, 429)
      }
      const u = j.usage ?? j.x_groq?.usage
      if (u) { tokensIn = u.prompt_tokens ?? tokensIn; tokensOut = u.completion_tokens ?? tokensOut; cached = u.prompt_tokens_details?.cached_tokens ?? cached }
      const c = j.choices?.[0]
      if (!c) continue
      if (c.delta?.content) yield { type: 'delta', text: c.delta.content }
      for (const tc of c.delta?.tool_calls ?? []) {
        const cur = calls.get(tc.index) ?? { id: '', type: 'function' as const, function: { name: '', arguments: '' } }
        if (tc.id) cur.id = tc.id
        if (tc.function?.name) cur.function.name += tc.function.name
        if (tc.function?.arguments) cur.function.arguments += tc.function.arguments
        calls.set(tc.index, cur)
      }
      if (c.finish_reason) finish = c.finish_reason
    }
  }
  if (calls.size) yield { type: 'tool_calls', calls: [...calls.values()].map((c, i) => ({ ...c, id: c.id || `call_${i}` })) }
  yield { type: 'done', finish, tokensIn, tokensOut, model: used.model, cached }
}

/** A short non-streamed answer (titles, the daily brief). */
export async function completeText(messages: LlmMessage[], maxTokens = 600, signal?: AbortSignal): Promise<string> {
  let out = ''
  for await (const e of streamChat({ messages, maxTokens, signal })) if (e.type === 'delta') out += e.text
  return out.trim()
}

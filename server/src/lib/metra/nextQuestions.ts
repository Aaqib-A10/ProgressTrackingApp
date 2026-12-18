import type { Asker } from './access'
import { readable } from './catalog'
import { streamChat } from './llm'
import { isRomanUrdu } from './talk'

/**
 * Three questions the person may want to ask next, shown as buttons under an answer (like the starter questions of a
 * new chat). They are asked of a small fast model alone (METRA_NEXT_MODEL, gpt-oss-20b by default), never the models
 * that answer or their backups, after the answer is shown, so the answer never waits for them and they never use the
 * answers' budget. When that model is busy or missing there are simply no buttons.
 * METRA_NEXT=off switches them off. Anything that goes wrong gives no buttons, never an error.
 */
export async function nextQuestions(a: Asker, question: string, answer: string, signal?: AbortSignal): Promise<string[]> {
  if (process.env.METRA_NEXT === 'off' || !answer.trim()) return []
  const sets = readable(a).map((e) => e.label)
  const tongue = isRomanUrdu(question) ? 'Roman Urdu (Urdu in English letters)' : 'the language of the question'
  const ask = [
    `The person asked: "${question.slice(0, 300)}"`,
    `The answer began: "${answer.replace(/\s+/g, ' ').slice(0, 700)}"`,
    `What this person can look up in Metriq: ${[...new Set(sets)].slice(0, 60).join('; ')}.`,
    `Write the 3 questions this person is most likely to ask next about their own Metriq data: each a different follow-up (a closer look at something in the answer, the same for another period or person, what to do about it), each under 70 characters, in ${tongue}, answerable from what they can look up. One question per line, no numbering, nothing else.`,
  ].join('\n\n')
  const ctl = new AbortController()
  const stop = () => ctl.abort()
  signal?.addEventListener('abort', stop)
  const timer = setTimeout(stop, 8000)
  let out = ''
  try {
    for await (const e of streamChat({ messages: [{ role: 'system', content: 'You suggest short follow-up questions for a work assistant. Answer with the questions only.' }, { role: 'user', content: ask }], maxTokens: 400, signal: ctl.signal, model: process.env.METRA_NEXT_MODEL || 'openai/gpt-oss-20b', alone: true })) {
      if (e.type === 'delta') out += e.text
    }
  } catch { return [] } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
  return pickQuestions(out, question)
}

/** The lines that are usable questions: short, a question, not the one just asked, no duplicates; at most three. */
export function pickQuestions(text: string, asked: string): string[] {
  const same = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const seen = new Set([same(asked)])
  const out: string[] = []
  for (const raw of text.split('\n')) {
    const q = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/^["']|["']$/g, '').replace(/\*\*/g, '').trim()
    if (q.length < 6 || q.length > 90 || !/[?؟]$/.test(q) || /[<>[\]{}]|https?:/i.test(q)) continue
    if (seen.has(same(q))) continue
    seen.add(same(q))
    out.push(q)
    if (out.length === 3) break
  }
  return out
}

/**
 * The Social workspace: who did how much in a period, from what happened to the posts.
 *
 * Every step of a post leaves an event (lib/social/flow.ts names them). From those:
 *
 *   posts created      = CREATED by the person
 *   briefs given       = BRIEFED by the person (a post handed to a designer)
 *   designs delivered  = DELIVERED by the person (the creative of a round said ready)
 *   sent for approval  = SUBMITTED by the person
 *   reviews done       = APPROVED or CHANGES by the person, on a post that was sent for approval
 *   sent back          = CHANGES whose subject is the person (what they sent for approval came back), and the
 *                        designer whose creative has to be made again (a BRIEFED marked `redo`)
 *   approved           = APPROVED whose subject is the person (their work was approved; approving again what
 *                        changed after approval is not counted a second time)
 *   published          = PUBLISHED by the person
 *   time to design     = from a BRIEFED naming the person to their DELIVERED of the same post
 *   on time            = of those deliveries with a due date, the ones made by it
 *   time to approve    = from a SUBMITTED to the APPROVED or CHANGES that answered it, for whoever answered
 *
 * No database here: the controller hands over the events (those of the period, and the ones before
 * that the times are measured from).
 */

export type EventType = 'CREATED' | 'BRIEFED' | 'DELIVERED' | 'SUBMITTED' | 'APPROVED' | 'CHANGES' | 'SCHEDULED' | 'PUBLISHED' | 'EDITED' | 'MOVED'

export interface WorkEvent {
  postId: string | null
  type: string
  actorId: string
  subjectId: string | null
  at: Date
  /** From a project where the reader sees only their own work: the rows of other people are left out. */
  ownOnly?: boolean
  /**
   * BRIEFED: when the design is due; `redo` when it is the same designer asked to make it again after "changes needed".
   * APPROVED: `direct` when it was approved without being sent for approval; `again` when it is what changed
   * after approval that was approved (the same post, not a second approval of someone's work).
   */
  data?: { dueAt?: string | null; direct?: boolean; redo?: boolean; again?: boolean } | null
}

export interface PersonWork {
  userId: string
  created: number
  briefed: number
  delivered: number
  submitted: number
  reviews: number
  sentBack: number
  approved: number
  published: number
  /** Hours from the brief to the delivery, on average (null: nothing to measure). */
  designHours: number | null
  /** Hours from "sent for approval" to the answer, on average, for the reviews this person did. */
  reviewHours: number | null
  /** Deliveries that had a due date, and how many of them were on time. */
  dueCount: number
  onTime: number
  onTimeRate: number | null
}

export interface WorkTotals {
  created: number; briefed: number; delivered: number; submitted: number; reviews: number; sentBack: number; approved: number; published: number
  designHours: number | null
  reviewHours: number | null
  onTimeRate: number | null
}

const HOUR = 3600000
// Hours, to the thousandth (a few seconds): to one decimal, an approval given in 3 minutes read as "6 min" (0.1 h).
const avg = (list: number[]): number | null => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 1000) / 1000 : null)

/**
 * The work of a period. `events` holds every event of the posts concerned up to the period's end,
 * oldest first or not; only the ones dated inside [from, to) are counted, the earlier ones are what
 * the times are measured from.
 */
export function workOf(events: WorkEvent[], from: Date, to: Date, readerId?: string): { people: PersonWork[]; totals: WorkTotals } {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime())
  const inside = (e: WorkEvent) => e.at >= from && e.at < to
  const rows = new Map<string, PersonWork & { design: number[]; review: number[] }>()
  const blank = (userId: string) => ({ userId, created: 0, briefed: 0, delivered: 0, submitted: 0, reviews: 0, sentBack: 0, approved: 0, published: 0, designHours: null, reviewHours: null, dueCount: 0, onTime: 0, onTimeRate: null, design: [] as number[], review: [] as number[] })
  const row = (e: WorkEvent, userId: string) => {
    // Someone else's row, in a project where the reader sees only their own work: counted nowhere.
    if (e.ownOnly && userId !== readerId) return blank(userId)
    let r = rows.get(userId)
    if (!r) {
      r = blank(userId)
      rows.set(userId, r)
    }
    return r
  }
  // The open brief and the open request for approval of each post, as the events go by.
  const brief = new Map<string, WorkEvent>()
  const asked = new Map<string, WorkEvent>()
  const sentBackTo = new Map<string, string | null>()
  for (const e of sorted) {
    const post = e.postId
    const counts = inside(e)
    switch (e.type) {
      case 'CREATED':
        if (counts) row(e, e.actorId).created++
        break
      case 'BRIEFED':
        if (counts) {
          if (!e.data?.redo) row(e, e.actorId).briefed++
          // The designer's creative came back too (once: not again when they are the one who had sent it).
          else if (e.subjectId && !(post && sentBackTo.get(post) === e.subjectId)) row(e, e.subjectId).sentBack++
        }
        if (post) brief.set(post, e)
        break
      case 'DELIVERED': {
        const b = post ? brief.get(post) : undefined
        if (counts) {
          const r = row(e, e.actorId)
          r.delivered++
          if (b && b.subjectId === e.actorId) {
            r.design.push((e.at.getTime() - b.at.getTime()) / HOUR)
            const due = b.data?.dueAt ? new Date(b.data.dueAt) : null
            if (due && !Number.isNaN(due.getTime())) {
              r.dueCount++
              if (e.at <= due) r.onTime++
            }
          }
        }
        if (post) brief.delete(post)
        break
      }
      case 'SUBMITTED':
        if (counts) row(e, e.actorId).submitted++
        if (post) asked.set(post, e)
        break
      case 'APPROVED':
      case 'CHANGES': {
        const a = post ? asked.get(post) : undefined
        if (counts) {
          // A review is an answer to a request; approving one's own draft straight away is not one.
          if (a && !e.data?.direct) {
            const r = row(e, e.actorId)
            r.reviews++
            r.review.push((e.at.getTime() - a.at.getTime()) / HOUR)
          }
          if (e.subjectId) {
            if (e.type === 'CHANGES') row(e, e.subjectId).sentBack++
            else if (!e.data?.again) row(e, e.subjectId).approved++
          }
          // No one else to name: whoever runs the project approved a post of their own. It is an approved
          // post all the same (or "approved" would stay at 0 for a lead who writes and approves alone).
          else if (e.type === 'APPROVED' && !e.data?.again) row(e, e.actorId).approved++
        }
        if (post) {
          asked.delete(post)
          if (e.type === 'CHANGES') sentBackTo.set(post, e.subjectId)
          else sentBackTo.delete(post)
        }
        break
      }
      case 'PUBLISHED':
        if (counts) row(e, e.actorId).published++
        break
    }
  }
  const people: PersonWork[] = []
  const design: number[] = []
  const review: number[] = []
  let due = 0
  let onTime = 0
  for (const r of rows.values()) {
    const { design: d, review: v, ...rest } = r
    design.push(...d)
    review.push(...v)
    due += r.dueCount
    onTime += r.onTime
    people.push({ ...rest, designHours: avg(d), reviewHours: avg(v), onTimeRate: r.dueCount ? r.onTime / r.dueCount : null })
  }
  const sum = (k: 'created' | 'briefed' | 'delivered' | 'submitted' | 'reviews' | 'sentBack' | 'approved' | 'published') => people.reduce((n, p) => n + p[k], 0)
  return {
    people,
    totals: {
      created: sum('created'), briefed: sum('briefed'), delivered: sum('delivered'), submitted: sum('submitted'), reviews: sum('reviews'),
      sentBack: sum('sentBack'), approved: sum('approved'), published: sum('published'),
      designHours: avg(design), reviewHours: avg(review), onTimeRate: due ? onTime / due : null,
    },
  }
}

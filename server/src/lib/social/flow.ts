/**
 * The Social workspace: the stages of a post and who may take which step (docs/PLAN-2026-12-social.md).
 *
 *   Draft → In design → In review → Changes needed → Approved → Scheduled → Published
 *
 * No database here: the controllers ask `stepsFor` what a person may do with a post, and the screens
 * show exactly those steps as buttons.
 */

export const STAGES = ['DRAFT', 'DESIGN', 'REVIEW', 'CHANGES', 'APPROVED', 'SCHEDULED', 'PUBLISHED'] as const
export type Stage = (typeof STAGES)[number]
export const FORMATS = ['IMAGE', 'CAROUSEL', 'VIDEO', 'REEL', 'STORY', 'TEXT', 'LINK'] as const
export type Format = (typeof FORMATS)[number]
export const ROLES = ['MANAGER', 'MEMBER', 'VIEWER'] as const
export type SocialRole = (typeof ROLES)[number]
export const JOBS = ['SOCIAL', 'DESIGN', 'REVIEW'] as const
export type SocialJob = (typeof JOBS)[number]
export const PILLAR_COLORS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'teal'] as const

export const STAGE_LABEL: Record<Stage, string> = {
  DRAFT: 'Draft', DESIGN: 'In design', REVIEW: 'In review', CHANGES: 'Changes needed', APPROVED: 'Approved', SCHEDULED: 'Scheduled', PUBLISHED: 'Published',
}
export const isStage = (s: string): s is Stage => (STAGES as readonly string[]).includes(s)
/** A stage a post waits in before it is approved. */
export const beforeApproval = (s: Stage) => s === 'DRAFT' || s === 'DESIGN' || s === 'REVIEW' || s === 'CHANGES'

/**
 * A step someone takes with a post.
 *   BRIEF    hand it to a designer (or to another one)
 *   READY    the creative of this round is ready
 *   SUBMIT   send it for approval, to a chosen person
 *   APPROVE  approve it (or approve what changed after approval)
 *   CHANGES  ask for changes, with a note
 *   SCHEDULE set, or move, the time it goes out
 *   PUBLISH  it is live
 *   REOPEN   take it back to Draft
 */
export const STEPS = ['BRIEF', 'READY', 'SUBMIT', 'APPROVE', 'CHANGES', 'SCHEDULE', 'PUBLISH', 'REOPEN'] as const
export type Step = (typeof STEPS)[number]

export interface FlowActor { id: string; role: SocialRole | null }
export interface FlowPost {
  stage: Stage
  designerId: string | null
  reviewerId: string | null
  approvedById: string | null
  changedAfterApproval: boolean
  /** The designer already said this round's creative is ready. */
  designReady?: boolean
  archived: boolean
  /** The project is not archived. */
  active: boolean
}

const works = (a: FlowActor) => a.role === 'MANAGER' || a.role === 'MEMBER'

/** The steps this person may take with this post now. */
export function stepsFor(a: FlowActor, p: FlowPost): Step[] {
  if (!a.role || !p.active || p.archived) return []
  const out: Step[] = []
  const manager = a.role === 'MANAGER'
  const asked = p.stage === 'REVIEW' && !!p.reviewerId && p.reviewerId === a.id
  if (works(a)) {
    if (p.stage === 'DRAFT' || p.stage === 'DESIGN' || p.stage === 'CHANGES') out.push('BRIEF')
    // Once per round: pressed again it would count a second delivered design and tell the writer twice.
    if ((p.stage === 'DESIGN' || p.stage === 'CHANGES') && !!p.designerId && !p.designReady) out.push('READY')
    if (beforeApproval(p.stage)) out.push('SUBMIT')
  }
  // Approving: the person it was sent to, or whoever runs the project (who may also approve without a review).
  if (asked || (manager && beforeApproval(p.stage))) out.push('APPROVE')
  // What changed after approval is approved again by whoever approved it, or whoever runs the project.
  else if (p.changedAfterApproval && (p.stage === 'APPROVED' || p.stage === 'SCHEDULED') && (manager || p.approvedById === a.id)) out.push('APPROVE')
  if (p.stage === 'REVIEW' && (asked || manager)) out.push('CHANGES')
  if (works(a)) {
    if (p.stage === 'APPROVED' || p.stage === 'SCHEDULED') out.push('SCHEDULE', 'PUBLISH')
    // Taking a post back: anyone who works in it while it is on its way; only whoever runs it once it was approved.
    if (p.stage === 'DESIGN' || p.stage === 'REVIEW' || p.stage === 'CHANGES' || (manager && p.stage !== 'DRAFT')) out.push('REOPEN')
  }
  return out
}

/** The stage a step leaves a post in. */
export function stageAfter(step: Step, p: Pick<FlowPost, 'stage'>): Stage {
  switch (step) {
    case 'BRIEF': return 'DESIGN'
    case 'READY': return p.stage
    case 'SUBMIT': return 'REVIEW'
    case 'APPROVE': return p.stage === 'SCHEDULED' ? 'SCHEDULED' : 'APPROVED'
    case 'CHANGES': return 'CHANGES'
    case 'SCHEDULE': return 'SCHEDULED'
    case 'PUBLISH': return 'PUBLISHED'
    case 'REOPEN': return 'DRAFT'
  }
}

/** The step that moves a post to a stage (a card dropped on a column of the board), if one does. */
export function stepTo(target: Stage, p: Pick<FlowPost, 'stage'>): Step | null {
  if (target === p.stage) return null
  switch (target) {
    case 'DRAFT': return 'REOPEN'
    case 'DESIGN': return 'BRIEF'
    case 'REVIEW': return 'SUBMIT'
    case 'CHANGES': return 'CHANGES'
    case 'APPROVED': return 'APPROVE'
    case 'SCHEDULED': return 'SCHEDULE'
    case 'PUBLISHED': return 'PUBLISH'
  }
}

/** May this person change the words, the accounts and the creative of the post? */
export function mayEdit(a: FlowActor, p: Pick<FlowPost, 'active' | 'archived'>): boolean {
  return works(a) && p.active && !p.archived
}

/** Fields that, changed after approval, mark the post "changed after approval". */
export const APPROVED_FIELDS = ['caption', 'hashtags', 'firstComment', 'link', 'format'] as const

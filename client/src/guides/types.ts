import type { LucideIcon } from 'lucide-react'

/**
 * The guides: one for each part of Metriq, written for someone who has never opened that part.
 *
 * How the text is written (server/src/test/guides.test.ts holds every guide to it):
 * - Plain words and short sentences, said to "you". No markdown.
 * - A name that is on the screen (a button, a tab, a menu item, a field) is written in double quotes exactly as the
 *   screen writes it: Press "New project". The page draws these in bold, and the check looks each one up in the
 *   screens' own code, so a guide cannot name a button that is not there.
 * - `to` is the address of a screen, as the menu has it (/app/...). The page offers "Open ..." only to a person who
 *   has that screen in their menu.
 */

export type GuideTone = 'indigo' | 'sky' | 'emerald' | 'amber' | 'rose' | 'violet'

export interface GuideSection {
  /** What the person wants to do: "Log your day", "Send a post for approval". */
  title: string
  /** One to three sentences: what this is and when it is used. */
  text?: string
  /** The steps, in order. Each is one action. */
  steps?: string[]
  /** The screen it happens on. */
  to?: string
  /** Who can do it, when it is not everyone who sees the part: "Team Leads and Super Admins". */
  who?: string
}

export interface Guide {
  /** Its name in the address: /app/guide/<id>. Small letters and dashes. */
  id: string
  /** The name of the part, as the menu writes it. */
  title: string
  icon: LucideIcon
  tone: GuideTone
  /**
   * The screens this guide explains, as the menu has them. A person is offered the guide when at least one of them
   * is in their menu, and the Help button opens it on these screens (the longest match wins).
   */
  paths: string[]
  /**
   * Screens that also decide who is offered this guide, but whose own guide is another one (the guide to setting up
   * a company is offered to whoever has Users in their menu; the guide of that screen is Admin).
   */
  seenWith?: string[]
  /** For everyone, whatever their menu holds (the first-day guide, Settings). */
  always?: boolean
  /** One sentence for the list of guides: what the part is for. */
  summary: string
  /** Two to four sentences: what it is for, and what it takes the place of. */
  what: string
  /** Who uses it, and what each kind of person sees. */
  who: string
  /** What has to be in place before the first use, for whoever runs the company or the team. */
  setup?: GuideSection
  /** How it is used, one task at a time. */
  sections: GuideSection[]
  /** Good to know: limits, what is saved by itself, what cannot be undone. */
  tips?: string[]
  /** Questions people ask. */
  faq?: { q: string; a: string }[]
}

import { GrowthView } from './GrowthView'

/** /app/social/growth — the growth of every social account the person can see, project by project. */
export default function SocialGrowth() {
  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <div>
        <h1 className="text-headline-lg text-ink">Growth</h1>
        <p className="text-body-md text-ink-muted">Followers gained on every account, for the period picked at the top of the page, against the period before.</p>
      </div>
      <GrowthView />
    </div>
  )
}

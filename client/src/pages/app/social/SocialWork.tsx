import { useState } from 'react'
import { PostWindow } from './PostWindow'
import { WorkView } from './WorkView'

/** /app/social/work — who did how much on the social posts, across every project the person is in. */
export default function SocialWork() {
  const [postId, setPostId] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <div>
        <h1 className="text-headline-lg text-ink">Team Work</h1>
        <p className="text-body-md text-ink-muted">Posts started, designs delivered, approvals and what went live, person by person, for the period picked at the top of the page.</p>
      </div>
      <WorkView refresh={tick} onOpenPost={(id) => setPostId(id)} />
      {postId && <PostWindow key={postId} postId={postId} onClose={() => setPostId(null)} onChanged={() => setTick((n) => n + 1)} onOpen={setPostId} />}
    </div>
  )
}

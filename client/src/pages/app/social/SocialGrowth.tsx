import { GrowthView } from './GrowthView'
import { CreatePost, NoProject, PageHead, ProjectSelect, usePickedProject } from './suiteUi'
import { PostWindow } from './PostWindow'

/**
 * /app/social/growth — the dashboard of the Social workspace: the accounts together (followers, growth, posts
 * that went out, the best account, what needs attention) for the period picked at the top of the page, against
 * the period before. Every project, or one.
 */
export default function SocialGrowth() {
  const picked = usePickedProject({ all: true })
  const postId = picked.params.get('post')
  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <PageHead title="Dashboard" hint="Every social account together, for the period picked at the top of the page, against the period before.">
        <ProjectSelect picked={picked} all />
        <CreatePost picked={picked} onCreated={(p) => picked.set({ post: p.id })} />
      </PageHead>
      {NoProject({ picked }) ?? <GrowthView key={picked.slug} slug={picked.slug || null} />}
      {postId && <PostWindow key={postId} postId={postId} project={picked.project} onClose={() => picked.set({ post: null })} onChanged={() => undefined} onOpen={(id) => picked.set({ post: id })} />}
    </div>
  )
}

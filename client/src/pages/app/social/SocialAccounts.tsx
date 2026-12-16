import { Link } from 'react-router-dom'
import { Settings2 } from 'lucide-react'
import { Card } from '../../../components/ui/Card'
import { Accounts } from './Connect'
import { NetworkMark, accountName, linkBtn, networkLabel } from './socialUi'
import { NoProject, PageHead, ProjectSelect, usePickedProject } from './suiteUi'

/**
 * /app/social/accounts — the accounts of a project on the networks: add one, sign in to it so Metriq reads its
 * numbers and can post on it, read it now, pause it. It is the box that sits in a project's settings, on a
 * screen of its own, so the accounts of any project are one click away.
 */
export default function SocialAccounts() {
  const picked = usePickedProject()
  const { project, slug } = picked
  const live = (project?.accounts ?? []).filter((a) => a.status === 'ACTIVE')
  const linked = live.filter((a) => a.link.connected)
  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <PageHead title="Social Accounts" hint="The accounts of a project on the networks, and which of them Metriq reads and posts on.">
        <ProjectSelect picked={picked} />
        {slug && <Link to={`/app/social/p/${encodeURIComponent(slug)}?view=settings`} className={linkBtn}><Settings2 size={15} /> Project settings</Link>}
      </PageHead>
      {NoProject({ picked }) ?? (!project ? <div className="skeleton h-64 w-full" /> : (
        <>
          {live.length > 0 && (
            <Card>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <p className="text-body-md text-ink"><b className="font-semibold tabular-nums">{live.length}</b> account{live.length === 1 ? '' : 's'} · <b className="font-semibold tabular-nums">{linked.length}</b> connected{project.connect ? '' : ' (connecting is switched off for the company)'}</p>
                <span className="flex flex-wrap items-center gap-2">
                  {live.map((a) => (
                    <span key={a.id} title={`${networkLabel(a.platform)} · ${accountName(a)}${a.link.connected ? (a.link.reconnect ? ' · sign in again' : ' · connected') : ''}`}><NetworkMark platform={a.platform} size={28} live={a.link.connected && !a.link.reconnect} liveLabel="connected" className="rounded-full" /></span>
                  ))}
                </span>
              </div>
            </Card>
          )}
          <Accounts project={project} can={project.me.manages} onReload={picked.reload} />
        </>
      ))}
    </div>
  )
}

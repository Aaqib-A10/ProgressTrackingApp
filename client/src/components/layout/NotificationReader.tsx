import { ExternalLink } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../projects/pmUi'

/**
 * On a phone, a notification opens here first (Dec 2026, asked by the marketing team): the whole comment or
 * note can be read in a pop-up, where opening the task, file or post (an editor that is hard to use on a
 * small screen) is one more tap. On a wider screen a notification still opens its page at once.
 */

/** A phone-sized screen, checked when the notification is tapped. */
export const smallScreen = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches

export function NotificationReader({ n, onOpen, onClose }: { n: { title: string; body: string; link?: string | null; createdAt?: string }; onOpen: () => void; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={n.title} size="md"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Close</Button>
        {n.link && <Button leadingIcon={<ExternalLink size={15} />} onClick={onOpen}>Open</Button>}
      </>}>
      {n.createdAt && <p className="mb-2 text-body-sm text-ink-muted">{fmtDateTime(n.createdAt)}</p>}
      <p className="whitespace-pre-wrap text-body-md text-ink [overflow-wrap:anywhere]">{n.body || 'No more to read here.'}</p>
    </Modal>
  )
}

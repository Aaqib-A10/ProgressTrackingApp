import { pieceSizeFor, sendInPieces } from './pieces'
import { api, ApiError } from './api'
import { onLive, type LivePoke } from './live'
import { holdUpdates } from './silentUpdate'

export type Presence = 'online' | 'away' | 'offline' | 'busy'
export type ConversationType = 'DIRECT' | 'GROUP' | 'PROJECT'

export interface ConversationListItem {
  id: string
  type: ConversationType
  title: string
  /** "Message yourself": a direct chat with only me in it. */
  self?: boolean
  projectKey: string | null
  color: string | null
  archived: boolean
  memberCount: number
  other: { id: string; name: string; presence: Presence } | null
  lastMessage: { body: string; userName: string; createdAt: string; mine: boolean } | null
  lastMessageAt: string
  unread: number
  muted: boolean
  mutedUntil: string | null
  /** I pinned this chat to the top of my list (only I see it). */
  pinned?: boolean
  pinnedAt?: string | null
}

export interface ConversationDetail {
  id: string
  type: ConversationType
  title: string
  self?: boolean
  name: string | null
  project: { key: string; name: string; color: string } | null
  canManage: boolean
  canChangePicture?: boolean
  /** Who last changed the picture, and when. */
  picture?: { by: string; at: string | null } | null
  muted: boolean
  mutedUntil: string | null
  pinned?: boolean
  members: { id: string; name: string; email: string; isAdmin: boolean; presence: Presence; lastReadSeq: number }[]
}

export interface ChatMessage {
  id: string
  seq: number
  conversationId: string
  user: { id: string; name: string }
  body: string
  deleted: boolean
  mentions: string[]
  replyTo: { id: string; userName: string; body: string } | null
  task: { code: string; title: string; projectKey: string; projectName: string; color: string; status: string; done: boolean; dueAt: string | null; overdue: boolean } | null
  file: { name: string | null; size: number | null; mime: string | null; url: string } | null
  call: { id: string; video: boolean; active: boolean; startedAt: string; endedAt: string | null; durationSec: number | null; joinedCount: number } | null
  /** "Meeting notes are ready" card. */
  notes: { callId: string } | null
  /** A line from the app itself, e.g. "picture" = changed the channel picture. */
  system?: string | null
  reactions: { emoji: string; userIds: string[] }[]
  editedAt: string | null
  createdAt: string
}

export interface MessagesResponse {
  messages: ChatMessage[]
  changed: ChatMessage[]
  hasMore: boolean
  typing: string[]
  reads: { userId: string; lastReadSeq: number }[]
  serverTime: string
  /** Goes up whenever the pinned messages change; `pins` comes only when they changed since the version sent. */
  pinsVersion?: number
  pins?: PinnedMessage[]
}

/** A message pinned in a chat (everyone in the chat sees it), the one pinned last first. */
export interface PinnedMessage {
  id: string
  seq: number
  user: { id: string; name: string }
  body: string
  createdAt: string
  pinnedAt: string
  pinnedBy: { id: string; name: string } | null
}

/** Chats one person can pin, and messages one chat can pin (the server says so too). */
export const MAX_PINNED_CHATS = 10
export const MAX_PINNED_MESSAGES = 20

export interface ChatUser { id: string; name: string; email: string; department: string | null; presence: Presence }

export const chatApi = {
  conversations: () => api.get<{ conversations: ConversationListItem[] }>('/chat/conversations'),
  conversation: (id: string) => api.get<{ conversation: ConversationDetail }>(`/chat/conversations/${id}`),
  openDirect: (userId: string) => api.post<{ conversation: { id: string } }>('/chat/conversations', { type: 'DIRECT', userId }),
  createGroup: (name: string, userIds: string[]) => api.post<{ conversation: { id: string } }>('/chat/conversations', { type: 'GROUP', name, userIds }),
  leave: (id: string) => api.post(`/chat/conversations/${id}/leave`),
  projectChannel: (key: string) => api.get<{ conversation: { id: string } }>(`/chat/projects/${encodeURIComponent(key)}`),
  messages: (id: string, q: { after?: number; before?: number; changedSince?: string; limit?: number; pinsVersion?: number } = {}) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([a, b]) => [a, String(b)]))
    return api.get<MessagesResponse>(`/chat/conversations/${id}/messages?${p}`)
  },
  send: (id: string, body: string, opts: { replyToId?: string | null; mentions?: string[] } = {}) => api.post<{ message: ChatMessage }>(`/chat/conversations/${id}/messages`, { body, ...opts }),
  edit: (messageId: string, body: string) => api.patch<{ message: ChatMessage }>(`/chat/messages/${messageId}`, { body }),
  remove: (messageId: string) => api.del(`/chat/messages/${messageId}`),
  read: (id: string, seq: number) => api.post<{ lastReadSeq: number }>(`/chat/conversations/${id}/read`, { seq }),
  mute: (id: string, until: string | null) => api.post(`/chat/conversations/${id}/mute`, { until }),
  pinChat: (id: string, pinned: boolean) => api.post<{ pinned: boolean; pinnedAt: string | null }>(`/chat/conversations/${id}/pin`, { pinned }),
  pinMessage: (messageId: string, pinned: boolean) => api.post<{ pinned: boolean; pins: PinnedMessage[]; pinsVersion: number }>(`/chat/messages/${messageId}/pin`, { pinned }),
  typing: (id: string, typing: boolean) => api.post(`/chat/conversations/${id}/typing`, { typing }),
  react: (messageId: string, emoji: string) => api.post<{ message: ChatMessage }>(`/chat/messages/${messageId}/react`, { emoji }),
  unread: () => api.get<{ total: number; conversations: number; latest?: { id: string; conversationId: string; from: string; text: string; where: string | null; isDirect: boolean; isCall?: boolean } | null }>('/chat/unread'),
  users: (q = '') => api.get<{ users: ChatUser[] }>(`/chat/users${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  search: (q: string, conversationId?: string) => api.get<{ results: { id: string; seq: number; conversationId: string; conversationName: string | null; userName: string; body: string; createdAt: string }[] }>(`/chat/search?q=${encodeURIComponent(q)}${conversationId ? `&conversationId=${conversationId}` : ''}`),
}

export const MAX_FILE_BYTES = 500 * 1024 * 1024

/**
 * Send one file to a chat in pieces (big videos too). Calls onProgress with 0..1.
 * A piece that fails is tried again a few times; if the network refuses big pieces
 * (413), it starts again with small (512 KB) pieces. Stop it with the returned cancel().
 * `caption` may come later (a promise): the file goes up now and is posted once it is there (lib/earlyUploads.ts).
 */
export function uploadChatFile(conversationId: string, file: File, caption: string | Promise<string>, onProgress: (p: number) => void): { done: Promise<ChatMessage>; cancel: () => void } {
  let cancelled = false
  let uploadId: string | null = null
  let release = holdUpdates() // no silent update while a file is going up
  let stopWaiting: () => void = () => undefined
  const stopped = new Promise<never>((_, no) => { stopWaiting = () => no(new Error('cancelled')) })
  stopped.catch(() => undefined)
  /** What is written under it. It is all there while this waits for Send, so an update of the page is not held up. */
  const words = async (): Promise<string> => {
    if (typeof caption === 'string') return caption
    release()
    const text = await Promise.race([caption, stopped])
    release = holdUpdates()
    return text
  }
  const done = (async () => {
    const start = await api.post<{ uploadId: string; pieceSize: number }>(`/chat/conversations/${conversationId}/uploads`, { name: file.name, mime: file.type, size: file.size })
    uploadId = start.uploadId
    const piece = start.pieceSize
    // Several pieces at once (lib/pieces.ts); a network that refuses big pieces (413) starts again with small ones.
    const id = uploadId
    await sendInPieces({
      file, pieceSize: pieceSizeFor(file.size, piece), onProgress, cancelled: () => cancelled,
      send: (at, index, blob, onBytes) => api.postRaw(`/chat/uploads/${id}/piece?index=${index}&at=${at}`, blob, undefined, onBytes).catch((e) => {
        if (e instanceof ApiError && e.status === 413) throw Object.assign(new Error('smaller'), { smaller: true })
        throw e
      }),
    })
    if (cancelled) throw new Error('cancelled')
    const r = await api.post<{ message: ChatMessage }>(`/chat/uploads/${uploadId}/finish`, { caption: await words() })
    return r.message
  })()
  // A piece was too big for the network: start again with small pieces.
  const run: Promise<ChatMessage> = done.catch(async (e) => {
    if (!(e as { smaller?: boolean }).smaller) {
      // Failed or stopped: free the half-sent file on the server straight away.
      if (uploadId) void api.del(`/chat/uploads/${uploadId}`).catch(() => undefined)
      throw e
    }
    if (uploadId) void api.del(`/chat/uploads/${uploadId}`).catch(() => undefined)
    return smallPieces(conversationId, file, words, onProgress, () => cancelled, (id) => { uploadId = id })
  })
  void run.then(() => release(), () => release())
  return {
    done: run,
    cancel: () => { cancelled = true; stopWaiting(); if (uploadId) void api.del(`/chat/uploads/${uploadId}`, true).catch(() => undefined) },
  }
}

async function smallPieces(conversationId: string, file: File, words: () => Promise<string>, onProgress: (p: number) => void, isCancelled: () => boolean, started: (uploadId: string) => void): Promise<ChatMessage> {
  const piece = 512 * 1024
  const start = await api.post<{ uploadId: string }>(`/chat/conversations/${conversationId}/uploads`, { name: file.name, mime: file.type, size: file.size })
  started(start.uploadId)
  try {
    await sendInPieces({ file, pieceSize: piece, onProgress, cancelled: isCancelled, send: (at, index, blob, onBytes) => api.postRaw(`/chat/uploads/${start.uploadId}/piece?index=${index}&at=${at}`, blob, undefined, onBytes) })
  } catch (e) {
    void api.del(`/chat/uploads/${start.uploadId}`).catch(() => undefined)
    throw e
  }
  return (await api.post<{ message: ChatMessage }>(`/chat/uploads/${start.uploadId}/finish`, { caption: await words() })).message
}

/**
 * Fire a callback on an interval while the tab is visible (and once on focus).
 *
 * `live` (lib/live): which nudges from the server mean "run now", on top of the timer. The timer itself is not
 * slowed: the chat's check also carries "typing" and read marks, which no nudge announces yet.
 */
export function visiblePoll(fn: () => void, ms: number, live?: (p: LivePoke) => boolean): () => void {
  let timer: number | undefined
  const start = () => {
    stop()
    timer = window.setInterval(() => { if (document.visibilityState === 'visible') fn() }, ms)
  }
  const stop = () => { if (timer) window.clearInterval(timer) }
  const onVis = () => { if (document.visibilityState === 'visible') fn() }
  document.addEventListener('visibilitychange', onVis)
  const offLive = live ? onLive(live, () => { if (document.visibilityState === 'visible') fn() }) : null
  start()
  return () => { stop(); document.removeEventListener('visibilitychange', onVis); offLive?.() }
}

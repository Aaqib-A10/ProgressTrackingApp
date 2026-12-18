import { promises as fs } from 'node:fs'
import path from 'node:path'
import { prisma } from '../prisma'
import { removeStored } from './files'
import { noteWrite } from '../metra/indexer'
import { removeThumbs } from '../thumbs'

/**
 * Deleting a project for good: the project and everything that belongs to it (board, tasks with their comments
 * and files, the Content pages and Files with their earlier versions and Trash, its Sheets, the project's chat with its
 * calls and recordings, repeating tasks, sprints, labels, members). The rows go with the project in the
 * database (every table that hangs off a project is "on delete cascade"); what was uploaded is then taken off
 * the disk here, and Metra is told to forget what it had read of it. Meetings that named the project stay,
 * without it. Nothing of it can be brought back.
 */
const TASK_FILES = path.resolve('uploads', 'projects')
const CHAT_FILES = path.resolve('uploads', 'chat')
const PICTURES = path.resolve('uploads', 'avatars')

export interface ProjectContents { tasks: number; pages: number; files: number; sheets: number; messages: number; members: number }

/** What is in the project now, shown to whoever is about to delete it (the Trash is not counted). */
export async function projectContents(projectId: string): Promise<ProjectContents> {
  const [tasks, pages, files, sheets, messages, members] = await Promise.all([
    prisma.pmTask.count({ where: { projectId, deletedAt: null } }),
    prisma.pmFile.count({ where: { projectId, kind: 'DOC', deletedAt: null } }),
    prisma.pmFile.count({ where: { projectId, kind: { not: 'DOC' }, deletedAt: null } }),
    prisma.pmSheet.count({ where: { projectId, deletedAt: null } }),
    prisma.chatMessage.count({ where: { conversation: { projectId } } }),
    prisma.pmProjectMember.count({ where: { projectId } }),
  ])
  return { tasks, pages, files, sheets, messages, members }
}

const off = async (dir: string, names: (string | null)[]) => {
  // The small preview copies of a picture go with it (lib/thumbs.ts).
  for (const n of names) if (n) { await fs.rm(path.join(dir, n), { force: true }).catch(() => undefined); await removeThumbs(path.join(dir, n)) }
}

/** Returns the ids of the project's chat conversations and of its shares (their notifications lead nowhere afterwards). */
export async function deleteProjectForGood(projectId: string): Promise<{ conversationIds: string[]; shareIds: string[] }> {
  // The names of what is on disk, read before the rows are gone.
  const project = await prisma.pmProject.findUniqueOrThrow({ where: { id: projectId }, select: { companyId: true } })
  const fileIds = (await prisma.pmFile.findMany({ where: { projectId }, select: { id: true } })).map((f) => f.id)
  const taskIds = (await prisma.pmTask.findMany({ where: { projectId }, select: { id: true } })).map((t) => t.id)
  const sheetIds = (await prisma.pmSheet.findMany({ where: { projectId }, select: { id: true } })).map((x) => x.id)
  const conversationIds = (await prisma.chatConversation.findMany({ where: { projectId }, select: { id: true } })).map((c) => c.id)
  const shareIds = (await prisma.pmFileShare.findMany({ where: { projectId }, select: { id: true } })).map((x) => x.id)
  const [files, versions, pictures, attachments, messages, recordings] = await Promise.all([
    prisma.pmFile.findMany({ where: { projectId, storedName: { not: null } }, select: { storedName: true } }),
    prisma.pmFileVersion.findMany({ where: { fileId: { in: fileIds } }, select: { storedName: true } }),
    prisma.pmDocImage.findMany({ where: { fileId: { in: fileIds } }, select: { storedName: true } }),
    prisma.pmAttachment.findMany({ where: { task: { projectId } }, select: { storedName: true } }),
    prisma.chatMessage.findMany({ where: { conversation: { projectId }, fileStoredName: { not: null } }, select: { fileStoredName: true } }),
    prisma.callRecording.findMany({ where: { call: { conversation: { projectId } } }, select: { storedName: true } }),
  ])
  await prisma.pmProject.delete({ where: { id: projectId } })
  await removeStored([...files.map((f) => f.storedName), ...versions.map((v) => v.storedName), ...pictures.map((p) => p.storedName)])
  await off(TASK_FILES, attachments.map((a) => a.storedName))
  await off(CHAT_FILES, [...messages.map((m) => m.fileStoredName), ...recordings.map((r) => r.storedName)])
  await off(PICTURES, [`project-${projectId}.jpg`])
  // The rows went with the project inside the database, so Metra's own watch on saves saw nothing: its pieces of
  // the tasks and files are taken out now, and the chat and call pieces at the pass it runs within the minute.
  noteWrite('PmTask', taskIds, project.companyId)
  noteWrite('PmFile', fileIds, project.companyId)
  if (sheetIds.length) noteWrite('PmSheet', sheetIds, project.companyId)
  noteWrite('ChatMessage', null, project.companyId)
  noteWrite('ChatCall', null, project.companyId)
  return { conversationIds, shareIds }
}

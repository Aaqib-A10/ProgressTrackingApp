import { api } from './api'
import type { PersonRef } from './projectsApi'
import type { WorkbookJson } from '../pages/app/projects/sheets/xlsx'

/** The spreadsheets of a project (its Sheets tab). The server's rules are in server/src/lib/pm/sheets.ts. */

export interface SheetItem {
  id: string; name: string; revision: number; bytes: number; tabs: number; cells: number
  createdAt: string; createdBy: PersonRef | null; updatedAt: string; updatedBy: PersonRef | null
  /** Someone else who is working in it now. */
  editing: { by: PersonRef | null; at: string } | null
  canWrite: boolean; canDelete: boolean; canPurge: boolean
}
export interface SheetProject { id: string; key: string; name: string; status: string }
export interface SheetList { project: SheetProject; perms: { canAdd: boolean; canManage: boolean }; sheets: SheetItem[]; trash: number; trashDays: number }
export interface SheetOpen { project: SheetProject; sheet: SheetItem; data: WorkbookJson }
export interface SheetState { revision: number; name: string; updatedAt: string; updatedBy: PersonRef | null; editing: SheetItem['editing']; canWrite: boolean }
export interface SheetSaved { revision: number; savedAt: string; bytes: number; tabs: number; cells: number }
export interface SheetTrashItem { id: string; name: string; tabs: number; cells: number; deletedAt: string; deletedBy: PersonRef | null; daysLeft: number; canRestore: boolean; canPurge: boolean }
export interface SheetVersion { id: string; revision: number; tabs: number; cells: number; bytes: number; savedAt: string; savedBy: PersonRef | null; label: string | null }
export interface SheetVersions { current: { revision: number; tabs: number; cells: number; savedAt: string; savedBy: PersonRef | null }; versions: SheetVersion[]; canRestore: boolean }

const k = encodeURIComponent
const one = (id: string) => `/projects/workbooks/${k(id)}`

export const sheetsApi = {
  list: (key: string) => api.get<SheetList>(`/projects/${k(key)}/sheets`),
  /** A new sheet: empty, or with a workbook read from a file. */
  create: (key: string, name: string, data?: WorkbookJson) => api.post<{ sheet: SheetItem }>(`/projects/${k(key)}/sheets`, data ? { name, data } : { name }),
  /** A Google Sheet by its link, as the Excel file Google gives for it (nothing is saved by this call). */
  fromGoogle: (key: string, url: string) => api.post<{ name: string | null; file: string }>(`/projects/${k(key)}/sheets/import/google`, { url }),
  open: (id: string) => api.get<SheetOpen>(one(id)),
  state: (id: string) => api.get<SheetState>(`${one(id)}/state`),
  save: (id: string, data: WorkbookJson, base: number, force = false) => api.put<SheetSaved>(one(id), { data, base, ...(force ? { force: true } : {}) }),
  /** Start working (and every 30 seconds while working); `take` takes over from someone else. */
  editing: (id: string, take = false) => api.post<{ ok: true; revision: number }>(`${one(id)}/editing`, take ? { take: true } : {}),
  stopEditing: (id: string) => api.post(`${one(id)}/editing`, { stop: true }),
  rename: (id: string, name: string) => api.patch<{ sheet: SheetItem }>(one(id), { name }),
  copy: (id: string) => api.post<{ sheet: SheetItem }>(`${one(id)}/copy`),
  remove: (id: string) => api.del<{ ok: true; days: number }>(one(id)),
  trash: (key: string) => api.get<{ days: number; items: SheetTrashItem[] }>(`/projects/${k(key)}/sheets/trash`),
  restore: (id: string) => api.post<{ sheet: SheetItem }>(`${one(id)}/restore`),
  purge: (id: string) => api.del(`${one(id)}/purge`),
  versions: (id: string) => api.get<SheetVersions>(`${one(id)}/versions`),
  version: (id: string, versionId: string) => api.get<{ id: string; savedAt: string; savedBy: PersonRef | null; data: WorkbookJson }>(`${one(id)}/versions/${k(versionId)}`),
  restoreVersion: (id: string, versionId: string) => api.post<{ revision: number; savedAt: string }>(`${one(id)}/versions/${k(versionId)}/restore`),
}

/** A file that came as base64 text, as bytes. */
export function bytesOf(base64: string): ArrayBuffer {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

import { Router, raw } from 'express'
import { requireAuth } from '../middleware/auth'
import { pmHandler as h } from '../lib/pm/http'
import * as P from '../controllers/projectsController'
import * as T from '../controllers/pmTasksController'
import * as R from '../controllers/pmReportsController'
import * as X from '../controllers/pmExtrasController'
import * as F from '../controllers/pmFilesController'
import * as FL from '../controllers/pmFileLinksController'
import * as D from '../controllers/pmDocsController'
import * as SH from '../controllers/pmSheetsController'
import * as S from '../controllers/pmSprintsController'

/**
 * /api/projects — project management. Static paths are registered before the
 * `/:key` routes so words like "tasks" or "reports" are never read as a key.
 */
export const projectsRouter = Router()

projectsRouter.use(requireAuth)

// Me + settings + pickers
projectsRouter.get('/me/tasks', h(T.myTasks))
projectsRouter.get('/me/metrics', h(R.myMetrics))
projectsRouter.get('/me/time', h(X.myTime))
projectsRouter.get('/notification-prefs', h(P.getPrefs))
projectsRouter.put('/notification-prefs', h(P.putPrefs))
projectsRouter.get('/users', h(P.listPickableUsers))

// Reports (admins)
projectsRouter.get('/reports/overview', h(R.reportOverview))
projectsRouter.get('/reports/export.csv', h(R.reportCsv))
projectsRouter.get('/reports/progress', h(R.reportProgress))
projectsRouter.get('/reports/progress.csv', h(R.reportProgressCsv))

// Tasks by code
projectsRouter.get('/tasks/:code', h(T.getTask))
projectsRouter.get('/tasks/:code/brief', h(T.getTaskBrief))
projectsRouter.patch('/tasks/:code', h(T.updateTask))
projectsRouter.delete('/tasks/:code', h(T.deleteTask))
projectsRouter.patch('/tasks/:code/move', h(T.moveTask))
projectsRouter.get('/tasks/:code/activity', h(T.getActivity))
projectsRouter.post('/tasks/:code/watch', h(T.watchTask))
projectsRouter.delete('/tasks/:code/watch', h(T.unwatchTask))
projectsRouter.post('/tasks/:code/comments', h(T.addComment))
projectsRouter.post('/tasks/:code/reviews', h(T.addReview))
projectsRouter.delete('/reviews/:id', h(T.deleteReview))
projectsRouter.post('/tasks/:code/checklist', h(T.addChecklistItem))
projectsRouter.post('/tasks/:code/attachments', raw({ type: () => true, limit: '26mb' }), h(T.uploadAttachment))
projectsRouter.post('/tasks/:code/extension-requests', h(T.requestExtension))
projectsRouter.patch('/comments/:id', h(T.editComment))
projectsRouter.delete('/comments/:id', h(T.deleteComment))
projectsRouter.patch('/checklist/:id', h(T.updateChecklistItem))
projectsRouter.delete('/checklist/:id', h(T.deleteChecklistItem))
projectsRouter.get('/attachments/:id/download', h(T.downloadAttachment))
projectsRouter.delete('/attachments/:id', h(T.deleteAttachment))
projectsRouter.post('/extension-requests/:id/decide', h(T.decideExtension))

// Sprints by id (projects that work like Jira: switch project-agile and the project's own setting)
projectsRouter.patch('/sprints/:id', h(S.updateSprint))
projectsRouter.delete('/sprints/:id', h(S.deleteSprint))
projectsRouter.post('/sprints/:id/start', h(S.startSprint))
projectsRouter.post('/sprints/:id/complete', h(S.completeSprint))

// Files tab (folders, files, links, Trash) by id
// Files: shared with me, colleagues, big files in pieces, versions, locks, outside links (stages 2 to 4).
projectsRouter.get('/files/shared', h(F.sharedWithMe))
projectsRouter.get('/files/shared/:shareId', h(F.browseShared))
projectsRouter.post('/files/shared/:shareId/folders', h(F.createFolder))
projectsRouter.post('/files/shared/:shareId/links', h(F.addLink))
projectsRouter.post('/files/shared/:shareId/upload', raw({ type: () => true, limit: '26mb' }), h(F.uploadFile))
projectsRouter.get('/files/people', h(F.sharePeople))
projectsRouter.get('/files/shares', h(F.listShares))
projectsRouter.post('/files/shares', h(F.addShares))
projectsRouter.patch('/files/shares/:id', h(F.updateShare))
projectsRouter.delete('/files/shares/:id', h(F.removeShare))
projectsRouter.post('/files/uploads', h(F.startUpload))
projectsRouter.post('/files/uploads/:uploadId/piece', raw({ type: () => true, limit: '6mb' }), h(F.uploadPiece))
projectsRouter.post('/files/uploads/:uploadId/finish', h(F.finishUpload))
projectsRouter.delete('/files/uploads/:uploadId', h(F.cancelUpload))
projectsRouter.get('/files/public-links', h(FL.listLinks))
projectsRouter.post('/files/public-links', h(FL.createLink))
projectsRouter.delete('/files/public-links/:id', h(FL.stopLink))
projectsRouter.get('/files/folders/:id/access', h(F.folderLock))
projectsRouter.put('/files/folders/:id/access', h(F.setFolderLock))
// Documents written in Metriq (switch project-docs): the text, its versions, what changed, pictures, comments.
projectsRouter.patch('/files/doc-comments/:commentId', h(D.updateComment))
projectsRouter.delete('/files/doc-comments/:commentId', h(D.deleteComment))
projectsRouter.get('/files/:id/doc', h(D.getDocument))
projectsRouter.put('/files/:id/doc', h(D.saveDocument))
projectsRouter.patch('/files/:id/doc/meta', h(D.updateMeta))
projectsRouter.post('/files/:id/doc/editing', h(D.setEditing))
projectsRouter.post('/files/:id/doc/seen', h(D.markSeen))
projectsRouter.get('/files/:id/doc/revisions', h(D.listRevisions))
projectsRouter.get('/files/:id/doc/revisions/:number', h(D.getRevision))
projectsRouter.patch('/files/:id/doc/revisions/:number', h(D.labelRevision))
projectsRouter.post('/files/:id/doc/revisions/:number/restore', h(D.restoreRevision))
projectsRouter.get('/files/:id/doc/diff', h(D.diffRevisions))
projectsRouter.post('/files/:id/doc/images', raw({ type: () => true, limit: '11mb' }), h(D.uploadImage))
projectsRouter.get('/files/:id/doc/images/:imageId', h(D.getImage))
projectsRouter.get('/files/:id/doc/comments', h(D.listComments))
projectsRouter.post('/files/:id/doc/comments', h(D.addComment))
// Sheets (switch project-sheets): the spreadsheets of a project. "workbooks" cannot be a project key (a key is
// at most six capital letters and digits), so these never meet the /:key routes below.
projectsRouter.get('/workbooks/:id', h(SH.openSheet))
projectsRouter.put('/workbooks/:id', h(SH.saveSheetNow))
projectsRouter.patch('/workbooks/:id', h(SH.renameSheet))
projectsRouter.delete('/workbooks/:id', h(SH.trashSheet))
projectsRouter.get('/workbooks/:id/state', h(SH.sheetState))
projectsRouter.post('/workbooks/:id/editing', h(SH.setSheetEditing))
projectsRouter.post('/workbooks/:id/copy', h(SH.copySheet))
projectsRouter.post('/workbooks/:id/restore', h(SH.restoreSheet))
projectsRouter.delete('/workbooks/:id/purge', h(SH.purgeSheet))
projectsRouter.get('/workbooks/:id/versions', h(SH.listSheetVersions))
projectsRouter.get('/workbooks/:id/versions/:versionId', h(SH.getSheetVersion))
projectsRouter.post('/workbooks/:id/versions/:versionId/restore', h(SH.restoreSheetVersion))
// Where a file stands, who it is with, and what happened to it.
projectsRouter.post('/files/:id/status', h(F.changeStatus))
projectsRouter.post('/files/:id/assign', h(F.assignFile))
projectsRouter.get('/files/:id/events', h(F.listEvents))
projectsRouter.get('/files/:id/versions', h(F.listVersions))
projectsRouter.post('/files/:id/versions', raw({ type: () => true, limit: '26mb' }), h(F.uploadVersion))
projectsRouter.post('/files/:id/versions/:number/restore', h(F.restoreVersion))
projectsRouter.get('/files/:id/download', h(F.downloadFile))
projectsRouter.patch('/files/categories/:id', h(F.updateCategory))
projectsRouter.delete('/files/categories/:id', h(F.deleteCategory))
projectsRouter.patch('/files/folders/:id', h(F.updateFolder))
projectsRouter.delete('/files/folders/:id', h(F.trashFolder))
projectsRouter.post('/files/trash/:id/restore', h(F.restoreItem))
projectsRouter.delete('/files/trash/:id', h(F.purgeTrashItem))
projectsRouter.patch('/files/:id', h(F.updateFile))
projectsRouter.delete('/files/:id', h(F.trashFile))

// Extras: "waits on", time on a task, repeating tasks
projectsRouter.get('/tasks/:code/dependencies', h(X.listDependencies))
projectsRouter.post('/tasks/:code/dependencies', h(X.addDependency))
projectsRouter.delete('/dependencies/:id', h(X.removeDependency))
projectsRouter.get('/tasks/:code/time', h(X.listTime))
projectsRouter.post('/tasks/:code/time', h(X.addTime))
projectsRouter.post('/tasks/:code/timer/start', h(X.startTimer))
projectsRouter.post('/tasks/:code/timer/stop', h(X.stopTimer))
projectsRouter.delete('/time/:id', h(X.deleteTime))
projectsRouter.patch('/recurrences/:id', h(X.updateRecurrence))
projectsRouter.delete('/recurrences/:id', h(X.deleteRecurrence))

// Columns + labels by id
projectsRouter.patch('/columns/:id', h(P.updateColumn))
projectsRouter.delete('/columns/:id', h(P.deleteColumn))
projectsRouter.patch('/labels/:id', h(P.updateLabel))
projectsRouter.delete('/labels/:id', h(P.deleteLabel))

// Projects
projectsRouter.get('/', h(P.listProjects))
projectsRouter.post('/', h(P.createProject))
projectsRouter.get('/:key', h(P.getProject))
projectsRouter.patch('/:key', h(P.updateProject))
projectsRouter.post('/:key/archive', h(P.archiveProject))
projectsRouter.get('/:key/contents', h(P.getProjectContents))
projectsRouter.post('/:key/delete', h(P.deleteProject))
projectsRouter.get('/:key/board', h(P.getBoard))
projectsRouter.get('/:key/sprints', h(S.listSprints))
projectsRouter.post('/:key/sprints', h(S.createSprint))
projectsRouter.post('/:key/sprints/plan', h(S.planTasks))
projectsRouter.get('/:key/reviews', h(T.listProjectReviews))
projectsRouter.get('/:key/content', h(D.contentMap))
projectsRouter.patch('/:key/content/order', h(D.contentOrder))
projectsRouter.post('/:key/docs', h(D.createDocument))
projectsRouter.post('/:key/docs/convert', raw({ type: () => true, limit: '26mb' }), h(D.convertWord))
projectsRouter.post('/:key/docs/import/sheet', h(D.importSheet))
projectsRouter.post('/:key/docs/import/sheet-file', raw({ type: () => true, limit: '26mb' }), h(D.importSheetFile))
projectsRouter.post('/:key/docs/import/google-doc', h(D.importGoogleDoc))
// The project's Sheets tab (switch project-sheets): the list, a new sheet, its Trash, a Google Sheet by its link.
projectsRouter.get('/:key/sheets', h(SH.listSheets))
projectsRouter.post('/:key/sheets', h(SH.createSheet))
projectsRouter.get('/:key/sheets/trash', h(SH.listSheetTrash))
projectsRouter.post('/:key/sheets/import/google', h(SH.importGoogleSheet))
projectsRouter.get('/:key/files', h(F.listFiles))
projectsRouter.get('/:key/files/folders', h(F.listAllFolders))
projectsRouter.get('/:key/files/trash', h(F.listTrash))
projectsRouter.post('/:key/files/folders', h(F.createFolder))
projectsRouter.post('/:key/files/categories', h(F.createCategory))
projectsRouter.post('/:key/files/links', h(F.addLink))
projectsRouter.post('/:key/files/upload', raw({ type: () => true, limit: '26mb' }), h(F.uploadFile))
projectsRouter.get('/:key/members', h(P.listMembers))
projectsRouter.post('/:key/members', h(P.addMembers))
projectsRouter.patch('/:key/members/:userId', h(P.updateMember))
projectsRouter.delete('/:key/members/:userId', h(P.removeMember))
projectsRouter.post('/:key/columns', h(P.createColumn))
projectsRouter.patch('/:key/columns/reorder', h(P.reorderColumns))
projectsRouter.post('/:key/labels', h(P.createLabel))
projectsRouter.get('/:key/recurrences', h(X.listRecurrences))
projectsRouter.post('/:key/recurrences', h(X.createRecurrence))
projectsRouter.post('/:key/tasks', h(T.createTask))
projectsRouter.post('/:key/tasks/bulk', h(T.bulkUpdate))

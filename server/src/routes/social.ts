import { Router, raw } from 'express'
import { requireAuth } from '../middleware/auth'
import { pmHandler as h } from '../lib/pm/http'
import * as SP from '../controllers/socialProjectsController'
import * as P from '../controllers/socialPostsController'
import * as C from '../controllers/socialConnectController'
import * as T from '../controllers/socialTalkController'
import * as S from '../controllers/socialSuiteController'
import * as E from '../controllers/socialEngageController'

/**
 * /api/social — the Social workspace (docs/PLAN-2026-12-social.md). Signed in is enough to reach it:
 * what a person sees is decided project by project (lib/social/access.ts), because a designer from
 * another department is simply a member of a social project.
 */
export const socialRouter = Router()

// Two addresses a network calls, not a signed-in person: where it sends someone back after they signed in there
// (who it is, is in the signed state, tied to the browser that started it), and a post's picture or video it is
// about to post (a signed address for one file, good for a day). Everything else needs the sign-in of Metriq.
socialRouter.get('/connect/:network/callback', (req, res, next) => { C.callback(req, res).catch(next) })
socialRouter.get('/media/:id/:exp/:sig/:file', (req, res, next) => { C.media(req, res).catch(next) })

socialRouter.use(requireAuth)

// Accounts connected to their network, and what Metriq reads from them
socialRouter.get('/connect/setup', h(C.setup))
socialRouter.post('/projects/:slug/connect/:network', h(C.start))
socialRouter.put('/projects/:slug/connect/:network/app', h(C.setApp))
socialRouter.delete('/projects/:slug/connect/:network/app', h(C.removeApp))
socialRouter.get('/connections/:id/accounts', h(C.connectionAccounts))
socialRouter.delete('/connections/:id', h(C.removeConnection))
socialRouter.post('/projects/:slug/link', h(C.link))
socialRouter.post('/projects/:slug/connections/:id/add-all', h(C.linkAll))
socialRouter.post('/accounts/:id/unlink', h(C.unlink))
socialRouter.post('/accounts/:id/sync', h(C.syncNow))
socialRouter.get('/analytics', h(C.analytics))

// The projects page, the reports, the people picker
socialRouter.get('/projects', h(SP.listProjects))
socialRouter.post('/projects', h(SP.createProject))
socialRouter.get('/people', h(SP.listPeople))
socialRouter.get('/growth', h(SP.growth))
socialRouter.get('/work', h(SP.work))

// A project: itself, its team, accounts, pillars, counts
socialRouter.get('/projects/:slug', h(SP.getProject))
socialRouter.patch('/projects/:slug', h(SP.updateProject))
socialRouter.post('/projects/:slug/members', h(SP.addMember))
socialRouter.patch('/projects/:slug/members/:userId', h(SP.updateMember))
socialRouter.delete('/projects/:slug/members/:userId', h(SP.removeMember))
socialRouter.post('/projects/:slug/accounts', h(SP.addAccount))
socialRouter.patch('/accounts/:id', h(SP.updateAccount))
socialRouter.get('/accounts/:id/stats', h(SP.accountStats))
socialRouter.post('/projects/:slug/pillars', h(SP.addPillar))
socialRouter.patch('/pillars/:id', h(SP.updatePillar))
socialRouter.delete('/pillars/:id', h(SP.removePillar))
socialRouter.post('/projects/:slug/stats', h(SP.saveStats))
socialRouter.delete('/stats/:id', h(SP.removeStat))

// Posts
socialRouter.get('/posts', h(P.list))
socialRouter.post('/posts/bulk', h(S.bulk))
socialRouter.post('/projects/:slug/posts', h(P.create))
socialRouter.get('/posts/:id', h(P.get))
socialRouter.patch('/posts/:id', h(P.update))
socialRouter.delete('/posts/:id', h(P.archive))
socialRouter.post('/posts/:id/step', h(P.step))
socialRouter.post('/posts/:id/restore', h(P.restore))
socialRouter.post('/posts/:id/duplicate', h(P.duplicate))
socialRouter.post('/posts/:id/assets', raw({ type: () => true, limit: '26mb' }), h(P.uploadAsset))
socialRouter.put('/posts/:id/assets/order', h(P.orderAssets))
socialRouter.post('/posts/:id/links', h(P.addLink))
socialRouter.get('/assets/:id/file', h(P.assetFile))
socialRouter.delete('/assets/:id', h(P.removeAsset))
socialRouter.post('/posts/:id/comments', h(P.addComment))
socialRouter.delete('/comments/:id', h(P.removeComment))
socialRouter.put('/targets/:id', h(P.saveTarget))
socialRouter.post('/targets/:id/send', h(P.sendTargetNow))
socialRouter.get('/posts/:id/check', h(P.check))
socialRouter.patch('/assets/:id', h(C.updateAsset))
socialRouter.post('/assets/:id/original', h(C.restoreOriginal))
// A large file (a video), sent in pieces
socialRouter.post('/posts/:id/uploads', h(C.startUpload))
socialRouter.post('/uploads/:uploadId/piece', raw({ type: () => true, limit: '6mb' }), h(C.uploadPiece))
socialRouter.post('/uploads/:uploadId/finish', h(C.finishUpload))
socialRouter.delete('/uploads/:uploadId', h(C.cancelUpload))

// What is said and logged on a post: files with a comment, time tracking
socialRouter.post('/posts/:id/comment-files', raw({ type: () => true, limit: '26mb' }), h(T.uploadCommentFile))
socialRouter.get('/comment-files/:id/file', h(T.commentFile))
socialRouter.delete('/comment-files/:id', h(T.removeCommentFile))
socialRouter.get('/posts/:id/time', h(T.listTime))
socialRouter.post('/posts/:id/time', h(T.addTime))
socialRouter.put('/posts/:id/time/plan', h(T.planTime))
socialRouter.patch('/post-time/:id', h(T.updateTime))
socialRouter.delete('/post-time/:id', h(T.removeTime))

// Media library (and free stock photos, when the server has a key)
socialRouter.get('/projects/:slug/media', h(S.listMedia))
socialRouter.post('/projects/:slug/media', raw({ type: () => true, limit: '26mb' }), h(S.uploadMedia))
socialRouter.post('/projects/:slug/media/stock', h(S.stockSave))
socialRouter.get('/stock', h(S.stockSearch))
socialRouter.get('/library/:id/file', h(S.mediaFile))
socialRouter.patch('/library/:id', h(S.renameMedia))
socialRouter.delete('/library/:id', h(S.removeMedia))
socialRouter.post('/posts/:id/assets/library', h(S.fromLibrary))
socialRouter.post('/assets/:id/library', h(S.toLibrary))

// Templates
socialRouter.get('/projects/:slug/templates', h(S.listTemplates))
socialRouter.post('/projects/:slug/templates', h(S.createTemplate))
socialRouter.patch('/templates/:id', h(S.updateTemplate))
socialRouter.delete('/templates/:id', h(S.removeTemplate))
socialRouter.post('/templates/:id/use', h(S.useTemplate))
socialRouter.post('/posts/:id/template', h(S.saveAsTemplate))

// Posting schedule and the queue
socialRouter.get('/projects/:slug/schedule', h(S.getSchedule))
socialRouter.put('/projects/:slug/schedule', h(S.saveSchedule))
socialRouter.post('/posts/:id/queue', h(S.queuePost))

// Hashtag groups and variables
socialRouter.get('/projects/:slug/snippets', h(S.listSnippets))
socialRouter.post('/projects/:slug/snippets', h(S.createSnippet))
socialRouter.patch('/snippets/:id', h(S.updateSnippet))
socialRouter.delete('/snippets/:id', h(S.removeSnippet))

// Webhooks of a project
socialRouter.get('/projects/:slug/webhooks', h(S.listHooks))
socialRouter.post('/projects/:slug/webhooks', h(S.createHook))
socialRouter.patch('/webhooks/:id', h(S.updateHook))
socialRouter.delete('/webhooks/:id', h(S.removeHook))
socialRouter.post('/webhooks/:id/secret', h(S.newHookSecret))
socialRouter.post('/webhooks/:id/test', h(S.testHook))
socialRouter.get('/webhooks/:id/deliveries', h(S.hookDeliveries))
socialRouter.post('/webhook-deliveries/:id/resend', h(S.resendDelivery))

// Engagement: the comments under the posts, in one inbox
socialRouter.get('/engagement', h(E.list))
socialRouter.post('/engagement/refresh', h(E.refresh))
socialRouter.post('/engagement/done', h(E.doneAll))
socialRouter.post('/engagement/:id/reply', h(E.reply))
socialRouter.post('/engagement/:id/state', h(E.setState))

import { Router, raw } from 'express'
import { requireAuth } from '../middleware/auth'
import { pmHandler as h } from '../lib/pm/http'
import * as SP from '../controllers/socialProjectsController'
import * as P from '../controllers/socialPostsController'

/**
 * /api/social — the Social workspace (docs/PLAN-2026-12-social.md). Signed in is enough to reach it:
 * what a person sees is decided project by project (lib/social/access.ts), because a designer from
 * another department is simply a member of a social project.
 */
export const socialRouter = Router()

socialRouter.use(requireAuth)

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

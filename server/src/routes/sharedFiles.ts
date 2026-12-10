import { Router } from 'express'
import { pmHandler as h } from '../lib/pm/http'
import { fileLinkLimiter, fileLinkUnlockLimiter } from '../middleware/rateLimit'
import * as FL from '../controllers/pmFileLinksController'

/** /api/shared-files — a project file or folder opened by a link, by someone outside the company (no sign-in). */
export const sharedFilesRouter = Router()

sharedFilesRouter.get('/:token', fileLinkLimiter, h(FL.publicInfo))
sharedFilesRouter.post('/:token/unlock', fileLinkUnlockLimiter, h(FL.publicUnlock))
sharedFilesRouter.get('/:token/files/:fileId', fileLinkLimiter, h(FL.publicDownload))

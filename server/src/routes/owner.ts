import { Router } from 'express'
import { asyncHandler } from '../lib/asyncHandler'
import { loginLimiter } from '../middleware/rateLimit'
import { requireOwner } from '../middleware/owner'
import {
  ownerLogin, ownerLoginCode, ownerLogout, ownerMe, ownerHome,
  listCompanies, getCompany, updateCompany,
  listTickets, getTicket, replyTicket, updateTicket, ownerActivity, listFlags, updateFlag, listCompanyFlags, updateCompanyFlag, exportCompany, deleteCompany, helpSignIn,
  ownerErrors, ownerError, ownerErrorState, ownerSettings, ownerSaveSeller,
  recordPayment, listInvites, createInvite, withdrawInvite, ownerNoticeInfo, ownerSendNotice,
} from '../controllers/ownerController'

// The owner console's API (erp, step 0). Only the owner's own session opens it.
export const ownerRouter = Router()

ownerRouter.post('/login', loginLimiter, asyncHandler(ownerLogin))
ownerRouter.post('/login/code', loginLimiter, asyncHandler(ownerLoginCode))
ownerRouter.post('/logout', requireOwner, asyncHandler(ownerLogout))
ownerRouter.get('/me', requireOwner, asyncHandler(ownerMe))
ownerRouter.get('/home', requireOwner, asyncHandler(ownerHome))
ownerRouter.get('/companies', requireOwner, asyncHandler(listCompanies))
ownerRouter.get('/companies/:id', requireOwner, asyncHandler(getCompany))
ownerRouter.patch('/companies/:id', requireOwner, asyncHandler(updateCompany))
ownerRouter.post('/companies/:id/payment', requireOwner, asyncHandler(recordPayment))
ownerRouter.get('/companies/:id/export', requireOwner, asyncHandler(exportCompany))
ownerRouter.delete('/companies/:id', requireOwner, asyncHandler(deleteCompany))
ownerRouter.post('/companies/:id/help-sign-in', requireOwner, asyncHandler(helpSignIn))
ownerRouter.get('/support', requireOwner, asyncHandler(listTickets))
ownerRouter.get('/support/:id', requireOwner, asyncHandler(getTicket))
ownerRouter.post('/support/:id/reply', requireOwner, asyncHandler(replyTicket))
ownerRouter.patch('/support/:id', requireOwner, asyncHandler(updateTicket))
ownerRouter.get('/activity', requireOwner, asyncHandler(ownerActivity))
// Sign-up by invite, while "New companies can sign up" is off.
ownerRouter.get('/invites', requireOwner, asyncHandler(listInvites))
ownerRouter.post('/invites', requireOwner, asyncHandler(createInvite))
ownerRouter.post('/invites/:id/withdraw', requireOwner, asyncHandler(withdrawInvite))
ownerRouter.get('/flags', requireOwner, asyncHandler(listFlags))
ownerRouter.patch('/flags/:key', requireOwner, asyncHandler(updateFlag))
ownerRouter.get('/companies/:id/flags', requireOwner, asyncHandler(listCompanyFlags))
ownerRouter.patch('/companies/:id/flags/:key', requireOwner, asyncHandler(updateCompanyFlag))
ownerRouter.get('/errors', requireOwner, asyncHandler(ownerErrors))
ownerRouter.get('/errors/:id', requireOwner, asyncHandler(ownerError))
ownerRouter.patch('/errors/:id', requireOwner, asyncHandler(ownerErrorState))
ownerRouter.get('/settings', requireOwner, asyncHandler(ownerSettings))
ownerRouter.put('/settings/seller', requireOwner, asyncHandler(ownerSaveSeller))
// One notification from Metriq to everyone in one company, or in every company.
ownerRouter.get('/notice', requireOwner, asyncHandler(ownerNoticeInfo))
ownerRouter.post('/notice', requireOwner, asyncHandler(ownerSendNotice))

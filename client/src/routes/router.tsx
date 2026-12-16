import { Suspense, lazy } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'
import type { ReactNode } from 'react'
import Login from '../pages/auth/Login'
import NotFound from '../pages/NotFound'
import { RequireAuth, RequireRole, RequireFinance, AppShellRoute, RequireHealth, RequirePower, RequireFlag, MovedWhenOn } from './guards'
import { RouteError } from './RouteError'
import { pageModule } from '../lib/staleChunks'
import { isNativeApp } from '../mobile/native'

// Public pages people open rarely load on demand (Login stays in the main bundle: it is
// the page most people land on).
const Landing = lazy(pageModule(() => import('../pages/Landing')))
const Pricing = lazy(pageModule(() => import('../pages/marketing/Pricing')))
const Security = lazy(pageModule(() => import('../pages/marketing/Security')))
const Legal = lazy(pageModule(() => import('../pages/marketing/Legal')))
const Product = lazy(pageModule(() => import('../pages/marketing/Product')))
const Solutions = lazy(pageModule(() => import('../pages/marketing/Solutions')))
const Signup = lazy(pageModule(() => import('../pages/auth/Signup')))
const ForgotPassword = lazy(pageModule(() => import('../pages/auth/ForgotPassword')))
const ResetPassword = lazy(pageModule(() => import('../pages/auth/ResetPassword')))
const ResetSuccess = lazy(pageModule(() => import('../pages/auth/ResetSuccess')))
const Page = ({ children }: { children: ReactNode }) => <Suspense fallback={null}>{children}</Suspense>

// App screens are code-split — the public landing/auth pages don't pull in
// Recharts/dnd-kit. Suspense boundary lives in <AppShell>.
const DashboardIndex = lazy(pageModule(() => import('../pages/app/DashboardIndex')))
const MyReports = lazy(pageModule(() => import('../pages/app/MyReports')))
const ReportsMonthly = lazy(pageModule(() => import('../pages/app/ReportsMonthly')))
const MyPerformance = lazy(pageModule(() => import('../pages/app/MyPerformance')))
const Settings = lazy(pageModule(() => import('../pages/app/Settings')))
const NotSubmitted = lazy(pageModule(() => import('../pages/app/NotSubmitted')))
const TeamMembers = lazy(pageModule(() => import('../pages/app/TeamMembers')))
const MemberProfile = lazy(pageModule(() => import('../pages/app/MemberProfile')))
const Feedback = lazy(pageModule(() => import('../pages/app/Feedback')))
const Connectors = lazy(pageModule(() => import('../pages/app/Connectors')))
const MetraPage = lazy(pageModule(() => import('../pages/app/Metra')))
const FeedbackThread = lazy(pageModule(() => import('../pages/app/FeedbackThread')))
const QaEvaluate = lazy(pageModule(() => import('../pages/app/qa/QaEvaluate')))
const QaScorecards = lazy(pageModule(() => import('../pages/app/qa/QaScorecards')))
const QaTeam = lazy(pageModule(() => import('../pages/app/qa/QaTeam')))
const QaEvaluators = lazy(pageModule(() => import('../pages/app/qa/QaEvaluators')))
const QaEvaluationEdit = lazy(pageModule(() => import('../pages/app/qa/QaEvaluationEdit')))
const MyQaScores = lazy(pageModule(() => import('../pages/app/qa/MyQaScores')))
const QaEvaluationsList = lazy(pageModule(() => import('../pages/app/qa/QaEvaluationsList')))
const QaEvaluationDetail = lazy(pageModule(() => import('../pages/app/qa/QaEvaluationDetail')))
const ItadDailyLog = lazy(pageModule(() => import('../pages/app/itad/ItadDailyLog')))
const ItadTeamView = lazy(pageModule(() => import('../pages/app/itad/ItadTeamView')))
const ItadAnalytics = lazy(pageModule(() => import('../pages/app/itad/ItadAnalytics')))
const BidTracker = lazy(pageModule(() => import('../pages/app/itad/BidTracker')))
const LeadGenDailyForm = lazy(pageModule(() => import('../pages/app/leadgen/LeadGenDailyForm')))
const LeadGenTeamView = lazy(pageModule(() => import('../pages/app/leadgen/LeadGenTeamView')))
const LeadGenBreakdown = lazy(pageModule(() => import('../pages/app/leadgen/LeadGenBreakdown')))
const LeadGenAnalytics = lazy(pageModule(() => import('../pages/app/leadgen/LeadGenAnalytics')))
const EcommerceDailyLog = lazy(pageModule(() => import('../pages/app/ecommerce/EcommerceDailyLog')))
const EcommerceTeamView = lazy(pageModule(() => import('../pages/app/ecommerce/EcommerceTeamView')))
const EcommerceBoard = lazy(pageModule(() => import('../pages/app/ecommerce/EcommerceBoard')))
const EcommerceStock = lazy(pageModule(() => import('../pages/app/ecommerce/EcommerceStock')))
const InventoryList = lazy(pageModule(() => import('../pages/app/inventory/InventoryList')))
const InventoryRequests = lazy(pageModule(() => import('../pages/app/inventory/InventoryRequests')))
const InventoryTeam = lazy(pageModule(() => import('../pages/app/inventory/InventoryTeam')))
const RdpRecords = lazy(pageModule(() => import('../pages/app/ecommerce/RdpRecords')))
const DocsLinks = lazy(pageModule(() => import('../pages/app/itad/DocsLinks')))
const LeadDialer = lazy(pageModule(() => import('../pages/app/itad/dialer/LeadDialer')))
const LeadsLayout = lazy(pageModule(() => import('../pages/app/leads/LeadsLayout')))
const Leads = lazy(pageModule(() => import('../pages/app/leads/Leads')))
const LeadsDashboard = lazy(pageModule(() => import('../pages/app/leads/LeadsDashboard')))
const LeadPage = lazy(pageModule(() => import('../pages/app/leads/LeadPage')))
const LeadTasks = lazy(pageModule(() => import('../pages/app/leads/LeadTasks')))
const LeadCalls = lazy(pageModule(() => import('../pages/app/leads/LeadCalls')))
const DealBoard = lazy(pageModule(() => import('../pages/app/leads/DealBoard')))
const LeadContacts = lazy(pageModule(() => import('../pages/app/leads/Contacts')))
const LeadReport = lazy(pageModule(() => import('../pages/app/leads/LeadReport')))
const LeadSettings = lazy(pageModule(() => import('../pages/app/leads/LeadSettings')))
const MarketingTaskRedirect = lazy(pageModule(() => import('../pages/app/marketing/MarketingTaskRedirect')))
const MarketingTeam = lazy(pageModule(() => import('../pages/app/marketing/MarketingTeam')))
const SeoActivity = lazy(pageModule(() => import('../pages/app/marketing/SeoActivity')))
const ContentActivity = lazy(pageModule(() => import('../pages/app/marketing/ContentActivity')))
const ContentDailyLog = lazy(pageModule(() => import('../pages/app/marketing/ContentDailyLog')))
const SocialPlanner = lazy(pageModule(() => import('../pages/app/marketing/SocialPlanner')))
const AdsCampaigns = lazy(pageModule(() => import('../pages/app/marketing/AdsCampaigns')))
const EmailMarketing = lazy(pageModule(() => import('../pages/app/marketing/EmailMarketing')))
const MarketingAnalytics = lazy(pageModule(() => import('../pages/app/marketing/MarketingAnalytics')))
const MarketingBrands = lazy(pageModule(() => import('../pages/app/marketing/MarketingBrands')))
const MarketingProfiles = lazy(pageModule(() => import('../pages/app/marketing/MarketingProfiles')))
const SocialMonthly = lazy(pageModule(() => import('../pages/app/marketing/SocialMonthly')))
const SocialAnalytics = lazy(pageModule(() => import('../pages/app/marketing/SocialAnalytics')))
const SocialHome = lazy(pageModule(() => import('../pages/app/social/SocialHome')))
const SocialProject = lazy(pageModule(() => import('../pages/app/social/SocialProject')))
const SocialCalendar = lazy(pageModule(() => import('../pages/app/social/SocialCalendar')))
const SocialGrowth = lazy(pageModule(() => import('../pages/app/social/SocialGrowth')))
const SocialWork = lazy(pageModule(() => import('../pages/app/social/SocialWork')))
const SocialEngagement = lazy(pageModule(() => import('../pages/app/social/SocialEngagement')))
const SocialPosts = lazy(pageModule(() => import('../pages/app/social/SocialPosts')))
const SocialMedia = lazy(pageModule(() => import('../pages/app/social/SocialMedia')))
const SocialTemplates = lazy(pageModule(() => import('../pages/app/social/SocialTemplates')))
const SocialAccounts = lazy(pageModule(() => import('../pages/app/social/SocialAccounts')))
const SocialSchedule = lazy(pageModule(() => import('../pages/app/social/SocialSchedule')))
const SocialWebhooks = lazy(pageModule(() => import('../pages/app/social/SocialWebhooks')))
const MarketingBlogs = lazy(pageModule(() => import('../pages/app/marketing/MarketingBlogs')))
const MasterPlan = lazy(pageModule(() => import('../pages/app/marketing/MasterPlan')))
const MyAttendance = lazy(pageModule(() => import('../pages/app/attendance/MyAttendance')))
const TeamAttendance = lazy(pageModule(() => import('../pages/app/attendance/TeamAttendance')))
const MyTodo = lazy(pageModule(() => import('../pages/app/MyTodo')))
const Notes = lazy(pageModule(() => import('../pages/app/Notes')))
const Requests = lazy(pageModule(() => import('../pages/app/Requests')))
const People = lazy(pageModule(() => import('../pages/app/People')))
const SalesDocs = lazy(pageModule(() => import('../pages/app/SalesDocs')))
const ReportBuilder = lazy(pageModule(() => import('../pages/app/ReportBuilder')))
const ImportData = lazy(pageModule(() => import('../pages/app/ImportData')))
const MyTasks = lazy(pageModule(() => import('../pages/app/MyTasks')))
const MeetingNotes = lazy(pageModule(() => import('../pages/app/ecommerce/MeetingNotes')))
const AdminUsers = lazy(pageModule(() => import('../pages/app/admin/AdminUsers')))
const AdminTargets = lazy(pageModule(() => import('../pages/app/admin/AdminTargets')))
const AdminTags = lazy(pageModule(() => import('../pages/app/admin/AdminTags')))
const AdminLeave = lazy(pageModule(() => import('../pages/app/admin/AdminLeave')))
const AdminNetworks = lazy(pageModule(() => import('../pages/app/admin/AdminNetworks')))
const Start = lazy(pageModule(() => import('../pages/auth/Start')))
const OAuthAuthorize = lazy(pageModule(() => import('../pages/auth/OAuthAuthorize')))
const Setup = lazy(pageModule(() => import('../pages/app/Setup')))
const Billing = lazy(pageModule(() => import('../pages/app/billing/Billing')))
const TestCheckout = lazy(pageModule(() => import('../pages/app/billing/TestCheckout')))
const InvoiceView = lazy(pageModule(() => import('../pages/app/billing/InvoiceView')))
const VerifyEmail = lazy(pageModule(() => import('../pages/auth/VerifyEmail')))
const CompanySettings = lazy(pageModule(() => import('../pages/app/admin/CompanySettings')))
const DepartmentStudio = lazy(pageModule(() => import('../pages/app/admin/DepartmentStudio')))
const BlockBuilder = lazy(pageModule(() => import('../pages/app/admin/BlockBuilder')))
const CustomBlockPage = lazy(pageModule(() => import('../pages/app/custom/CustomBlockPage')))
const MyDailyReport = lazy(pageModule(() => import('../pages/app/dailyReport/MyDailyReport')))
const TeamDailyReport = lazy(pageModule(() => import('../pages/app/dailyReport/TeamDailyReport')))
const ReportForms = lazy(pageModule(() => import('../pages/app/dailyReport/ReportForms')))
const FinancialReports = lazy(pageModule(() => import('../pages/app/admin/FinancialReports')))
const AdminActivity = lazy(pageModule(() => import('../pages/app/admin/AdminActivity')))
const SystemHealth = lazy(pageModule(() => import('../pages/app/admin/SystemHealth')))
const OwnerApp = lazy(pageModule(() => import('../pages/owner/OwnerApp')))
const HelpPage = lazy(pageModule(() => import('../pages/app/HelpPage')))
const Guides = lazy(pageModule(() => import('../pages/app/Guides')))
const ProjectsList = lazy(pageModule(() => import('../pages/app/projects/ProjectsList')))
const ProjectBoard = lazy(pageModule(() => import('../pages/app/projects/ProjectBoard')))
const ProjectSettings = lazy(pageModule(() => import('../pages/app/projects/ProjectSettings')))
const ProjectsDashboard = lazy(pageModule(() => import('../pages/app/projects/ProjectsDashboard')))
const SharedWithMe = lazy(pageModule(() => import('../pages/app/projects/SharedWithMe')))
const DocPage = lazy(pageModule(() => import('../pages/app/projects/docs/DocPage')))
const SheetPage = lazy(pageModule(() => import('../pages/app/projects/sheets/SheetPage')))
const ChatPage = lazy(pageModule(() => import('../pages/app/chat/ChatPage')))
const CalendarPage = lazy(pageModule(() => import('../pages/app/meetings/CalendarPage')))
const MeetingPage = lazy(pageModule(() => import('../pages/app/meetings/MeetingPage')))
const GuestJoin = lazy(pageModule(() => import('../pages/GuestJoin')))
const PublicFiles = lazy(pageModule(() => import('../pages/PublicFiles')))
const QuickLogWindow = lazy(pageModule(() => import('../pages/QuickLogWindow')))
const Notifications = lazy(pageModule(() => import('../pages/app/Notifications')))

// See CLAUDE.md "Screen map". Public auth routes + protected /app/* under the shell.
export const router = createBrowserRouter([
  // The phone app never shows the marketing site: it opens the app (or the sign-in page).
  { path: '/', element: isNativeApp() ? <Navigate to="/app" replace /> : <Page><Landing /></Page> },
  { path: '/pricing', element: <Page><Pricing /></Page> },
  { path: '/security', element: <Page><Security /></Page> },
  { path: '/product', element: <Page><Product /></Page> },
  { path: '/product/:slug', element: <Page><Product /></Page> },
  { path: '/solutions', element: <Page><Solutions /></Page> },
  { path: '/solutions/:slug', element: <Page><Solutions /></Page> },
  ...['/terms', '/privacy', '/cookies', '/dpa'].map((path) => ({ path, element: <Page><Legal /></Page> })),

  // Public auth
  { path: '/login', element: <Login /> },
  { path: '/c/:slug', element: <Login /> },
  { path: '/start', element: <Page><Start /></Page> },
  { path: '/verify-email', element: <Page><VerifyEmail /></Page> },
  { path: '/signup', element: <Page><Signup /></Page> },
  { path: '/forgot-password', element: <Page><ForgotPassword /></Page> },
  { path: '/reset-password', element: <Page><ResetPassword /></Page> },
  { path: '/reset-success', element: <Page><ResetSuccess /></Page> },

  // The owner console (erp, step 0): only the Metriq owner signs in here.
  { path: '/owner/*', errorElement: <RouteError />, element: <Suspense fallback={null}><OwnerApp /></Suspense> },

  // People outside Metriq joining a call by link (no login)
  { path: '/join/:token', element: <Suspense fallback={null}><GuestJoin /></Suspense> },

  // A project file or folder opened by an outside link (no login, read only)
  { path: '/f/:token', element: <Suspense fallback={null}><PublicFiles /></Suspense> },

  // An app (Claude, ChatGPT...) asks to sign in to Metriq: the Allow page (signed in, no shell; server/src/lib/mcpAuth.ts)
  { path: '/app/oauth/authorize', errorElement: <RouteError />, element: <RequireAuth><Suspense fallback={null}><OAuthAuthorize /></Suspense></RequireAuth> },

  // The ITAD Quick Log in its own small window (signed in, no shell)
  { path: '/quicklog', errorElement: <RouteError />, element: <RequireAuth><Suspense fallback={null}><QuickLogWindow /></Suspense></RequireAuth> },

  // Authenticated app shell
  {
    path: '/app',
    errorElement: <RouteError />,
    element: (
      <RequireAuth>
        <AppShellRoute />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Navigate to="/app/dashboard" replace /> },
      { path: 'dashboard', element: <DashboardIndex /> },
      { path: 'reports', element: <MyReports /> },
      { path: 'analytics', element: <MyPerformance /> },
      { path: 'todo', element: <MyTodo /> },
      { path: 'notes', element: <Notes /> },
      { path: 'requests', element: <RequireFlag flag="requests"><Requests /></RequireFlag> },
      { path: 'people', element: <RequireFlag flag="people-records"><People /></RequireFlag> },
      { path: 'sales', element: <RequireFlag flag="sales-docs"><SalesDocs /></RequireFlag> },
      { path: 'report-builder', element: <RequireFlag flag="report-builder"><ReportBuilder /></RequireFlag> },
      { path: 'import', element: <RequireFlag flag="data-import"><ImportData /></RequireFlag> },
      { path: 'setup', element: <RequirePower power="company.settings"><Setup /></RequirePower> },
      { path: 'billing', element: <RequirePower power="company.settings"><Billing /></RequirePower> },
      { path: 'billing/test-checkout', element: <RequirePower power="company.settings"><TestCheckout /></RequirePower> },
      { path: 'billing/invoices/:id', element: <RequirePower power="company.settings"><InvoiceView /></RequirePower> },
      { path: 'daily-report', element: <RequireFlag flag="daily-report"><MyDailyReport /></RequireFlag> },
      { path: 'daily-report/team', element: <RequireFlag flag="daily-report"><TeamDailyReport /></RequireFlag> },
      { path: 'daily-report/forms', element: <RequireFlag flag="daily-report"><ReportForms /></RequireFlag> },
      { path: 'tasks', element: <MyTasks /> },
      { path: 'settings', element: <Settings /> },
      { path: 'profile', element: <Settings /> },

      // Team submission status + per-member profiles (TL/Admin)
      { path: 'team/members', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><TeamMembers /></RequireRole> },
      { path: 'reports/monthly', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><ReportsMonthly /></RequireRole> },
      { path: 'team/not-submitted', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><NotSubmitted /></RequireRole> },
      { path: 'members/:id', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><MemberProfile /></RequireRole> },

      // Feedback (all roles — members receive, leads author & receive replies)
      { path: 'feedback', element: <Feedback /> },
      { path: 'metra', element: <RequireFlag flag="metra"><MetraPage /></RequireFlag> },
      { path: 'connectors', element: <Connectors /> },
      { path: 'connectors/:id', element: <Connectors /> },
      { path: 'feedback/:id', element: <FeedbackThread /> },
      { path: 'help', element: <HelpPage /> },
      // Guides: how each part works (src/guides). For everyone.
      { path: 'guide', element: <Guides /> },
      { path: 'guide/:id', element: <Guides /> },

      // Quality Assurance
      { path: 'qa/evaluate', element: <RequireRole roles={['QA', 'QA_LEAD', 'SUPER_ADMIN']}><QaEvaluate /></RequireRole> },
      { path: 'qa/scorecards', element: <RequireRole roles={['QA', 'QA_LEAD', 'SUPER_ADMIN']}><QaScorecards /></RequireRole> },
      { path: 'qa/analytics', element: <RequireRole roles={['QA', 'QA_LEAD', 'SUPER_ADMIN', 'TEAM_LEAD']}><QaTeam /></RequireRole> },
      { path: 'qa/evaluators', element: <RequireRole roles={['QA_LEAD', 'SUPER_ADMIN']}><QaEvaluators /></RequireRole> },
      { path: 'qa/my', element: <MyQaScores /> },
      { path: 'qa/evaluations', element: <RequireRole roles={['QA', 'QA_LEAD', 'SUPER_ADMIN', 'TEAM_LEAD']}><QaEvaluationsList /></RequireRole> },
      { path: 'qa/evaluations/:id', element: <QaEvaluationDetail /> },
      { path: 'qa/evaluations/:id/edit', element: <RequireRole roles={['QA', 'QA_LEAD', 'SUPER_ADMIN']}><QaEvaluationEdit /></RequireRole> },

      // ITAD
      { path: 'itad/log', element: <ItadDailyLog /> },
      { path: 'itad/bids', element: <BidTracker /> },
      { path: 'itad/docs', element: <DocsLinks /> },
      { path: 'itad/dialer', element: <LeadDialer /> },
      {
        path: 'leads',
        element: <RequireFlag flag="lead-management"><LeadsLayout /></RequireFlag>,
        children: [
          { index: true, element: <Leads /> },
          { path: 'dashboard', element: <LeadsDashboard /> },
          { path: 'board', element: <DealBoard /> },
          { path: 'contacts', element: <LeadContacts /> },
          { path: 'tasks', element: <LeadTasks /> },
          { path: 'calls', element: <LeadCalls /> },
          { path: 'report', element: <RequireFlag flag="cmr"><LeadReport /></RequireFlag> },
          { path: 'settings', element: <RequireRole roles={['SUPER_ADMIN']}><LeadSettings /></RequireRole> },
          { path: ':id', element: <LeadPage /> },
        ],
      },
      { path: 'itad/team', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><ItadTeamView /></RequireRole> },
      { path: 'itad/analytics', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><ItadAnalytics /></RequireRole> },

      // Lead Generation
      { path: 'leadgen/log', element: <LeadGenDailyForm /> },
      { path: 'leadgen/team', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><LeadGenTeamView /></RequireRole> },
      { path: 'leadgen/breakdown', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><LeadGenBreakdown /></RequireRole> },
      { path: 'leadgen/analytics', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><LeadGenAnalytics /></RequireRole> },


      // Ecommerce
      { path: 'ecommerce/log', element: <EcommerceDailyLog /> },
      { path: 'ecommerce/board', element: <EcommerceBoard /> },
      { path: 'ecommerce/stock', element: <EcommerceStock /> },
      { path: 'ecommerce/team', element: <EcommerceTeamView /> },
      { path: 'ecommerce/notes', element: <MeetingNotes /> },
      { path: 'ecommerce/rdp', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><RdpRecords /></RequireRole> },

      // Projects + chat (membership is enforced by the API; every role can open these)
      { path: 'projects', element: <ProjectsList /> },
      { path: 'projects/dashboard', element: <ProjectsDashboard /> },
      { path: 'projects/shared', element: <SharedWithMe /> },
      { path: 'projects/:key', element: <ProjectBoard /> },
      { path: 'projects/:key/settings', element: <ProjectSettings /> },
      { path: 'projects/:key/docs/:fileId', element: <DocPage /> },
      { path: 'projects/:key/sheets/:sheetId', element: <SheetPage /> },
      { path: 'chat', element: <ChatPage /> },
      { path: 'calendar', element: <CalendarPage /> },
      { path: 'meetings/:id', element: <MeetingPage /> },
      { path: 'notifications', element: <Notifications /> },

      // Inventory
      { path: 'inventory', element: <InventoryList /> },
      { path: 'inventory/requests', element: <InventoryRequests /> },
      { path: 'inventory/team', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><InventoryTeam /></RequireRole> },

      // Marketing
      // The board was retired: old task links go on to the planner / content / SEO page.
      { path: 'marketing/board', element: <MarketingTaskRedirect /> },
      // Retired pages: old bookmarks go to where that work lives now.
      { path: 'marketing/social', element: <Navigate to="/app/marketing/social/monthly" replace /> },
      { path: 'marketing/seo/analytics', element: <Navigate to="/app/marketing/seo" replace /> },
      { path: 'marketing/team', element: <RequireRole roles={['TEAM_LEAD', 'SUB_DEPT_LEAD', 'SUPER_ADMIN']}><MarketingTeam /></RequireRole> },
      // Social Planner replaces the old editorial calendar — keep the link alive.
      { path: 'marketing/calendar', element: <Navigate to="/app/marketing/planner" replace /> },
      // The Social workspace (Dec 2026): projects, posts and their approval, calendar, growth, team work.
      { path: 'social', element: <RequireFlag flag="social-studio"><SocialHome /></RequireFlag> },
      { path: 'social/calendar', element: <RequireFlag flag="social-studio"><SocialCalendar /></RequireFlag> },
      { path: 'social/growth', element: <RequireFlag flag="social-studio"><SocialGrowth /></RequireFlag> },
      { path: 'social/work', element: <RequireFlag flag="social-studio"><SocialWork /></RequireFlag> },
      { path: 'social/engagement', element: <RequireFlag flag="social-studio"><SocialEngagement /></RequireFlag> },
      { path: 'social/posts', element: <RequireFlag flag="social-studio"><SocialPosts /></RequireFlag> },
      { path: 'social/media', element: <RequireFlag flag="social-studio"><SocialMedia /></RequireFlag> },
      { path: 'social/templates', element: <RequireFlag flag="social-studio"><SocialTemplates /></RequireFlag> },
      { path: 'social/accounts', element: <RequireFlag flag="social-studio"><SocialAccounts /></RequireFlag> },
      { path: 'social/schedule', element: <RequireFlag flag="social-studio"><SocialSchedule /></RequireFlag> },
      { path: 'social/webhooks', element: <RequireFlag flag="social-studio"><SocialWebhooks /></RequireFlag> },
      { path: 'social/p/:slug', element: <RequireFlag flag="social-studio"><SocialProject /></RequireFlag> },
      { path: 'marketing/planner', element: <MovedWhenOn flag="social-studio" to="/app/social/calendar"><SocialPlanner /></MovedWhenOn> },
      { path: 'marketing/seo', element: <SeoActivity /> },
      { path: 'marketing/social/monthly', element: <MovedWhenOn flag="social-studio" to="/app/social/growth"><SocialMonthly /></MovedWhenOn> },
      { path: 'marketing/social/analytics', element: <MovedWhenOn flag="social-studio" to="/app/social/growth"><SocialAnalytics /></MovedWhenOn> },
      { path: 'marketing/content', element: <ContentActivity /> },
      { path: 'marketing/content/log', element: <ContentDailyLog /> },
      { path: 'marketing/ads', element: <AdsCampaigns /> },
      { path: 'marketing/email', element: <EmailMarketing /> },
      { path: 'marketing/blogs', element: <MarketingBlogs /> },
      { path: 'marketing/plan', element: <MasterPlan /> },
      { path: 'marketing/analytics', element: <RequireRole roles={['TEAM_LEAD', 'SUB_DEPT_LEAD', 'SUPER_ADMIN']}><MarketingAnalytics /></RequireRole> },
      { path: 'marketing/brands', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><MarketingBrands /></RequireRole> },
      { path: 'marketing/profiles', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><MarketingProfiles /></RequireRole> },

      // Attendance (all authed users; team view for TL/Admin)
      { path: 'attendance/me', element: <MyAttendance /> },
      { path: 'attendance/team', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><TeamAttendance /></RequireRole> },

      // Admin
      { path: 'admin/users', element: <RequireRole roles={['SUPER_ADMIN']}><AdminUsers /></RequireRole> },
      { path: 'admin/targets', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><AdminTargets /></RequireRole> },
      { path: 'admin/tags', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><AdminTags /></RequireRole> },
      { path: 'admin/leave', element: <RequireRole roles={['TEAM_LEAD', 'SUPER_ADMIN']}><AdminLeave /></RequireRole> },
      { path: 'admin/networks', element: <RequireRole roles={['SUPER_ADMIN']}><AdminNetworks /></RequireRole> },
      { path: 'admin/company', element: <RequirePower power="company.settings"><CompanySettings /></RequirePower> },
      { path: 'admin/company/departments/:id', element: <RequirePower power="company.settings"><RequireFlag flag="department-studio"><DepartmentStudio /></RequireFlag></RequirePower> },
      { path: 'admin/company/blocks/:id', element: <RequirePower power="company.settings"><RequireFlag flag="department-studio"><BlockBuilder /></RequireFlag></RequirePower> },
      { path: 'custom/:id', element: <CustomBlockPage /> },
      { path: 'admin/financials', element: <RequireFinance><FinancialReports /></RequireFinance> },
      { path: 'admin/activity', element: <RequireRole roles={['SUPER_ADMIN', 'TEAM_LEAD']}><AdminActivity /></RequireRole> },
      { path: 'admin/health', element: <RequireHealth><SystemHealth /></RequireHealth> },
    ],
  },

  { path: '*', element: <NotFound /> },
])

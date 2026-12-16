import { BarChart3, FileUp, Inbox, Phone, Receipt, Target } from 'lucide-react'
import type { Guide } from './types'

/** The guides of the selling side: calling, lead generation, the lead list, sales documents, import and reports. */
export const GUIDES_SALES: Guide[] = [
  {
    id: 'itad',
    title: 'ITAD (sales calling)',
    icon: Phone,
    tone: 'indigo',
    paths: ['/app/itad/log', '/app/itad/dialer', '/app/itad/bids', '/app/itad/docs', '/app/itad/team', '/app/itad/analytics'],
    summary: `Log your daily calls, work your call list, track deals and see how the team is doing.`,
    what: `ITAD is the section for the sales calling team. Each person logs the calling numbers of the day once a day, and Metriq works out the rates and the trends from them. The section also holds your call list, your deals and your own documents and links. In a company other than the first one, this section carries that company's own name for the department.`,
    who: `Members, Team Leads and Sub-Dept Leads of the calling department log their day, use the dialer, track deals and keep documents. Team Leads also get "Team View" and "Analytics". A Super Admin sees every screen of the section and is not in the team table.`,
    setup: {
      title: `Before you start: set the targets`,
      who: `Team Lead or Super Admin`,
      text: `The daily target decides the status of each person and the target line on the charts. Without a target, nobody can be below it.`,
      steps: [
        `Open "Targets" in the menu.`,
        `Pick "Calls Dialed", enter the daily target under "Max value" and press "Save".`,
      ],
      to: '/app/admin/targets',
    },
    sections: [
      {
        title: `Log your day`,
        text: `There is one entry for each day. It holds eight numbers: "Calls Dialed", "Connected", "Voicemail", "Emails Sent", "Interested", "Working On", "Closed" and "RFQs". Saving the same day again updates the entry. It never makes a second one.`,
        steps: [
          `Open "Daily Log".`,
          `Set each of the eight numbers.`,
          `Write under "Notes / Comments" if something needs explaining.`,
          `Press "Submit Day".`,
          `If you are off, switch on "On Leave / Off Today" and press "Submit On-Leave Day".`,
        ],
        to: '/app/itad/log',
      },
      {
        title: `Count calls as you make them`,
        text: `The round "Quick Log" button is on every page for people who log a day. Each tap adds one to a number. It saves by itself a moment after the last tap, so you do not have to remember the numbers until the evening.`,
        steps: [
          `Press "Quick Log".`,
          `Tap plus beside the thing that just happened.`,
          `Press "Full Daily Log" when you want the whole form.`,
        ],
      },
      {
        title: `Work your call list`,
        text: `The dialer holds your own leads, from a file you import. It shows who can be called right now by the lead's own clock, and which follow-ups are due.`,
        steps: [
          `Open "Lead Dialer" and press "Import my leads".`,
          `Choose a CSV or Excel file and pick the column for each field.`,
          `Open the "Leads" tab and open a lead.`,
          `Write what happened and press "Save note".`,
          `Open the "Follow-ups" tab to see what is overdue and what is due today.`,
        ],
        to: '/app/itad/dialer',
      },
      {
        title: `Track a deal`,
        text: `A deal is a bid or a quote you are working on. Won deals feed the financial report, so keep the status and the price right.`,
        steps: [
          `Open "Deal Tracker" and press "New deal".`,
          `Fill in "Bid title", "Company", "Type" and "Due date & time".`,
          `Press "Add bid".`,
          `When it is decided, set the status to won or lost in the list. A window asks for the "Awarded price".`,
          `Click a card at the top, for example "Submitted", to see only those deals.`,
        ],
        to: '/app/itad/bids',
      },
      {
        title: `Keep your documents and links`,
        text: `This is a private shelf for the price lists, forms and links you use often. Only you can see what you add.`,
        steps: [
          `Open "Docs & Links" and press "Add document or link".`,
          `Give it a "Name", then paste a link or attach a file.`,
          `Tick "Pin to the top" for the ones you use most.`,
          `Press "Save".`,
        ],
        to: '/app/itad/docs',
      },
      {
        title: `Watch the team`,
        who: `Team Lead`,
        text: `One row for each Member and Sub-Dept Lead, for the dates picked at the top of the app: who submitted, the numbers and the rates. Team Leads are not in the table. "Top Agents" lists the three people with the most dials.`,
        steps: [
          `Open "Team View".`,
          `Pick the dates at the top of the app.`,
          `Read the "Performance Matrix". Click a person to open their page.`,
          `Press "Export CSV" to take the table out.`,
        ],
        to: '/app/itad/team',
      },
      {
        title: `Read the trends`,
        who: `Team Lead`,
        text: `Charts for the dates picked: "Dial Volume" against the target, "Connect Rate Trend", "Lifecycle Funnel" and "Period Comparison" with the period before.`,
        steps: [
          `Open "Analytics".`,
          `Pick the dates at the top of the app.`,
          `In "Dial Volume", compare the calls made with the target.`,
        ],
        to: '/app/itad/analytics',
      },
    ],
    tips: [
      `Rates are worked out, never typed. The connect rate is "Connected" divided by "Calls Dialed".`,
      `Numbers you set and did not submit are kept in your browser, so a refresh does not lose them.`,
      `You cannot log a day in the future.`,
      `Importing a file into the dialer again updates the leads already there and adds the new ones. Your notes and history stay.`,
      `A deal that is still active and due within 48 hours shows in red.`,
    ],
    faq: [
      {
        q: `I submitted the wrong numbers. What now?`,
        a: `This works for today only. Open "Daily Log", correct the numbers and press "Submit Day" again. The entry of today is updated. An earlier day cannot be changed here.`,
      },
      {
        q: `Does a leave day pull my average down?`,
        a: `No. A day marked as leave adds nothing and is left out of the averages and the targets.`,
      },
      {
        q: `What do the status words mean?`,
        a: `"Below Target" means the average dials per working day are under 60 percent of the daily target. "Attention" means calls are made but fewer than 20 percent connect. "Exceeding" means the target is met, or no target is set, and 30 percent or more connect. Anything else is "Optimal".`,
      },
    ],
  },
  {
    id: 'lead-generation',
    title: 'Lead Generation',
    icon: Target,
    tone: 'emerald',
    paths: ['/app/leadgen/log', '/app/leadgen/team', '/app/leadgen/breakdown', '/app/leadgen/analytics'],
    summary: `Log the leads you found each day and follow the team from lead to sales.`,
    what: `Lead Generation is the section for the team that finds new leads. Each person logs the numbers of the day once a day, with the industries the leads came from. Metriq adds the days up into the team view and the trend charts. The monthly breakdown is typed in by the Team Lead.`,
    who: `Members of the Lead Generation department log their day. Team Leads also get "Team View", "Monthly Breakdown" and "Analytics". A Super Admin can open the team screens.`,
    setup: {
      title: `Before you start: set the target`,
      who: `Team Lead or Super Admin`,
      text: `The weekly lead target decides who shows as below target. Metriq divides the weekly target by five to get the target of one day. A daily target for leads is not read.`,
      steps: [
        `Open "Targets" in the menu.`,
        `Pick "Leads Generated", set the period to "Weekly", enter the target under "Max value" and press "Save".`,
      ],
      to: '/app/admin/targets',
    },
    sections: [
      {
        title: `Log your day`,
        text: `There is one entry for each day. "Core Metrics" holds five numbers: "Leads Generated", "Accounts Researched", "Contacts Found", "Qualified (MQL)" and "Handed to Sales (SQL)". Saving the same day again updates the entry.`,
        steps: [
          `Open "Daily Log".`,
          `Fill in the five numbers under "Core Metrics".`,
          `Under "Industry Breakdown", add each industry and how many leads came from it.`,
          `Write the campaign under "Data source / campaign".`,
          `Press "Submit Day".`,
          `If you are off, switch on "On Leave / Off Today" and press "Submit On-Leave Day".`,
        ],
        to: '/app/leadgen/log',
      },
      {
        title: `See the team`,
        who: `Team Lead`,
        text: `The numbers of the team. The cards at the top and "Leads by Industry" always show this month, from "Monthly Breakdown". "Lead Pipeline" and the "Team Performance Matrix" follow the dates picked at the top of the app. "Lead Pipeline" shows how many moved from lead to qualified to handed to sales.`,
        steps: [
          `Open "Team View".`,
          `Pick the dates at the top of the app.`,
          `Read the "Team Performance Matrix" for each person.`,
          `Press "Export CSV" to take the table out.`,
        ],
        to: '/app/leadgen/team',
      },
      {
        title: `Keep the monthly breakdown`,
        who: `Team Lead`,
        text: `This is the leads of one month, split by campaign and by industry. The numbers are typed in here. The campaign cards on the team view read from this page.`,
        steps: [
          `Open "Monthly Breakdown" and pick the month.`,
          `Under "Campaigns", add a row for each campaign with its name and its count.`,
          `Under "Industries", do the same for each industry.`,
          `Press "Save".`,
        ],
        to: '/app/leadgen/breakdown',
      },
      {
        title: `Read the trends`,
        who: `Team Lead`,
        text: `Charts for the dates picked: "Lead Volume", the share of leads that became qualified, "Lead Pipeline" and "Period Comparison" with the period before.`,
        steps: [
          `Open "Analytics".`,
          `Pick the dates at the top of the app.`,
          `Look at "Period Comparison" to see if the team is doing better than before.`,
        ],
        to: '/app/leadgen/analytics',
      },
    ],
    tips: [
      `The rates are worked out for you. Lead to qualified is "Qualified (MQL)" divided by "Leads Generated". The second rate is "Handed to Sales (SQL)" divided by "Qualified (MQL)".`,
      `You cannot log a day in the future, and a month in the future cannot be picked in "Monthly Breakdown".`,
      `A person shows as below target when the average leads per working day are under 60 percent of one fifth of the weekly target.`,
    ],
    faq: [
      {
        q: `I submitted the wrong numbers. What now?`,
        a: `This works for today only. Open "Daily Log", correct the numbers and press "Submit Day" again. The entry of today is updated. An earlier day cannot be changed here.`,
      },
      {
        q: `Why are the campaign cards on the team view empty?`,
        a: `They read this month from "Monthly Breakdown". Fill in the month there and press "Save". The two campaign cards count only campaigns with BBR or RTLG in the name.`,
      },
      {
        q: `Does a leave day pull my average down?`,
        a: `No. A day marked as leave adds nothing and is left out of the averages and the targets.`,
      },
    ],
  },
  {
    id: 'leads',
    title: 'Leads (CRM)',
    icon: Inbox,
    tone: 'sky',
    paths: ['/app/leads/dashboard', '/app/leads', '/app/leads/board', '/app/leads/contacts', '/app/leads/tasks', '/app/leads/calls', '/app/leads/report', '/app/leads/settings'],
    summary: `Keep every lead in one list, give it to a person, follow it up and close it.`,
    what: `Leads is where the company keeps the companies and people it wants to sell to. A lead belongs to a business, which is one pipeline with its own stages, tags and people. Each lead has a status, an owner and a next step, so nothing is forgotten. Newer companies see this section named "CRM".`,
    who: `You see this section when you have been added to a business. A rep sees the leads given to them. A manager sees every lead of the business and gives leads out. Only a Super Admin opens "Lead Settings".`,
    setup: {
      title: `Before you start: make a business and add people`,
      who: `Super Admin`,
      text: `Nobody sees a lead until there is a business with people in it.`,
      steps: [
        `Open "Lead Settings" and press "Add business". Some companies see "Add pipeline" there.`,
        `On the "People" tab, pick a person, choose rep or manager and press "Add".`,
        `On the "Stages and tags" tab, set the stages a lead moves through.`,
        `On the "Lead sources" tab, copy the address under "Website form" into the form of your website, so new enquiries become leads.`,
        `Press "Send a test lead" to check that it arrives.`,
      ],
      to: '/app/leads/settings',
    },
    sections: [
      {
        title: `See where things stand`,
        text: `The dashboard shows the main numbers for the dates you pick, the "Pipeline" by stage and your "Scheduled tasks".`,
        steps: [
          `Open "Lead Dashboard".`,
          `Pick the dates at the top.`,
          `Click a card or a stage to open the leads behind it.`,
        ],
        to: '/app/leads/dashboard',
      },
      {
        title: `Add a lead`,
        text: `Metriq warns you when the lead looks like one already in the list, so it is not added twice. A lead added by a rep belongs to that rep.`,
        steps: [
          `Open "Leads" and press "Add lead".`,
          `Fill in "Company", "Contact name", "Phone" and "Email".`,
          `A manager can pick the owner under "Give it to".`,
          `Press "Add lead".`,
        ],
        to: '/app/leads',
      },
      {
        title: `Import leads from a sheet`,
        text: `Use this for a list you already have in a file.`,
        steps: [
          `In "Leads", press "Import".`,
          `Drop a CSV or Excel file. The first row must be the column names.`,
          `Check that each column is matched to the right field.`,
          `A manager can pick one person under "Give every lead to".`,
          `Start the import and read how many leads were added and how many were skipped.`,
        ],
        to: '/app/leads',
      },
      {
        title: `Work your leads`,
        text: `The status of a lead is changed in its row. A manager also changes the owner there. The quick filters "Open", "Mine" and "Overdue" find what needs work. "Late" shows only when there are late leads. A manager also has "Unassigned".`,
        steps: [
          `Open "Leads" and press a quick filter, for example "Mine".`,
          `Click a lead to open its page with the "Timeline".`,
          `Press "Log call" after each call.`,
          `As a manager, tick several rows to give them to one person.`,
        ],
        to: '/app/leads',
      },
      {
        title: `Move deals on the board`,
        text: `The board shows each lead as a card under its stage. A manager marks a deal as won on the board.`,
        steps: [
          `Open "Deal Board".`,
          `Drag a card to another stage.`,
          `When you drop it on a closing stage, write why under "Reason / note".`,
        ],
        to: '/app/leads/board',
      },
      {
        title: `Find a person`,
        text: `"Contacts" lists the people behind your leads. They come from the leads, so there is nothing to add here.`,
        steps: [
          `Open "Contacts".`,
          `Search a name, a role, a company, a phone number or an email.`,
          `Click a row to open the lead of that person.`,
        ],
        to: '/app/leads/contacts',
      },
      {
        title: `Do the follow-ups of today`,
        text: `Every next step on a lead is a task here. Writing a next step when you finish a task makes a new task on the same lead.`,
        steps: [
          `Open "Agent Tasks" and start with the "Overdue" tab, then "Today".`,
          `Press "Call" to ring the lead, or "Schedule" to move the task.`,
          `Press "Complete" and write the "Outcome".`,
          `Press "Mark done".`,
        ],
        to: '/app/leads/tasks',
      },
      {
        title: `Listen to calls`,
        text: `"On leads" holds the calls matched to a lead. "No lead yet" holds the calls that match no lead. A manager hears every call. A rep hears their own.`,
        steps: [
          `Open "Calls".`,
          `Pick "On leads" or "No lead yet".`,
          `Use "With recording" to list only the calls you can listen to.`,
        ],
        to: '/app/leads/calls',
      },
      {
        title: `Send the daily report`,
        text: `Only some businesses have this page. Metriq counts "Dials", "Connected", "Voicemails", "Emails" and "Interested" from the calls of the day.`,
        steps: [
          `Open "Daily Report".`,
          `Check the five numbers. If you change one, write why in the note.`,
          `Press "Submit report".`,
        ],
        to: '/app/leads/report',
      },
    ],
    tips: [
      `Closing a lead on the board clears its next step and finishes its open tasks.`,
      `Each stage of the board shows its newest 60 cards. Search the board to find an older one.`,
      `On a phone the board shows one stage at a time.`,
      `When a person is taken out of a business, their open leads go back to the managers.`,
    ],
    faq: [
      {
        q: `I see no leads. Why?`,
        a: `You are not in a business yet. Ask a Super Admin to add you under "Lead Settings".`,
      },
      {
        q: `My menu says "CRM Dashboard" and "Tasks". Is that the same thing?`,
        a: `Yes. Newer companies see "CRM", "CRM Dashboard", "Tasks" and "CRM Settings" in place of the names in this guide.`,
      },
      {
        q: `Why is "Deal Board" or "Contacts" not in my menu?`,
        a: `These two are extra parts that are switched on for each company. When they are off for yours, the menu does not show them.`,
      },
    ],
  },
  {
    id: 'quotes-invoices',
    title: 'Quotes and invoices',
    icon: Receipt,
    tone: 'amber',
    paths: ['/app/sales'],
    summary: `Write a quote or an invoice, send it to the customer and mark it accepted or paid.`,
    what: `Quotes and invoices is a simple place to make sales documents. A quote tells a customer the price. An invoice asks for the payment. Each document gets its own number, and the tiles at the top add up what is waiting and what was paid this month.`,
    who: `Anyone with this item in the menu can make documents. Team Leads and Super Admins see every document, others see the ones they made. A document is changed by the person who made it, or by a Super Admin.`,
    sections: [
      {
        title: `Make a quote`,
        text: `A new document starts as a draft. Nothing goes to the customer until you send it.`,
        steps: [
          `Open "Quotes and invoices" and stay on "Quotes".`,
          `Press the button for a new quote at the top.`,
          `Fill in "Customer" and the email of the customer. The email is needed to send the document from Metriq.`,
          `Under "Lines", describe each item with its quantity and price. Press "Add a line" for more.`,
          `Set "Currency", "Discount" and "Tax %" if you need them.`,
          `Press "Save as draft".`,
        ],
        to: '/app/sales',
      },
      {
        title: `Send it to the customer`,
        text: `You can let Metriq email the document, or save it as a PDF and send it yourself.`,
        steps: [
          `Open the document from the list.`,
          `Press "Email to customer", or press "Print or save as PDF".`,
          `If you sent it yourself, press "Mark as sent".`,
        ],
        to: '/app/sales',
      },
      {
        title: `Record the answer to a quote`,
        text: `Marking the answer keeps the tile of quotes without an answer honest. A quote must be sent before it can be answered. A declined quote cannot be made into an invoice.`,
        steps: [
          `Open the quote.`,
          `On a sent quote, press "Accepted" or "Declined".`,
          `Press "Make invoice" to make an invoice from the quote. This also marks the quote as accepted.`,
        ],
        to: '/app/sales',
      },
      {
        title: `Get an invoice paid`,
        text: `An invoice has a due date. Invoices past that date are counted as overdue at the top of the page.`,
        steps: [
          `Open "Invoices" and open the invoice.`,
          `Send it the same way as a quote.`,
          `When the money arrives, press "Mark as paid" and say how it was paid.`,
        ],
        to: '/app/sales',
      },
      {
        title: `Correct or cancel a document`,
        text: `Only a draft can be changed or deleted. "Void" cancels a sent invoice and keeps its number in the list.`,
        steps: [
          `Open the document and press "Back to draft".`,
          `Press "Edit", make the change and save it.`,
          `To cancel a sent invoice, press "Void".`,
        ],
        to: '/app/sales',
      },
    ],
    tips: [
      `The tiles at the top add documents of every currency together. If you use more than one currency, read them with care.`,
      `A quote becomes an invoice only once.`,
      `A line with no description is left out when you save. A document needs at least one line.`,
    ],
    faq: [
      {
        q: `Why can I not change a document?`,
        a: `Either it is not a draft, or someone else made it. Press "Back to draft" first. A paid invoice cannot be changed. Only the person who made it, or a Super Admin, changes it.`,
      },
      {
        q: `Why is there no "Delete" on my invoice?`,
        a: `Only a draft is deleted. Press "Void" on a sent invoice. Its number stays in the list.`,
      },
      {
        q: `Metriq will not email my document. Why?`,
        a: `The document has no email of the customer. Set it back to a draft, add the email and send it again.`,
      },
    ],
  },
  {
    id: 'import',
    title: 'Import',
    icon: FileUp,
    tone: 'violet',
    paths: ['/app/import'],
    summary: `Bring many people or many tasks into Metriq at once from a CSV file.`,
    what: `Import reads a CSV file and adds one thing for each line of it. It does two jobs: people for the company, and tasks for a project. Metriq checks the file first and shows what it will do. Nothing is saved until you confirm.`,
    who: `Importing people is for a Super Admin. Importing tasks is for anyone who can add tasks to the project.`,
    sections: [
      {
        title: `Prepare the file`,
        text: `The first line of the file holds the column names. Capitals and the order of the columns do not matter.`,
        steps: [
          `Open "Import" and press "Download an example" to get a file with the right columns.`,
          `For people, fill in name and email. Role, team and job title can stay empty.`,
          `For tasks, fill in title. Description, assignee, due and priority can stay empty.`,
          `Save the file as CSV.`,
        ],
        to: '/app/import',
      },
      {
        title: `Import people`,
        who: `Super Admin`,
        text: `Each new person gets an email with a link to choose their own password.`,
        steps: [
          `Open "Import" and choose "People".`,
          `Press "Choose a CSV file" and pick your file.`,
          `Press "Check the file" and read the result of each line.`,
          `Correct the file if a line has a problem, then press the import button.`,
        ],
        to: '/app/import',
      },
      {
        title: `Import tasks into a project`,
        text: `The tasks go into one project, as new tasks on its board.`,
        steps: [
          `Open "Import" and choose "Tasks".`,
          `Pick the project under "Project the tasks go into".`,
          `Press "Choose a CSV file", then "Check the file".`,
          `Read the result of each line, then press the import button.`,
        ],
        to: '/app/import',
      },
    ],
    tips: [
      `One file holds up to 1,000 lines and up to 2 MB.`,
      `A line with a problem is left out. The other lines still go in.`,
      `The role is member, team lead or admin. Left empty, the person becomes a Member.`,
      `The team must be the name of a team that already exists.`,
      `The assignee is the email of someone in the project. The due date is written like 2026-12-31.`,
    ],
    faq: [
      {
        q: `Can I import leads or contacts here?`,
        a: `No. Leads have their own import. Open "Leads" and press "Import" there.`,
      },
      {
        q: `What happens to a person who is already in Metriq?`,
        a: `That line is left out. The check tells you which email is already there.`,
      },
      {
        q: `Why do I not see "People"?`,
        a: `Only a Super Admin imports people. You can still import tasks.`,
      },
    ],
  },
  {
    id: 'report-builder',
    title: 'Report builder',
    icon: BarChart3,
    tone: 'rose',
    paths: ['/app/report-builder'],
    summary: `Build your own table or chart from the numbers in Metriq, keep it and share it.`,
    what: `Report builder answers a question you choose: what to count, how to split it and for which dates. The answer shows at once as a chart or a table. You can keep a report under a name and open it again later.`,
    who: `Team Leads and Super Admins. The report of a Team Lead covers the people of their own team. The report of a Super Admin covers the whole company.`,
    sections: [
      {
        title: `Build a report`,
        text: `There is no button to run it. The report changes as you choose.`,
        steps: [
          `Open "Report builder".`,
          `Under "About", pick the subject: tasks, attendance, leads, deals, requests or invoices.`,
          `Under "Count", pick what to add up.`,
          `Under "Split by", pick how to group it, for example by person or by month.`,
          `Under "Dates", pick the period.`,
        ],
        to: '/app/report-builder',
      },
      {
        title: `Change how it looks`,
        text: `The same numbers can be shown in four ways, or taken out as a file.`,
        steps: [
          `Press "Bars", "Line", "Pie" or "Table".`,
          `Press "CSV" to download the numbers.`,
        ],
        to: '/app/report-builder',
      },
      {
        title: `Keep and share a report`,
        text: `A kept report remembers your choices, not the numbers. It shows fresh numbers each time it is opened.`,
        steps: [
          `In "Keep this report", type a "Name".`,
          `Tick "Show it to other leads and admins" if others should see it.`,
          `Press "Save".`,
        ],
        to: '/app/report-builder',
      },
      {
        title: `Open a report you kept`,
        text: `Kept reports are listed on the same page.`,
        steps: [
          `Find the report under "Saved reports".`,
          `Click its name to load it.`,
          `Delete it there when you no longer need it. You can delete only your own.`,
        ],
        to: '/app/report-builder',
      },
    ],
    tips: [
      `The periods are the last 7, 30 or 90 days, this month and this year.`,
      `A very large report reads only the first 20,000 records.`,
      `The dates follow the clock of the company.`,
    ],
    faq: [
      {
        q: `The page says reports are built by team leads and admins. Why?`,
        a: `Your role is Member or Sub-Dept Lead. Ask your Team Lead to build the report and send you the CSV file.`,
      },
      {
        q: `Why are my numbers lower than the numbers of an admin?`,
        a: `A Team Lead sees only the people of their own team. A Super Admin sees the whole company.`,
      },
    ],
  },
]

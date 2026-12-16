import { Building2, ClipboardCheck, ClipboardList, Clock, Contact, MessageSquare, Shield } from 'lucide-react'
import type { Guide } from './types'

/**
 * Guides for the parts of Metriq that every company has: the first setup, the Admin screens,
 * attendance, the daily report, quality assurance, feedback and the people list.
 *
 * A name inside double quotes is a name on the screen, copied from the code. Do not use
 * double quotes for anything else: the guides check looks each one up in client/src.
 */
export const GUIDES_COMPANY: Guide[] = [
  {
    id: 'company-setup',
    title: `Set up your company`,
    icon: Building2,
    tone: 'indigo',
    paths: [],
    seenWith: ['/app/admin/users'],
    summary: `The first day of a new company: departments, people, working hours and reports, in the right order.`,
    what: `When you make a new company, Metriq opens a short setup wizard. It asks for the company name and time zone, your departments, a daily report form and your people. After the wizard you finish the rest on the Admin screens. This guide gives an order that keeps your screens from being empty.`,
    who: `For the Super Admin who made the company. Team Leads can do some of the later steps for their own department.`,
    setup: {
      title: `Before you start`,
      text: `Confirm your own email address first. The wizard does not send invitations to your people until you have done that.`,
    },
    sections: [
      {
        title: `Go through the setup wizard`,
        text: `The wizard opens by itself the first time you sign in. "Skip for now" closes the whole wizard and it does not open again. To leave out one step only, use "Skip" on the daily report step or "Later" on the people step.`,
        steps: [
          `Type the "Company name", pick the "Time zone" and press "Next".`,
          `Pick a ready set of departments under "Start from", or add your own.`,
          `Pick a daily report template and press "Use this". Once you have departments, "Who fills it in" is shown and you choose the group. Press "Skip" if you want to make the form later.`,
          `On "Invite your people" type one person on each line, or use "Upload a CSV". Then press the Invite button. It sends the invitations.`,
          `Switch on "Sample data" if you want to see filled screens, then press "Open my Metriq".`,
        ],
      },
      {
        title: `Make and name your departments`,
        text: `A department is a team. Each department has a kind of work. General is right for most teams and you can have many of them. Sales calling, Lead Generation, Marketing, E-commerce and Inventory come with screens of their own. Customer service is for support teams that Quality Assurance scores. You can have one of each of these six. The kind cannot be changed after the department is made.`,
        steps: [
          `Open "Company Settings" in the Admin menu and go to the tab "Departments".`,
          `In "Add a department" type the "Name".`,
          `Pick the "Kind of work".`,
          `Press "Add department".`,
          `Use the pencil beside a department to give it another name later.`,
        ],
        to: '/app/admin/company',
      },
      {
        title: `Switch parts on and off`,
        text: `A department with screens of its own has a button "Sections". General and Customer service departments have none. A section that is switched off is hidden from that department and takes no new entries. Nothing is deleted, so you can switch it on again. On the tab "Roles" you can make a role of your own and choose what it sees.`,
        steps: [
          `Open "Company Settings" and the tab "Departments".`,
          `Find the department, press "Sections" and switch each section on or off.`,
          `For a role of your own, open the tab "Roles" and press "New role".`,
          `Under "What it sees" choose the parts this role may open.`,
        ],
        to: '/app/admin/company',
      },
      {
        title: `Add your people and give each a role`,
        text: `A Member sees only their own work. A Team Lead sees the whole department. A Sub-Dept Lead sees one part of a department. A Super Admin sees everything.`,
        steps: [
          `Open "Users" in the Admin menu and press "Invite User".`,
          `Type the "Full name" and the "Work email".`,
          `Pick the "Role" and the "Department".`,
          `Press "Create". Metriq sends the person an email with a link to set their password. It also shows you a temporary password, in case the email does not arrive.`,
          `For someone who works in more than one department, point at the icons at the end of their row. Each icon shows its name when you point at it. Press "Manage departments".`,
        ],
        to: '/app/admin/users',
      },
      {
        title: `Set the working hours and working days`,
        text: `Attendance needs to know when a shift starts and ends and which days are working days. As Super Admin you set the hours for the whole company. A Team Lead can set other hours for their own department.`,
        steps: [
          `Open "Team Attendance" and press "Shift settings".`,
          `Fill in "Start time" and "End time".`,
          `Tick the "Working days" and check the "Time zone".`,
          `Press "Save".`,
        ],
        to: '/app/attendance/team',
      },
      {
        title: `Add the company holidays`,
        text: `On a holiday nobody has to check in or send a report, and the day is not counted against anyone.`,
        steps: [
          `Open "Holidays & Leave" in the Admin menu.`,
          `In "Company Holidays" pick the date and type the name of the holiday.`,
          `Press "Add".`,
        ],
        to: '/app/admin/leave',
      },
      {
        title: `Set targets`,
        text: `A target is the number a person should reach in a day, a week or a month. Targets exist for sales calling, lead generation and marketing departments.`,
        steps: [
          `Open "Targets" in the Admin menu.`,
          `In "Set / Update Target" pick the "Department", the "Metric" and the "Period".`,
          `Type the "Min value" and the "Max value".`,
          `Press "Save".`,
        ],
        to: '/app/admin/targets',
      },
      {
        title: `Make the daily report form`,
        text: `If you skipped this step in the wizard, make the form now. Without a form your people have nothing to fill in.`,
        steps: [
          `Open "Report Forms" in the Daily Report menu.`,
          `Press "New form" and add your questions.`,
          `Press "Make form".`,
        ],
        to: '/app/daily-report/forms',
      },
    ],
    tips: [
      `Follow this order: departments, people, working hours, holidays, targets, report form. Each step needs the one before it.`,
      `Choose the kind of a department with care. It stays for the life of the department.`,
      `A department can be removed only when nobody is in it and it holds no records.`,
      `If you want people to check in only from the office, add your office on "Office Networks". Until you do, people can check in from anywhere.`,
    ],
    faq: [
      {
        q: `I skipped the wizard. Where do I do these things now?`,
        a: `Departments are on "Company Settings", people are on "Users" and the form is on "Report Forms". Nothing is lost by skipping.`,
      },
      {
        q: `Do the people I add get an email?`,
        a: `People invited in the wizard get an email to set their password. People added on "Users" also get an email with a link to set their password. Metriq shows you a temporary password as well, in case the email does not arrive.`,
      },
      {
        q: `Why do I not see Company Settings in my menu?`,
        a: `It is shown only to people who may change company settings, and only when that part is switched on for your company.`,
      },
    ],
  },

  {
    id: 'admin',
    title: `Admin`,
    icon: Shield,
    tone: 'rose',
    paths: [
      '/app/admin/financials',
      '/app/admin/activity',
      '/app/admin/users',
      '/app/admin/targets',
      '/app/admin/tags',
      '/app/admin/leave',
      '/app/admin/networks',
      '/app/admin/company',
      '/app/billing',
      '/app/admin/health',
    ],
    summary: `The Admin screens: people, targets, tags, leave, office networks, company settings, billing and logs.`,
    what: `The Admin menu holds the screens that decide how Metriq works for your company. Here you add people, set targets, record leave and change the company itself. You see only the Admin screens your role may open.`,
    who: `A Super Admin sees all of it. A Team Lead sees the screens that concern their own department. A Member does not see the Admin menu.`,
    sections: [
      {
        title: `Add and manage people on Users`,
        text: `This screen is the list of every account. Here you add a person, change a role, switch an account off or give a new password. Deleting a person is for ever and also removes their daily entries, so switch an account off when you only want to stop a sign-in. A person who has written feedback or QA evaluations cannot be deleted. You also cannot delete yourself or the last Super Admin.`,
        steps: [
          `Press "Invite User", fill in the form and press "Create".`,
          `Change a role in the Role column of the person's row.`,
          `Click the status badge to switch an account off or on.`,
          `Use "Reset password" when someone cannot sign in. It is an icon at the end of the person's row. Its name shows when you point at it.`,
          `Answer the card "Pending Team Lead requests" when someone has asked to be a Team Lead.`,
        ],
        to: '/app/admin/users',
        who: `Super Admin only.`,
      },
      {
        title: `Set targets on Targets`,
        text: `A target tells Metriq what a good day, week or month looks like for one number.`,
        steps: [
          `In "Set / Update Target" pick the "Department", the "Metric" and the "Period".`,
          `Type the "Min value" and the "Max value" and press "Save".`,
          `Check the result in the list "Current Targets".`,
        ],
        to: '/app/admin/targets',
        who: `Super Admin, and Team Leads of sales calling, lead generation and marketing departments for their own department.`,
      },
      {
        title: `Keep the pick lists on Tags`,
        text: `Tags are the lists your team picks from in its daily log. Keep them short so that the numbers can be compared.`,
        steps: [
          `In "Add Tag" type the "Name" and pick the "Type" and the "Department".`,
          `Press "Add".`,
          `Click the badge of a tag to hide it from the lists without deleting it.`,
        ],
        to: '/app/admin/tags',
        who: `Super Admin, and Team Leads of sales calling, lead generation, marketing and e-commerce departments.`,
      },
      {
        title: `Record holidays and leave on Holidays & Leave`,
        text: `Days off are kept out of averages and targets, so record them before the day comes.`,
        steps: [
          `Add a day for the whole company in "Company Holidays".`,
          `For one person, go to "Member Leave" and pick the "Member", the "Date" and the "Type".`,
          `Press "Record Leave".`,
        ],
        to: '/app/admin/leave',
        who: `Team Leads and Super Admin. Team Leads can read the company holidays. Only people who may manage holidays can add one.`,
      },
      {
        title: `Limit check-in to the office on Office Networks`,
        text: `With an office network in the list, people can check in only from that network. Breaks and check-out are never blocked. With an empty list, anyone can check in from anywhere. Super Admins are always let in.`,
        steps: [
          `When you are in the office yourself, press "Add as office".`,
          `Or type a "Label" and the address under "Public IP or CIDR" and press "Add".`,
          `Look at "Stopped at check-in" to see who was refused in the last 7 days.`,
          `Press "Allow this address" when the refusal was a mistake.`,
        ],
        to: '/app/admin/networks',
        who: `Super Admin only.`,
      },
      {
        title: `Change the company on Company Settings`,
        text: `This screen holds the name, time zone, logo and colour of the company, its departments, its roles, and the rule for two-step sign-in.`,
        steps: [
          `Use the tab "Company" for the name, the time zone, the logo and "Brand colour".`,
          `Use the tab "Departments" to add a department or switch its sections on and off.`,
          `Use the tab "Roles" and "New role" to make a role of your own.`,
          `Use "Download my data" when you need a copy of what your company has in Metriq.`,
        ],
        to: '/app/admin/company',
        who: `People who may change company settings.`,
      },
      {
        title: `See your plan and invoices on Billing`,
        text: `This screen shows the plan your company is on and what you have paid.`,
        steps: [
          `Read "Your plan" to see the plan in use.`,
          `Press "Choose a plan" or "Change plan" to move to another plan.`,
          `Press "Manage payment" to change how you pay.`,
          `Open a bill from the list "Invoices".`,
        ],
        to: '/app/billing',
        who: `People who may change company settings.`,
      },
      {
        title: `Check what happened on Activity Log`,
        text: `The log shows sign-ins, attendance actions and other activity, newest first. It follows the period picked in the top bar and shows the most recent 500 lines.`,
        steps: [
          `Pick "Sign-ins", "Attendance" or "Activity".`,
          `Pick one person in the "Member" filter, or leave it on "All members".`,
        ],
        to: '/app/admin/activity',
        who: `Super Admin for everyone. A Team Lead for the members of their own department.`,
      },
      {
        title: `Compare cost and revenue on Financial Reports`,
        text: `This screen puts what a team costs beside what it brought in from won deals. For that it needs the monthly cost of each person.`,
        steps: [
          `In "Add salary" pick the person, the "Team" and the "Monthly cost", and save.`,
          `Pick the months at the top of the screen.`,
          `Read "By team" and "Cost by person".`,
        ],
        to: '/app/admin/financials',
        who: `Only people who have been given the finance power.`,
      },
      {
        title: `System Health`,
        text: `This screen is for the engineers of Metriq itself. It shows errors, self checks and background jobs of the service. You will not see it in your own company.`,
        to: '/app/admin/health',
        who: `The Metriq team only.`,
      },
    ],
    tips: [
      `The menu says Users, Targets and Tags. The headings on those pages say "User Management", "Target Setting" and "Tag Management". They are the same screens.`,
      `Switch an account off instead of deleting it. A deleted person cannot be brought back.`,
      `Add an office network only while you are sitting in that office, so that you add the right one.`,
    ],
    faq: [
      {
        q: `Why do I see fewer Admin screens than my colleague?`,
        a: `Each screen is shown by role. A Team Lead sees only what concerns their department. Some screens also need an extra power, which a Super Admin gives on "Company Settings".`,
      },
      {
        q: `Someone cannot check in from the office. What do I do?`,
        a: `Open "Office Networks" and look at "Stopped at check-in". If the office is missing from the list, press "Allow this address" or "Allow this office line".`,
      },
      {
        q: `How do I put a person in two departments?`,
        a: `On Users point at the icons at the end of their row and press "Manage departments". A person can have another role in each department.`,
      },
    ],
  },

  {
    id: 'attendance',
    title: `Attendance`,
    icon: Clock,
    tone: 'emerald',
    paths: ['/app/attendance/me', '/app/attendance/team'],
    summary: `Check in and out, take breaks, ask for work from home, and see the hours of your team.`,
    what: `Attendance records when you start work, when you take a break and when you stop. You do this with the clock in the top bar. Your own days are on My Attendance. Team Leads see their whole team on Team Attendance.`,
    who: `Everyone records their own attendance. Team Leads see and correct their own department. A Super Admin sees everyone.`,
    setup: {
      title: `What must be in place`,
      text: `A Team Lead or Super Admin saves the working hours and working days in "Shift settings" on Team Attendance. Attendance is recorded from a computer. A phone or tablet cannot check in. If your company has listed its office networks, you check in from the office unless a work from home day was approved.`,
    },
    sections: [
      {
        title: `Check in and check out`,
        text: `The clock in the top bar is where your working day starts and ends. A check-out cannot be undone by you, so the clock asks first.`,
        steps: [
          `Click the clock in the top bar.`,
          `Press "Check in" when you start work.`,
          `Press "Check out" at the end of the day, then "Yes, check out".`,
          `If you go on working after your shift, press "Start overtime".`,
        ],
      },
      {
        title: `Take a break`,
        text: `There are two kinds of pause. A break is for a meal or a rest. BRB is for a few minutes away from your desk. Each has its own number of minutes a day, shown in the clock.`,
        steps: [
          `Click the clock and press "Start break" or "BRB".`,
          `When you are back, press "End break" or "End BRB".`,
        ],
      },
      {
        title: `Look at your own days`,
        text: `My Attendance shows what was recorded for you: hours, late days and days present. A note from your Team Lead is shown under the day it belongs to.`,
        steps: [
          `Open "My Attendance", or press "View my attendance" in the clock.`,
          `Pick the week, the month or your own dates.`,
          `Read "Hours worked", "Late days" and "Days present" at the top.`,
          `Switch between "List" and "Calendar".`,
        ],
        to: '/app/attendance/me',
      },
      {
        title: `Ask to fix a day you forgot`,
        text: `If you forgot to check in or to check out, ask your Team Lead to put the right times in. This works for working days of the last 31 days.`,
        steps: [
          `On My Attendance find the day and press "Ask to fix".`,
          `Fill in "Checked in at" and "Checked out at".`,
          `Write the "Reason".`,
          `Press "Send to Team Lead".`,
        ],
        to: '/app/attendance/me',
      },
      {
        title: `Ask for work from home`,
        text: `On an approved work from home day you can check in from any network. You can ask for up to 31 days at a time, and not for days that have passed.`,
        steps: [
          `On My Attendance go to the card "Work from home" and press "Request work from home".`,
          `Pick the first day and, for more than one day, the last day in "Until (optional)".`,
          `Write the "Reason" and press "Send to Team Lead".`,
          `Press "Take back" if you no longer need it.`,
        ],
        to: '/app/attendance/me',
      },
      {
        title: `See who is in today`,
        text: `Team Attendance shows the day as it stands now.`,
        steps: [
          `Open "Team Attendance".`,
          `Read "Working now", "On break", "Checked out" and "Not in yet".`,
          `Open the tab "Register: in and out by day" for every person by day.`,
          `Press "Export CSV" to take the numbers into a spreadsheet.`,
        ],
        to: '/app/attendance/team',
        who: `Team Leads and Super Admin.`,
      },
      {
        title: `Answer requests from your team`,
        text: `Requests for a forgotten day and for work from home wait for you on Team Attendance.`,
        steps: [
          `Open "Team Attendance" and find the card "Forgot to check in".`,
          `Read the times and the reason, then press "Approve" or "Reject".`,
          `Do the same in the card with the work from home requests.`,
        ],
        to: '/app/attendance/team',
        who: `Team Leads and Super Admin.`,
      },
      {
        title: `Set the working hours`,
        text: `The hours decide who is late, when a shift is full and when Metriq checks a person out by itself.`,
        steps: [
          `On Team Attendance press "Shift settings".`,
          `Fill in "Start time", "End time" and "Required hours".`,
          `Set "Grace (minutes)": how many minutes after the start still count as on time.`,
          `Tick the "Working days" and press "Save".`,
        ],
        to: '/app/attendance/team',
        who: `A Super Admin sets the hours of the company. A Team Lead sets the hours of their own department.`,
      },
      {
        title: `Correct a day or mark leave for one person`,
        text: `Click a person on Team Attendance to open their days.`,
        steps: [
          `Click the person.`,
          `Click a day to correct its times. Write in "Comment / feedback" what the person should know.`,
          `Use "Mark leave, off or work from home" for days the person does not work in the office.`,
          `Use "Set personal hours" when this person works other hours than the department.`,
          `Switch on "Always works from home" for someone who is never in the office.`,
        ],
        to: '/app/attendance/team',
        who: `Team Leads and Super Admin.`,
      },
    ],
    tips: [
      `Metriq warns you ten minutes before the end of your shift hours and then checks you out by itself.`,
      `More than 3 late days in a month are marked for your Team Lead.`,
      `On a day of leave or a holiday the clock does not let you check in. That is correct.`,
      `A Team Lead cannot mark their own work from home. Ask a Super Admin.`,
    ],
    faq: [
      {
        q: `Why can I not check in?`,
        a: `There are three usual reasons. You are on a phone or tablet. Today is a holiday or a day of leave for you. Or you are not on an office network and have no approved work from home day.`,
      },
      {
        q: `I checked out by mistake. Can I undo it?`,
        a: `No. Ask your Team Lead to correct the day on Team Attendance.`,
      },
      {
        q: `I forgot to check out yesterday. What now?`,
        a: `Open My Attendance, find the day and press "Ask to fix". Your Team Lead approves the right times.`,
      },
    ],
  },

  {
    id: 'daily-report',
    title: `Daily Report`,
    icon: ClipboardList,
    tone: 'amber',
    paths: ['/app/daily-report', '/app/daily-report/team', '/app/daily-report/forms'],
    summary: `One short report from each person each day, on a form your company makes itself.`,
    what: `The daily report is a short form that each person fills in once a day. Your company decides the questions. Team Leads then see who has sent a report, the totals of the team and how the numbers change over time. Nobody adds up totals by hand.`,
    who: `Everyone who has a form sends a report. Team Leads make forms for their department and read the reports of their team. A Super Admin can do this for the whole company.`,
    setup: {
      title: `What must be in place`,
      text: `There must be at least one form that is in use. Until then My Daily Report says "No daily form for you yet". A Team Lead or Super Admin makes the form on "Report Forms".`,
    },
    sections: [
      {
        title: `Send your report`,
        text: `There is one report for each day. If you have more than one form, pick the form first.`,
        steps: [
          `Open "My Daily Report".`,
          `The day is "Today" unless you pick another one.`,
          `Answer the questions.`,
          `Press "Send report".`,
        ],
        to: '/app/daily-report',
      },
      {
        title: `Change a report or send a late one`,
        text: `Sending again replaces the report of that day. It never makes a second one. You can send or change the last seven days.`,
        steps: [
          `On My Daily Report pick the day. A day without a report shows "Not sent".`,
          `Change your answers.`,
          `Press "Send again".`,
        ],
        to: '/app/daily-report',
      },
      {
        title: `Make a form`,
        text: `A form is a list of questions for a group of people. A Team Lead makes it for a department. Only a Super Admin or someone who may change company settings can make a form for "Everyone".`,
        steps: [
          `Open "Report Forms" and press "New form".`,
          `Type the "Name" of the form.`,
          `Under "Who fills it in" pick the group.`,
          `Add your questions.`,
          `Press "Preview" to see the form as your people will, then "Back to editing".`,
          `Press "Make form".`,
        ],
        to: '/app/daily-report/forms',
        who: `Team Leads and Super Admin.`,
      },
      {
        title: `Write the questions and give them targets`,
        text: `Each question has a kind of answer: a number, a short or long text, a link, one choice, several choices, yes or no, or a rating. Pick the kind with care, because it cannot be changed after the form is saved. A number can have a daily target, which the team view compares with what was sent.`,
        steps: [
          `Type the question where the form says "The question".`,
          `Pick the kind of answer.`,
          `Tick "Must be answered" when the report may not be sent without it.`,
          `For a number, type the target for one person in one day in "Daily target".`,
          `For a choice question, press "+ Choice" for each answer to pick from.`,
        ],
        to: '/app/daily-report/forms',
        who: `Team Leads and Super Admin.`,
      },
      {
        title: `See the day of your team`,
        text: `Team Reports shows who has sent a report and what the team reached. The team target is the target for one person multiplied by the people working that day.`,
        steps: [
          `Open "Team Reports" and stay on the tab "The day".`,
          `Read "People", "Sent", "Not sent" and "On leave".`,
          `Read "Team totals" for the numbers of the whole team.`,
          `Look in the table "Everyone" for the answers of each person.`,
        ],
        to: '/app/daily-report/team',
        who: `Team Leads and Super Admin.`,
      },
      {
        title: `See the change over time and download the month`,
        text: `The other two tabs answer the question whether the team is getting better.`,
        steps: [
          `Open the tab "Over time" and pick 7, 30 or 90 days.`,
          `Open the tab "The month" for each person across the month.`,
          `Press "Download spreadsheet" to keep the month as a file.`,
        ],
        to: '/app/daily-report/team',
        who: `Team Leads and Super Admin.`,
      },
      {
        title: `Stop using a form`,
        text: `A form that is switched off is no longer shown to people. The reports already sent stay.`,
        steps: [
          `Open "Report Forms" and open the form.`,
          `Switch off "Form in use" and press "Save form".`,
          `Use "Remove form" only when the form was a mistake. It works only while nobody has sent a report on the form, and it does not ask first. After that, switch the form off.`,
        ],
        to: '/app/daily-report/forms',
        who: `Team Leads and Super Admin.`,
      },
    ],
    tips: [
      `Keep a form short. Five questions that are answered every day are worth more than twenty that are skipped.`,
      `Ask for numbers where you can. Numbers are added up for the team and shown over time. Text is not.`,
      `On a day of leave or a holiday no report is needed, but you can still send one.`,
      `The month view counts Monday to Saturday as working days, without the holidays.`,
    ],
    faq: [
      {
        q: `I sent the wrong numbers. What do I do?`,
        a: `Open the day on My Daily Report, correct the answers and press "Send again". This works for the last seven days.`,
      },
      {
        q: `Why does My Daily Report show no form?`,
        a: `No form in use is meant for you yet. Ask your Team Lead. If you may make forms yourself, the page shows "Make a daily form".`,
      },
      {
        q: `Can I change the kind of answer of a question later?`,
        a: `No. Remove the question and add a new one with the right kind.`,
      },
    ],
  },

  {
    id: 'quality',
    title: `Quality Assurance`,
    icon: ClipboardCheck,
    tone: 'violet',
    paths: ['/app/qa/evaluate', '/app/qa/scorecards', '/app/qa/analytics', '/app/qa/evaluators', '/app/qa/my'],
    summary: `Score calls against a scorecard, show each agent the result, and see where the team needs coaching.`,
    what: `Quality Assurance is for teams that work on calls. A QA person listens to a call and scores it against a scorecard. The agent sees the score and the comments. Team Leads see which agents and which parts of a call need coaching.`,
    who: `People with the role QA or QA Team Lead score calls and build scorecards. Team Leads of the scored departments read the analytics. A Member of a scored department sees their own results in "My QA Scores".`,
    setup: {
      title: `What must be in place`,
      text: `The menu is shown only when your company has a department that works on calls. You need at least one scorecard and at least one person with the role QA. A Super Admin gives that role on "Users".`,
    },
    sections: [
      {
        title: `Build a scorecard`,
        text: `A scorecard is the list of things a good call must have. It is split into sections, and each section has questions. A question is answered with yes or no, or with a rating from 1 to 10. The total is the points earned divided by the points possible.`,
        steps: [
          `Open "Scorecards" and press "New scorecard".`,
          `Type the "Name" and pick the department under "Applies to".`,
          `Under "Result bands (%)" set from which percentage a call is Acceptable, Good and Excellent.`,
          `Name each section and write its questions. Use "Add question" and "Add section" for more.`,
          `Tick "Critical" on a question that must never fail. One such failure sets the whole call to 0%.`,
          `Press "Save scorecard".`,
        ],
        to: '/app/qa/scorecards',
        who: `QA, QA Team Lead and Super Admin.`,
      },
      {
        title: `Score a call`,
        text: `Pick the agent first. Their page shows their past evaluations. For an agent of a sales calling department it also shows, under "Call activity", how many calls they made this week and this month. Other agents have no call numbers there.`,
        steps: [
          `Open "Evaluate", pick the department and click the agent.`,
          `In "New Evaluation" pick the scorecard.`,
          `Add the call reference if you have one, and the recording with "Upload audio".`,
          `Answer every question. Use "N/A" when a question does not fit this call.`,
          `Write your summary under "Overall comments".`,
          `Press "Submit evaluation".`,
        ],
        to: '/app/qa/evaluate',
        who: `QA, QA Team Lead and Super Admin.`,
      },
      {
        title: `Read the results of the team`,
        text: `The page behind "QA Analytics" has the heading "QA Team Dashboard". It shows the scores of every agent for the period you pick.`,
        steps: [
          `Open "QA Analytics" and pick "This Week", "This Month" or "Last 3 Months".`,
          `Read "Team average", "Pass rate" and "Needs coaching" at the top.`,
          `In "Agent ranking" click an agent to see their score in each section of the scorecard.`,
          `Read the line about the coaching priority. It names the weakest section of that agent.`,
        ],
        to: '/app/qa/analytics',
        who: `QA, QA Team Lead, Team Leads of scored departments and Super Admin.`,
      },
      {
        title: `See how much the QA team has done`,
        text: `"QA Team" lists every evaluator with the number of evaluations done, the average score they give and when they last worked.`,
        steps: [
          `Open "QA Team".`,
          `Read "Evaluators", "Evaluations completed" and "Active this week".`,
          `Compare the average score each evaluator gives. A large gap means they do not score alike.`,
        ],
        to: '/app/qa/evaluators',
        who: `QA Team Lead and Super Admin.`,
      },
      {
        title: `See your own scores and acknowledge them`,
        text: `If your calls are scored, every evaluation is listed for you. A red dot marks one you have not opened yet.`,
        steps: [
          `Open "My QA Scores".`,
          `Read "Latest score" and "Average score", and look at "Score trend".`,
          `Click an evaluation to read the score of each question and the comments.`,
          `Add your own view if you want and press "Acknowledge".`,
        ],
        to: '/app/qa/my',
        who: `Members of a scored department.`,
      },
    ],
    tips: [
      `Keep the three result bands rising: Acceptable is the lowest, then Good, then Excellent. Metriq does not save the scorecard otherwise.`,
      `A recording must be an audio file of no more than 50 MB.`,
      `Write a comment for each section while you score. The agent learns more from the comment than from the number.`,
      `The bin icon on a scorecard archives it and takes it out of the list.`,
    ],
    faq: [
      {
        q: `Why do I not see Quality Assurance in my menu?`,
        a: `Your company has no department that works on calls, or your role has nothing to do there. Members see only "My QA Scores".`,
      },
      {
        q: `What does a critical question do?`,
        a: `If a critical question fails, the total of the call becomes 0%, whatever the other answers are.`,
      },
      {
        q: `Does the agent see my evaluation?`,
        a: `Yes. It appears in their "My QA Scores" with your comments, and they are asked to acknowledge it.`,
      },
    ],
  },

  {
    id: 'feedback',
    title: `Feedback`,
    icon: MessageSquare,
    tone: 'sky',
    paths: ['/app/feedback'],
    summary: `Written reviews from a team lead to a person, with replies, kept in one place.`,
    what: `Feedback is a written review that a team lead leaves for one person. Each piece is marked as praise, neutral or improvement. The person can reply, so every review becomes a short conversation that both sides can read again later.`,
    who: `Everyone reads and answers the feedback written for them. A Team Lead writes feedback for the people of their own department. A Super Admin can write it for anyone.`,
    sections: [
      {
        title: `Read your feedback`,
        text: `The Feedback screen lists every review and conversation between you and your team lead. A red dot marks one you have not read. Until there is any, the screen says "No feedback yet".`,
        steps: [
          `Open "Feedback" in the menu.`,
          `Click a piece of feedback to open it.`,
          `Read the review and the replies under it.`,
          `Press "All feedback" to go back to the list.`,
        ],
        to: '/app/feedback',
      },
      {
        title: `Reply to feedback`,
        text: `A reply is seen by the person who wrote the feedback. Use it to ask a question or to say what you will do.`,
        steps: [
          `Open the feedback.`,
          `Type in the box that says "Write a reply…".`,
          `Press "Send reply". Ctrl and Enter together also send it.`,
        ],
        to: '/app/feedback',
      },
      {
        title: `Find an older piece of feedback`,
        text: `When the list gets long, search it or show one kind only.`,
        steps: [
          `Type in "Search feedback by title, message or person…".`,
          `Or open the filter "All sentiments" and pick praise, neutral or improvement.`,
        ],
        to: '/app/feedback',
      },
      {
        title: `Give feedback to someone in your team`,
        text: `Feedback is written on the profile page of the person, not on the Feedback screen. The person can see it and reply to it.`,
        steps: [
          `Open "My Team" in the menu and click the person. Their profile page opens. A Super Admin does not have My Team and clicks the person's row in a team view.`,
          `In the card "Feedback" pick praise, neutral or improvement.`,
          `Type a short title in "Title (optional)" and then your message.`,
          `Press "Send feedback".`,
        ],
        who: `Team leads and Super Admin.`,
      },
    ],
    tips: [
      `Write about one thing in each piece of feedback. It is easier to answer and easier to find again.`,
      `Give the feedback a title. The search looks at titles too.`,
      `The number beside a piece of feedback is the number of replies.`,
    ],
    faq: [
      {
        q: `Where is the button to write new feedback?`,
        a: `There is none on the Feedback screen. A team lead writes feedback on the profile page of the person. The Feedback screen is for reading and replying.`,
      },
      {
        q: `Who can read the feedback about me?`,
        a: `You and the person who wrote it can open it and reply. A Team Lead of your department and a Super Admin can see it listed on your profile page.`,
      },
    ],
  },

  {
    id: 'people',
    title: `People`,
    icon: Contact,
    tone: 'indigo',
    paths: ['/app/people'],
    summary: `The list of everyone in the company, with job, team, contact details and leave days.`,
    what: `People is the staff list of your company. For each person it shows the job, the team, who they report to and a phone number. Each person keeps their own contact details up to date. A Team Lead keeps the job details of the members of their own team. A Super Admin keeps them for everyone. It also holds how many days of leave a person has in a year.`,
    who: `Everyone in the company can open the list and see the basic details. A Team Lead sees and changes more for the members of their own team, and a Super Admin for everyone. Only a Super Admin sets the leave days.`,
    setup: {
      title: `What must be in place`,
      text: `People is a part that is switched on for each company. If it is not in your menu, it is switched off for your company.`,
    },
    sections: [
      {
        title: `Find a person`,
        text: `Use the list to find out who does what and who to call.`,
        steps: [
          `Open "People" in the menu.`,
          `Type a name in "Search people".`,
          `Click the person to open their details.`,
        ],
        to: '/app/people',
      },
      {
        title: `Keep your own details up to date`,
        text: `You are the one who knows your phone number and who to call in an emergency. Fill these in once and change them when they change.`,
        steps: [
          `Find yourself in the list and click your name.`,
          `Fill in your phone number, birthday and address.`,
          `Fill in "Emergency contact" and "Emergency phone".`,
          `Press "Save".`,
        ],
        to: '/app/people',
      },
      {
        title: `Keep the job details of a person`,
        text: `These fields describe the place of a person in the company. The notes written here are seen only by team leads and admins.`,
        steps: [
          `Click the person.`,
          `Fill in "Job title" and "Reports to".`,
          `Pick the kind of employment and type the "Employee number".`,
          `Set "Joined on". Set "Left on" when the person leaves the company.`,
          `Press "Save".`,
        ],
        to: '/app/people',
        who: `Team leads and admins.`,
      },
      {
        title: `Set the leave days in a year`,
        text: `Here you say how many days of annual, sick and casual leave a person has in a year. A field left empty means there is no limit.`,
        steps: [
          `On People press "Leave days".`,
          `Type the number of days for each kind of leave and save.`,
          `For one person with another number, open that person and type their own number of days.`,
        ],
        to: '/app/people',
        who: `Super Admin only.`,
      },
      {
        title: `See how much leave is left`,
        text: `Your own details show the leave of this year: how many days are left, how many are used and how many wait for an answer. A Team Lead also sees this for the members of their own team, and a Super Admin for everyone. People ask for leave on the Requests screen, and approved days come off these numbers.`,
        steps: [
          `Open "People" and click yourself, or a person you manage.`,
          `Read the leave of the year.`,
          `To ask for leave, open "Requests" in the menu.`,
        ],
        to: '/app/requests',
      },
    ],
    tips: [
      `Fill in "Reports to" for everyone. It tells a new colleague who leads whom.`,
      `Set "Left on" for someone who has left instead of clearing their details.`,
      `Check your emergency contact once a year.`,
    ],
    faq: [
      {
        q: `Who can see my address and birthday?`,
        a: `Everyone sees your job, who you report to and your phone number. The other details are for you and for the team leads and admins who manage you.`,
      },
      {
        q: `Why can I not change my own job title?`,
        a: `Job details are kept by your Team Lead or a Super Admin. Ask them to change it. The job details of a Team Lead are kept by a Super Admin.`,
      },
      {
        q: `Why is People not in my menu?`,
        a: `This part is switched off for your company.`,
      },
    ],
  },
]

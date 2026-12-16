import { ClipboardSignature, FileBarChart, LayoutDashboard, ListChecks, ListTodo, Settings, Sparkles, StickyNote } from 'lucide-react'
import type { Guide } from './types'

/**
 * Guides for the screens everyone has: the shell, the dashboard, reports, tasks, to-dos, notes, requests and settings.
 * Every name inside double quotes is copied from the screen's code (server/src/test/guides.test.ts looks each one up).
 */
export const GUIDES_BASICS: Guide[] = [
  {
    id: 'first-day',
    title: `Your first day in Metriq`,
    icon: Sparkles,
    tone: 'indigo',
    always: true,
    paths: [],
    summary: `Learn the menu, the top bar and the search, so you can find any screen and your own work.`,
    what: `Metriq is the place where your company plans work, logs progress and talks. Every screen has the same frame: a menu on the left and a bar on top. Once you know these two, you can find everything else.`,
    who: `Everyone who signs in. The menu shows only the screens your role and your company can use, so your menu can be shorter than a colleague's.`,
    sections: [
      {
        title: `Find your way in the menu`,
        text: `The menu on the left lists your screens in groups. Your name and your role are at the bottom.`,
        steps: [
          `Click a group name to open it. The group that was open closes.`,
          `Click a screen name to go there.`,
          `Look under "Pinned" for the projects you pinned.`,
          `Use "Go back" in the top bar to return to the screen you came from.`,
        ],
        to: '/app/dashboard',
      },
      {
        title: `Find any screen with the search`,
        text: `The search is the fastest way to move. It finds pages, people, projects, tasks, chats and more, but only the ones you are allowed to open.`,
        steps: [
          `Press Ctrl K on your keyboard. On a Mac press Cmd K.`,
          `Type at least two letters.`,
          `Move with the arrow keys and press Enter to open the result.`,
          `Press Esc to close the search.`,
        ],
      },
      {
        title: `Choose the period you look at`,
        text: `The period picker in the top bar decides which days the dashboards and reports show.`,
        steps: [
          `Click "Today", "Week", "Month" or "3 Months".`,
          `For your own dates click "Custom".`,
          `Pick the first and the last day. The last day cannot be after today.`,
          `Click "Apply".`,
        ],
      },
      {
        title: `Record your working day`,
        text: `The clock in the top bar is the "Attendance clock". It records when you start, pause and stop work.`,
        steps: [
          `Click the clock and click "Check in" when you start work.`,
          `Click "Start break" for a break, or "BRB" when you step away for a short time.`,
          `Click "Check out" at the end of the day, then "Yes, check out".`,
          `Click "View my attendance" to see your past days.`,
        ],
        to: '/app/attendance/me',
      },
      {
        title: `Find your own work`,
        text: `Two screens hold what you have to do. "My Tasks" shows the tasks other people gave you. "My To-Do" is the list you write yourself.`,
        steps: [
          `Open "My Tasks" in the menu to see what is assigned to you.`,
          `Open "My To-Do" to write down what you plan to do today.`,
          `Open "Dashboard" for a short view of your tasks. A Member also has a quick checklist there.`,
        ],
        to: '/app/tasks',
      },
      {
        title: `Hide menu items you do not use`,
        text: `You can make your own menu shorter. Nothing is deleted, and only your menu changes.`,
        steps: [
          `Click "Edit menu" at the bottom of the menu. The window "My menu" opens.`,
          `Untick the screens or whole sections you do not want to see.`,
          `Click "Save".`,
          `To get everything back, open it again, click "Show everything" and then click "Save".`,
        ],
      },
      {
        title: `Learn a screen with its guide`,
        text: `Every part of Metriq has a guide: what it is for, what to set up first, and how to do each thing. You can open the guide of the screen you are on without leaving your place for long.`,
        steps: [
          `Click the question mark in the top bar.`,
          `Click "Guide to this screen" to read the guide of the screen that is open.`,
          `Click "All guides" to see every guide of your menu, or click "Guides" at the bottom of the menu.`,
          `Type a word in "Search the guides" to find the guide that explains it.`,
        ],
      },
      {
        title: `Read your messages and alerts`,
        text: `The top bar has a "Chat" button for messages and a bell for "Notifications". A number on "Chat" or a red dot on the bell means something new is waiting.`,
        steps: [
          `Click the bell to see what is new.`,
          `Click one line to open the thing it is about.`,
          `Click your picture at the top right for "Settings" and "Log out".`,
        ],
        to: '/app/notifications',
      },
    ],
    tips: [
      `A screen you hid from your menu still opens from the search.`,
      `Your menu is saved on your account, so it is the same on every computer you use.`,
      `Attendance can be recorded on a laptop or desktop only, not on a phone or tablet. A Super Admin can record it from any device.`,
      `Every part of your menu has a guide like this one. "Guides" at the bottom of the menu lists them all.`,
    ],
    faq: [
      {
        q: `I cannot see a screen my colleague has. Why?`,
        a: `The menu depends on your role, your department and what your company has switched on. You may also have hidden it in "My menu". If you think you should have it, ask your Team Lead or a Super Admin.`,
      },
      {
        q: `I checked out by mistake. Can I undo it?`,
        a: `No, you cannot undo a check out yourself. Tell your Team Lead so the day can be corrected.`,
      },
      {
        q: `Why do the numbers change when I click "Week"?`,
        a: `The period picker changes the days that dashboards and reports count. Click "Today" to go back to today only.`,
      },
    ],
  },
  {
    id: 'dashboard',
    title: `Dashboard`,
    icon: LayoutDashboard,
    tone: 'sky',
    paths: ['/app/dashboard'],
    summary: `Your home screen: your own work if you are a Member, your team if you lead, the company if you are an admin.`,
    what: `The Dashboard is the first screen after you sign in. It gathers the most important things in one place so you do not have to open many screens. What it shows depends on your role.`,
    who: `Everyone. A Member sees their own work. A Team Lead or Sub-Dept Lead sees the team. A Super Admin sees the whole company. A few teams open on a dashboard of their own instead.`,
    sections: [
      {
        title: `See your own day`,
        who: `Member`,
        text: `As a Member the Dashboard is about you: what you must do, what you planned and what people said about your work.`,
        steps: [
          `Read the card "My tasks". It counts your "Open", "Due today" and "Overdue" tasks.`,
          `Click "View all" on that card to open the full list.`,
          `Use the card "My To-Do" to add a small thing to remember. It is a quick checklist of its own, the same one as "Quick checklist" on the "My To-Do" page. It does not show the items of your day.`,
          `Read "Recent feedback" to see what your lead wrote to you.`,
        ],
        to: '/app/dashboard',
      },
      {
        title: `Use the shortcuts at the top`,
        who: `Member`,
        text: `The cards at the top take you straight to the screens you use every day. Which cards you see depends on your department.`,
        steps: [
          `Click "Log today's progress" to fill in your numbers for today.`,
          `Click "My analytics" to see how your numbers move over time.`,
        ],
      },
      {
        title: `Check your team`,
        who: `Team Lead, Sub-Dept Lead`,
        text: `A lead sees "Team Performance Overview". It answers three questions: how the team is doing, what people are working on, and who has logged today.`,
        steps: [
          `Read the number cards at the top for the team's totals.`,
          `Look at "What the team is working on" to see each person's work.`,
          `Read "Activity Breakdown" and "Improvement Summary" to see where the team is getting better or worse.`,
          `Go to "Today's Submissions" to see who has logged today.`,
        ],
        to: '/app/dashboard',
      },
      {
        title: `Check the whole company`,
        who: `Super Admin`,
        text: `A Super Admin sees "Executive Overview". It shows every department side by side and what needs a decision.`,
        steps: [
          `Read the cards "Employees", "Departments", "Submitted today", "On-time rate" and "Needs attention".`,
          `Open "Action Center" to see what is waiting for you.`,
          `Look at "What everyone is working on" for the work of every team.`,
          `Read "Departmental Benchmark" to compare departments, and "Top performers" to see who is doing best.`,
        ],
        to: '/app/dashboard',
      },
      {
        title: `Find one person's work`,
        text: `The work cards show, for each person, what is finished, in progress, open and overdue, and what is under "Working on now".`,
        steps: [
          `Go to the card "What the team is working on" or "What everyone is working on". The card "My work" shows only you.`,
          `Type a name in "Find a person or team". The box shows only when the card lists more than 6 people.`,
          `Read that person's card.`,
        ],
      },
      {
        title: `Arrange the cards`,
        text: `Some departments have a dashboard made of cards. On that dashboard you can put the cards in the order you like. Only your own dashboard changes.`,
        steps: [
          `Click "Arrange".`,
          `Drag a card to a new place.`,
          `Click the eye on a card to hide it.`,
          `Click "Save", or "Cancel" to keep things as they were.`,
        ],
      },
    ],
    tips: [
      `The work cards follow the period picker in the top bar. Choose "Week" to see the whole week.`,
      `The work cards read from projects, to-dos and the marketing board, so keep your tasks up to date there.`,
      `A Team Lead can click a row in "Today's Submissions" to open that person's profile.`,
    ],
    faq: [
      {
        q: `Why is my Dashboard different from my colleague's?`,
        a: `The Dashboard depends on your role and your department. A Member, a Team Lead and a Super Admin each get a different one.`,
      },
      {
        q: `A number looks too low. What should I check?`,
        a: `Check the period picker in the top bar first. If it says "Today", you only see today.`,
      },
      {
        q: `Who is the "Top Achiever"?`,
        a: `It is the person with the best work of the month in a department. Metriq works it out from the work of that month. Nobody picks it, and you cannot change it from the Dashboard.`,
      },
    ],
  },
  {
    id: 'reports',
    title: `My Reports and Analytics`,
    icon: FileBarChart,
    tone: 'emerald',
    paths: ['/app/reports', '/app/analytics', '/app/reports/monthly', '/app/team/members'],
    summary: `See what you logged each day, how your numbers move, the monthly report and the people in your team.`,
    what: `These screens turn the progress you log every day into history and charts. You never type a total: Metriq adds the days up for you. Leads also get a monthly report and a screen to manage the people in their team.`,
    who: `"My Reports" is for people whose own department is calling or lead generation. "My Analytics" is for the Members of those departments. "My Team" is for Team Leads. "Monthly Reports" is for the Team Leads of those departments and for Super Admins.`,
    setup: {
      title: `Before you start`,
      text: `Reports are built from your daily entries. If you have not logged anything in the period, the table of "My Reports" says "No entries in this period yet."`,
      steps: [
        `Open "Dashboard".`,
        `Click "Log today's progress" and fill in today's numbers.`,
      ],
      to: '/app/dashboard',
    },
    sections: [
      {
        title: `Look at what you logged`,
        text: `"My Reports" is your history: one row for each day, with the status of the day and your numbers. The row "Totals" adds them up.`,
        steps: [
          `Open "My Reports" in the menu.`,
          `Choose the period in the top bar, for example "Month".`,
          `Read the rows, then the "Totals" row at the end.`,
        ],
        to: '/app/reports',
      },
      {
        title: `See if you are improving`,
        text: `"My Analytics" opens a page called "My Performance". It shows your main numbers, for example "Total Dials" and "Connect Rate" for calling or "Leads Generated" for lead generation, and a chart of each day.`,
        steps: [
          `Open "My Analytics" in the menu.`,
          `Choose the period in the top bar.`,
          `Read the small text "vs prev period" under each number. It compares this period with the one before.`,
          `Look at the chart. When a target is set for you, the chart shows it as a line.`,
        ],
        to: '/app/analytics',
      },
      {
        title: `Send the monthly report`,
        who: `Team Lead, Super Admin`,
        text: `"Monthly Reports" builds the report of a whole month from the daily entries. A Team Lead sees their own department. It opens on last month.`,
        steps: [
          `Open "Monthly Reports" in the menu.`,
          `Pick the month.`,
          `Click "Save as PDF" to keep a copy.`,
          `Click "Email to management" to send it.`,
        ],
        to: '/app/reports/monthly',
      },
      {
        title: `Send one report for management`,
        who: `Super Admin`,
        text: `A Super Admin can switch between the calling and the lead generation department. A Super Admin also has one report for management. It covers the calling department, the Deal Tracker and Marketing.`,
        steps: [
          `Open "Monthly Reports" and pick the month.`,
          `Click a department to see its report.`,
          `Click "Preview / PDF" to read the management report.`,
          `Click "Email management report" to send it.`,
        ],
        to: '/app/reports/monthly',
      },
      {
        title: `Add a person to your team`,
        who: `Team Lead`,
        text: `"My Team" lists the people in your team. From here you invite a new person. Metriq makes a temporary password and shows it to you, so you can give it to them.`,
        steps: [
          `Open "My Team" in the menu.`,
          `Click "Invite Member".`,
          `Fill in "Full name" and "Work email".`,
          `Send the invite and note the temporary password that is shown.`,
        ],
        to: '/app/team/members',
      },
      {
        title: `Help a person who cannot sign in, or remove one`,
        who: `Team Lead`,
        text: `Each row in "Active members" has two actions: one for the password and one to take the person out of the team.`,
        steps: [
          `Find the person in "Active members". You can search by name or email.`,
          `Click "Reset / change password", then "Generate random" or "Set password". A password needs at least 8 characters.`,
          `To take someone out, click "Remove from team" and confirm.`,
          `Look at "Team History" to see who was removed and when.`,
        ],
        to: '/app/team/members',
      },
    ],
    tips: [
      `All of these screens follow the period picker in the top bar, except "Monthly Reports", which has its own month picker.`,
      `The menu says "My Analytics" and the page title says "My Performance". It is the same screen.`,
      `Click a row in "Active members" to open that person's profile.`,
      `When you remove someone, they lose access at once. An admin can reverse it.`,
    ],
    faq: [
      {
        q: `Why can I not see "My Reports" in my menu?`,
        a: `It shows only for people whose own department is calling or lead generation. A Super Admin does not have it either, because an admin does not log daily numbers.`,
      },
      {
        q: `A total is wrong. Can I change it?`,
        a: `No. Totals are always calculated from the daily entries. Correct the entry of the day that is wrong and the total follows.`,
      },
      {
        q: `Why is there no target line on my chart?`,
        a: `The line shows only when a Team Lead or an admin has set a target for you.`,
      },
    ],
  },
  {
    id: 'my-tasks',
    title: `My Tasks`,
    icon: ListChecks,
    tone: 'amber',
    paths: ['/app/tasks'],
    summary: `Every task assigned to you, from every project and board, in one list or one board.`,
    what: `"My Tasks" collects the tasks that are yours from all the places they live: projects, social media posts and other boards. You do not have to open each project to know what to do next. You can also see the tasks you gave to other people.`,
    who: `Everyone. You see only tasks that are assigned to you or that you assigned to someone.`,
    sections: [
      {
        title: `See what you have to do`,
        text: `The page opens on the tasks assigned to you. The four numbers at the top tell you how much is waiting.`,
        steps: [
          `Open "My Tasks" in the menu.`,
          `Keep "Assigned to me" selected.`,
          `Read the numbers "Open", "Due today", "Overdue" and "Done this week".`,
          `Click "Open", "Due today" or "Overdue" to see only those tasks.`,
        ],
        to: '/app/tasks',
      },
      {
        title: `Follow the tasks you gave to others`,
        text: `Use this to check that work you handed over is moving.`,
        steps: [
          `Click "Assigned by me".`,
          `Read who has each task and what its status is.`,
        ],
        to: '/app/tasks',
      },
      {
        title: `Move a task to a new status`,
        text: `The "Board" view always has the columns "Backlog", "To Do", "In Progress", "In Review", "Blocked" and "Done". Moving a card changes the status of the task in its project.`,
        steps: [
          `Click "Board".`,
          `Drag the card of a project task to another column.`,
          `Drop it. The task is saved with the new status.`,
        ],
        to: '/app/tasks',
      },
      {
        title: `Open a task to read or change it`,
        text: `A project task opens in a panel on this page, so you stay where you are. A task that comes from another board says "Opens on its board" and opens on its own screen.`,
        steps: [
          `Click the task.`,
          `Read the details, add a comment or change what you need.`,
          `Close the panel to come back to your list.`,
        ],
      },
      {
        title: `Find one task in a long list`,
        text: `The "List" view is a table you can sort, filter and group.`,
        steps: [
          `Click "List".`,
          `Type a word in "Search tasks".`,
          `Narrow the list with "All projects" and "Any priority", or tick "Hide done".`,
          `Group the rows, for example with "Group by project" or "Group by due date".`,
          `Click "Clear filters" to see everything again.`,
        ],
        to: '/app/tasks',
      },
      {
        title: `Use the board on a phone`,
        text: `On a phone the board shows one column at a time, and you cannot drag.`,
        steps: [
          `Open the column you want.`,
          `On a card, use "Move to" and pick the new column.`,
        ],
      },
    ],
    tips: [
      `In the "List" view you can change the status of a project task in its row, without opening it.`,
      `Click a column heading in the "List" view to sort by it.`,
      `A social media post that waits for you shows here as a task: to design it, to approve it or to make the changes. It opens the post and leaves your list when the post moves on.`,
      `A few old tasks from the marketing board have a bin with "Delete this task". Use it only for a task nobody needs.`,
    ],
    faq: [
      {
        q: `Why can I not drag a card?`,
        a: `Only project tasks can be dragged here. A card that says "Opens on its board" belongs to another board or to a social media post. Click it and change it there.`,
      },
      {
        q: `I dropped a task in a column and it shows another column name in its project. Why?`,
        a: `Each project has its own columns. The task goes to the column with the same name in its project. If the project has no such column, it goes to the first column of the same stage, and Metriq tells you.`,
      },
      {
        q: `Where did my finished task go?`,
        a: `Done tasks stay for a limited time, and "Hide done" takes them off the list. Untick "Hide done" or choose a longer time for done tasks.`,
      },
    ],
  },
  {
    id: 'my-todo',
    title: `My To-Do`,
    icon: ListTodo,
    tone: 'rose',
    paths: ['/app/todo'],
    summary: `Your own daily list: what you plan, what you did, and what you need help with.`,
    what: `"My To-Do" is the list you write yourself, day by day. It is for the work that is not a project task: calls to make, things to check, small jobs. At the end of the day it becomes your report, ready to copy.`,
    who: `Everyone has their own list. A Team Lead or Super Admin can also read the team's lists and review them. They never see an item you marked private.`,
    sections: [
      {
        title: `Add what you plan to do`,
        text: `Write one item for each thing you want to do today.`,
        steps: [
          `Open "My To-Do" in the menu.`,
          `Type the item in the box.`,
          `Press Enter to add it. Press Shift and Enter for a new line inside the same item.`,
          `When you paste several lines, they stay one item. A bar then offers to add them as separate items. Click it to make each line its own item, or click "Add as one" to keep them together.`,
        ],
        to: '/app/todo',
      },
      {
        title: `Add details to an item`,
        text: `Details make your report more useful: how long it took, how many you did, and what kind of work it was.`,
        steps: [
          `Click "More options" beside the box.`,
          `Fill in "Hours", "How many" or "Tag" as you need.`,
          `Tick "I need help with this" to tell your Team Lead you are stuck.`,
          `Tick "Private (only you can see it)" for something your lead should not see.`,
        ],
      },
      {
        title: `Mark your progress`,
        text: `Each item is "To do", "In progress" or "Done". Keep it up to date so your lead knows where you are.`,
        steps: [
          `Click the circle in front of an item to mark it done. Click it again to set it back to to do.`,
          `Click the play icon "Start (In progress)" on an item you have begun.`,
          `Or click "Board" and drag the item to another column.`,
          `Click "List" to go back to the list.`,
        ],
        to: '/app/todo',
      },
      {
        title: `Look at another day, week or month`,
        text: `The tabs "Day", "Week", "Month" and "Year" change how much you see at once.`,
        steps: [
          `Click a tab, for example "Week".`,
          `Use the arrows to go back or forward.`,
          `Click "Pick a date" to jump to one date.`,
          `Click "Today" to come back.`,
        ],
        to: '/app/todo',
      },
      {
        title: `Keep notes on an item`,
        text: `A note records what someone told you about the item and where it came from, for example a call or an email.`,
        steps: [
          `Click "Notes" on the item.`,
          `Choose the source under "Where it came from".`,
          `Write the note.`,
          `Click "Add note".`,
        ],
      },
      {
        title: `Send your list as a report`,
        text: `You do not need to write a report by hand. Copy the period you are looking at and paste it where your lead wants it.`,
        steps: [
          `Choose the day, week or month.`,
          `Click "Copy all". It copies only the items written for that day, week or month. On "Week" the items of each day are not copied.`,
          `Paste it into a chat or an email.`,
          `Or click "CSV" to download everything in the period as a spreadsheet.`,
        ],
      },
      {
        title: `Review your team's lists`,
        who: `Team Lead, Super Admin`,
        text: `The team view shows who has logged, who has not and who asked for help. A review tells a person you read their work.`,
        steps: [
          `Click "Team" at the top of the page.`,
          `Read the numbers "Not logged yet", "Need help" and "Not reviewed".`,
          `Look at the card "Needs your help" first.`,
          `Open a person, choose "Good work" or "Needs work", add a comment if you want, and click "Save review" or "Mark as seen".`,
          `Click "Copy team report" to copy the whole team's period.`,
        ],
        to: '/app/todo',
      },
    ],
    tips: [
      `Press the / key to jump to the search box. The search looks through your to-dos, notes and tags on every date.`,
      `On the small calendar, a green dot means everything of that day is done, an amber dot means something is still open, and a blue dot means the day has notes.`,
      `The cards "This week" and "This month" show the goals you wrote for the week and the month.`,
      `"Quick checklist" on the side is for small reminders that do not belong to a date.`,
    ],
    faq: [
      {
        q: `Can my Team Lead see my to-dos?`,
        a: `Yes, your Team Lead and a Super Admin can read them, but cannot change them. An item with "Private (only you can see it)" ticked is never shown to them.`,
      },
      {
        q: `How do I know my lead read my list?`,
        a: `When your lead reviews a period, you see "Reviewed by" with their name on that period, with their comment.`,
      },
      {
        q: `What is the difference between "My To-Do" and "My Tasks"?`,
        a: `"My Tasks" holds tasks other people assigned to you in projects and boards. "My To-Do" is the list you write for yourself.`,
      },
    ],
  },
  {
    id: 'notes',
    title: `Notes`,
    icon: StickyNote,
    tone: 'violet',
    paths: ['/app/notes'],
    summary: `Quick notes and checklists that are private until you share them, with reminders.`,
    what: `Notes is a place to write things down fast: an idea, a phone number, a list of steps. A note is private. Only you see it, until you share it with someone or mention them in it.`,
    who: `Everyone, when the company has Notes switched on. You see your own notes and the ones shared with you.`,
    sections: [
      {
        title: `Write a note`,
        text: `The box at the top of the page is where a new note starts.`,
        steps: [
          `Open "Notes" in the menu.`,
          `Click the box at the top and write your note.`,
          `Add a "Title" if you want one.`,
          `Click "Save note". Or press Ctrl and Enter.`,
        ],
        to: '/app/notes',
      },
      {
        title: `Make a checklist`,
        text: `A checklist is a note with items you can tick off, for example the steps of a job.`,
        steps: [
          `Click "New checklist" beside the box.`,
          `Type the first item, then use "Add an item" for the next one.`,
          `Click "Save note".`,
          `To change a note you already wrote, open it and click "Make it a checklist".`,
        ],
        to: '/app/notes',
      },
      {
        title: `Get a reminder`,
        text: `A reminder sends you a notification at the time you choose, so you do not forget the note.`,
        steps: [
          `Open the note.`,
          `Click "Remind me".`,
          `Choose "Later today", "Tomorrow 9 AM" or "Next Monday 9 AM", or set your own time.`,
          `Choose "No reminder" to take it away.`,
        ],
      },
      {
        title: `Share a note with a colleague`,
        text: `Sharing lets another person read the note, or also change it. They are told about it.`,
        steps: [
          `Open the note and go to the part "Shared with" at the bottom.`,
          `Type the person's name and pick them.`,
          `Choose "Can read" or "Can edit".`,
          `Click "Stop sharing" beside a name to end it.`,
        ],
      },
      {
        title: `Keep your notes in order`,
        text: `Colours, tags and pins help you find a note again when you have many.`,
        steps: [
          `Use "Colour" to give a note a colour and "Tags" to give it a label.`,
          `Click "Pin to the top" on a note you need often.`,
          `Click "Archive" on a note you are finished with. It leaves the main list but is not deleted.`,
          `Use the tabs "All notes", "Pinned", "Shared with me", "Reminders" and "Archive" to see one kind.`,
          `Type a word in "Search notes" to find a note.`,
        ],
        to: '/app/notes',
      },
      {
        title: `Remove a note`,
        text: `What happens depends on whose note it is.`,
        steps: [
          `On your own note click "Delete". It is deleted for you and for everyone you shared it with.`,
          `On a note someone shared with you click "Take off my list". It only leaves your list.`,
          `To bring an archived note back, click "Take out of the archive".`,
        ],
      },
    ],
    tips: [
      `Type @ and a name inside a note to mention a person. They can then read the note and are told about it.`,
      `"Copy text" in an open note copies the whole note, ready to paste somewhere else.`,
      `Only the owner of a note can pin it, archive it, set its reminder or share it.`,
      `A note can have up to 20 tags.`,
    ],
    faq: [
      {
        q: `Who can see my notes?`,
        a: `Only you, and the people you shared the note with or mentioned in it. Your Team Lead does not see your notes.`,
      },
      {
        q: `Can I get a deleted note back?`,
        a: `No. Deleting cannot be undone. If you only want it out of the way, use "Archive".`,
      },
      {
        q: `I cannot find Notes in my menu. Why?`,
        a: `Your company may not have Notes switched on, or you may have hidden it in your own menu. Try the search with Ctrl K.`,
      },
    ],
  },
  {
    id: 'requests',
    title: `Requests`,
    icon: ClipboardSignature,
    tone: 'indigo',
    paths: ['/app/requests'],
    summary: `Ask for an expense, a purchase or leave, and see who has to approve it and what they said.`,
    what: `Requests replaces asking by message or on paper. You send a request, the right person approves it or not, and both of you can see the answer later. Approved leave is put on the attendance calendar for you.`,
    who: `Everyone can send a request, when the company has Requests switched on. Team Leads and Super Admins approve, and also any person a rule names. Only a Super Admin can change who approves what.`,
    sections: [
      {
        title: `Ask for an expense or a purchase`,
        text: `Use this when you need money back, or need the company to buy something.`,
        steps: [
          `Open "Requests" in the menu and click "New request".`,
          `Choose the kind: "Expense", "Purchase" or "Something else".`,
          `Say what it is for in "What is it for?".`,
          `Fill in "Amount" and "Currency". An expense and a purchase need an amount.`,
          `Click "Send request".`,
        ],
        to: '/app/requests',
      },
      {
        title: `Ask for leave`,
        text: `A leave request names the days you want off. The form shows how much leave you have left, when the company has set the leave days. Otherwise it shows the days you used this year.`,
        steps: [
          `Click "New request" and choose "Leave".`,
          `Pick the "Kind of leave".`,
          `Set "First day" and "Last day".`,
          `Click "Send request".`,
        ],
        to: '/app/requests',
      },
      {
        title: `Follow your request`,
        text: `Each request shows its status: "Waiting", "Approved", "Not approved" or "Taken back". You get a notification when it is decided.`,
        steps: [
          `Click "My requests".`,
          `Click a request to open it.`,
          `Read the part "Approval" to see who has decided and who is next.`,
          `While it is still waiting, click "Take it back" if you no longer need it.`,
        ],
        to: '/app/requests',
      },
      {
        title: `Know who approves your request`,
        text: `If the company set no rule, your own Team Lead decides. When your department has no Team Lead, a Super Admin decides. You never approve your own request.`,
        steps: [
          `Open your request.`,
          `Read the steps under "Approval". Each step says who decides: the team lead, an admin or a named person. The step that is waiting now shows the names.`,
          `When there are several steps, they are decided one after the other, in that order.`,
        ],
      },
      {
        title: `Approve or refuse a request`,
        who: `Team Lead, Super Admin`,
        text: `Requests that wait for you are in the card "Waiting on you". You also get a notification for each one. A person named in a rule approves in the same way.`,
        steps: [
          `Open "Requests" and look at "Waiting on you", or click "Waiting on me".`,
          `Click the request and read it.`,
          `Click "Approve" to say yes.`,
          `To say no, write a note that explains why and click "Do not approve".`,
        ],
        to: '/app/requests',
      },
      {
        title: `Decide who approves what`,
        who: `Super Admin`,
        text: `A rule says who must approve one kind of request from a certain amount up. A rule can name up to 5 approvers, in order.`,
        steps: [
          `Click "Who approves what".`,
          `Click "Add a rule" and choose the kind of request.`,
          `Set "From amount" if the rule is only for larger amounts.`,
          `Click "Add approver" and pick "Their team lead", "An admin" or a person by name.`,
          `Save the rule.`,
        ],
        to: '/app/requests',
      },
    ],
    tips: [
      `Weekends and holidays between the first and last day are counted. To leave them out, send two requests.`,
      `One leave request can cover 60 days at most, and you cannot ask twice for the same day.`,
      `When several rules fit an amount, the rule with the highest "From amount" is used.`,
      `A Team Lead can click "My team" to see the team's requests. A Super Admin has "Everyone".`,
      `The card "Waiting on you" also points to work from home requests, forgotten check-ins and requests for more time on a task. Those are decided on their own screens.`,
    ],
    faq: [
      {
        q: `What happens when one approver says no?`,
        a: `The request ends as "Not approved". The approvers after that person are not asked. You can read the reason in the request.`,
      },
      {
        q: `Can I change a request after I sent it?`,
        a: `No. While it is "Waiting", click "Take it back" and send a new one.`,
      },
      {
        q: `My leave was approved. Do I have to tell attendance?`,
        a: `No. Approved leave is put on the attendance calendar automatically.`,
      },
    ],
  },
  {
    id: 'settings',
    title: `Settings and notifications`,
    icon: Settings,
    tone: 'sky',
    always: true,
    paths: ['/app/settings', '/app/notifications'],
    summary: `Change your name, picture and password, protect your account, and choose which alerts reach you.`,
    what: `Settings holds everything about your own account: how you look to others, how you sign in and how Metriq looks. Notifications is the list of everything Metriq told you, with switches to make it quieter.`,
    who: `Everyone. These settings change only your own account. Your role and department are shown but can only be changed by an admin.`,
    sections: [
      {
        title: `Change your name and picture`,
        text: `Your name and picture are what colleagues see beside your tasks, messages and comments.`,
        steps: [
          `Click "Settings" at the bottom of the menu, or click your picture at the top right and then "Settings".`,
          `Under "Profile", change your picture with "Profile picture".`,
          `Type your name in "Display name".`,
          `Click "Save changes".`,
        ],
        to: '/app/settings',
      },
      {
        title: `Change your password`,
        text: `Change your password when you got a temporary one, or when you think someone else knows it.`,
        steps: [
          `Open "Settings" and go to "Security".`,
          `Type your "Current password".`,
          `Type a "New password" of at least 8 characters.`,
          `Click "Change password".`,
        ],
        to: '/app/settings',
      },
      {
        title: `Protect your account with a second step`,
        text: `With "Two-step sign-in" Metriq asks for a 6 digit code from an app on your phone after your password. It keeps your account safe even if someone learns your password.`,
        steps: [
          `Open "Settings" and click "Turn on two-step sign-in".`,
          `Open an authenticator app on your phone and scan the picture.`,
          `Type the 6 digits the app shows and click "Turn on".`,
          `Keep the recovery codes with "Copy" or "Download", then click "I saved them".`,
        ],
        to: '/app/settings',
      },
      {
        title: `Choose light or dark`,
        text: `"Appearance" changes the colours of Metriq on the device you are using.`,
        steps: [
          `Open "Settings" and go to "Appearance".`,
          `Click "Light", "Dark" or "System". System follows your computer.`,
        ],
        to: '/app/settings',
      },
      {
        title: `Read your notifications`,
        text: `The bell in the top bar shows what is new. The page "Notifications" keeps the whole history, read and unread.`,
        steps: [
          `Click the bell, then "View all".`,
          `Use the tabs "Follow ups and tasks", "Imports", "AI insights" and "System" to see one kind.`,
          `Click a notification to open the thing it is about.`,
          `Click "Mark all read" to mark every notification of the open tab as read.`,
          `Click "Load older" at the end of the list to go further back.`,
        ],
        to: '/app/notifications',
      },
      {
        title: `Make notifications quieter`,
        text: `Muting a kind stops its pop-ups, and it no longer puts the red dot on the bell. It is still listed on the page, so you lose nothing.`,
        steps: [
          `Open "Notifications".`,
          `In the row "Mute", switch on the kinds you do not want to be disturbed by.`,
          `Switch it off again when you want them back.`,
        ],
        to: '/app/notifications',
      },
      {
        title: `Choose your pop-ups and emails`,
        text: `Pop-ups appear on your screen while you work. Emails reach you when Metriq is not open.`,
        steps: [
          `Open "Notifications" and click "Settings" at the top. The window "Notification settings" opens.`,
          `Switch on "Turn on pop-up alerts" and allow notifications when your browser asks.`,
          `Choose "Task alerts", "New chat messages" and "Play a soft sound".`,
          `Click "Send a test alert" to check that it works.`,
          `Under "Email", choose which emails you want, then click "Done".`,
        ],
        to: '/app/notifications',
      },
    ],
    tips: [
      `Each recovery code signs you in once when you do not have your phone. Keep them somewhere safe, away from your computer.`,
      `When few recovery codes are left, click "New recovery codes". The old ones stop working.`,
      `If a "WhatsApp" card shows in Settings, you can add your number and switch on "Send my notifications to WhatsApp". Muted kinds are not sent.`,
      `The "Connectors" card has the button "Open Connectors", for linking an AI app to Metriq.`,
      `A notice from Metriq itself always reaches you, also when you muted "System".`,
    ],
    faq: [
      {
        q: `No pop-ups appear. What is wrong?`,
        a: `Your browser may be blocking them. Click the icon to the left of the address bar, allow notifications for Metriq, reload the page and switch pop-up alerts on again.`,
      },
      {
        q: `Can I turn off the email for an overdue task?`,
        a: `No. "My task is overdue" is always sent. The other emails, like "A task is assigned to me", can be switched off.`,
      },
      {
        q: `I lost my phone. How do I sign in?`,
        a: `Use one of your recovery codes in place of the 6 digits. Then open "Settings", click "Turn off" under "Two-step sign-in" and set it up again on your new phone.`,
      },
      {
        q: `Why can I not change my role or department?`,
        a: `They are set by a Super Admin. Ask an admin if they are wrong.`,
      },
    ],
  },
]

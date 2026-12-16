# Decisions (Projects + Chat)

* **Polling instead of websockets.** Production sits behind Nginx with no websocket upgrade config. Short polling
  (5 s board, 2.5 s open chat) gives a live feel and deploys with the normal `deploy` script. Presence and typing live in
  memory because the API runs as one PM2 process. If the API is ever clustered, move them to Postgres or Redis.
* **Reuse, don't duplicate.** Users, roles, the Notification table + bell, Resend email, the raw-upload pattern and
  `uploads/` folder, Luxon timezone helpers and the dnd-kit dependency are all reused.
* **Model names prefixed `Pm` / `Chat`** so nothing collides with the Marketing and Ecommerce boards (`TaskStatus`,
  `MarketingTask`, etc.). The existing `Priority` enum is reused.
* **Ordering** uses a float rank (midpoint between neighbours) so a drag rewrites one row; the column is renumbered only
  when the gap gets too small.
* **Column categories** (To do / In progress / Done) drive completion and overdue logic, so teams can rename or add
  columns freely.
* **Super Admins see every project** and get overdue alerts for all of them by default. Turn this off or limit it to
  named people with `PM_SUPER_ADMIN_OVERDUE_ALERTS`.
* **Project admins and the creator** of a project are added as project Admins automatically. A project always keeps at
  least one admin.
* **Everyone in a project can add people to it** (asked for 14 Dec 2026; before, only project admins could), from the
  button beside the members' pictures on the board. Nobody hands out more than they have: a project admin gives any
  role, a member "member" or "viewer", a viewer "viewer" only. Changing a role and removing someone stay with the
  project admins. An archived project takes new people from its admins only. The people who were added are told;
  when it was not a project admin who added them, the project admins are told too, each addition is one line in the
  Activity Log, and Settings, Members shows "added by" on each person.
* **Everyone in a project can see who is in it** (asked for 15 Dec 2026; before, the members' pictures on the board
  opened Settings for project admins and did nothing for everyone else). A click on the pictures opens a list of
  the people with their role, for anyone in the project. It shows what the board already had; nothing new is sent.
  "Add people" is in that window for whoever may add, "Manage members" for the project admins.
* **A project can be deleted for good** (asked for 14 Dec 2026), from Settings, General, Danger zone, by whoever made
  the project, while they are still a project admin of it, and by Super Admins (a project admin who did not make
  it cannot; `mayDeleteProject` in `projectsController.ts` is the one line to change). It is not a Trash: the project goes with its tasks, comments,
  pages, files (also what is in its Trash, and the uploaded files on disk), chat, sprints and members, and cannot be
  brought back. The window says how much is in it and wants the project's name typed; the server checks the name
  too. Everyone else who was in it is told, notifications that led into it or into its chat are taken out, Metra
  forgets what it had read of it within the minute, and it is one line in the Activity Log. To keep a project and only hide it, a Super Admin archives it, as before.
* **A page handed to someone is their task** (asked for 14 Dec 2026; `lib/pm/pageTasks.ts`). "Handed to" on a file of
  Content or Files makes a task for that person in the project's starting column, named after the file, made by
  whoever handed it over: it is on the board and in their My Tasks, and they are told once (in Metriq and by email)
  with the task's code. Handed to someone else, the same task moves; handed to nobody, archived or moved to the
  Trash, it leaves the board (it comes back with the file from the Trash); it is done by itself when the file goes
  live. Sent to a named person for approval makes "Approve: <name>" for them the same way: it moves when the file
  is sent to someone else, is done when the file is approved or sent back, and leaves the board when the file is
  taken back. Sent to "the project admins" makes no task. No task is made for a file inside a locked folder, because
  the board is open to the whole project and that file's name is not; the screen says so. A file that goes behind
  a lock (its folder is locked, or it is moved into a locked one) takes all its tasks off the board, the finished
  ones too; when the lock is opened the ones still to do come back, and a file handed over while it was locked
  gets its task then. A file taken out of the archive gets its task back the same way. Only a task the file
  itself took off the board comes back (the activity says `by: page`): one that was finished, or that a person
  deleted by hand, stays as it is. A file that is live already can still be handed over: that task is finished
  by hand. The link goes one way: moving or reassigning
  the task on the board does not change the file. Files handed over or waiting for approval
  before this existed get their task the first time the server starts after the change, without a second
  notification.
* **Everyone who writes in a project can delete its pages** (asked for 14 Dec 2026; `mayDeleteFile` and `mayRestore`
  in `pmFilesController.ts`). Before, a page (a document written in Metriq) could be moved to the Trash only by
  whoever made it and by the project admins, so duplicates and pages nobody needed stayed in the list. Now every
  project admin and member can move any page they can open to the Trash, from the page's menu on the Content tab or
  by ticking several and pressing Delete. Viewers cannot, nothing is deleted in an archived project, and a page
  inside a locked folder is deleted only by the people the lock is open to. It is still the Trash, not gone: 30
  days, with all its versions. It is put back by whoever deleted it, by whoever made the page, or by a project
  admin; "Delete for good" stays with the project admins. Whoever made the page, the person it is handed to and
  the person asked to approve it are told once, with where to put it back (not for a page behind a lock). An
  uploaded file or a link is as before: only whoever added it and the project admins delete it.
* **Sheets** (switch `project-sheets`): each project has a Sheets tab with its own spreadsheets (backlink lists,
  keyword and content plans, budgets). The editor is the open source Univer spreadsheet (Apache 2.0), part of
  Metriq's own files and loaded only when a sheet is opened, so nothing is fetched from another site and no other
  page gets heavier. A sheet is kept whole, as one record, and saved by itself a moment after every change; it
  can be up to 10 MB and 200 tabs, and a project up to 500 sheets. **One person writes in a sheet at a time**:
  the others read it, see what is saved by itself, and can take over (the first person is then told and their
  page becomes read only); two people typing in the same sheet at once was left out on purpose, because it needs
  a live merge of every keystroke and a wrong merge loses work without anyone seeing it. The newest 40 saved
  versions are kept (at most one every ten minutes while someone works, and one whenever someone's work is about
  to be written over by another person or by a version put back), and any of them can be looked at and put back. Admins and members of a project
  add, change, copy, rename and delete sheets; viewers read and download; nothing changes in an archived project.
  A deleted sheet stays 30 days in the Trash of Sheets and is put back by anyone who can write in the project;
  "Delete for good" is for whoever made the sheet and the project admins (a project admin can also empty the
  Trash of an archived project, as in Files). A sheet comes in from an Excel file, a
  CSV file or a Google Sheet by its link (the sheet must be shared "Anyone with the link"; it is a copy, nothing
  is sent back to Google), and goes out as an Excel file or, one tab, as CSV. A formula filled over a run of cells
  is kept once, on the first cell, in the sheet and in an Excel file; each cell's own formula is worked out by the
  editor's reader of formulas, also for the Excel file (the Excel library's own way changes quoted text). Metra reads the words in a sheet
  for the people of its project. Not in this version: charts, pivot tables, pictures in cells, printing, and the
  colour rules and comments of an Excel file that is brought in.
* **Links between pages and sheets** are plain addresses of Metriq (`/app/projects/KEY/docs/<id>` and
  `/app/projects/KEY/sheets/<id>`), kept as an ordinary link in the cell or in the text. Nothing new is stored on
  the server and there is no table of "what links to what": a link works wherever it is pasted (a sheet, a page, a
  task, a chat), goes out with the Excel file, and whoever follows it sees the page or sheet only if the project lets
  them. A sheet has "Link to a page" (pick one or several pages or sheets of the project; the names go into the
  picked cell and the cells under it, stepping over hidden and filtered-out rows and merged cells; one link put on a cell that holds words keeps those words, a formula is replaced; the cell is held from the moment the window opens, so ending what was being typed or a newer copy of the sheet cannot move it), a page has
  "A page or sheet of this project" in its link box, both have "Copy link", and an address of a page or sheet that
  is pasted shows as its name when the person may see it (otherwise it stays the address). The picker lists what
  the Content and Sheets tabs show that person, so a page inside a locked folder is offered only to the people the
  lock is open to. A link keeps the name it was given: renaming the page later does not change the words in the
  cell. Links to another project are pasted, not picked.
* **Time tracking on a task** (Dec 2026) works the way Jira's does. A task has an original estimate, the time
  logged on it and the time remaining. Time is typed as `2w 4d 6h 45m` (a day is 8 working hours, a week 5 days;
  a bare number is hours); anything else is refused with "Check your entry matches the time format". The "Time
  tracking" window takes the time spent, the time remaining (left empty, it goes down by the time logged), the
  date started and a work description, and lists every entry with who logged it; the timer is still there and
  writes into the same log. What is left is what someone last said is left; until someone does, it is the estimate
  less the time logged. Viewers read it and change nothing; an entry is changed or taken out by whoever logged it
  or a project admin (taking one out asks first). The original estimate is a field of the task, so it is changed
  by whoever may edit the task (its maker, its assignees, a project admin); every member logs time and says what
  is left. The estimate is kept in the column that was there (`estimateHours`), the remaining time in a
  new one that may be empty, so no task changed. The same window and rows are on a social post.
* **The numbers of the Content tab open** (Dec 2026). Each number of the period summary (words written, pages
  started, sent for approval, approved, sent back, published) opens the pages behind it, with who wrote, who sent
  and to whom, and the note that went with it. A page deleted since is still counted and listed, marked as gone.
* **My Tasks keeps every column** (Dec 2026): Backlog, To do, In progress, In review, Blocked and Done show on
  the board also when they are empty, so a card has somewhere to be dragged to.
* **Removing a member** also removes them from the project's tasks (assignee and watcher) and from its # channel, so they
  stop getting alerts for a project they can no longer open.
* **Chat emails** are limited to @mentions (no per-message email digests) to keep inboxes quiet. The chat badge covers
  unread messages.
* **Inventory-only users** (who normally see only the Inventory menu) also see the Projects menu, because projects are
  membership based and they may be added to one.
* **Out of scope for v1**: sprints, time tracking, recurring tasks, dependencies, guests, calendar view, web push,
  reactions, voice/video.

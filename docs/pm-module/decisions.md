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
* **Removing a member** also removes them from the project's tasks (assignee and watcher) and from its # channel, so they
  stop getting alerts for a project they can no longer open.
* **Chat emails** are limited to @mentions (no per-message email digests) to keep inboxes quiet. The chat badge covers
  unread messages.
* **Inventory-only users** (who normally see only the Inventory menu) also see the Projects menu, because projects are
  membership based and they may be added to one.
* **Out of scope for v1**: sprints, time tracking, recurring tasks, dependencies, guests, calendar view, web push,
  reactions, voice/video.

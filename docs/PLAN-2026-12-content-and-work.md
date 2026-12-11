# Content and work in Metriq: the plan (11 Dec 2026)

Asked by Aaqib on 11 Dec 2026: stop running website content from one Google Sheet ("All Projects 99")
plus a Google Doc per page, where nobody can tell what changed or who approved it; write and approve the
content inside Metriq in our own editor; bring the old sheet and docs in; and close the gaps with Jira
(progress per person and period, a richer task, a clearer board). Then test it all and make it fast.

## 0. Status (kept up to date as stages are built)

| Stage | What | State |
|---|---|---|
| 1 | Documents: the editor, saving, history, "what changed", Word in and out | built (11 Dec), not live yet |
| 2 | Content tab (the sheet's replacement), approval and hand-over, notifications, comments | built (11 Dec), not live yet |
| 3 | Import: a Google Sheet link with its docs, Google Doc links, Excel and Word files | built (11 Dec), not live yet |
| 4 | Progress reports: one person or one project over any period | built (11 Dec), not live yet |
| 5 | Tasks like Jira: type, story points, subtasks, sprints, user story layout, board look | built (11 Dec), not live yet |
| 6 | Testing everything and speed | done (11 Dec); what is still open is listed below |

What is built so far (switch `project-docs`, on for everyone; migration `20261213090000_project_docs`):

- **Editor** (`client/src/pages/app/projects/docs/`): opens at `/app/projects/KEY/docs/ID`, loads only when a document is opened. Styles (title, subtitle, headings 1 to 6), fonts and sizes, bold, italic, underline, strike, colours and highlight, links, pictures (uploaded only, resized by dragging), tables (rows, columns, merge, cell colour), lists and checklists, indent, line spacing, alignment, quote, code, find and replace, outline, word count, zoom, Word and web page download, print or PDF.
- **Saving**: by itself a moment after typing stops. One writer at a time (others read, and can take over); a stale save is refused, never overwritten. Opening a document saves nothing and takes no lock.
- **Versions**: one for each sitting (same person, pauses under 30 minutes), closed when it is sent, approved or goes live. Any two are compared word by word; an old one is brought back as a new one.
- **Flow**: Draft → Send for approval → Approve or Ask for changes → Hand over → Live. Each step tells the right people (5 notification kinds). A change after approval is allowed, flagged on the page, and tells the approver and the builder once.
- **Content tab** in every project: pages by section in the team's order, status, last change, approved by, handed to, words, the next step as a button, "changed since I looked".
- **Import** (Content tab, Import): a Google Sheet link or .xlsx (every tab read, each row guessed as section, page or leave out, checked on screen first; documents side by side under headings and "Review Done" marks understood), Google Doc links, .docx files. Google files must be shared with "Anyone with the link" while they are brought in; the server asks only Google's own hosts.
- **Metra** reads a document's words, status, approver, who has it and its meta title (source PM_FILE).
- **Tests**: 21 unit (docs, import) and 19 integration tests; the full run of 11 Dec: 366 unit, 725 of 728 integration (the 3 are the two known flaky ones and one timing check that passes when run alone).
- **Checked on screen** with a stand-in server (typing, saving, lock and conflict banners, the four panels, the approval steps, find and replace, tables, the Content tab, the import of the real sheet). Not yet clicked through signed in against the real local server.

Stage 4, the progress report (no switch: it is part of Projects, which everyone has; no database change):

- **Where**: Projects Dashboard, the new **Progress** tab (`/app/projects/dashboard?view=progress`). Someone who runs no project gets a **My progress** button on the Projects page and sees only their own work.
- **What**: for this week, last week, this month, last month, the last 30 days or any dates: tasks finished (and how many on time), time logged, pages started, sent for approval, approved, sent back and published, words written, reviews done. For everyone, one person (click a name) or one project. Arrows compare with the same number of days before. A chart over the period, a table per person, per project and per section of content ("Blogs: 3 published"), and the lists behind the numbers (pages published, pages approved, tasks finished). Every table downloads as CSV.
- **How it counts**: a page counts for whoever wrote it, once per step in the period; reviews count for whoever approved it or sent it back; pages brought in from old files are not "started" by anyone. Read from what happened (`PmFileEvent`, `PmTask`, `PmTimeEntry`, `PmDocRevision`); nobody types a number.
- **Metra** reads it as the data set `projects.progress` ("how many blogs did we publish this month", "what did Sana finish last week").
- **Fixed on the way**: "Approve changes" on a document that was edited after approval did nothing (the status was already Approved); it now approves the text as it stands. Metra said the projects on time rate a hundred times too high ("8570%"); it says "85.7%" now.
- **Tests**: 7 integration tests (`projectProgress`), 1 more in `projectDocs` (20 now); Metra's 101 unit tests pass.

Stage 5, tasks like Jira (switch `project-agile`, on for everyone, and a setting per project that starts off; migration `20261214090000_project_task_types_sprints`):

- **Turning it on**: Project settings, General, "Way of working": Task types, story points, subtasks and sprints. Only a project admin. A project that leaves it off looks and behaves exactly as before: no new tab, no new fields, and the server refuses the new fields there. It cannot be turned off while a sprint is running.
- **A task** gets a type (Task, Story, Bug, Epic), story points (0 to 100), acceptance criteria, a parent (an epic's stories and tasks, their subtasks: three levels at most) and a sprint. The new task window shows them; a story's title reads "New story". The task window shows where the task sits (epic, parent), its subtasks with a progress bar and a box to add one, and Type, Story points, Sprint and "Part of" at the side. Every change is in the task's history.
- **Backlog tab**: the running sprint, the planned ones and the backlog as lists; a task is dragged from one to another, or several are ticked and moved; points to do, in progress and done per sprint. A project admin makes, edits, starts (1 to 4 weeks or own dates), completes and deletes sprints. One sprint runs at a time. Completing keeps the score (tasks, points, how many carried over) and sends what is not finished to the backlog or another sprint. Completed sprints are kept below with the average points of the last three.
- **Board**: a strip for the running sprint (dates, days left, goal, progress, Complete sprint), filters for sprint, type and epic, and "Group by" person or epic (lanes that fold). Cards show the type, points, parent and subtask progress. The list view shows type and points.
- **Metra and the Claude connector** read a ticket's type, points, sprint and parent, and a project's sprints; a list can be asked for one sprint ("current", "backlog" or its name). A project that does not use them reads as before.
- **Found by a second read of the code and fixed before it went anywhere**: a finished task reopened after its sprint was completed was left in no list (it goes back to the backlog now); deleting several tasks at once left their subtasks tied to a deleted parent; a sprint longer than two weeks lost its early finished tasks from the board while its numbers still counted them; a sprint made with no name could ask for a name already in use after another was deleted; two admins starting two sprints in the same second could both succeed (starting, completing, deleting and planning now go one at a time per project); a sprint's dates moved by a day when someone in another time zone only renamed it (dates travel as days on the company's clock); "No epic" hid subtasks of stories that have no epic; with a search on, a full sprint could not be started.
- **Tests**: 23 integration tests (`projectAgile`).

Stage 6, testing and speed (11 Dec):

- **Tests**: 370 unit tests pass. The full integration run: 751 of 753, the two being the known flaky ones (deadline watcher, company settings "extra powers"); the files changed after that run were run again and pass. Client type check, build and the screen colour rules pass (the colour check had 179 findings in the screens of stages 1 to 4: numbered shades and dark-mode overrides; all moved to the theme's own colours).
- **A gap closed**: a document shared through an outside link showed nothing (there is no file on disk). It now opens as a read-only page with its words and pictures inside it, no script, and "Download" saves that page.
- **Speed, measured on this computer against the test database**: the board of a project with 800 live tasks and sprints on answers in about 0.3 s; the Files tab with 500 files in 0.13 s; a 6,000 word document opens in 45 ms and saves in 0.15 s; the Content tab in 35 ms. The editor's code (143 KB compressed) is loaded only when a document or the import window is opened; the board's own code is 28 KB.
- **Metra**: its coverage check passes (every screen, read route and table is read or named with the reason). Its question check is noted in the hand-over message of 11 Dec.
- **Still open**: a click-through signed in against the real local server (the screens were checked with stand-in data), and an import straight from Google run from the app end to end (the reading of the real sheet and document was tested from saved copies).

After the first days of use (11 Dec, asked for by Aaqib from the live screens):

- **Who approves is picked by whoever sends it.** "Send for approval" asks for the person (any member of the project who can open the page, not yourself); only that person is told, and they, or a project admin, approve it or ask for changes. While it waits the page shows "Waiting for <name>", it can be sent to someone else, and the Content tab has "Waiting for my approval". Sent without a person (older screens) it still goes to the project admins. Column `PmFile.reviewerId`, migration `20261215090000_project_file_reviewer`.
- **How much someone wrote in a period, on the Content tab itself**: a strip above the list with words written, pages started, sent, approved, sent back and published in this project, for the period picked at the top of the page (Today, Week, Month, 3 Months, Custom) and, for a project admin, person by person; a click on a person (or their name in "Whose pages") shows their pages and their numbers. Anyone else sees their own work, also someone who runs another project but is only a member of this one.
- **The editor**: the grey gap between the top bar and the document's bar is gone (the bar was pinned inside the page area's padding); the sheet is wider with smaller margins; the outline is wider, shows whole headings on two lines and marks the one being read.
- **Tests**: 7 integration tests for the chosen approver and 1 for the member's own numbers.

## 1. What is wrong today (from the sheet and the docs themselves)

- The sheet has one tab per client (Shipnest, 99 Technologies, Recycle Technologies, Star Used Computers,
  CMR, Brand Concept, Clear Erase, School Mentor). Each tab is a list of website pages under headings
  (SERVICES, INDUSTRIES, LOCATIONS, Blog, Case Studies) with a link to a Google Doc per page.
- Every tab is laid out differently. Some have a "Review Done" column, some have Meta Title and Meta
  Description columns (empty), one has "OLD" and "New" columns. Pages with no doc yet look the same as headings.
- Nothing says who changed a doc, what changed, whether the change was approved, or whether the person
  who builds the page has seen it. Notes to the team are typed into the doc itself ("This Section was
  Under discussion, so").

## 2. What we build

### Stage 1: documents

A document is a new kind of item in a project's Files (next to uploaded files and links), so it gets what
Files already has: folders, locked folders, sharing with colleagues, categories, status, "Approved by",
search, the Trash, and Metra reading it.

- **The editor** (our own screen, in Metriq's look; the text engine underneath is the open-source
  ProseMirror/Tiptap, the same family Jira and Confluence use, running entirely in our app):
  styles (Title, Subtitle, Heading 1 to 4, normal text), font and size, bold, italic, underline,
  strikethrough, text colour, highlight, links, pictures, tables (add and remove rows and columns, merge
  cells), bulleted, numbered and tick lists, indent, alignment, line spacing, quote, divider, clear
  formatting, undo and redo, find and replace, an outline of the headings on the left, word count,
  zoom, print, keyboard shortcuts, clean paste from Google Docs and Word.
- **Saving**: by itself a moment after typing stops, with "Saved" shown. One person edits at a time;
  anyone else sees "Ayesha is editing" and reads the latest saved text (two people typing in the same
  doc at once is a later step, see section 4).
- **History**: each sitting of each person is kept as a version (who, when, how many words added and
  removed). Any version can be opened, compared with any other, and brought back.
- **What changed**: added text in green, removed text struck through in red, with a list of the changes
  by heading ("Under Our Services: paragraph changed"). Ready-made comparisons: since I last opened it,
  since it was approved, since it went live.
- **Word**: open a .docx (headings, lists, tables, links, pictures come across) and download a document
  as Word, as a web page or as PDF (through print).

### Stage 2: the Content tab and the approval flow

- A **Content** tab in every project: the list of pages by section, in the order the team sets, each
  with its document, status, who has it now, who approved it, words, last change, and Meta Title and
  Meta Description (with a length counter). This replaces the sheet tab of that client.
- **The flow**: the writer presses **Send for approval** and picks who approves (status In review; that person is told) →
  the team lead presses **Approve** (the approved version is recorded with who and when) or **Ask for
  changes** with a note (back to the writer) → the approved page is **handed over** to the person who
  builds it (they are told) → they mark it **Live** (the live version is recorded).
- **Edits after approval** are allowed and never hidden: the page shows "Changed since approval", the
  approver and the builder are told, and "what changed since approval / since live" is one click.
- **Comments** on a document (with the quoted text they are about), resolved when dealt with, and an
  **activity** list of everything that happened to it.

### Stage 3: import

- Paste the link of the Google Sheet: Metriq shows its tabs, you choose the one for this project, check
  the preview (which rows are sections, which are pages, which doc belongs to which page) and import.
  Each linked Google Doc that is shared by link is read and becomes a Metriq document with its text,
  tables and pictures. Docs that are not shared by link are listed so they can be uploaded as Word files.
- The same from an Excel file, and from Word files dropped in bulk.
- Only docs.google.com is ever fetched, by document id, with size and time limits.

### Stage 4: progress reports

On Projects Dashboard, a **Progress** view: choose people, projects and a period (this week, last week,
this month, custom). It shows per person and per project: tasks finished, made, still open and overdue;
time logged; documents written, sent for approval, approved, sent back and put live, by category (so
"blogs published in Shipnest in November" is one filter); with the list behind every number and a CSV.

### Stage 5: tasks like Jira

- Task type (Task, Story, Bug, Epic), story points, subtasks under a parent, the reporter shown,
  a user story / acceptance criteria layout for the description.
- Sprints per project (name, dates, goal; start and complete a sprint; a backlog), switched on per
  project in its settings, so projects that do not use them look as they do today.
- Board: the task's key, type, points and parent on the card, a search box and person filter on the
  board, grouping by person or parent.

### Stage 6: testing and speed

Every stage ships with its own tests. At the end: a full pass over the new screens in a browser, the
whole test suite, Metra's check, and measured load times of the board, the Files tab and the editor
(the editor's code loads only when a document is opened, so the rest of the app does not get heavier).

## 3. Rules kept

- 99 Technologies' daily screens do not change: everything is a new tab, a new button or an option a
  project admin turns on. New switches: `project-docs` (documents and the Content tab) and `project-agile`
  (task types, points, subtasks and sprints, which each project also has to turn on for itself).
- Database changes only through migrations that the deploy runs. Company walls on every new table.
- No secrets in code. Claude does not push or deploy.

## 4. Later, not in this plan

- Two people typing in the same document at the same moment (the engine supports it; it needs a live
  channel per document).
- Suggesting mode (proposed edits that the owner accepts one by one).
- Publishing a document straight to a website.

# Plan, December 2026: the Social workspace

Asked for by Aaqib on 11 Dec 2026, from the live menu and the Projects page:

- take Ads Campaign and Email Marketing out of the Marketing menu, and leave only social media there;
- social projects that look like Projects: the social media person writes the post and the brief, the
  graphic or UI/UX designer makes the creative, then it is sent for approval the way content is;
- how much each account of each project grew (followers gained last week, last month, any dates);
- how much work each person did in a period;
- learn from the best tools and build our own.

## 0. Status (kept up to date)

See the end of this file ("What was built").

## 1. What is there today (read from the code and from live, 11 Dec)

- The Marketing section has 14 screens. On live this month: Ads holds real work (20 campaigns, 12
  active); Email is an empty placeholder; the Master Plan is empty; nothing was published from the
  content board; the SEO and content daily logs are not being filled in.
- Social today: a month calendar of posts (title, platform, status; about 30 posts from August), a
  monthly grid of numbers per brand and platform that nobody filled in (every follower count is 0),
  and 9 brands with 24 accounts (Facebook, Instagram, LinkedIn, Reddit, websites).
- What is missing for the work Aaqib described: a post has no caption, no brief, no creative, no
  designer, no approver and no history; designers are not in the Marketing department so they cannot
  open any of it; growth can only be typed once a month, so "last week" cannot be answered; nothing
  says who did how much.
- A fault found on the way: a social team member could not edit or delete a post they had just made
  (posts were made with no owner, and members could only change their own).

## 2. What the best tools do (read 11 Dec; sources in the research notes of the session)

| Idea | Seen in | Ours |
|---|---|---|
| One post, several accounts, own caption per account | Planable, Metricool | yes |
| Stages with an explicit "changes needed" and a note | Loomly, ContentStudio | yes |
| The sender picks the approver | Planable | yes (same as our content flow) |
| Brief, sizes, due date and versions of the creative | Asana, ClickUp (the social tools have no design step) | yes: this is the part they lack |
| Calendar, board, list; filters by account, stage, person | Planable, Agorapulse | yes |
| Edits after approval never hidden | Planable (lock), Agorapulse | yes: flagged, approver told |
| Net follower growth for any period against the period before | Sprout, Metricool | yes, from dated counts |
| Posts per person | Sprout (only this) | yes, plus time to design, time to approve, sent back, on time |
| Publishing straight to the networks, inbox, competitor tracking, best time to post | all the big ones | no: each network needs its own app review and upkeep; little value for a team of this size |

## 3. What we build

### The menu

- Marketing keeps four screens: **Social Projects, Social Calendar, Growth, Team Work**.
- Ads Campaign, Email Marketing, Content (Master Plan, Daily Log, Blogs, Content) and SEO each sit
  behind their own switch (`marketing-ads`, `marketing-email`, `marketing-content`, `marketing-seo`),
  off for everyone. Nothing is deleted: the pages still open by their address, every row stays, and
  the owner console brings a part back for a company with one click.
- The old Team, Analytics, Brands, Profiles & Platforms, Social Planner, Social Reports and Social
  Analytics screens leave the menu while the new workspace (`social-studio`, on for everyone) is on.
  Brands and their accounts become the social projects and their accounts.
- A designer from another department sees the four screens as soon as they are a member of a social
  project.

### A social project

A brand is the project (the 9 brands and 24 accounts are there on day one). It has members with a
part (runs it, works in it, only reads) and a job (social media, design, approves), its accounts,
and its content pillars.

Tabs: **Overview** (growth per account, the pipeline, what is next), **Posts** (board by stage, or a
list), **Calendar**, **Growth**, **Team work**, **Settings**.

### A post

Title, format (picture, carousel, video, reel, story, text, link), the accounts it goes to, caption
(with a counter for each network's limit, and an own caption per account when needed), hashtags,
first comment, pillar, the brief for the designer (what to make, size, reference link, due date),
the creative in rounds (each delivery is kept), comments with mentions, and everything that happened.

Stages: **Draft → In design → In review → Changes needed → Approved → Scheduled → Published.**

- *Hand to designer*: pick the designer and the due date; they are told.
- *Design ready*: the designer uploads the creative; the writer is told.
- *Send for approval*: the sender picks the person; only that person is told; they or whoever runs
  the project approve it or ask for changes with a note.
- *Schedule*: the date and time it goes out. *Published*: the link, and later its numbers.
- An edit after approval is allowed and shown ("Changed after approval"); the approver is told.

Metriq does not post to the networks: it runs the work up to the post and records what happened.

### Growth

Followers are typed in per account for a date (weekly is enough; any past date can be filled in), with
reach, views, engagements and clicks since the last entry if wanted. From those:

- followers gained in the period picked at the top (Today, Week, Month, 3 Months, Custom), against
  the period before, per account, per project and for everything;
- the counts used are always named ("from 1,204 on 2 Dec to 1,260 on 9 Dec"), and an account whose
  last count is old is marked, so a number is never a guess.

### Team work

Per person for the period: posts created, designs delivered, sent for approval, reviews done, sent
back, published, average time to design, average time to approve, on time. Whoever runs a project
sees everyone in it; anyone else sees their own.

### Metra

Reads the projects, the posts of a project, one post, the growth and the work numbers.

## 4. Rules kept

- No keys in code; the database changes only through a migration; nothing on the server by hand.
- Nothing is deleted. Old social posts are copied into the new posts; the old rows stay.
- Every new part has its switch.

## 5. Later, not in this plan

Reading follower counts from the networks by themselves (Meta, LinkedIn and YouTube each need their
own app review), bringing numbers in from a CSV export, a link for a client to approve without an
account, a PDF report per project.

## What was built

Built 11 Dec 2026 on branch `erp`. Migration `20261216090000_social_workspace`. Switch `social-studio`
(on for everyone); `marketing-ads`, `marketing-email`, `marketing-content`, `marketing-seo` (off for
everyone).

**The menu.** Marketing shows Social Projects, Social Calendar, Growth and Team Work. Ads Campaign,
Email Marketing, Content and SEO are off the menu behind their switches; their pages still open by
address and every row is kept (Ads holds 20 campaigns on live). The old Social Planner, Social
Reports and Social Analytics addresses lead to the new Calendar and Growth. While SEO and Content
are off, their daily-log reminders and "not submitted" counts stop.

**Social projects** (`/app/social`). A card per brand with its accounts, followers gained in the
period, the posts on the way and what goes out next; four numbers on top (followers now, followers
gained, posts on the way, waiting for you) and a "Waiting for you" row of posts to design or approve.
The 9 brands and their accounts became projects by the migration; the social team became their
members; the posts of the old planner were copied in (the old rows stay).

**Inside a project** (`/app/social/p/<name>`): Posts (board by stage or list, filters by pillar,
account, "waiting for me", current, older, archived), Calendar, Growth, Team work, Settings (name,
colour, about, accounts, team with part and job, pillars). The plan's Overview tab was not built as
its own tab: the project card and the Growth tab carry it.

**A post.** Title, format, the accounts it goes to, caption with a counter per network and an own
caption per account, hashtags, first comment, pillar, link; the brief (what to make, size, due
date), the creative as files or links, kept in rounds; comments that tell the people picked; the
history. Steps: Hand to designer, Design is ready, Send for approval (the sender picks the person;
whoever runs the project can approve without being asked), Approve, Ask for changes (a note is
required), Schedule, Move the time, Mark published (with the link per account), Back to draft. An
edit after approval is flagged and the approver is told. After it is live, reach, views, likes,
comments, shares, saves and clicks are typed per account and show on the card.

**Growth.** Followers typed per account for any day (reach, views, engagements, clicks if wanted).
Followers now, gained, growth in percent, against the period before; a chart by day, week or month;
account by account with the two counts used. When the starting count is older than the period the
screen says so. An account not counted for 10 days is marked.

**Team work.** Per person for the period: posts started, briefs, designs delivered, sent for
approval, reviews done, own posts approved, sent back, published, on time, time to design, time to
answer a review; what happened, step by step; CSV. Whoever runs a project sees everyone, anyone else
their own work.

**Who sees it.** By membership of a project, not by department: a designer from another department
sees the four screens once they are in a project. Team leads of the Marketing department and Super
Admins run every project.

**Metra** reads it: projects, one project, posts (with their numbers), one post, growth, the counts
of an account, team work. A network, an account, a title or a person can be named in the question.

**Faults fixed on the way.** A social member could not change a planner post they had just made. A
renamed project lost its address. Approving an edited post counted twice. Metra refused a network or
a title as the thing asked about. Small fields came out full width (Settings, filters, Growth). Card
labels were cut. Average times under six minutes read as "6 min". A post approved by its own writer
was not counted as approved. The calendar left one word of the title in a narrow day. The left menu
lit two links at once ("Social Projects" and "Growth"; the same for Projects and Projects Dashboard).

**After a second read of the code (11 Dec, after the first deploy).** A project named like another
project's id could be taken for it: whatever is reached through a post, an account, a pillar or a
count is now looked up by id only, and a Marketing lead runs the projects of their own department.
"Design is ready" could be said twice for a round and counted twice. "Last counted" was measured
against the dates on screen instead of today. Typing a count for a day that does not exist (30
February) gave a server error. Someone who only reads a project could take out a count they had
typed. A member could bring back a post past draft that whoever runs the project had archived. The
old Profiles screen took an account out together with its counts and posts; it refuses now. A lead
who sends a post to nobody and approves it was counted as having done a review. The data copy:
planner posts marked Scheduled with no day are drafts; a brand's owner who is also in the social
team runs the project (migration `20261216100000_social_copy_fixes`, rows only). 6 integration tests.

**A clean start (11 Dec, Aaqib: "delete all these things, the social media guy will add them from
his side").** The first deploy had turned every Marketing brand into a social project with its old
accounts and planner posts. That is undone: a brand is a social project only once someone starts it
in the Social workspace (`Brand.socialOn`). Migration `20261216110000_social_clean_start` takes the
copied posts, the copied team, the pillars, the counts and the old accounts of every brand nobody
started in Social out of the database; the brands themselves stay (Ads, SEO and Content rows hang on
them) and so do the old planner's own rows. A new project that takes the name of such a brand becomes
that brand's project (one brand, not two of the same name). The projects page has a heading and more
room between the numbers and the project cards.

**Next: counts fetched by Metriq itself (asked 11 Dec).** Connect a network once, and followers are
read every day instead of typed. What each network allows, checked against its own documentation on
11 Dec 2026: Facebook Pages and Instagram professional accounts work with the company's own Meta
developer app without Meta's review, for people who have a role on that app; LinkedIn pages need
LinkedIn to approve the "Community Management API" for the company's app first (a vetted product:
verified company, 500 calls a day in the first tier); Reddit and YouTube give public numbers to an
app key; X and TikTok only through paid or reviewed access, so they stay typed. Not built yet.

**Checked.** 21 unit tests (`social.test.ts`), 1 catalog test, 20 integration tests
(`social.integration.test.ts`), 1 whole-app Metra test, 9 go-live questions; three older tests
(`switches`, `companySwitches`, `departments`) follow the new switches; on screen, light and
dark, as the person who runs a project and as its designer: make a project, accounts, team, pillar,
a post through every step, the numbers of a live post, counts on two days, team work, both
calendars, list view, the menu and "Edit menu". Not tried on screen: uploading a file as the
creative (a link was used; uploads are covered by the integration tests).

**Not built** (section 5 stands): posting to the networks, reading follower counts from them, CSV
import of numbers, a client link for approval, a PDF report per project.

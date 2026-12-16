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

Bringing numbers in from a CSV export, a link for a client to approve without an account, a PDF
report per project. (Reading the networks and posting to them were on this list; they are built, see
"Part 2" at the end.)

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

**Checked.** 21 unit tests (`social.test.ts`), 1 catalog test, 20 integration tests
(`social.integration.test.ts`), 1 whole-app Metra test, 9 go-live questions; three older tests
(`switches`, `companySwitches`, `departments`) follow the new switches; on screen, light and
dark, as the person who runs a project and as its designer: make a project, accounts, team, pillar,
a post through every step, the numbers of a live post, counts on two days, team work, both
calendars, list view, the menu and "Edit menu". Not tried on screen: uploading a file as the
creative (a link was used; uploads are covered by the integration tests).

**Not built** (section 5 stands): CSV import of numbers, a client link for approval, a PDF report
per project.

## Part 2: connected accounts, numbers read by Metriq, posting from Metriq

Asked for by Aaqib on 11 and 12 Dec 2026: connect each platform so everything is fetched by itself,
see the numbers platform by platform and all together, and a full place to post and schedule from,
with every option the platforms give (kinds of post, shapes, thumbnail). Built 12 Dec 2026 on branch
`erp`. Migrations `20261217090000_social_connect_publish` and
`20261217100000_social_one_page_one_account`. Switches `social-connect` and `social-publish` (on for
everyone, both under `social-studio`). 99 Technologies' daily work does not change: nothing is
connected and nothing goes out until someone signs in to a network.

**Which networks.** What each one allows, read from its own documentation in December 2026:

| Network | Read by Metriq | Posted by Metriq | What it needs |
|---|---|---|---|
| Facebook Page | followers, each post's reach, views, reactions, comments, shares, clicks | post (words, link, pictures, one video), reel | the company's own Meta app; no review for people who have a role on the app |
| Instagram (professional account tied to a Page) | followers, reach and views of the day, each post's reach, views, likes, comments, shares, saves | picture, carousel (up to 10), reel, story | same Meta app |
| LinkedIn company page | followers, each post's impressions, reactions, comments, shares, clicks | post (words, link, pictures, one video), document | LinkedIn must approve "Community Management API" for the company's app |
| YouTube channel | subscribers, each video's views, likes, comments | video, Short, with title, privacy, tags, category, thumbnail | a Google Cloud project with YouTube Data API v3 |
| X, TikTok, Reddit, Google Business, other | typed | by hand, with a reminder at the time | paid or reviewed access only, so not connected |

Facebook stories are posted by hand (Meta gives no way in). A kind Metriq cannot post is always
"by hand", whatever was chosen before.

**Connecting** (project Settings, Accounts). "Connect" opens the network's own sign-in; back in
Metriq the accounts of the project that are plainly one of the pages the sign-in runs (same handle or
link) are tied by themselves, and a window lists the rest to tie by hand or to add as new accounts.
One page is one account in a company (the database refuses a second). An account does not change
pages without being disconnected first. Disconnecting keeps every count and post already read. The
sign-in keys are sealed in the database (the same sealing as the lead inbox), never sent to a screen
and never logged. The sign-in is tied to the browser that started it and ends after ten minutes.
Where a page is tied in a project the person cannot see, they are told "another project", not its
name. "What the server needs" (the names of the `.env` lines and the address to enter at the
network) is shown to a Super Admin of 99 Technologies only.

**Reading.** Right after connecting, then about every 6 hours (a job at minute 17 of every hour takes
the accounts that are due), and on "Read now": today's follower count, yesterday's reach and views
where the network gives them, and the posts of the last 90 days with their numbers. A post made in
Metriq is matched to the network's post by its id, else by its link however it was copied
(`youtu.be`, `/shorts/`, `/reel/` and `/p/`, with or without what a share button adds), else, for a
post made by hand with no link, by its opening words and its day when exactly one post fits; it is
counted once. A number the network does not give this time (an old post, a refused call) keeps the
number read or typed before. A sign-in the network no longer takes is marked, its maker is told once
and the screen says "Sign in again"; a missing permission for one page does not end the sign-in for
the others.

**Growth** (`/app/social/growth`, and the Growth tab of a project). Overview: followers now, gained,
growth, posts, reach, views, interactions, interaction rate, each against the period before; a chart;
network by network; the posts that did best. By network: one row per network and "All together".
Accounts: one row per account with whether it is connected, when it was read, what it gained.
Posts: post by post, sortable, with a filter by kind. Filters by network and by account; CSV of each
table (the posts CSV has every post, the screen the newest 500). "Type the counts" stays for the
accounts that are not connected. Rates divide totals; they are never averaged.

**Posting.** Each account of a post has its kind (post, reel, story, document, video, Short), who
posts it (Metriq or a person), and the options its network gives (title, link, who can see it, tags,
category, made for kids, tell subscribers, collaborators, the frame used as a reel's cover, share a reel to the feed). "How it goes out"
checks the post against each network before it is scheduled: length of the words, number of
hashtags, number, type, size, shape and length of the files; what would be refused stops the
schedule for an account Metriq posts, and is only said for one a person posts. Where the fix is
mechanical there is a button (cut to the shape, make it a JPEG). Schedule: a day and time, or "Post
now" (the server's now). A job every minute sends what is due; each account goes out on its own, and
its state shows on the post, the board and the calendar: waits, being posted, out (with its link),
not posted (in the network's words, with "Send again"). The post becomes Published when every account
is out. Accounts a person posts get "Time to post" at the time, once.

Rules of the sender, each with a test:
- An account is taken by one sender only; two rounds at once, or "Send again" pressed twice, post
  once.
- A send cut off in the middle (the server stopped) is not sent again by itself: after 45 minutes it
  says "look at the account first, it may be out".
- Once the network took the post it is never shown as failed, whatever goes wrong afterwards on
  Metriq's side. A first comment or a cover the network refuses is said on the post, which is out.
- A post changed after it was approved is held: it does not go out until the changes are approved.
  Whoever owns, approved and scheduled it is told at its time.
- A post whose time passed more than 3 hours ago and was never sent (server stopped, posting switched
  off, held too long) is not sent late: it says so and a person decides.
- A post is not changed while Metriq is in the middle of posting it: not its words, its files, its
  time or its stage, and it is not archived. It says "Metriq is posting this right now".
- When nobody knows whether the network took a post (the posting call got no answer, or the network's
  own side broke), it is not sent again by itself, and moving its time does not queue it either: a
  person looks at the account, then presses "Send again" or gives its link. A question that got no
  answer (how far a file is, a new key) posted nothing, so it is simply asked again.
- A reel Facebook has taken comes out on its own, so Metriq finishes writing it down as out whatever
  happens to the post or its project meanwhile.
- With `social-publish` off nothing is queued and nothing goes out, "Post now" included. The accounts
  a person posts still get "Time to post".

**The creative.** Files up to 25 MB in one piece and up to 250 MB in pieces (a video), in the order
they go out; alt text per picture; a cover or thumbnail, uploaded or taken from a frame of the video;
a cutting tool with the shapes each network takes (1:1, 4:5, 1.91:1, 16:9, 9:16, 2:3), which keeps the
file as it was uploaded and gives the way back; "make it a JPEG". The networks fetch a file from an
address signed for that one file for a day.

**Metra** reads the numbers by network (`social.networks`), post by post (`social.results`) and what
is connected (`social.connections`).

**After a second read of the code (two reviewers, 12 Dec).** "Send again" pressed twice posted twice.
A fault of the database right after the network took a post marked it failed, so it could be sent
again. "Post now" went out with posting switched off, and took the browser's clock. A post whose time
had passed long ago went out however late. A scheduled post edited after approval went out
unapproved. One slow upload held every company's posts (now three rounds side by side). An account
Metriq was to post, posted by a person after all, kept the post from becoming Published. Reading
again wiped numbers the network no longer gave, could not match a YouTube or Facebook link, and
counted a post twice when its two days fell in different periods. A missing permission for one page
marked the whole sign-in as ended. The same page could be tied to two accounts. Instagram's daily
reach was two days added up. Limits corrected: Instagram carousel 10 from Metriq, Facebook words
63,206, YouTube description 5,000 bytes, YouTube thumbnail 2 MB refused. On the screens: the window
did not follow a post from "waits" to "out"; messages of the screen itself came out as "Something
went wrong"; a cut was offered for a video; "Done" dropped alt text not saved yet; typing counts
missed the accounts a filter hid; another post or project opened with the last one's filters.

**After a third read of the code (12 Dec).** With posting from Metriq switched off, nobody was told
"Time to post" for the accounts they post by hand. "The post may be out" was said after calls that
cannot have posted anything (a question about a file, a new key), and such a post was then never tried
again. A file could be swapped, cut or taken away, and a post taken back to draft, moved or archived,
while Metriq was half way through posting it. A post that failed with "may be out" was queued again by
moving its time. A post that still waited for its day could take the numbers of a network post with
the same opening words, and a post found by its words could take the one another post named by its
link. A video put on a Facebook Page before Facebook had made its post was never matched to it. A
percentage that went down came out of the CSV as text. A post asked for by a person and then left had
no 3 hour limit. A fault on Metriq's own side while reading showed the server's own words on the
screen. A cover could be replaced by a file that is not a picture. On the screen: an answer asked for
before a save and arriving after it showed the old words; the post window asked the server every 5
seconds for as long as it stayed open on a post that could not go out.

**Checked.** 37 unit tests (`socialNet.test.ts`: the rules of each network, the size of a picture
from its bytes, the signed address, the state of a sign-in, the address of a post, the CSV, and what
Metriq says to LinkedIn and YouTube, answered by a pretend network; the YouTube upload goes through a
real local server that counts the bytes). 30 integration tests (`socialConnect.integration.test.ts`:
the whole way against a pretend Meta, from the sign-in to a post that is out, the failures, the
switches). The whole test run on the final code (12 Dec): 432 of 432 unit tests, 827 of 829
integration tests. The two that fail do so without this work too: `projects` "deadline watcher"
(the local database is set to Los Angeles time and that code compares a time in the database's
zone; it passes on a database in UTC) and `companySettings` "extra powers" (it finds a holiday row
another test file left behind). **Not tried:** a real network. No developer app exists yet, so the first real sign-in,
read and post are the first time Metriq talks to Meta, LinkedIn and YouTube; LinkedIn and YouTube
were only tried against pretend answers written from their documentation.

### The keys of a network, entered in Metriq (12 Dec)

Asked for after part 2 went live: the social team should set a network up by itself, from the
dashboard, without anyone opening the server.

Each network signs people in only through a developer app made at that network: an id and a secret.
They used to sit in the server's `.env` alone. Now whoever runs a social project enters them in the
project's Settings, Accounts: every network Metriq signs in to is listed there ("Networks Metriq
signs in to") with "Set up" when its keys are missing, and an account of such a network has the same
button on its own line. The window gives the steps at the network, the address to paste there with
a Copy button, the permissions Metriq asks for, and the two fields under the names the network uses
(App ID and App secret, Client ID and Primary Client Secret, Client ID and Client secret). For Meta
there is a third, optional field: the Configuration ID of "Facebook Login for Business". An app of
type Business signs in with a configuration, which holds the permissions, and not with a list of
them; with the id filled in Metriq sends `config_id`, without it the list (`scope`) as before.

Rules:

- The keys are the company's: entered once, they serve every social project of that company, and
  each company brings its own app (table `SocialNetApp`, one row per company and network, behind
  the company wall). A company with no keys of its own uses the server's `.env` keys, if there are
  any, exactly as before.
- The secret is sealed like the sign-in keys (`encryptSecret`), is opened only to talk to the
  network, and never comes back out: not to a screen, a log, the activity log or Metra. The id is
  shown (it is in every sign-in address anyway), with who entered it.
- What does not look like the id of that network is refused with words that say what it looks like
  (a Meta App ID is a number, a Google Client ID ends with `.apps.googleusercontent.com`), so a
  secret pasted into the id field is caught.
- Meta is asked whether it knows the pair before it is kept (it gives an app its own key only for
  the right id and secret). "No" keeps nothing and says what Meta said. No answer at all is not a
  refusal: the keys are kept, and the window does not say Meta knows them. LinkedIn and Google have
  no such question; there the first sign-in tells.
- Who: whoever runs a project (not a member who only works in it, not an archived project).
  Keys in place are changed or taken out by whoever entered them and by the people who run every
  project (Marketing leads, Super Admins).
- A sign-in belongs to the app it was made with: with another app it cannot be renewed. So while a
  company has sign-ins for a network, its app id is not swapped for another one and its keys are
  not taken out (unless the server's keys are the same app); the sign-ins are taken out first. The
  secret of the same app can be changed at any time.
- A fresh key for a sign-in (YouTube every hour, LinkedIn when it runs out) is asked for with the
  company's keys; if they are gone, the account says the network is not set up any more.
- Under the switch `social-connect`: off, nobody enters keys.

Found by a second read of the code and fixed before it went out:

- A wrong secret saved for LinkedIn or YouTube (nothing checks it there) made the next renewal fail,
  and that failure was taken for the person's sign-in having ended: every sign-in of the company
  was marked "connect again" and its maker told. Now a renewal refused because of the app's keys
  (`invalid_client`) says "the app keys are wrong, enter them again" and leaves the sign-ins alone:
  with the right secret they work again by themselves.
- A company with no keys of its own could enter the server's app id with any secret, which put an
  unchecked secret in the way of the one that works. The app the server signs in with already is
  not entered a second time.
- "Take the sign-ins out first" was said also to someone who cannot see or take out a colleague's
  sign-in. The words now say whose they are and that a Marketing lead takes those out.
- Meta answering "too many calls for now" was taken for Meta refusing the keys. It is no answer:
  the keys are kept, unchecked.
- Keys were taken out from an archived project (entering them there was already refused).
- The sealed secret, and the sealed sign-in keys, were written into the company's data export
  (sealed, but they have no place there). They are left out like passwords.
- The window said "Checking…" for networks nothing is checked at, and that nobody could connect
  after taking the keys out when the server has keys of its own.

Checked: 38 unit tests in `socialNet.test.ts` (1 new, 2 widened), 34 integration tests in
`socialConnect.integration.test.ts` (4 new), the whole test run, and the window on screen against
the local copy (set up, refused id, saved, changed, taken out; the secret is in no answer of the
server). Not tried against a real network.

Migration `20261218090000_social_net_app` (one new, empty table and its company wall; no row
changed). Server: `lib/social/apps.ts`, the three networks take the keys they are given
(`NetApp`), `PUT` and `DELETE /api/social/projects/:slug/connect/:network/app`. Metra says "not set
up yet" and where it is set up; it never reads the keys.

### Setting the networks up (once per company)

The address each network sends people back to is `<APP_URL>/api/social/connect/<network>/callback`
with `meta`, `linkedin` or `youtube` (for live: `https://metriqofficial.com/api/social/connect/meta/callback`).
The setup window in Metriq shows it. The keys are entered in Metriq (above). The server's `.env`
still takes them for every company at once (names only here; the values never leave that file), and
then the server is restarted. A network with no keys in either place shows "not set up yet" and
stays typed.

**Meta (Facebook and Instagram).** At developers.facebook.com make an app of type Business. Add the
products "Facebook Login for Business" and "Instagram". In Facebook Login settings enter the
callback address under "Valid OAuth Redirect URIs". Under App roles add each person who will sign in
(they accept the invitation in their own Facebook). While the app is not reviewed by Meta, only
people with a role on it can sign in, which is enough for the company's own pages. The Instagram
account has to be a professional account tied to a Facebook Page. Permissions Metriq asks for:
`pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement`,
`pages_read_user_content`, `read_insights`, `instagram_basic`, `instagram_content_publish`,
`instagram_manage_comments`, `instagram_manage_insights`, `business_management`. `.env`:
`META_APP_ID`, `META_APP_SECRET` (`META_LOGIN_CONFIG_ID` for the configuration of "Facebook Login for
Business"; `META_GRAPH_VERSION` only to pin another version). With "Facebook Login for Business" the
permissions are picked in a configuration ("User access token"), and its Configuration ID goes in
with the keys.
Meta fetches pictures and videos from `https://metriqofficial.com/api/social/media/...`: Cloudflare
must let that path through without a bot challenge, or Instagram posts fail with "the media could
not be fetched".

**LinkedIn.** At linkedin.com/developers make an app tied to the company page and have a page admin
verify it. Ask for the product "Community Management API" (LinkedIn reviews it; days to weeks). In
Auth enter the callback address. Scopes: `r_organization_social`, `w_organization_social`,
`rw_organization_admin`. `.env`: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`
(`LINKEDIN_API_VERSION` only to pin another version). The person who signs in has to be an admin of
the page.

**YouTube.** At console.cloud.google.com make a project, switch on "YouTube Data API v3", set up the
OAuth consent screen (External, and published, or the sign-in ends after 7 days), and make an OAuth
client of type "Web application" with the callback address under "Authorized redirect URIs". Scopes:
`youtube.upload`, `youtube.readonly`. `.env`: `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`. Until
Google has audited the project, videos uploaded through it are locked as private by YouTube; the
audit is asked for from the same console. A custom thumbnail needs a verified channel. Google's
daily quota for the project limits how many videos can go up in a day.

## Part 3: the whole workspace in one menu (16 Dec 2026)

Asked for on 16 Dec: everything a tool like Mixpost has, managed from Metriq, under a menu group
called "Social Media Management". Mixpost itself could not be opened from this PC (it sits behind a
sign-in), so this was built from the screenshot of its dashboard and its public documentation.
Migration `20261222090000_social_suite` (new tables `SocialPostTime`, `SocialCommentFile`,
`SocialMedia`, `SocialTemplate`, `SocialSlot`, `SocialSnippet`, `SocialNetComment`, each with its
company wall; new columns that may be empty; no row changed). Everything hangs on the switch
`social-studio`, as before.

**The menu.** The group is called "Social Media Management" and holds: Dashboard, Social Projects,
Engagement, Posts, Social Calendar, Media Library, Templates, Social Accounts, Posting Schedule,
Webhooks, Team Work. Every screen has a project picker (the choice is kept in the address as
`?project=` and remembered in the browser, so the next screen opens on the same project) and, where
it makes sense, "Create post". A department menu made in the Studio before
these screens existed gets them added once; from the moment a lead keeps one of them, the menu is
as the lead made it.

**Dashboard** (`/app/social/growth`, was "Growth"). A row of the accounts to look at one alone, then
"Summary": Total followers, Follower growth, Posts published, Top account, Needs attention (accounts
not counted in the period), then reach, views, interactions and engagement rate, and the chart
"Combined audience" (the followers of every account together, walked back from today's count by what
each day or week gained).

**Posts** (`/app/social/posts`). Every post in one list with tabs All, Drafts, Needs approval,
Approved, Scheduled, Published, Failed and Trash, a search, tick boxes with "Move to the trash" and
"Bring back" for everything ticked that is on screen, and Duplicate.

**Engagement** (`/app/social/engagement`). What people wrote under the posts of connected Facebook
Pages and Instagram accounts in the last 30 days, in one inbox: Open, Done, All, by account, with a
search. "Answer" posts the answer on the network as the account; "Mark done" clears it; "Mark all
done" (on the Open list, not on a search) asks first. Comments are read every hour by a job of
their own (the numbers of an account are read every 6 hours), and on "Read now", which reads four
accounts at a time for up to 40 seconds and leaves the rest to the hourly job. The same answer
pressed twice within two minutes goes to the network once. An answer sent with "leave it open"
stays open when the account is read again. A file uploaded for a comment that was never sent is
cleared after a day. The networks do not let Metriq read the comments of LinkedIn and YouTube this
way yet; the screen says so.

**Media Library** (`/app/social/media`). The pictures, videos and documents a project uses again:
upload or drop (25 MB a file), look at them in the viewer, download, rename, take out. "Stock
photos" searches Pexels and keeps the picked ones in the library with the photographer's name; it
needs `PEXELS_API_KEY` in the server's `.env` and says "not set up" without it. In a post, "Library"
adds library files to the creative, and a creative file can be kept in the library.

**Templates** (`/app/social/templates`). Templates (a whole post to start from: words, hashtags,
first comment, link, files; "Use this template" opens a new draft, "Save as template" is on every
post), hashtag groups (a set of hashtags under a name, put into a post with one press) and variables
(a text under a name; `{{name}}` in a caption or first comment goes out as the text). A variable
that is changed, renamed, made or removed changes what approved posts would say, so every approved
or scheduled post that uses it is marked "changed after approval", its approver is told, and it is
not sent until it is approved again; the screen says how many posts that is.

**Social Accounts** (`/app/social/accounts`). The accounts of the picked project and which of them
are connected, with the same connect and disconnect as in the project's settings.

**Posting Schedule** (`/app/social/schedule`). The times of each weekday on which posts go out, on
the company's clock, set by whoever runs the project; and the queue of the next two weeks. "Add to
queue" on an approved post puts it on the next free time; the Schedule step of a post offers it too.
Two people adding to the queue at the same moment get different times (one at a time per project).
A posting time is taken by a scheduled post only; a post given the same minute by hand shows on a
line of its own beside it.

**Webhooks** (`/app/social/webhooks`). For whoever runs the project: up to 10 addresses of other
systems that are told when a post is made, sent for approval, approved, sent back, scheduled, out on
an account, out everywhere, failed or archived, and when an account is connected or disconnected.
Each message is signed (`X-Metriq-Signature: sha256=` HMAC of the body with the webhook's secret,
shown once), waits 8 seconds, is tried twice more, and is kept in a log with "Send again"; a webhook
that fails 20 times in a row is switched off.

**In a post.** Comments take files: the paperclip, a pasted screenshot or a dropped file, shown as
pictures and videos that open in the viewer, with Download; a comment can point at one file of the
creative ("About <file>"). The creative shows pictures and videos where they are, with Download.
Under the caption: Emoji, Variables, Hashtag groups. Time tracking as on a task (original estimate,
time spent, time remaining, work log). On a post anyone who works in the project sets the
estimate; on a task only whoever may edit the task does (its maker, its assignees, a project admin),
while every member logs time and says what is left.

**Tasks from posts.** A post handed to a designer, sent for approval or sent back for changes is in
that person's My Tasks ("Design: …", "Approve: …", "Make the changes: …") and in the task cards of
the dashboard, and leaves them when the post moves on. It opens the post. A post sent "to whoever
runs the project" is a task of the project's managers; a Marketing lead or a Super Admin who is not
one of them gets it only when the project has no manager (or when named as the approver).

**Metra** reads the new parts: `social.engagement`, `social.media`, `social.templates`,
`social.schedule`; `social.post` also names the files on its comments and the time logged. Webhooks
are settings with a secret and are not read.

**Known limits.** The Department Studio rule for the menu: a lead who takes all seven new screens
off a made menu gets them back (the menu cannot tell "never had them" from "took them all off");
keeping one of them keeps the menu as made. The Webhooks item shows to every member and the page
says it is for whoever runs the project. Facebook comments are asked newest first, 100 a post,
without paging. The person-by-person limits (30 stock searches a minute, one answer at a time) are
kept in the server's memory, which is right for the one process Metriq runs as.

**Not built**: GIF search, an AI writing assistant, comments of networks other than Facebook and
Instagram, likes on comments from Metriq, a different set of pictures per account (the words can
already differ per account).

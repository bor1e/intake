# Intake

**Organise the GitHub issues of the Siddur apps (web, core, iOS, Android): decide if, when and how on one page, and hand the decisions to the coding agent.**

![The German intake page: a request with a before/after picture and two options](docs/preview.png)

```text
 COLLECT             REFINE                  DECIDE                 IMPLEMENT
 chat, TestFlight,   agent adds options,     you click Now, Next,   agent gets a brief
 issues, PRs     ──▶ a recommendation    ──▶ Later, Reject or   ──▶ and builds what you
 (agent)             and a picture, and      Refine                 decided
                     looks for the rule
                     behind the requests
                         ▲                      │
                         └────── Refine ────────┘
```

It is made to be used with an AI agent. The agent reads the sources, writes the options and draws the pictures. Intake gives that work a fixed structure: one GitHub issue per request, one offline HTML page, no server, no dependencies.

## Start

Requires Node.js 20 or newer and the [GitHub CLI](https://cli.github.com), logged in and recent enough for `gh issue create --attach`. Pictures also need `rsvg-convert` (macOS: `brew install librsvg`). In the core repository, create `docs/intake/intake.json`:

```json
{
  "project": "Siddur",
  "repo": "owner/siddur-core",
  "repos": {
    "web": "owner/siddur-web",
    "core": "owner/siddur-core",
    "ios": "owner/siddur-ios",
    "android": "owner/siddur-android"
  }
}
```

`repo` holds the issues for all platforms, so one request is one issue even if it affects several apps. Keep it private if reporters or screenshots appear in it. List only the platforms that exist. Add `docs/intake/intake.html` and `docs/intake/svg/` to `.gitignore`: the pictures are uploaded to the issues, and the folder is only the local source for the page.

Then link [`skills/intake/`](skills/intake/SKILL.md) from a clone into the skill folder of **every** agent you use, for example `ln -s "$PWD/skills/intake" ~/.claude/skills/intake`, so that all of them follow the same version. Say:

> Here is new feedback: … Add it to the intake and show me what is undecided.

Decide on the page, click **Entscheidungen kopieren**, and paste the result into the chat.

## What an issue looks like

| Intake | GitHub |
|---|---|
| Status | Label `intake:look`, `intake:discuss`, `intake:now`, `intake:next`, `intake:later`, `intake:testable`; none means undecided. `intake:urgent` marks the fast lane |
| Done, rejected | Closed as completed, closed as not planned |
| Type and platforms | Labels `bug`, `enhancement`, `text`, `rule`, and `web`, `core`, `ios`, `android` |
| Question, options, choice, note, result | One `intake` block at the end of the issue text. Question, options, recommendation and choice stand above it as normal text, too |
| Roadmap | A line `Roadmap: v2` in the issue text |
| What a request takes away | A line `Entfällt: …` in the issue text |
| Taken by an agent | A comment **Übernommen: <name>**, as long as the agent works on it |
| Blocked | `blocked` in the block: what it waits for, and since when. The lines `Entschieden: …` and `Angefangen: …` in the text keep the earlier decision and the branch |
| Picture | Uploaded as PNG: before and proposal in the text, after the fix in a comment. The SVG stays in `docs/intake/svg/` on your computer, for the page. A picture that a pull request or the issue holds already is used instead of a new one. Animated pictures are refused, because a PNG shows only one moment, often an empty one: the agent makes a row of still ones |
| Other screenshots, pictures of a report | Uploaded as a comment, and shown on the page below the main picture. `build` names those that are still only on your computer |
| History | One comment per decision |

Issues that somebody opens directly on GitHub appear as undecided, and comments by people appear on the page and in the brief. Missing labels are created on the first write. If an issue cannot be read, `build` prints a `CHECK` line, shows its plain text and leaves it alone.

## Commands

The agent runs these for you. The folder is optional and defaults to `docs/intake`.

| Command | What it does |
|---|---|
| `npx github:bor1e/intake add <requests.json\|-> [dir]` | Create one issue per request, complete with options and picture; skip known sources, refuse requests nobody compared with the existing issues, open and closed, and requests that do not say how the fix will be checked |
| `npx github:bor1e/intake update <changes.json\|-> [dir]` | Refine issues, or hand in a fix that is on the main branch; refuse it without a proof |
| `npx github:bor1e/intake build [dir]` | Load the issues and write `intake.html` |
| `npx github:bor1e/intake apply <decisions.txt\|-> [dir]` | Write your decisions to the issues and print the brief |
| `npx github:bor1e/intake publish [dir]` | Make testable what was released, build, then upload the page to your private online copy |
| `npx github:bor1e/intake apply online [dir]` | Apply the decisions you made on the online copy, then publish again |
| `npx github:bor1e/intake take <number> <name> [dir]` | Take a request before starting on it, so that no other agent does; `--release` instead of a name gives it back |
| `npx github:bor1e/intake check [dir]` | For a release: walk through the running apps in simulator and emulator, and note on GitHub which commit passed; refuse while something built is not handed in |
| `npx github:bor1e/intake inbox [dir]` | Print new reports from the feedback chat and save their pictures |
| `npx github:bor1e/intake brief [dir]` | Print what to refine and what to implement now |

These commands run the latest `main`. To stay on one version, name its tag: `npx github:bor1e/intake#v3.5.0 build`. `v1.0.0` is the last version that keeps the requests in `intake.json`.

To see the example: download this repository and open `example/intake.html` in the browser.

## One status, nine values

```text
new ──▶ now | next | later | rejected        your decision
new ──▶ look ──▶ new, with screenshots      compare 2–3 built versions first
new ──▶ discuss ──▶ any of these             ask others first, in public
now ──▶ testable ──▶ done                    built, proven and released, then accepted by you
          └──▶ now, with a note              not good yet
```

The status answers "if" and "when" together, so there is no separate priority or horizon. "How" is the chosen option plus your note. A request meant for a certain version, say v2, is `later` and carries the line `Roadmap: v2`, which the page shows and finds. One that takes something away from people who use it today carries `Entfällt: …`, shown in red next to its number.

The first three tabs of the page need you: **Offen**, **Blockiert** and **Zu testen**. Their numbers go down as you decide. **Geplant** shows in five groups who works on what, what is built but not proven yet, what waits for a release, what is free and what comes next.

Every request takes this way, an urgent one too: nothing is built without an issue. If you say in the chat that something should be done now, that is your decision, and the agent starts at once.

You can also decide in the report itself: if you write "closer look" there, the agent builds versions to compare; if you write "v2" or "roadmap", it puts the request on the roadmap under **Später**. It tells you what it set. The same words from somebody else decide nothing; the agent only tells you about them.

## Several agents, and questions during the work

An agent takes a request before it starts, and the page shows its name under **In Bearbeitung**. If two try at the same moment, the first one gets it. Nothing is given back automatically: if a request looks forgotten, you decide who continues.

If an agent cannot go on, it saves its work, asks one question and takes something else. The request moves to **Blockiert**, with **Frage an dich** or **Wartet auf: …** for another person or another request. The red number counts the questions for you. You answer with the usual buttons: **Jetzt** means go on, and every decision ends the block. What you decided before stays in the text as `Entschieden: …`.

`build` also reports requests that a merged pull request or a commit on the main branch names (`Refs …`), but nobody handed in, also while an agent still has them. Once every platform has the change, they stand under **Gebaut, Prüfung fehlt** instead of **In Bearbeitung** or **Jetzt**.

What only a person can check, for example on a real phone or on a Friday afternoon, stands in the request as `Von Hand: …` before you decide, or comes to you as a question.

GitHub has no real lock. Two agents within the same second can, in rare cases, both believe that they were first; they look again before they push.

## Fast lane for urgent requests

Click **Eilig** on a request, alone or together with **Jetzt**, or tell the agent that it is urgent. Only you set this mark. If somebody else sets the label on GitHub, `build` prints a `CHECK` line and nothing else happens.

- **Eilig** alone: the agent prepares the fix at once on a draft pull request, with tests and a screenshot. Nothing is merged. The request stays on top under **Offen** with the prepared fix, and you decide: **Jetzt** brings it to the users, **Überarbeiten** sends it back, **Ablehnen** drops it.
- **Eilig** and **Jetzt**: decided; the agent does it before everything else.

Urgent requests stand first on the page and in the brief. The mark goes when the request is done, declined or put off.

## Reports from the feedback chat

Users of the apps report through a chat on the lobby, where an AI thanks them and asks only if something is unclear, two questions at most. Buttons mark a report as bug, request or urgent, and for you also as v2, roadmap or closer look. Your own marks count like the click on the page; the login shows that it was you. Marks by others are only wishes. `intake inbox` prints the reports that no issue holds yet, with the pictures. The agent analyses each one like any other source: duplicates, code, options, picture. The issue names the report as `lobby:<id>`, in its source or text, and `intake publish` then shows its status to the person who reported it. To drop a report without an issue, add `lobby:<id>` to `known` in `intake.json`. It uses the project named as `online`.

## When somebody comments later

A comment that is newer than your last decision brings the request back under **Offen**, marked **Neuer Kommentar**, also if it is planned, closed or rejected. Your decision stands until you decide again; any new decision clears the mark. If the comment needs no action, click **Gelesen** below it: the mark goes, the status stays, and nothing is posted. If the comment arrives after the page was built, `apply` skips the decision instead of hiding the comment. Requests in public discussion stay under **In Diskussion**. A red number on that tab, and in the title of the browser tab, counts those with comments you have not read yet; opening the request marks them as read on that device.

Once you have decided, `apply` lists the people who are waiting for an answer. The agent writes each of them one reply under your name, with an @mention: warm, calm and positive, with a small joke where it fits. If you answer on GitHub yourself, no second reply is written, and your own comments never count as new. In a public discussion, `apply` thanks and mentions everybody who took part.

Comments and reviews on pull requests in any of the `repos` are shown the same way, marked `(PR siddur-ios#17)`, if the pull request names the request (`Refs owner/repo#7`) or the request names the pull request. For an open pull request that belongs to no request, `build` prints a `CHECK` line until you answer there. If somebody has solved a request in a pull request before you decided, the agent names it in the request, and after **Jetzt** it continues that one instead of building the same again. Issues in the app repositories are not read, so keep one issue per topic.

## A closer look before deciding

Some questions cannot be decided from a drawing. **Genauer ansehen** asks the agent to build two or three versions, each on its own branch, and to take a screenshot of each in the real app. The screenshots go into the issue as one comment and appear side by side on the page, one per option. You choose one and click **Jetzt**; only that version is finished, for all platforms.

Today's state can be one of the versions. You can ask for another round at any time before you test, also for a request that is planned or being built; your earlier choice is then open again. Write into the note what to keep, for example "keep version 2, and one with smaller type": the old version then stands next to the new one. The page shows the latest round, the issue keeps the screenshots of all rounds.

The branches are only for comparing. When you decide, `apply` prints a `CLEAN UP` line, and the agent deletes all but the chosen one, and that one after it is merged.

## Asking others in public

The code and the issues stay private. **Zur Diskussion** opens a single question in a separate public repository that holds only issues and no code. Name it in `intake.json`:

```json
"discuss": "owner/siddur-feedback"
```

The agent writes a new text for it, without names, quotes, screenshots of users or private links, and shows it to you before it publishes. Anyone with a GitHub account can comment there. The comments appear on your page, marked `(öffentlich)`, and you still decide. Your decision is then posted there without your note, and the public issue closes when the request is done or rejected.

A GitHub project can be public as well and show these public issues as a board. Items from private repositories stay hidden from others.

## Deciding on the phone

`intake.html` is a file on your computer. `intake publish` uploads the same page to Firestore, and a small login page loads it from there, so you can decide on any device. Decisions and notes are saved as you go; `intake apply online` fetches them, without copying and pasting. Name the Firebase project in `intake.json`:

```json
"online": "my-firebase-project"
```

The page holds private requests. The project has to provide the login page, and Firestore rules that let only its owner read `projects/siddur/intake_page` and `projects/siddur/intake_drafts`. Uploading uses your `gcloud` login. The page may have 7 MB compressed; if it grows beyond that, `publish` names the largest pictures. A decision made there is only noted (**vorgemerkt**) until `apply online` writes it to GitHub.

## Checking a fix

The check is agreed on before the work. Every request ends with an **Abnahme**: the device, the steps and a result that can be measured. You approve it together with **Jetzt**, and afterwards the agent can add to it, but not weaken it.

```text
 AGREE                BUILD               PROVE                  RELEASE              ACCEPT
 Abnahme: device, ──▶ test fails     ──▶ Abnahme repeated   ──▶ GitHub confirms  ──▶ you follow the steps,
 steps, expected      first, then         in the running app,    that the version     then click Passt
 (you, with Jetzt)    the fix             on every platform      contains the fix     or Nachbessern
```

`intake update` refuses a fix whose `result` lacks one of these: steps you can tap through (**So testest du**), what failed before and on which version (**Vorher**), for every platform the commit and the device on which it works now (**Geht**), and what the agent chose without asking you (**Selbst entschieden**, or `nichts`), so that you see it before you click **Passt**. If the layout or prayer text changed, a fresh agent looks at it as well; if a calendar rule changed, that agent searches for a day on which the app is wrong. The commit has to be on the main branch already. A proven fix that is in no release yet stays under **Geplant**, marked **Gebaut, wartet auf Release**. After a release `intake publish` makes it `testable` by itself, 30 minutes later, when the build can be installed, and only if that version contains the commit; GitHub answers that, not the agent. Under **Zu testen** every request shows this version right below its title (**Testen in**), so you can compare it with the one on your device.

Before a release somebody walks through the whole app. Name a script for each app in `intake.json`, seen from its folder:

```json
"check": { "ios": "../../../siddur-ios/scripts/walk.sh", "android": "../../../siddur-android/scripts/walk.sh" }
```

`intake check` runs them on this computer, once for each release: open the app, walk through it, save a picture of every step. It refuses while something built is not handed in, because that would be in the release, too. It remembers in `checked.json` what passed; keep this file out of Git. CI stays cheap that way: it builds and runs the unit tests, without simulators for the walk.

It notes it on GitHub, too, as the status `intake check` of that commit. A release workflow can wait for this note, so that no version goes out without a walk:

```sh
gh api "repos/$GITHUB_REPOSITORY/commits/$commit/status" --jq '.statuses[] | select(.context == "intake check") | .state'   # success
```

The workflow needs `statuses: read` for that.

The page shows the result under **Zu testen**, together with a picture of the fixed app (`svg/7-post.svg`, always from a real screenshot). You click **Passt** or **Nachbessern**. Nachbessern removes the old result, so the next attempt has to be checked again.

Pull requests say `Refs #7`, not `Closes #7`: the issue closes when you click **Passt**. If a merge closes one anyway, it stays under **Zu testen** and `build` reports it.

## General rules, not only single fixes

After each batch the agent compares the last 10 requests with the whole feature set. If two or more have the same cause, or you say "from now on, always …", it proposes the rule behind them as an item of type `rule`. You decide on it like on any request. An accepted rule becomes a scenario `FS-00.x` that applies everywhere, and later requests of that kind no longer need a decision.

## Left out on purpose

Intake replaces a much larger hub. These parts were hardly used, or something else already does the job:

| Left out | Instead |
|---|---|
| Votes, roles, helper view | One person decides |
| Priority and horizon | `now`, `next`, `later`, one mark for urgent requests, and a line for the version |
| Event log per item | The comments of the issue |
| Sign-off per platform | **Nachbessern** with a note that names the platform |
| Other products, languages and ID schemes | One product, a German page |
| Importers for each service | The agent reads the source; `add` takes any JSON |
| Script that renders pictures | The agent draws the SVG |

If several people outside Git have to agree on a spec, use [Clarifier](https://github.com/bor1e/clarifier).

## Moving from intake.json

Earlier versions kept the requests in `intake.json`. Commit that file, then replace it with the settings above. Create the open requests with `add`, set their decisions with `apply`, and their results with `update`. Put the `testflight:` sources of the closed ones into a list `"known": ["testflight:…"]` in the settings, so they are not imported again.

## License

[MIT](LICENSE)

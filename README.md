# Intake

**Collect requests for the Siddur apps (web, core, iOS, Android), decide if, when and how on one page, and hand the decisions to the coding agent.**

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

It is made to be used with an AI agent. The agent reads the sources, writes the options and draws the pictures. Intake gives that work a fixed structure: one JSON file, one offline HTML page, no server, no dependencies.

## Start

Requires Node.js 20 or newer. In the core repository, create `docs/intake/intake.json`:

```json
{
  "project": "Siddur",
  "repos": {
    "web": "owner/siddur-web",
    "core": "owner/siddur-core",
    "ios": "owner/siddur-ios",
    "android": "owner/siddur-android"
  },
  "items": []
}
```

List only the platforms that exist. Add `docs/intake/intake.html` to `.gitignore`.

Then copy [`skills/intake/`](skills/intake/SKILL.md) to `~/.claude/skills/` (or your agent's skill folder) and say:

> Here is new feedback: … Add it to the intake and show me what is undecided.

Decide on the page, click **Entscheidungen kopieren**, and paste the result into the chat.

## Commands

The agent runs these for you. The folder is optional and defaults to `docs/intake`.

| Command | What it does |
|---|---|
| `npx github:bor1e/intake add <requests.json\|-> [dir]` | Append requests, assign IDs, skip known sources |
| `npx github:bor1e/intake build [dir]` | Check the data and write `intake.html` |
| `npx github:bor1e/intake apply <decisions.txt\|-> [dir]` | Write your decisions back and print the brief |
| `npx github:bor1e/intake brief [dir]` | Print what to refine and what to implement now |

To see the example: download this repository and open `example/intake.html` in the browser.

## One status, seven values

```text
new ──▶ now | next | later | rejected        your decision
now ──▶ testable ──▶ done                    built and checked, then accepted by you
          └──▶ now, with a note              not good yet
```

The status answers "if" and "when" together, so there is no separate priority, horizon or roadmap field. "How" is the chosen option plus your note.

## Checking a fix

A request cannot become `testable` without a `result`: what changed, where to try it, 1–3 things to check, and which tests ran. The page shows it under **Zu testen**, together with a picture of the fixed app (`svg/HUB-07-post.svg`, always from a real screenshot). You click **Passt** or **Nachbessern**. Nachbessern removes the old result, so the next attempt has to be checked again.

A bug or text error needs its scenario from the feature set (`"spec": "FS-02.1"`) before it can be `testable` or `done`. The brief says so when it is missing.

## General rules, not only single fixes

After each batch the agent compares the last 10 requests with the whole feature set. If two or more have the same cause, it proposes the rule behind them as an item of type `rule`. You decide on it like on any request. An accepted rule becomes a scenario `FS-00.x` that applies everywhere, and later requests of that kind no longer need a decision.

## Left out on purpose

Intake replaces a much larger hub. These parts were hardly used, or something else already does the job:

| Left out | Instead |
|---|---|
| Votes, roles, helper view | One person decides |
| Priority, horizon and roadmap | `now`, `next`, `later` |
| Event log per item | `git log -p docs/intake/intake.json` |
| Sign-off per platform | **Nachbessern** with a note that names the platform |
| Other products, languages and ID schemes | One product, a German page, `HUB-` IDs |
| Importers for each service | The agent reads the source; `add` takes any JSON |
| Script that renders pictures | The agent draws the SVG |

If several people outside Git have to agree on a spec, use [Clarifier](https://github.com/bor1e/clarifier).

## License

[MIT](LICENSE)

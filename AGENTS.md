# Agent Instructions

Intake organises the GitHub issues of our app projects, today Siddur and Chitas: one page of decisions, and an implementation brief from them. It serves these projects and is not a general product: add nothing that neither of them needs. The project-specific part stands in the `docs/intake/intake.json` of each project. To use it, follow [skills/intake/SKILL.md](skills/intake/SKILL.md).

## Working on this repository

- `intake.mjs` is the whole CLI, `template.html` the whole page, `example/` the demo data (saved issues) with its built page. Test with `node --test`; the tests use `test/fake-gh.txt` and must never reach GitHub. After changing the template or the demo data, run `node intake.mjs build example`.
- `validate()` in `intake.mjs` defines the data format. There is no second schema to keep in sync.
- Before adding anything, stop at the first line that is true:
  1. It is not needed yet: leave it out.
  2. The agent can do it by following `SKILL.md`: write a sentence there.
  3. Node or the browser already does it: use that.
  4. Otherwise write the least code that works.
- Raise the version in `package.json` with every change to `intake.mjs`, `template.html` or `skills/`: major if existing data or commands stop working, minor for a feature, patch for a fix. A push to `main` runs the tests and tags that version.
- No dependencies. No new status or field unless an existing one goes. The user agreed to one exception, `blocked`, on 27 December 2026.
- Never cut input validation, escaping, or the check for stale decisions.
- This repository is public. Example data is invented; never copy real requests into it.

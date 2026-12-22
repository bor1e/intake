# Agent Instructions

Intake turns requests from any source into one page of decisions, and the decisions into an implementation brief. To use it for a project, follow [skills/intake/SKILL.md](skills/intake/SKILL.md).

## Working on this repository

- `intake.mjs` is the whole CLI, `template.html` the whole page, `example/` the demo data. Test with `node --test`.
- `validate()` in `intake.mjs` defines the data format. There is no second schema to keep in sync.
- Before adding anything, stop at the first line that is true:
  1. It is not needed yet: leave it out.
  2. The agent can do it by following `SKILL.md`: write a sentence there.
  3. Node or the browser already does it: use that.
  4. Otherwise write the least code that works.
- No dependencies. No new status or field unless an existing one goes.
- Never cut input validation, escaping, or the check for stale decisions.
- This repository is public. Example data is invented; never copy real requests into it.

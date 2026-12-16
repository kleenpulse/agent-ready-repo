# agent-ready-repo

Find out what your repository teaches coding agents, and fix it at the source.

## Install

```bash
npx skills add kleenpulse/agent-ready-repo
```

Works with Claude Code, Codex, Cursor, Copilot, and anything else that reads `SKILL.md`. The audit script runs on [Bun](https://bun.sh).

## Why this one

When an agent repeats a mistake, the usual answer is another line in `AGENTS.md`. But agents copy what they find, and the bad example is still there. This skill finds the example, removes it, and puts the lesson where it can't be ignored: in the API, the types, a lint rule or CI.

It also measures before it judges. A raw count of suppressions goes up in any growing repo. The script compares the rate per 1,000 files then and now, so you see what is really spreading.

## What it does

- Measures with a read-only script:
  - suppressions and their growth, the rules silenced most, and violations hidden in baseline files, then and now
  - fixes that came soon after a change to the same file, and whether an agent signed the commit they followed
  - written rules the code already breaks: the code each rule names, counted when the rule was written and now
  - which gates CI really runs, which check scripts it never runs, and what is switched off in config
  - stale paths, scripts and `@imports` in agent instructions, and when each file loads
- Traces recurring mistakes to the file the agent read. `--trace <file>` reads Claude Code's session logs on your machine and lists what each session opened before it edited that file. It prints paths and search patterns, never the conversation
- Tries to run your project cold, the way a new agent would, and reports where it gets stuck
- Picks at most two places that deserve property tests or a formal model
- Sorts every agent rule: promote to a check, keep, fix or delete, with a plan to test the doubtful ones
- Proposes one small loop to trust first
- Ends with 3 to 5 tasks in order, each with the proof that it worked

Three modes: audit, audit and plan (default), or audit and quick wins.

## What it refuses to do

- Change anything during the audit
- Start your software before it has read where the env files point, or run migrations and seeds to "try it"
- Call something "spreading" without a rate
- Add a rule in prose when a machine could check it
- Leave suppressions behind a new lint rule, or loosen a test to get through
- Suggest formal methods for simple CRUD
- Push, merge or switch on an autonomous loop by itself

## Usage

- "/agent-ready-repo"
- "Agents keep making the same mistake here. Find out why"
- "Audit our CLAUDE.md. Which rules still matter?"
- "Make this repo agent-ready, quick wins mode"

Only the numbers:

```bash
bun references/audit.ts path/to/repo --days 180
bun references/audit.ts path/to/repo --trace lib/api.ts
```

The script's own tests: `bun test references/`.

## Credits

Based on [a prompt by Eric Zakariasson](https://x.com/ericzakariasson/status/2132605256504955043) and the guide [Reinventing the SDLC around superintelligence](https://grok.com/news/reinvent-the-sdlc-around-superintelligence). The audit script, report format and recipes are this skill's own. Not affiliated with or endorsed by either.

## License

MIT

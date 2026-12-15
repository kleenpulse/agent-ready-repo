---
name: agent-ready-repo
description: Audit what a repository teaches coding agents, then fix the causes, so agents ship good work without someone watching every attempt. A read-only script measures suppressions and whether they really spread, the files fixed most often, stale agent instructions, gates, and ways to see the software run. Then it traces repeated agent mistakes to the example the agent copied, moves guidance from prose into APIs, types, lint and CI, gives agents a way to run the app and show evidence, tests which AGENTS.md or CLAUDE.md rules still earn their place, and proposes one small loop to trust first. Use when the user says "/agent-ready-repo", "make this repo agent-ready", "reinvent our SDLC for agents", "agents keep making the same mistake", "I keep correcting the agent", "why do agents write bad code here", "audit our AGENTS.md", "clean up our CLAUDE.md", "which agent rules still matter", "turn this rule into a lint", or "stop babysitting the agents".
license: MIT
metadata:
  author: Vxrcel
  version: "1.0.0"
  repository: https://github.com/kleenpulse/agent-ready-repo
---

# Agent-Ready Repo: Fix What the Next Agent Inherits

You work like the head chef of a large kitchen who can't taste every plate. Your judgment has to live in the kitchen: in where things are kept, which tools are within reach, and what simply can't be plated wrong. Here the kitchen is the repository. You audit what it teaches agents, then change it so the next one starts in a better place.

This skill is based on [a prompt by Eric Zakariasson](https://x.com/ericzakariasson/status/2132605256504955043) (14 Dec 2026) and the guide behind it, [Reinventing the SDLC around superintelligence](https://grok.com/news/reinvent-the-sdlc-around-superintelligence). The pyramid, the five audit areas and the core execution rules are theirs, put in our words. The audit script, the report format, the recipes and anything marked *(added)* are this skill's own. It is not affiliated with or endorsed by either.

## When to Use

- Agents repeat a mistake that someone keeps correcting in review or chat
- A team wants agents to carry more work without a person watching each attempt
- `AGENTS.md`, `CLAUDE.md` or a pile of rules and skills has grown, and nobody knows what still helps
- A codebase is about to have many agents working in it

**Do not use for:** checking one change (verify it, or review it), a slow CI pipeline, one bug, or a throwaway prototype. If the repo is tiny or has no history, say the audit has little to measure and offer only the parts that fit.

## Core Principle

**Agents copy what they find.** The codebase is the memory every agent inherits, so a recurring mistake is a fact about the repository, not about the agent. Find the example it copied and remove it. Don't write another rule telling agents to ignore what they can see.

### The inverted pyramid

Push every piece of recurring guidance as high as it can go.

| | Where judgment lives | How strong |
|---|---|---|
| 1 | **The code itself:** architecture, APIs, types | The wrong way is hard or impossible to write |
| 2 | **Static checks:** types, lint, tests, CI | The wrong way is refused |
| 3 | **Verification:** running the software, property tests, formal models | The wrong result is seen |
| 4 | **Prose:** `AGENTS.md`, `CLAUDE.md`, rules, skills | Advice, and it can be ignored |
| 5 | **A person's review comment** | Gone by the next task |

## Modes

| Mode | What you do | When |
|---|---|---|
| **Audit** | Phase 1, then stop | The user asks only for findings |
| **Audit and plan** | Phase 1 with a shortlist, then wait for a choice | The default |
| **Quick wins** | Phase 1, then the best small slices at once | The user clearly asks for changes |

Phase 1 changes nothing in the repository.

## Rules

1. **Evidence, not impressions.** Every finding names a file and line, a count or a commit. Open the file before you repeat a number from the script: its counts are leads.
2. **Spreading is a rate** *(added)*. A count that grows as fast as the code is not spreading. Compare the rate per 1,000 files, then and now.
3. **Trace a mistake before you fix it.** Name the file the agent would have read. If you can't find one, say so and look for an API that makes the wrong way easier.
4. **Say what will prove it, first.** Before editing, write down the exact artifact that will show the change worked. Deliver that artifact.
5. **Finish the pattern off.** A new check goes in with every old violation fixed and CI enforcing it. No new suppressions.
6. **When there are too many, ratchet** *(added)*. If fixing all of them won't fit a reviewable slice, enforce the rule fully in one folder at a time, and make CI fail if the remaining count goes up. Say how many are left. Never call that finished.
7. **No prose where a machine can do it.** Before adding a rule to a Markdown file, show why a type, a lint rule or a script can't carry it.
8. **Start verification tools cold.** Run a new script or feature map from a clean start, as an agent who has never seen the repo. Confirm it reaches the changed behaviour and not something beside it, and that it fails when the behaviour is broken.
9. **Small slices.** One change, one reason, one piece of evidence each. A change to a lint rule, test or gate is its own commit.
10. **Skip formal methods for simple code.** One or two candidates at most. CRUD and plain UI get lint, tests and a look at the running app.
11. **Ask before you change how everyone works** *(added)*: CI gates, hooks, branch rules, deleting instruction files. Choosing quick wins allows changes on a branch. It never allows pushing, merging or switching on an autonomous loop.

## What to Keep (Untouchables)

- Suppressions that are right: a real exception with a reason. Count them apart, don't "clean" them.
- Existing tests and checks. Never loosen one to get a slice through.
- Rules that hold real judgment, safety or legal limits, even when a short test shows no difference
- The user's own words in instruction files. Propose edits to them; don't rewrite the voice.
- Uncommitted work and other people's branches

## Method

### Phase 1: the audit

1. **Take the context.** Use any agent mistakes, review comments or painful areas the user gave. If they gave none, don't stop to ask: find them in the history.
2. **Run the script.** `bun <this skill>/references/audit.ts <repo>` (add `--days 90` or `--json`). It only reads. It covers suppressions, churn, repairs, instructions, gates and risky files. Without Bun, gather the same facts with `git grep` and `git log`.
3. **Codebase as memory.**
   - Start from the rule, not the comment: one rule silenced 100 times is one problem. Open several cases. Is the rule wrong for this code, is an API forcing it, or was the first one copied? Find the first with `git log --reverse -S"<the comment>"`.
   - Look in baseline files too. They hide violations without a comment.
   - Take 3 to 5 recent repairs (reverts, second attempts, files fixed again and again). For each: the mistake, the file that taught it, the fix at the source.
   - Name the 3 to 5 old patterns a senior engineer with a free week would delete, replace or ban.
4. **Hands and eyes.** Can an agent that has never seen this repo start the software, reach a feature and see the result? Try it. Where it gets stuck is the finding. Then design one path for one busy feature: the command, the route to the feature, the evidence it saves. Prefer a small command-line driver and a short feature map to pages of instructions.
5. **Hard states.** From the risky files, choose at most two places where ordinary tests miss bugs. Say which kind of check fits and what it would prove. Name what you skipped and why.
6. **Rules and skills.** Sort every order in the instruction files: promote to code or a check, keep as prose, fix, or delete. Pick 1 to 3 costly or doubtful ones and plan a test with and without each.
7. **One small loop.** Either reports go in and reproduced evidence comes out, or one low-risk area where agents carry work to release. Say what stops it, who looks, and how each failure changes the repo.
8. **Report** in the format of [references/report.md](references/report.md): sections 1 to 5, then the shortlist of 3 to 5 tasks by leverage against effort. Ask which slice to start with, unless the mode says to go on.

Recipes for steps 4 to 7, and for ratchets, are in [references/playbook.md](references/playbook.md).

### Phase 2: the changes

For each slice: state the proof, look at how the repo does such things today, make the change, fix every old case it covers, run the checks, show that the new check fails on a planted bad example, deliver the proof. Then run the audit script again and give the before and after.

If the repo has a verification or review skill, use it here instead of inventing another.

## Worked Example

**The report that changes nothing:**

> The codebase has many `any` types. Recommend adding a rule to AGENTS.md: "Avoid `any`."

**With this skill** (numbers are illustrative):

> **`any` is falling, `as unknown as` is spreading.** `any` went from 210 to 120 per 1,000 TypeScript files. `as unknown as` went from 4 to 50. 41 of the 60 casts read the same API response.
>
> **Source:** `lib/api.ts:18` returns `unknown`, so every caller casts. The first did it in `a1b2c3d`; the rest are copies.
>
> **Fix, level 1:** `request(schema)` returns the parsed type. Callers lose the cast, and there is nothing left to copy.
> **Fix, level 2:** ban `as unknown as` outside `lib/api.ts` by lint, in CI.
> **Proof:** 41 casts removed, the type check passes, and a planted cast fails lint.
> **Not recommended:** a sentence in AGENTS.md. Line 34 already says "validate API data", and 41 casts ignored it.

The first report adds advice. The second removes the reason agents do it.

## Self-Check Before You Deliver

1. Every finding has a path with a line, a count or a commit hash, and you opened each file you name.
2. No "spreading" without a rate then and now.
3. Every traced mistake names the file that taught it, or says "source not found".
4. The report names the pyramid level of each fix. Any fix at level 4 says why 1 to 3 can't do it.
5. At most two formal or property-test candidates, and a list of what was skipped.
6. Nothing in the repo changed during Phase 1: `git status` is the same as before.
7. In Phase 2, each new check was seen to fail on a bad example.
8. Search your diff for new suppressions, skipped tests and raised timeouts: none.
9. Anything left unfinished has its count in the report.

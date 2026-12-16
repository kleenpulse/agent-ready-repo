# Report format

Short enough to read in five minutes. Leave out a row rather than fill it with something general. Drop a section only with one line saying why.

```markdown
# Agent-readiness: <repo> at <commit>

**In short:** <two or three sentences: the biggest cause of bad agent work here, the strongest thing already in place, the first slice to do.>

Measured over <days> days. Mode: <audit | audit and plan | quick wins>.

## 1. What agents inherit

| Pattern | Rate then → now | First example | Copied into | Fix | Level |
|---|---|---|---|---|---|

**Mistakes traced**

| Mistake (commit) | What the agent read | How traced: log, replay or guess | Fix at the source |
|---|---|---|---|

**Gates:** what CI really runs, the check scripts it never runs, and what is switched off in config or hidden in a baseline, then and now.

**If someone had a free week:** 3 to 5 patterns to delete, replace or ban.

**For the team:** what would you fix in the foundations if you had a free week? <one line on what in this audit their answer would change>

## 2. Hands and eyes

- **Before running:** where the env files point, and what I did not run because of it.
- **Cold start:** what happened when I tried to run it from nothing, command by command.
- **Where an agent is blind:** ...
- **One path to build:** feature, command, route, evidence saved, what counts as proof.

## 3. Hard states

| Place | What can go wrong | Check that fits | What it proves |
|---|---|---|---|

Skipped: ...

## 4. Rules and skills

<files, when each loads (always, in its folder, on demand), words with imports, last changed>

| Rule (file:line) | In the code: when written → now | Verdict: promote, keep, fix, delete | Where it goes |
|---|---|---|---|

**To test with and without:** 1 to 3 rules a search can't judge, the tasks, the measure, the result that would delete it.

## 5. One small loop

Trigger, what the agent does, evidence, who looks, what stops it, how a failure changes the repo.

## Shortlist

| # | Slice | Proof it worked | Leverage | Effort | Risk |
|---|---|---|---|---|---|

**Not checked:** ...

Which slice first?
```

**Leverage** is how many future changes it touches: high if most changes pass through it. **Effort** is small (one sitting), medium (a few slices) or large. Put high leverage with small effort first. A cleanup that unblocks a check goes before the check.

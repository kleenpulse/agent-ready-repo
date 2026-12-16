import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  audit, countKinds, followUps, hasReason, hiddenIn, importsIn, index, isAgent, isKnown, isRepair, isStateful, loadOf, orders, parseGrep, parseLog,
  pathsIn, reach, readsBefore, repeats, report, rulesOf, scriptsIn, scriptsUsed, timesIn, toolCalls, trace, traceReport,
} from "./audit";

const hit = (path: string, text: string) => ({ path, line: 1, text });
const kinds = (path: string, text: string) => Object.keys(countKinds([hit(path, text)]));

describe("suppressions", () => {
  test("reads git grep output, with and without a commit", () => {
    expect(parseGrep("a/b.ts\x007\x00  let x: any;\n")).toEqual([{ path: "a/b.ts", line: 7, text: "let x: any;" }]);
    expect(parseGrep("abc:a/b.ts\x007\x00x\n", "abc")[0]!.path).toBe("a/b.ts");
  });
  test("counts the comment, not the word", () => {
    const k = countKinds([hit("a.ts", "// eslint-disable-next-line no-var"), hit("b.ts", 'const rule = "eslint-disable";'), hit("c.ts", "x as any"), hit("d.ts", "// is there any reason?"), hit("e.md", "// eslint-disable"), hit("dist/f.js", "// eslint-disable")]);
    expect(Object.fromEntries(Object.entries(k).map(([n, h]) => [n, h.length]))).toEqual({ "eslint-disable": 1, "any (TypeScript)": 1 });
  });
  test("finds `any` wherever a type can stand, and not in a sentence", () => {
    for (const code of ["const m: Record<string, any> = {}", "let z: Array<any[]>", "let u: string | any", "f(a: any, b: number)", "const x = y as any[]", "let p: Promise<any>"]) expect(kinds("a.ts", code)).toEqual(["any (TypeScript)"]);
    for (const prose of ["// note: any value works", "// Note: any API key works", "// strings, any of which may be empty"]) expect(kinds("a.ts", prose)).toEqual([]);
  });
  test("python rules don't match other languages", () => {
    expect(Object.keys(countKinds([hit("a.py", "import x  # noqa: F401"), hit("a.ts", "# noqa")]))).toEqual(["# noqa"]);
    expect(kinds("a.py", "x = 1  # pylint: disable=invalid-name")).toEqual(["# pylint: disable"]);
  });
  test("tests that are switched off, in each spelling", () => {
    for (const code of ["it.skip('x', f)", "xit('x', f)", "test.fixme('x', f)", "test.skipIf(isCI)('x', f)", "describe.skip.each([1])('x', f)", "@pytest.mark.xfail", "#[ignore]"]) expect(kinds("a.test.ts", code)).toEqual(["skipped test"]);
    expect(kinds("a.test.ts", "it.only('x', f)")).toEqual(["focused test (.only)"]);
    expect(kinds("a.ts", "const benefit = profit(only)")).toEqual([]);
    expect(kinds("a.ts", "/* istanbul ignore next */")).toEqual(["coverage ignore"]);
  });
  test("knows a reason when it sees one", () => {
    expect(hasReason("// eslint-disable-next-line no-console -- CLI output")).toBe(true);
    expect(hasReason("// eslint-disable-next-line no-console")).toBe(false);
    expect(hasReason("// @ts-expect-error missing types upstream")).toBe(true);
    expect(hasReason("// @ts-ignore")).toBe(false);
    expect(hasReason("x as any")).toBeUndefined();
  });
});

describe("what is silenced", () => {
  test("names the rules in each kind of comment", () => {
    expect(rulesOf("// eslint-disable-next-line no-console, @x/no-any -- CLI output")).toEqual(["no-console", "@x/no-any"]);
    expect(rulesOf("/* eslint-disable */")).toEqual(["everything"]);
    expect(rulesOf("{/* eslint-disable-next-line @next/next/no-img-element */}")).toEqual(["@next/next/no-img-element"]);
    expect(rulesOf("// biome-ignore lint/suspicious/noExplicitAny: legacy")).toEqual(["lint/suspicious/noExplicitAny"]);
    expect(rulesOf("import x  # noqa: F401, E501")).toEqual(["F401", "E501"]);
    expect(rulesOf("import x  # noqa")).toEqual(["everything"]);
    expect(rulesOf("x = y  # type: ignore[arg-type]")).toEqual(["arg-type"]);
    expect(rulesOf("x = 1  # pylint: disable=invalid-name, line-too-long")).toEqual(["invalid-name", "line-too-long"]);
    expect(rulesOf("x as any")).toEqual([]);
  });
  test("counts what an ESLint baseline hides", () => {
    expect(hiddenIn("eslint-suppressions.json", '{"a.ts":{"no-var":{"count":3}},"b.ts":{"no-var":{"count":1},"eqeqeq":{"count":2}}}')).toEqual({ entries: 6, rules: { "no-var": 4, eqeqeq: 2 } });
    expect(hiddenIn("eslint-suppressions.json", "").entries).toBe(0);
  });
});

describe("history", () => {
  test("repairs are reverts and second attempts, not every fix", () => {
    expect(["Revert \"x\"", "fixup! y", "login works again", "fix: regression in sort", "fix: actually handle null", "the new cache broke sign-in"].every(isRepair)).toBe(true);
    expect(["fix: typo", "feat: add sort", "add regression tests", "feat: add follow again button", "fix broken link in docs"].some(isRepair)).toBe(false);
  });
  test("state words are whole words, and a framework's file takes its name from its folders", () => {
    expect(["lib/auth.ts", "jobs/send-email.ts", "ui/PaymentForm.tsx", "db/lock.ts", "app/api/webhooks/polar/route.ts", "app/api/auth/[...nextauth]/route.ts"].every(isStateful)).toBe(true);
    expect(["ui/CodeBlock.tsx", "fx/submerge.tsx", "lib/author.ts", "app/api/stats/route.ts"].some(isStateful)).toBe(false);
  });
  test("an agent is known by its address, not by a first name", () => {
    expect(["Ada <a@x.dev> Claude Opus 5 <noreply@anthropic.com>", "Cursor Agent <cursoragent@cursor.com>", "copilot-swe-agent[bot] <1+Copilot@users.noreply.github.com>"].every(isAgent)).toBe(true);
    expect(["Claude Dupont <claude@example.fr>", "dependabot[bot] <support@github.com>", "Ada <a@x.dev> "].some(isAgent)).toBe(false);
  });
  const day = 86400, log = (hash: string, at: number, who: string, co: string, subject: string, ...paths: string[]) => `\x01${hash}\x02${at * day}\x022026-01-01\x02${who}\x02${co}\x02${subject}\x04\n\n${paths.join("\n")}\n`;
  test("reads commits, their signers and their files", () => {
    const [c] = parseLog(log("a1", 10, "Ada <a@x.dev>", "Claude <noreply@anthropic.com>\x03Bo <b@x.dev>", "feat: sort", "lib/sort.ts", "README.md"));
    expect(c).toEqual({ hash: "a1", time: 10 * day, date: "2026-01-01", subject: "feat: sort", agent: true, paths: ["lib/sort.ts", "README.md"] });
  });
  test("a second attempt is a fix soon after a change to the same file, whatever its subject says", () => {
    const commits = parseLog([
      log("d4", 40, "Ada <a@x.dev>", "", "fix: old bug in sort", "lib/sort.ts"),
      log("c3", 12, "Ada <a@x.dev>", "", "fix: sort order of equal items", "lib/sort.ts", "lib/list.ts"),
      log("b2", 11, "Ada <a@x.dev>", "", "docs: readme", "README.md"),
      log("a1", 10, "Ada <a@x.dev>", "Claude <noreply@anthropic.com>", "feat: sort", "lib/sort.ts", "lib/list.ts"),
    ].join(""));
    const found = followUps(commits);
    expect(found.map((f) => [f.fix.hash, f.of.hash, f.days, f.of.agent, f.paths])).toEqual([["c3", "a1", 2, true, ["lib/sort.ts", "lib/list.ts"]]]);
  });
});

describe("instructions", () => {
  test("finds paths and leaves everything else", () => {
    const md = "Use `lib/db.ts:12` and [the map](docs/map.md#top).\n`bun test` `origin/*` `https://x.dev/a.ts` `Node.js` `@/lib/x`\n```\n`old/gone.ts`\n```\n`src/`";
    expect(pathsIn(md).map((p) => [p.ref, p.line])).toEqual([["lib/db.ts", 1], ["docs/map.md", 1], ["src/", 6]]);
  });
  test("finds the files an instruction file loads, and not packages, people or code", () => {
    const md = "@AGENTS.md\nSee @docs/git.md and @~/.claude/mine.md.\nInstall @types/node, thank @ada, mail a@b.md, keep `@old/rules.md`.\n```\n@fenced.md\n```";
    expect(importsIn(md)).toEqual([{ ref: "AGENTS.md", line: 1 }, { ref: "docs/git.md", line: 2 }, { ref: "~/.claude/mine.md", line: 2 }]);
  });
  test("knows when a file reaches the agent", () => {
    expect(["CLAUDE.md", "AGENTS.md", ".github/copilot-instructions.md", ".claude/rules/style.md", ".cursorrules"].map((p) => loadOf(p, ""))).toEqual(Array(5).fill("always"));
    expect(loadOf("apps/web/CLAUDE.md", "")).toBe("in its folder");
    expect(loadOf(".claude/rules/api.md", "---\npaths: app/api/**\n---\nx")).toBe("by path");
    expect(loadOf(".cursor/rules/a.mdc", "---\nalwaysApply: true\n---\nx")).toBe("always");
    expect([".cursor/rules/b.mdc", ".claude/skills/x/SKILL.md", ".claude/commands/ship.md"].map((p) => loadOf(p, ""))).toEqual(Array(3).fill("on demand"));
  });
  test("a path counts as real from the root, from the file, or anywhere below", () => {
    const { paths, tails } = index(["apps/web/lib/db.ts", "README.md"]);
    expect(isKnown("apps/web/lib/", "CLAUDE.md", paths, tails)).toBe(true);
    expect(isKnown("lib/db.ts", "apps/web/CLAUDE.md", paths, tails)).toBe(true);
    expect(isKnown("db.ts", "CLAUDE.md", paths, tails)).toBe(true);
    expect(isKnown("lib/gone.ts", "CLAUDE.md", paths, tails)).toBe(false);
  });
  test("scripts an instruction file names, and scripts CI reaches", () => {
    expect(scriptsIn("run `bun run check:all`, then bun run tools/x.ts")).toEqual(["check:all"]);
    expect(scriptsIn("Then bun run dev.")).toEqual(["dev"]);
    expect(scriptsIn("We use pnpm for installs. Run `pnpm lint`, `pnpm install` and `yarn typecheck`.\n```\npnpm e2e\n```")).toEqual(["lint", "typecheck", "e2e"]);
    const known = new Set(["lint", "test", "check", "build"]);
    expect(scriptsUsed("run: bun install --frozen-lockfile\nrun: pnpm lint && npm run test\nrun: bun test lint/", known)).toEqual(["lint", "test"]);
    expect(scriptsUsed("turbo run lint build", known)).toEqual(["lint", "build"]);
    expect([...reach("run: bun run check", new Map([["check", "bun run lint && tsc --noEmit"], ["lint", "eslint ."], ["test", "bun test"]]))]).toEqual(["check", "lint"]);
  });
  test("orders, the code they name, and repeats", () => {
    const found = orders("- Never import `moment`, use `date-fns`.\n- Be kind.\n- The `db` folder holds the schema.\n- Always run `bun run check` and wrap data in `parse()`.");
    expect(found.map((o) => [o.line, o.kind, o.tokens])).toEqual([[1, "ban", ["moment", "date-fns"]], [4, "must", ["parse()"]]]);
    expect([timesIn('import moment from "moment"; const momentum = 1;', "moment"), timesIn("a.moment()", "moment"), timesIn("x as any as any", "as any"), timesIn("has anyone", "as any"), timesIn("premoment", "moment")]).toEqual([2, 1, 2, 0, 0]);
    const same = "Always run the full test suite before you open a pull request here.";
    expect(repeats([{ path: "A.md", text: same }, { path: "B.md", text: `- ${same}` }])).toEqual([{ text: expect.any(String), files: ["A.md", "B.md"] }]);
  });
});

describe("session logs", () => {
  const use = (name: string, input: object) => JSON.stringify({ type: "assistant", timestamp: "2026-03-04T10:00:00Z", message: { content: [{ type: "text", text: "private words" }, { type: "tool_use", name, input }] } });
  const log = [
    JSON.stringify({ type: "user", message: { content: "fix the sort, like \"tool_use\" says" } }),
    use("Grep", { pattern: "sortBy" }), use("Read", { file_path: "C:\\repo\\lib\\legacy.ts" }), use("Read", { file_path: "C:\\repo\\lib\\legacy.ts" }),
    use("Edit", { file_path: "C:\\repo\\lib\\sort.ts" }), use("Read", { file_path: "C:\\repo\\lib\\after.ts" }),
    JSON.stringify({ type: "api-request-blob", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "copy.ts" } }] } }), "not json",
  ].join("\n");
  test("keeps tool calls in order, and only paths and patterns", () => {
    expect(toolCalls(log).map((c) => c.tool)).toEqual(["Grep", "Read", "Read", "Edit", "Read"]);
    expect(JSON.stringify(toolCalls(log))).not.toContain("private");
  });
  test("lists what was read before the first edit of a file", () => {
    const isTarget = (p: string) => p.endsWith("sort.ts");
    expect(readsBefore(toolCalls(log), isTarget)).toEqual({ read: ["C:\\repo\\lib\\legacy.ts"], searched: ["sortBy"], sawTarget: false });
    expect(readsBefore(toolCalls(log), (p) => p.endsWith("never.ts"))).toBeNull();
  });
});

describe("a whole repository", () => {
  const dir = mkdtempSync(join(tmpdir(), "audit-")), home = mkdtempSync(join(tmpdir(), "audit-home-")), before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before; });
  const git = (...a: string[]) => {
    const p = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", ...a], { env: { ...process.env, ...when } });
    if (p.exitCode) throw new Error(p.stderr.toString());
    return p.stdout.toString().trim();
  };
  let when: Record<string, string> = {};
  const put = (p: string, text: string, at = dir) => { mkdirSync(dirname(join(at, p)), { recursive: true }); writeFileSync(join(at, p), text); };
  const commit = (msg: string, daysAgo: number) => {
    const d = new Date(Date.now() - daysAgo * 864e5).toISOString();
    when = { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d };
    git("add", "-A"); git("commit", "-q", "-m", msg);
  };
  git("init", "-q");
  put("lib/auth.ts", `// eslint-disable-next-line no-console\n${"export const a = 1;\n".repeat(70)}`);
  put("package.json", '{"scripts":{"dev":"x","lint":"eslint .","check":"bun run lint && tsc --noEmit","test":"bun test || true"},"devDependencies":{"fast-check":"1"}}');
  put(".gitignore", "build/\nCLAUDE.local.md\n");
  put("next.config.ts", "export default { typescript: { ignoreBuildErrors: true } };\n");
  put(".github/workflows/ci.yml", "jobs:\n  check:\n    steps:\n      - run: bun install\n      - run: bun run check\n");
  commit("first", 300);
  put("lib/b.ts", "const b = {} as any;\n// eslint-disable-next-line no-var\nvar c = 1;\n");
  put("CLAUDE.md", "See `lib/auth.ts` and `lib/gone.ts`, output in `build/app.js`. Run `bun run dev` or `bun run nope`.\n@AGENTS.md\n- Never write `as any`.\n- Never call `eval()`.\n");
  put("eslint-suppressions.json", '{"lib/old.ts":{"no-var":{"count":3}}}');
  commit("feat: add b\n\nCo-Authored-By: Claude <noreply@anthropic.com>", 5);
  put("lib/b.ts", "const b = {} as any;\n// eslint-disable-next-line no-var\nvar c = 1;\nconst d = c as any;\n");
  commit("fix: b reads c", 3);
  put("CLAUDE.local.md", "Mine alone.\n");
  // A session log where an agent read lib/auth.ts, then edited lib/b.ts.
  const call = (name: string, file: string) => JSON.stringify({ type: "assistant", timestamp: "2026-03-04T10:00:00Z", message: { content: [{ type: "tool_use", name, input: { file_path: join(dir, file) } }] } });
  put(`projects/${git("rev-parse", "--show-toplevel").replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`, [call("Read", "lib/auth.ts"), call("Edit", "lib/b.ts")].join("\n"), home);
  const a = audit(dir, 180);

  test("measures growth against an older commit", () => {
    const e = a.suppressions.find((s) => s.name === "eslint-disable")!;
    expect([e.before, e.count, e.files, e.noReason]).toEqual([1, 2, 2, 2]);
    expect([e.rateBefore, e.rate]).toEqual([500, 666.7]);
    expect([a.past!.code, a.code, a.commits]).toEqual([2, 3, 2]);
  });
  test("counts a baseline then and now, and adds it to its rule", () => {
    expect(a.baselines.map((b) => [b.path, b.before, b.entries])).toEqual([["eslint-suppressions.json", 0, 3]]);
    expect(a.silencedRules.find((r) => r.rule === "eslint-disable: no-var")).toMatchObject({ count: 1, hidden: 3 });
  });
  test("pairs a fix with the agent-signed commit it follows", () => {
    expect(a.agents).toMatchObject({ commits: 1, fixes: 1, followUps: 1, followUpsOfAgent: 1, logs: 1 });
    expect(a.agents.list[0]).toMatchObject({ subject: "fix: b reads c", ofSubject: "feat: add b", ofAgent: true, days: 2, paths: ["lib/b.ts"] });
  });
  test("finds the stale path, script and import, and skips ignored output", () => {
    const [c, local] = a.instructions;
    expect(c!.deadPaths.map((d) => d.ref)).toEqual(["lib/gone.ts"]);
    expect(c!.deadScripts).toEqual(["nope"]);
    expect(c!.deadImports).toEqual([{ ref: "AGENTS.md", line: 2 }]);
    expect([c!.load, c!.state, local!.path, local!.state]).toEqual(["always", "tracked", "CLAUDE.local.md", "ignored"]);
  });
  test("checks a rule against the code, when it was written and now", () => {
    expect(a.ruleChecks.map((r) => [r.line, r.kind, r.tokens.map((t) => [t.token, t.then, t.now, t.files])])).toEqual([[3, "ban", [["as any", 1, 2, 1]]], [4, "ban", [["eval()", 0, 0, 0]]]]);
    expect(report(a)).toContain("Bans whose code is nowhere in the repository now: CLAUDE.md:4.");
  });
  test("tells a gate that exists from a gate CI runs", () => {
    expect(a.gates.enforced).toEqual({ lint: true, types: true, tests: false });
    expect([a.gates.ciScripts, a.gates.notInCi]).toEqual([["check", "lint"], ["test"]]);
    expect(a.gates.softened.map((s) => s.where)).toEqual(["next.config.ts", "package.json"]);
    expect(a.gates.unusedSuppressions).toBe("unused baseline entries fail the ESLint run");
  });
  test("lists fixes, gates and risky files, and writes a report", () => {
    expect(a.fixedFiles.map((f) => f.path)).toEqual(["lib/b.ts"]);
    expect(a.gates.property).toEqual(["fast-check"]);
    expect(a.risky.map((r) => r.path)).toEqual(["lib/auth.ts"]);
    expect(report(a)).toContain("| eslint-disable | 2 |");
  });
  test("traces what a session read before it edited a file", () => {
    const t = trace(dir, "lib/b.ts");
    expect([t.logs, t.sessions.length, t.read]).toEqual([1, 1, [{ path: "lib/auth.ts", sessions: 1 }]]);
    expect(traceReport(t)).toContain("edited it without reading it first");
    expect(trace(dir, "lib/auth.ts").sessions).toEqual([]);
  });
  test("changes nothing in the repository", () => expect(git("status", "--porcelain")).toBe(""));
  test("refuses a folder that isn't a repository", () => expect(() => audit(tmpdir(), 180)).toThrow("not a git repository"));
});

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { audit, countKinds, hasReason, hiddenIn, index, isKnown, isRepair, isStateful, orders, parseGrep, pathsIn, repeats, report, rulesOf, scriptsIn } from "./audit";

const hit = (path: string, text: string) => ({ path, line: 1, text });

describe("suppressions", () => {
  test("reads git grep output, with and without a commit", () => {
    expect(parseGrep("a/b.ts\x007\x00  let x: any;\n")).toEqual([{ path: "a/b.ts", line: 7, text: "let x: any;" }]);
    expect(parseGrep("abc:a/b.ts\x007\x00x\n", "abc")[0]!.path).toBe("a/b.ts");
  });
  test("counts the comment, not the word", () => {
    const k = countKinds([hit("a.ts", "// eslint-disable-next-line no-var"), hit("b.ts", 'const rule = "eslint-disable";'), hit("c.ts", "x as any"), hit("d.ts", "// is there any reason?"), hit("e.md", "// eslint-disable"), hit("dist/f.js", "// eslint-disable")]);
    expect(Object.fromEntries(Object.entries(k).map(([n, h]) => [n, h.length]))).toEqual({ "eslint-disable": 1, "any (TypeScript)": 1 });
  });
  test("python rules don't match other languages", () => {
    expect(Object.keys(countKinds([hit("a.py", "import x  # noqa: F401"), hit("a.ts", "# noqa")]))).toEqual(["# noqa"]);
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
    expect(rulesOf("x as any")).toEqual([]);
  });
  test("counts what an ESLint baseline hides", () => {
    expect(hiddenIn("eslint-suppressions.json", '{"a.ts":{"no-var":{"count":3}},"b.ts":{"no-var":{"count":1},"eqeqeq":{"count":2}}}')).toEqual({ entries: 6, rules: { "no-var": 4, eqeqeq: 2 } });
  });
});

describe("history", () => {
  test("repairs are reverts and second attempts, not every fix", () => {
    expect(["Revert \"x\"", "fixup! y", "login works again", "fix: regression in sort"].every(isRepair)).toBe(true);
    expect(["fix: typo", "feat: add sort", "add regression tests"].some(isRepair)).toBe(false);
  });
  test("state words are whole words", () => {
    expect(["lib/auth.ts", "jobs/send-email.ts", "ui/PaymentForm.tsx", "db/lock.ts"].every(isStateful)).toBe(true);
    expect(["ui/CodeBlock.tsx", "fx/submerge.tsx", "lib/author.ts"].some(isStateful)).toBe(false);
  });
});

describe("instructions", () => {
  test("finds paths and leaves everything else", () => {
    const md = "Use `lib/db.ts:12` and [the map](docs/map.md#top).\n`bun test` `origin/*` `https://x.dev/a.ts` `Node.js` `@/lib/x`\n```\n`old/gone.ts`\n```\n`src/`";
    expect(pathsIn(md).map((p) => [p.ref, p.line])).toEqual([["lib/db.ts", 1], ["docs/map.md", 1], ["src/", 6]]);
  });
  test("a path counts as real from the root, from the file, or anywhere below", () => {
    const { paths, tails } = index(["apps/web/lib/db.ts", "README.md"]);
    expect(isKnown("apps/web/lib/", "CLAUDE.md", paths, tails)).toBe(true);
    expect(isKnown("lib/db.ts", "apps/web/CLAUDE.md", paths, tails)).toBe(true);
    expect(isKnown("db.ts", "CLAUDE.md", paths, tails)).toBe(true);
    expect(isKnown("lib/gone.ts", "CLAUDE.md", paths, tails)).toBe(false);
  });
  test("scripts, orders and repeats", () => {
    expect(scriptsIn("run `bun run check:all`, then bun run tools/x.ts")).toEqual(["check:all"]);
    expect(scriptsIn("Then bun run dev.")).toEqual(["dev"]);
    expect(orders("- Never import `moment`.\n- Be kind.\n- The `db` folder holds the schema.")).toHaveLength(1);
    const same = "Always run the full test suite before you open a pull request here.";
    expect(repeats([{ path: "A.md", text: same }, { path: "B.md", text: `- ${same}` }])).toEqual([{ text: expect.any(String), files: ["A.md", "B.md"] }]);
  });
});

describe("a whole repository", () => {
  const dir = mkdtempSync(join(tmpdir(), "audit-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a: string[]) => {
    const p = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", ...a], { env: { ...process.env, ...when } });
    if (p.exitCode) throw new Error(p.stderr.toString());
  };
  let when: Record<string, string> = {};
  const put = (p: string, text: string) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); };
  const commit = (msg: string, daysAgo: number) => {
    const d = new Date(Date.now() - daysAgo * 864e5).toISOString();
    when = { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d };
    git("add", "-A"); git("commit", "-q", "-m", msg);
  };
  git("init", "-q");
  put("lib/auth.ts", `// eslint-disable-next-line no-console\n${"export const a = 1;\n".repeat(70)}`);
  put("package.json", '{"scripts":{"dev":"x"},"devDependencies":{"fast-check":"1"}}');
  put(".gitignore", "build/\n");
  commit("first", 300);
  put("lib/b.ts", "const b = {} as any;\n// eslint-disable-next-line no-var\nvar c = 1;\n");
  put("CLAUDE.md", "See `lib/auth.ts` and `lib/gone.ts`, output in `build/app.js`. Run `bun run dev` or `bun run nope`.\n");
  commit("fix: auth", 5);
  const a = audit(dir, 180);

  test("measures growth against an older commit", () => {
    const e = a.suppressions.find((s) => s.name === "eslint-disable")!;
    expect([e.before, e.count, e.files, e.noReason]).toEqual([1, 2, 2, 2]);
    expect([e.rateBefore, e.rate]).toEqual([1000, 1000]);
    expect([a.past!.code, a.code, a.commits]).toEqual([1, 2, 1]);
  });
  test("finds the stale path and script, and skips ignored output", () => {
    const [c] = a.instructions;
    expect(c!.deadPaths.map((d) => d.ref)).toEqual(["lib/gone.ts"]);
    expect(c!.deadScripts).toEqual(["nope"]);
  });
  test("lists fixes, gates and risky files, and writes a report", () => {
    expect(a.fixedFiles.map((f) => f.path)).toEqual(["lib/b.ts"]);
    expect(a.gates.property).toEqual(["fast-check"]);
    expect(a.risky.map((r) => r.path)).toEqual(["lib/auth.ts"]);
    expect(report(a)).toContain("| eslint-disable | 2 |");
  });
  test("refuses a folder that isn't a repository", () => expect(() => audit(tmpdir(), 180)).toThrow("not a git repository"));
});

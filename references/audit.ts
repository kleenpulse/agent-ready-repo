// Read-only audit of what a coding agent inherits from a repository.
//   bun audit.ts [repo folder] [--days 180] [--json]
// Uses git and the files on disk. Changes nothing and sends nothing anywhere.
// Every number is a lead, not a verdict: open the files before you repeat it.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

export type Hit = { path: string; line: number; text: string };
type Kind = { name: string; find: string; keep: RegExp; only?: RegExp };

const TS = /\.[cm]?tsx?$/, JS = /\.([cm]?[jt]sx?|vue|svelte|astro)$/;
// `find` is a plain string for git grep, `keep` decides what really counts.
export const KINDS: Kind[] = [
  { name: "eslint-disable", find: "eslint-disable", keep: /(\/\/|\/\*|\{\/\*|<!--)\s*eslint-disable/, only: JS },
  { name: "oxlint-disable", find: "oxlint-disable", keep: /(\/\/|\/\*)\s*oxlint-disable/, only: JS },
  { name: "biome-ignore", find: "biome-ignore", keep: /(\/\/|\/\*)\s*biome-ignore/, only: JS },
  { name: "@ts-ignore", find: "@ts-ignore", keep: /(\/\/|\/\*|\*)\s*@ts-ignore/, only: JS },
  { name: "@ts-expect-error", find: "@ts-expect-error", keep: /(\/\/|\/\*|\*)\s*@ts-expect-error/, only: JS },
  { name: "@ts-nocheck", find: "@ts-nocheck", keep: /(\/\/|\/\*)\s*@ts-nocheck/, only: JS },
  { name: "any (TypeScript)", find: "any", keep: /\bas any\b|:\s*any\b(?!\s*[a-z])|<any>/, only: TS },
  { name: "as unknown as", find: "as unknown as", keep: /\bas unknown as\b/, only: TS },
  { name: "# noqa", find: "noqa", keep: /#\s*noqa/i, only: /\.pyi?$/ },
  { name: "# type: ignore", find: "ignore", keep: /#\s*(type|pyright):\s*ignore/, only: /\.pyi?$/ },
  { name: "#[allow(...)]", find: "[allow(", keep: /#!?\[allow\(/, only: /\.rs$/ },
  { name: "//nolint", find: "nolint", keep: /\/\/\s*nolint/, only: /\.go$/ },
  { name: "@SuppressWarnings", find: "@Suppress", keep: /@Suppress(Warnings)?\(/, only: /\.(java|kts?)$/ },
  { name: "pragma warning disable", find: "pragma warning disable", keep: /#pragma warning disable/, only: /\.cs$/ },
  { name: "rubocop:disable", find: "rubocop:disable", keep: /#\s*rubocop:disable/, only: /\.rb$/ },
  { name: "phpstan/phpcs ignore", find: "ignore", keep: /@phpstan-ignore|phpcs:ignore/, only: /\.php$/ },
  { name: "skipped test", find: "skip", keep: /\b(it|test|describe)\.(skip|todo)\(|@pytest\.mark\.skip|\bt\.Skip\(/ },
];
const CODE = /\.([cm]?[jt]sx?|vue|svelte|astro|py|pyi|rs|go|java|kts?|cs|rb|php|swift|c|cc|cpp|h|hpp|dart|ex|exs|scala)$/;
const MADE = /(^|\/)(node_modules|dist|build|out|vendor|third_party|\.next|coverage|__generated__|generated)\/|\.(min|generated|gen)\.[a-z]+$|_pb2?\.|\.d\.ts$/;
const LOCK = /(^|\/)(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/;
const TEST = /(^|\/)(tests?|__tests__|e2e|spec)\/|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/;
export const RULES = /(^|\/)(AGENTS|CLAUDE|GEMINI|SKILL)(\.local)?\.md$|(^|\/)\.cursorrules$|(^|\/)\.windsurfrules$|(^|\/)\.cursor\/rules\/|(^|\/)\.claude\/(rules|commands|agents)\/.+\.md$|(^|\/)\.github\/(copilot-instructions\.md|instructions\/)/;
const STATES = /^(sync|billing|payments?|checkout|invoices?|subscriptions?|refunds?|auth|oauth|sessions?|permissions?|notif\w*|queues?|workers?|retry|retries|webhooks?|locks?|locking|schedul\w*|workflows?|machine|migrat\w+|ledger|inventory|bookings?|import(er|s)?|parsers?|merge|merger|conflicts?|reconcil\w*|outbox|jobs?)$/i;
/** Looks at whole words, so "Block" is not a lock and "submerge" is not a merge. */
export const isStateful = (path: string) =>
  path.split("/").slice(-2).join("/").replace(/\.[^./]+$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).some((w) => STATES.test(w));
const REPAIR = /^(revert\b|fixup!|hotfix\b|re-?fix\b|undo\b|oops\b)|\b(hotfix|regression(?! tests?)|again|this time|follow-?up fix|broke[n]?)\b/i;
const FIX = /^(fix|bugfix|hotfix)\b/i;

// ---------- Pure parts, tested in audit.test.ts ----------

/** Lines of `git grep -n -z`: path NUL line NUL text. */
export const parseGrep = (out: string, rev = ""): Hit[] =>
  out.split("\n").filter(Boolean).flatMap((l) => {
    const [path, line, ...text] = l.split("\0");
    return text.length ? [{ path: rev ? path!.slice(rev.length + 1) : path!, line: Number(line), text: text.join("\0").trim() }] : [];
  });

export const countKinds = (hits: Hit[]) => {
  const all: Record<string, Hit[]> = {};
  for (const h of hits) {
    if (!CODE.test(h.path) || MADE.test(h.path)) continue;
    for (const k of KINDS) if ((!k.only || k.only.test(h.path)) && k.keep.test(h.text)) (all[k.name] ??= []).push(h);
  }
  return all;
};

/** A suppression that says why: text after `--`, or after the colon biome asks for. */
export const hasReason = (text: string) =>
  /eslint-disable|oxlint-disable/.test(text) ? /\s--\s*\S{3}/.test(text)
    : /biome-ignore/.test(text) ? /biome-ignore[^:]*:\s*(?!<)\S{3}/.test(text)
      : /@ts-(ignore|expect-error)/.test(text) ? /@ts-(ignore|expect-error)[\s:—-]+[^*\s]{2}/.test(text) : undefined;

/** The rules a suppression silences. "everything" when it names none. */
export const rulesOf = (text: string): string[] => {
  const m = /(?:eslint|oxlint)-disable(?:-next-line|-line)?([^*]*)/.exec(text);
  if (m) return m[1]!.split(/\s--/)[0]!.split(",").map((x) => x.trim()).filter((x) => /^[@\w/-]+$/.test(x)).concat(/[\w@]/.test(m[1]!.split(/\s--/)[0]!) ? [] : ["everything"]);
  const b = /biome-ignore(?:-all|-start)?\s+([\w/]+)/.exec(text);
  if (b) return [b[1]!];
  const q = /#\s*noqa(?::\s*([A-Z]+\d+(?:[,\s]+[A-Z]+\d+)*))?/i.exec(text);
  if (q) return q[1] ? q[1].toUpperCase().split(/[,\s]+/) : ["everything"];
  const t = /#\s*(?:type|pyright):\s*ignore(?:\[([^\]]+)\])?/.exec(text);
  return t ? (t[1]?.split(",").map((x) => x.trim()) ?? ["everything"]) : [];
};

/** How many violations a baseline file hides. ESLint keeps { file: { rule: { count } } }. */
export const hiddenIn = (path: string, text: string) => {
  if (!/eslint-suppressions\.json$/.test(path)) return { entries: text.split("\n").filter((l) => /^\s*(message:|- |<ID>|\S+:\d+:)/.test(l)).length, rules: {} as Record<string, number> };
  const rules: Record<string, number> = {};
  try { for (const f of Object.values<any>(JSON.parse(text))) for (const [k, v] of Object.entries<any>(f)) rules[k] = (rules[k] ?? 0) + (v.count ?? 1); } catch {}
  return { entries: Object.values(rules).reduce((a, b) => a + b, 0), rules };
};

export const isRepair = (subject: string) => REPAIR.test(subject);

const NAMES = new Set(["next.js", "node.js", "vue.js", "three.js", "react.js", "nuxt.js", "express.js", "d3.js", "deno.js"]);
/** Repo paths an instruction file mentions, from `code` and [links](path). */
export const pathsIn = (md: string) => {
  const body = md.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, (b) => "\n".repeat(b.split("\n").length - 1));
  const out: { ref: string; line: number; link: boolean }[] = [];
  body.split("\n").forEach((l, i) => {
    const add = (raw: string, link: boolean) => {
      const ref = raw.trim().replace(/[#?].*$/, "").replace(/:\d+(-\d+)?$/, "").replace(/^\.\//, "");
      if (!ref || /[\s*<>{}$|"'`,;=()\\]|\.\.\.|…/.test(ref) || /^([a-z]+:|[@~/-]|www\.)/i.test(ref) || NAMES.has(ref.toLowerCase())) return;
      if (/\/|\.(tsx?|jsx?|mjs|cjs|py|rs|go|md|mdx|json|ya?ml|toml|css|sh|sql|prisma)$/.test(ref)) out.push({ ref, line: i + 1, link });
    };
    for (const m of l.matchAll(/`([^`]+)`/g)) add(m[1]!, false);
    for (const m of l.matchAll(/\]\(([^)\s]+)\)/g)) add(m[1]!, true);
  });
  return out;
};

/** Is the mentioned path real? Lenient: a match anywhere in the tree counts. */
export const isKnown = (ref: string, from: string, paths: Set<string>, tails: Set<string>) => {
  const r = ref.replace(/\/$/, ""), here = posix.normalize(posix.join(posix.dirname(from), r));
  return paths.has(r) || paths.has(here) || tails.has(r) || /^\.\.(\/|$)/.test(here);
};

/** Every file and folder, and every ending of them, so `lib/db.ts` is found inside `apps/web/`. */
export const index = (files: string[]) => {
  const paths = new Set<string>(), tails = new Set<string>();
  for (const f of files) {
    const parts = f.split("/");
    for (let end = 1; end <= parts.length; end++) {
      paths.add(parts.slice(0, end).join("/"));
      for (let at = Math.max(1, end - 5); at < end; at++) tails.add(parts.slice(at, end).join("/"));
    }
  }
  return { paths, tails };
};

export const scriptsIn = (md: string) =>
  [...md.matchAll(/\b(?:bun|npm|pnpm|yarn) run ([\w:.-]+)(?![\w:./-])/g)].map((m) => m[1]!.replace(/[.:-]+$/, "")).filter((s) => !/\.[cm]?[jt]sx?$/.test(s));

/** Sentences an API, type or lint rule might carry instead of prose. */
export const orders = (md: string) =>
  md.split("\n").map((text, i) => ({ line: i + 1, text: text.replace(/^[\s>*#\d.-]+/, "").trim() }))
    .filter(({ text }) => /\b(never|don'?t|do not|always|avoid|must(n'?t)?|forbidden|banned)\b/i.test(text) && /`[^`]+`/.test(text));

export const repeats = (files: { path: string; text: string }[]) => {
  const seen = new Map<string, Set<string>>();
  for (const f of files) for (const l of f.text.split("\n")) {
    const k = l.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
    if (k.length >= 50) seen.set(k, (seen.get(k) ?? new Set()).add(f.path));
  }
  return [...seen].filter(([, s]) => s.size > 1).map(([text, s]) => ({ text, files: [...s] }));
};

// ---------- Reading the repository ----------

export function audit(dir: string, days: number) {
  const git = (...a: string[]) => {
    const p = Bun.spawnSync(["git", "-C", dir, "-c", "core.quotePath=false", ...a]);
    return p.exitCode === 0 ? p.stdout.toString() : "";
  };
  const root = git("rev-parse", "--show-toplevel").trim();
  if (!root) throw new Error(`${dir} is not a git repository`);
  if (!git("rev-parse", "--verify", "HEAD").trim()) throw new Error("the repository has no commits yet");
  dir = root;
  const read = (p: string) => { try { return readFileSync(join(root, p), "utf8").replace(/\r/g, ""); } catch { return ""; } };
  const files = git("ls-files", "-z").split("\0").filter(Boolean);
  const loose = git("ls-files", "-z", "--others", "--exclude-standard").split("\0").filter(Boolean);
  const notes: string[] = [];
  if (git("rev-parse", "--is-shallow-repository").trim() === "true") notes.push("Shallow clone: history, growth and churn are incomplete. Run `git fetch --unshallow` first.");

  // 1. Suppressions now, and the same search on the commit from `days` ago.
  const args = KINDS.flatMap((k) => ["-e", k.find]);
  const search = (rev: string) => countKinds(parseGrep(git("grep", "-nzIF", ...args, ...(rev ? [rev] : [])), rev));
  let old = git("rev-list", "-1", `--before=${days}.days.ago`, "HEAD").trim();
  if (!old) {
    const all = git("rev-list", "--first-parent", "HEAD").trim().split("\n");
    old = all.length > 20 ? all[Math.floor(all.length / 2)]! : "";
    notes.push(`The repository is younger than ${days} days. ${old ? "Growth is measured from the middle of its history instead." : "It is too young to measure growth."}`);
  }
  const now = search(""), then = old ? search(old) : undefined;
  const isCode = (f: string) => CODE.test(f) && !MADE.test(f);
  const past = old ? { commit: old.slice(0, 9), date: git("log", "-1", "--format=%as", old).trim(), files: git("ls-tree", "-r", "-z", "--name-only", old).split("\0").filter(isCode) } : null;
  const code = files.filter(isCode);
  const rate = (n: number, all: string[], k: Kind) => { const of = all.filter((f) => !k.only || k.only.test(f)).length; return of ? Math.round((n / of) * 10000) / 10 : n ? null : 0; };
  const suppressions = Object.entries(now).map(([name, hits]) => {
    const by: Record<string, number> = {};
    hits.forEach((h) => (by[h.path] = (by[h.path] ?? 0) + 1));
    const said = hits.map((h) => hasReason(h.text)).filter((r) => r !== undefined);
    return {
      name, count: hits.length, files: Object.keys(by).length, before: then ? (then[name]?.length ?? 0) : null,
      rate: rate(hits.length, code, KINDS.find((k) => k.name === name)!), rateBefore: then ? rate(then[name]?.length ?? 0, past!.files, KINDS.find((k) => k.name === name)!) : null, inTests: hits.filter((h) => TEST.test(h.path)).length,
      noReason: said.length ? said.filter((r) => !r).length : null,
      top: Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([path, n]) => ({ path, n, line: hits.find((h) => h.path === path)!.line })),
    };
  }).sort((a, b) => b.count - a.count);

  const silenced: Record<string, { count: number; files: Set<string>; at: string }> = {};
  for (const [kind, hits] of Object.entries(now)) for (const h of hits) for (const rule of rulesOf(h.text)) {
    const e = (silenced[`${kind}: ${rule}`] ??= { count: 0, files: new Set(), at: `${h.path}:${h.line}` });
    e.count++; e.files.add(h.path);
  }
  const silencedRules = Object.entries(silenced).map(([rule, e]) => ({ rule, count: e.count, files: e.files.size, at: e.at })).sort((a, b) => b.count - a.count).slice(0, 15);
  const baselines = files.filter((f) => /(^|\/)(eslint-suppressions\.json|\.rubocop_todo\.yml|phpstan-baseline\.neon|detekt-baseline[^/]*\.xml|lint-baseline\.xml|[^/]*mypy[^/]*baseline[^/]*)$/.test(f)).map((path) => ({ path, ...hiddenIn(path, read(path)) }));

  // 2. History: what changes most, and what had to be repaired.
  const log = git("log", `--since=${days}.days.ago`, "--no-merges", "--name-only", "--format=%x01%h%x02%as%x02%s");
  const commits = log.split("\x01").filter(Boolean).map((c) => {
    const [head, ...paths] = c.split("\n"), [hash, date, subject] = head!.split("\x02");
    return { hash: hash!, date: date!, subject: subject ?? "", paths: paths.filter(Boolean) };
  });
  const churn: Record<string, number> = {}, fixed: Record<string, number> = {}, areas: Record<string, number> = {}, live = new Set(files);
  for (const c of commits) {
    const touched = new Set<string>();
    for (const p of c.paths) if (live.has(p) && !LOCK.test(p) && !MADE.test(p) && CODE.test(p)) { churn[p] = (churn[p] ?? 0) + 1; if (FIX.test(c.subject)) fixed[p] = (fixed[p] ?? 0) + 1; touched.add(dirname(p)); }
    touched.forEach((a) => (areas[a] = (areas[a] ?? 0) + 1));
  }
  const rank = (o: Record<string, number>, n: number) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([path, commits]) => ({ path, commits }));
  const repairs = commits.filter((c) => isRepair(c.subject)).map((c) => ({ ...c, paths: c.paths.filter((p) => CODE.test(p)).slice(0, 4) }));

  // 3. Agent instructions.
  const { paths, tails } = index([...files, ...loose]);
  const packages = files.filter((f) => /(^|\/)package\.json$/.test(f)).map((f) => { try { return { path: f, ...JSON.parse(read(f)) }; } catch { return { path: f }; } });
  const scripts = new Set(packages.flatMap((p) => Object.keys(p.scripts ?? {})));
  const ruleFiles = [...files, ...loose].filter((f) => RULES.test(f)).map((path) => ({ path, text: read(path) }));
  const ignored = (refs: string[]) => {
    const q = Bun.spawnSync(["git", "-C", root, "check-ignore", "--stdin"], { stdin: Buffer.from(refs.join("\n")) });
    return new Set(q.stdout.toString().split("\n"));
  };
  const instructions = ruleFiles.map(({ path, text }) => ({
    path, words: text.split(/\s+/).filter(Boolean).length, tracked: live.has(path),
    changed: git("log", "-1", "--format=%as", "--", path).trim() || null,
    deadPaths: pathsIn(text).filter((r) => (r.link || /\.[a-z]+$|\/$/i.test(r.ref) || paths.has(r.ref.split("/")[0]!)) && !isKnown(r.ref, path, paths, tails) && !existsSync(join(root, r.ref)) && !existsSync(join(root, dirname(path), r.ref))),
    deadScripts: packages.length ? [...new Set(scriptsIn(text))].filter((s) => !scripts.has(s)) : [],
    orders: orders(text),
  })).map((i) => {
    // Build output and other ignored paths come and go: not evidence of a stale rule.
    const near = (ref: string) => posix.join(posix.dirname(i.path), ref), skip = ignored(i.deadPaths.flatMap((d) => [d.ref, near(d.ref)]).filter((x) => !x.startsWith("..")));
    return { ...i, deadPaths: i.deadPaths.filter((d) => !/(^|\/)node_modules\//.test(d.ref) && !skip.has(d.ref) && !skip.has(near(d.ref))) };
  }).sort((a, b) => b.words - a.words);

  // 4. Gates and ways to see the software run.
  const has = (re: RegExp) => files.filter((f) => re.test(f));
  const deps = new Set(packages.flatMap((p) => Object.keys({ ...p.dependencies, ...p.devDependencies })));
  const manifests = has(/(^|\/)(pyproject\.toml|requirements[^/]*\.txt|Cargo\.toml|go\.mod|pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json)$/);
  const other = manifests.map(read).join("\n");
  const uses = (...n: string[]) => n.filter((x) => deps.has(x) || other.includes(x));
  const ci = has(/^\.github\/workflows\/.+\.ya?ml$|^\.gitlab-ci\.yml$|^\.gitlab\/.+\.ya?ml$|^azure-pipelines\.yml$|^\.circleci\/config\.yml$|^Jenkinsfile$/);
  const gates = {
    ci, lint: has(/(^|\/)(eslint\.config\.[cm]?[jt]s|\.eslintrc[^/]*|biome\.jsonc?|\.?oxlintrc\.json|ruff\.toml|\.ruff\.toml|\.golangci\.ya?ml|clippy\.toml|\.rubocop\.yml|phpstan\.neon[^/]*)$/),
    types: has(/(^|\/)(tsconfig[^/]*\.json|mypy\.ini|pyrightconfig\.json)$/).map((path) => ({ path, strict: /"strict"\s*:\s*true|strict\s*=\s*true/i.test(read(path)) })),
    hooks: has(/^(\.husky\/|\.pre-commit-config\.yaml|lefthook\.ya?ml|hk\.pkl)/),
    unusedSuppressions: /report-unused-disable|reportUnusedDisableDirectives|warn_unused_ignores|unused-allow|RUF100/.test([...ci, ...has(/(^|\/)(eslint\.config\.[cm]?[jt]s|\.eslintrc[^/]*|pyproject\.toml|mypy\.ini|ruff\.toml|package\.json)$/)].map(read).join("\n")),
    tests: files.filter((f) => TEST.test(f) && CODE.test(f)).length,
    runtime: uses("@playwright/test", "playwright", "cypress", "puppeteer", "webdriverio", "detox", "maestro", "selenium", "testcontainers"),
    property: uses("fast-check", "hypothesis", "proptest", "quickcheck", "jqwik", "kani"),
    formal: has(/\.(tla|als|dfy|lean|thy)$/),
    observe: uses("@opentelemetry/api", "@opentelemetry/sdk-node", "opentelemetry", "@sentry/node", "@sentry/nextjs", "@sentry/react", "sentry-sdk", "dd-trace", "posthog-js"),
    run: packages.flatMap((p) => Object.keys(p.scripts ?? {}).filter((s) => /^(dev|start|serve|preview|test|e2e|lint|typecheck|check|verify)(:|$)/.test(s)).map((s) => `${p.path.replace(/\/?package\.json$/, "") || "."}: ${s}`)),
  };

  // 5. Where states and edge cases live.
  const risky = files.filter((f) => CODE.test(f) && !TEST.test(f) && !MADE.test(f) && isStateful(f))
    .map((path) => ({ path, commits: churn[path] ?? 0, lines: read(path).split("\n").length }))
    .sort((a, b) => b.commits * b.lines - a.commits * a.lines).filter((r) => r.lines >= 60).slice(0, 15);

  return {
    root, days, commit: git("rev-parse", "--short", "HEAD").trim(), files: files.length, code: code.length, past: past && { commit: past.commit, date: past.date, code: past.files.length }, commits: commits.length, notes,
    suppressions, silencedRules, baselines, hotFiles: rank(churn, 15), hotAreas: rank(areas, 10), fixedFiles: rank(fixed, 10), repairs: { count: repairs.length, list: repairs.slice(0, 25) },
    instructions, repeats: repeats(ruleFiles).slice(0, 20), gates, risky,
  };
}

export function report(a: ReturnType<typeof audit>) {
  const o: string[] = [], p = (...s: string[]) => o.push(...s), none = "None found.";
  const cell = (s: string) => s.replaceAll("|", "\\|").slice(0, 160);
  const table = (head: string[], rows: (string | number)[][]) => rows.length ? p(`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map((c) => cell(String(c))).join(" | ")} |`)) : p(none);
  p(`# What agents inherit at ${a.commit}`, "", `${a.code} code files of ${a.files}, ${a.commits} commits in the last ${a.days} days. Counts are leads: open the files before you repeat them.`);
  a.notes.forEach((n) => p("", `> ${n}`));
  p("", "## 1. Suppressions and escape hatches", "");
  if (a.past) p(`Compared with ${a.past.commit} (${a.past.date}), when there were ${a.past.code} code files. "Per 1,000" is per 1,000 files of that language: a count that only grows with the code is not spreading.`, "");
  table(["Kind", "Now", "In tests", "Files", "No reason given", "Before", "Per 1,000: before → now", "Most in"], a.suppressions.map((s) => [s.name, s.count, s.inTests, s.files, s.noReason ?? "", s.before ?? "?", `${s.rateBefore ?? "?"} → ${s.rate ?? "?"}`, s.top.slice(0, 3).map((t) => `${t.path}:${t.line} (${t.n})`).join(", ")]));
  p("", "Rules silenced most:", "");
  table(["Rule", "Times", "Files", "For example"], a.silencedRules.map((r) => [r.rule, r.count, r.files, r.at]));
  p("", "Baseline files, which hide violations without a comment:", "");
  table(["File", "Hidden", "Mostly"], a.baselines.map((b) => [b.path, b.entries, Object.entries(b.rules).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, n]) => `${k} (${n})`).join(", ")]));
  p("", "## 2. Where the work happens", "", "Busiest files:", "");
  table(["File", "Commits"], a.hotFiles.map((f) => [f.path, f.commits]));
  p("", "Files most often in a commit that starts with \"fix\":", "");
  table(["File", "Fix commits"], a.fixedFiles.map((f) => [f.path, f.commits]));
  p("", "Busiest folders:", "");
  table(["Folder", "Commits"], a.hotAreas.map((f) => [f.path, f.commits]));
  p("", `Commits that look like repairs: ${a.repairs.count}`, "");
  table(["Commit", "Date", "Subject", "Code files"], a.repairs.list.map((r) => [r.hash, r.date, r.subject, r.paths.join(", ")]));
  p("", "## 3. Agent instructions", "");
  table(["File", "Words", "Last changed", "Orders with code in them", "Missing paths", "Missing scripts"], a.instructions.map((i) => [i.path + (i.tracked ? "" : " (untracked)"), i.words, i.changed ?? "never committed", i.orders.length, i.deadPaths.length, i.deadScripts.length]));
  const dead = a.instructions.flatMap((i) => [...i.deadPaths.map((d) => [`${i.path}:${d.line}`, d.ref]), ...i.deadScripts.map((s) => [i.path, `script \`${s}\``])]);
  p("", `Mentions of things that don't seem to exist: ${dead.length}`, "");
  table(["Where", "What"], dead.slice(0, 40));
  p("", `Sentences repeated in more than one instruction file: ${a.repeats.length}`, "");
  table(["Sentence", "Files"], a.repeats.map((r) => [r.text, r.files.join(", ")]));
  const list = (l: string[], max = 12) => (l.length ? l.slice(0, max).join(", ") + (l.length > max ? ` and ${l.length - max} more` : "") : "none");
  const g = a.gates;
  p("", "## 4. Gates, hands and eyes", "", `- CI: ${list(g.ci)}`, `- Lint config: ${list(g.lint)}`, `- Type config: ${list(g.types.map((t) => `${t.path}${t.strict ? " (strict)" : ""}`))}`, `- Local hooks: ${list(g.hooks)}`,
    `- Unused suppressions reported: ${g.unusedSuppressions ? "yes" : "no sign of it"}`, `- Test files: ${g.tests}`, `- Tools that drive the running software: ${list(g.runtime)}`, `- Property-based testing: ${list(g.property)}`, `- Formal models: ${list(g.formal)}`, `- Telemetry: ${list(g.observe)}`, `- Scripts to run or check it: ${list(g.run, 24)}`);
  p("", "## 5. Likely homes of hard states", "", "Chosen by file name, size and churn. Read them before you pick one.", "");
  table(["File", "Lines", "Commits"], a.risky.map((r) => [r.path, r.lines, r.commits]));
  return o.join("\n");
}

if (import.meta.main) {
  const argv = Bun.argv.slice(2), at = argv.indexOf("--days"), days = at >= 0 ? Number(argv[at + 1]) : 180;
  if (!Number.isInteger(days) || days < 1) { console.error("--days needs a whole number of days"); process.exit(2); }
  const dir = argv.find((x, i) => !x.startsWith("--") && (at < 0 || i !== at + 1)) ?? ".";
  try {
    const a = audit(dir, days);
    console.log(argv.includes("--json") ? JSON.stringify(a, null, 2) : report(a));
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}

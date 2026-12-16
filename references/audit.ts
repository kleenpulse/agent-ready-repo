// Read-only audit of what a coding agent inherits from a repository.
//   bun audit.ts [repo folder] [--days 180] [--json]
//   bun audit.ts [repo folder] --trace <file>   what agents read before they edited that file
// Uses git and the files on disk. --trace also reads Claude Code's session logs on this machine,
// and prints file paths and search patterns from them, never the conversation.
// Changes nothing and sends nothing anywhere.
// Every number is a lead, not a verdict: open the files before you repeat it.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix } from "node:path";

export type Hit = { path: string; line: number; text: string };
type Kind = { name: string; find: string | string[]; keep: RegExp; only?: RegExp };

const TS = /\.[cm]?tsx?$/, JS = /\.([cm]?[jt]sx?|vue|svelte|astro)$/, PY = /\.pyi?$/;
// `find` is a plain string for git grep, `keep` decides what really counts.
export const KINDS: Kind[] = [
  { name: "eslint-disable", find: "eslint-disable", keep: /(\/\/|\/\*|\{\/\*|<!--)\s*eslint-disable/, only: JS },
  { name: "oxlint-disable", find: "oxlint-disable", keep: /(\/\/|\/\*)\s*oxlint-disable/, only: JS },
  { name: "biome-ignore", find: "biome-ignore", keep: /(\/\/|\/\*)\s*biome-ignore/, only: JS },
  { name: "@ts-ignore", find: "@ts-ignore", keep: /(\/\/|\/\*|\*)\s*@ts-ignore/, only: JS },
  { name: "@ts-expect-error", find: "@ts-expect-error", keep: /(\/\/|\/\*|\*)\s*@ts-expect-error/, only: JS },
  { name: "@ts-nocheck", find: "@ts-nocheck", keep: /(\/\/|\/\*)\s*@ts-nocheck/, only: JS },
  { name: "any (TypeScript)", find: "any", keep: /\bas any\b|[:<,|&]\s*any\b(?!\s*[A-Za-z])/, only: TS },
  { name: "as unknown as", find: "as unknown as", keep: /\bas unknown as\b/, only: TS },
  { name: "# noqa", find: "noqa", keep: /#\s*noqa/i, only: PY },
  { name: "# type: ignore", find: "ignore", keep: /#\s*(type|pyright):\s*ignore/, only: PY },
  { name: "# pylint: disable", find: "pylint: disable", keep: /#\s*pylint:\s*disable/, only: PY },
  { name: "#[allow(...)]", find: "[allow(", keep: /#!?\[allow\(/, only: /\.rs$/ },
  { name: "//nolint", find: "nolint", keep: /\/\/\s*nolint/, only: /\.go$/ },
  { name: "@SuppressWarnings", find: "@Suppress", keep: /@Suppress(Warnings)?\(/, only: /\.(java|kts?)$/ },
  { name: "pragma warning disable", find: "pragma warning disable", keep: /#pragma warning disable/, only: /\.cs$/ },
  { name: "rubocop:disable", find: "rubocop:disable", keep: /#\s*rubocop:disable/, only: /\.rb$/ },
  { name: "phpstan/phpcs ignore", find: "ignore", keep: /@phpstan-ignore|phpcs:ignore/, only: /\.php$/ },
  { name: "coverage ignore", find: ["istanbul ignore", "c8 ignore", "v8 ignore", "pragma: no cover"], keep: /(\/\/|\/\*)\s*(istanbul|c8|v8) ignore|#\s*pragma:\s*no cover/ },
  {
    name: "skipped test", find: [".skip", ".todo", ".fixme", "xit(", "xdescribe(", "xtest(", "xfail", "t.Skip", "#[ignore", "@Disabled", "@Ignore"],
    keep: /\b(it|test|describe|suite|context)(\.\w+)*\.(skip|todo|fixme|skipIf|todoIf)\b|\bx(it|describe|test)\(|@pytest\.mark\.(skip|xfail)|@unittest\.skip|\bt\.Skip(f|Now)?\(|#\[ignore\b|@(Disabled|Ignore)\b/,
  },
  // A committed .only means the rest of that file's tests no longer run.
  { name: "focused test (.only)", find: [".only", "fit(", "fdescribe("], keep: /\b(it|test|describe)(\.\w+)*\.only\b|\bf(it|describe)\(/ },
];
const EXTS = "js jsx ts tsx mjs cjs mts cts vue svelte astro py pyi rs go java kt kts cs rb php swift c cc cpp h hpp dart ex exs scala".split(" ");
const CODE = /\.([cm]?[jt]sx?|vue|svelte|astro|py|pyi|rs|go|java|kts?|cs|rb|php|swift|c|cc|cpp|h|hpp|dart|ex|exs|scala)$/;
const MADE = /(^|\/)(node_modules|dist|build|out|vendor|third_party|\.next|coverage|__generated__|generated)\/|\.(min|generated|gen)\.[a-z]+$|_pb2?\.|\.d\.ts$/;
const LOCK = /(^|\/)(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/;
const TEST = /(^|\/)(tests?|__tests__|e2e|spec)\/|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/;
export const RULES = /(^|\/)(AGENTS|AGENTS\.override|CLAUDE|GEMINI|SKILL)(\.local)?\.md$|(^|\/)\.(cursorrules|windsurfrules|clinerules)$|(^|\/)\.(cursor|windsurf|roo)\/rules\/|(^|\/)\.clinerules\/|(^|\/)\.kiro\/steering\/|(^|\/)\.junie\/guidelines\.md$|(^|\/)\.claude\/(rules|commands|agents)\/.+\.md$|(^|\/)\.github\/(copilot-instructions\.md|instructions\/)/;
const STATES = /^(sync|billing|payments?|checkout|invoices?|subscriptions?|refunds?|auth|oauth|sessions?|permissions?|notif\w*|queues?|workers?|retry|retries|webhooks?|locks?|locking|schedul\w*|workflows?|machine|migrat\w+|ledger|inventory|bookings?|import(er|s)?|parsers?|merge|merger|conflicts?|reconcil\w*|outbox|jobs?)$/i;
// Files a framework names for you: the meaning is in the folders above them.
const GENERIC = /^(route|page|layout|index|handler|main|mod|__init__|server|actions?)$/i;
const UI = /\.(tsx|jsx|vue|svelte|astro)$/;
/** Looks at whole words, so "Block" is not a lock and "submerge" is not a merge. */
export const isStateful = (path: string) => {
  const parts = path.replace(/\.[^./]+$/, "").split("/");
  return parts.slice(GENERIC.test(parts.at(-1)!) ? -4 : -2).join("/").replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).some((w) => STATES.test(w));
};
const REPAIR = /^(revert\b|fixup!|hotfix\b|re-?fix\b|undo\b|oops\b)|\b(hotfix|regression(?! tests?)|this time|follow-?up fix|broke|(works?|working|back|fix(ed)?|broken) again|actually (fix|handle|work)\w*)\b|\bagain[.!]?$/i;
const FIX = /^(fix|bugfix|hotfix)\b/i;
// Author or co-author lines that coding agents leave. Matched on addresses and bot names, so a person called Claude is not an agent.
const AGENT = /@anthropic\.com|claude\[bot\]|claude code|cursoragent|@cursor\.com|copilot|\bcodex\b|@openai\.com|devin-ai|aider|google-labs-jules|jules\[bot\]|ampcode|opencode|gemini-cli/i;
const PATHLIKE = /\/|\.[a-z]{1,5}$/i;
const BAN = /\b(never|don'?t|do not|avoid|must ?n'?t|must not|forbidden|banned)\b/i;
const NOT_CODE = /^(bun|bunx|npm|npx|pnpm|yarn|git|gh|node|cd|make|cargo|go|python3?|pip|uv|docker|curl)\b/;
// What CI has to run for a gate to be real.
const GATES = {
  lint: /\b(eslint|oxlint|biome (check|lint|ci)|ruff check|golangci-lint|cargo clippy|rubocop|phpstan|stylelint|bun lint)\b/,
  types: /\b(tsc|tsgo|vue-tsc|mypy|pyright|cargo check|go vet|bun check)\b/,
  tests: /\b(bun test|vitest|jest|pytest|cargo test|go test|playwright test|cypress run|rspec|phpunit|mocha|node --test)\b/,
};
const DRIVER = "remote-debugging-port|chrome-devtools|Bun\\.WebView|puppeteer|playwright|chromium\\.launch|webdriver|agent-browser";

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
  const p = /#\s*pylint:\s*disable=([\w-]+(?:\s*,\s*[\w-]+)*)/.exec(text);
  if (p) return p[1]!.split(",").map((x) => x.trim());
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
export const isAgent = (who: string) => AGENT.test(who);

export type Commit = { hash: string; time: number; date: string; subject: string; agent: boolean; paths: string[] };
/** `git log --name-only` with the format in audit(): one commit per \x01, fields by \x02, files after \x04. */
export const parseLog = (out: string): Commit[] =>
  out.split("\x01").filter(Boolean).map((c) => {
    const [head, files = ""] = c.split("\x04"), [hash, time, date, author, co, subject] = head!.split("\x02");
    return { hash: hash!, time: Number(time), date: date!, subject: subject ?? "", agent: isAgent(`${author} ${co}`), paths: files.split("\n").filter(Boolean) };
  });

/**
 * Fixes that changed a file again soon after an earlier commit changed it: second attempts,
 * found by what happened and not by the words in the subject. Each fix is paired with the
 * recent commit it shares the most files with.
 */
export const followUps = (commits: Commit[], withinDays = 7) => {
  const last = new Map<string, Commit>(), out: { fix: Commit; of: Commit; days: number; paths: string[] }[] = [];
  for (const c of [...commits].sort((a, b) => a.time - b.time)) {
    const code = c.paths.filter((p) => CODE.test(p) && !MADE.test(p));
    if (FIX.test(c.subject) || isRepair(c.subject)) {
      const by = new Map<Commit, string[]>();
      for (const p of code) {
        const prev = last.get(p);
        if (prev && c.time - prev.time <= withinDays * 86400) by.set(prev, [...(by.get(prev) ?? []), p]);
      }
      const best = [...by].sort((a, b) => b[1].length - a[1].length || b[0].time - a[0].time)[0];
      if (best) out.push({ fix: c, of: best[0], days: Math.round(((c.time - best[0].time) / 86400) * 10) / 10, paths: best[1] });
    }
    for (const p of code) last.set(p, c);
  }
  return out.reverse();
};

const NAMES = new Set(["next.js", "node.js", "vue.js", "three.js", "react.js", "nuxt.js", "express.js", "d3.js", "deno.js"]);
const noFences = (md: string) => md.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, (b) => "\n".repeat(b.split("\n").length - 1));
/** Repo paths an instruction file mentions, from `code` and [links](path). */
export const pathsIn = (md: string) => {
  const out: { ref: string; line: number; link: boolean }[] = [];
  noFences(md).split("\n").forEach((l, i) => {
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

/** Files an instruction file pulls in with `@path/to/file.md`. They load with it, every time. */
export const importsIn = (md: string) => {
  const out: { ref: string; line: number }[] = [];
  noFences(md).replace(/`[^`\n]*`/g, (s) => " ".repeat(s.length)).split("\n").forEach((l, i) => {
    for (const m of l.matchAll(/(?:^|[\s(>])@((?:~\/|\.{1,2}\/)?[\w.-]+(?:\/[\w.-]+)*\.(?:md|mdc|mdx|txt))(?![\w/])/g)) out.push({ ref: m[1]!, line: i + 1 });
  });
  return out;
};

/** When an agent gets a file: every session, only inside its folder or for matching paths, or only when asked. */
export const loadOf = (path: string, text: string) => {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
  if (/(^|\/)SKILL\.md$|(^|\/)\.claude\/(commands|agents)\//.test(path)) return "on demand";
  if (/(^|\/)\.(cursor|windsurf|roo)\/rules\/|(^|\/)\.clinerules\/|(^|\/)\.kiro\/steering\/|(^|\/)\.claude\/rules\/|(^|\/)\.github\/instructions\//.test(path))
    return /^(alwaysApply:\s*true|inclusion:\s*always)/m.test(front) ? "always" : /^(paths|globs|applyTo|fileMatchPattern):\s*\S/m.test(front) ? "by path" : /\.cursor\//.test(path) ? "on demand" : "always";
  return /\//.test(path.replace(/^\.(github|junie)\//, "")) ? "in its folder" : "always";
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

// Words after `pnpm` or `yarn` that are their own commands, not package.json scripts.
const PM = new Set("install i add remove rm update up upgrade dlx exec create init run test link unlink publish pack why list ls outdated audit patch store cache config set get import rebuild prune dedupe fetch info login logout version workspace workspaces global setup env x".split(" "));
/** Scripts an instruction file tells the agent to run: `<pm> run x` anywhere, bare `pnpm x` or `yarn x` only inside code. */
export const scriptsIn = (md: string) => {
  const code = [...md.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]).concat([...md.matchAll(/^(?:```|~~~).*\n([\s\S]*?)^(?:```|~~~)/gm)].map((m) => m[1])).join("\n");
  const run = [...md.matchAll(/\b(?:bun|npm|pnpm|yarn) run ([\w:.-]+)(?![\w:./-])/g)].map((m) => m[1]!);
  const bare = [...code.matchAll(/\b(?:pnpm|yarn) ([a-z][\w:.-]*)(?![\w:./-])/g)].map((m) => m[1]!).filter((s) => !PM.has(s));
  return [...new Set([...run, ...bare].map((s) => s.replace(/[.:-]+$/, "")))].filter((s) => s && !/\.[cm]?[jt]sx?$/.test(s));
};

/** Which of the known scripts a piece of CI config or a script body runs, in any spelling. */
export const scriptsUsed = (text: string, known: Set<string>) =>
  [...new Set([...text.matchAll(/\b(?:bun|npm|pnpm|yarn|turbo)(?: run)?((?: [\w:.-]+(?![\w:./-]))+)/g)].flatMap((m) => m[1]!.trim().split(" ")).filter((s) => known.has(s)))];

/** Every script CI reaches: the ones it names, and the ones those call. */
export const reach = (text: string, scripts: Map<string, string>) => {
  const names = new Set(scripts.keys()), seen = new Set<string>();
  for (let next = [text], depth = 0; next.length && depth < 5; depth++)
    next = next.flatMap((t) => scriptsUsed(t, names)).filter((s) => !seen.has(s) && seen.add(s)).map((s) => scripts.get(s)!);
  return seen;
};

/** Sentences an API, type or lint rule might carry instead of prose, with the code they name. */
export const orders = (md: string) =>
  md.split("\n").map((text, i) => ({ line: i + 1, text: text.replace(/^[\s>*#\d.-]+/, "").trim() }))
    .filter(({ text }) => /\b(never|don'?t|do not|always|avoid|must(n'?t)?|forbidden|banned)\b/i.test(text) && /`[^`]+`/.test(text))
    .map((o) => ({
      ...o, kind: BAN.test(o.text) ? ("ban" as const) : ("must" as const),
      tokens: [...new Set([...o.text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim()))].filter((t) => t.length >= 3 && t.length <= 60 && !NOT_CODE.test(t)).slice(0, 4),
    }));

/** How often a token stands in a line as a whole word: `moment` is not in `momentum`. */
export const timesIn = (text: string, token: string) => {
  let n = 0;
  for (let at = text.indexOf(token); at >= 0; at = text.indexOf(token, at + token.length))
    if (!/\w/.test(text[at - 1] ?? " ") && !/\w/.test(text[at + token.length] ?? " ")) n++;
  return n;
};

export const repeats = (files: { path: string; text: string }[]) => {
  const seen = new Map<string, Set<string>>();
  for (const f of files) for (const l of f.text.split("\n")) {
    const k = l.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
    if (k.length >= 50) seen.set(k, (seen.get(k) ?? new Set()).add(f.path));
  }
  return [...seen].filter(([, s]) => s.size > 1).map(([text, s]) => ({ text, files: [...s] }));
};

export type Call = { tool: string; path: string; query: string };
/** The tool calls in one Claude Code session log, in order. Only paths and search patterns are kept. */
export const toolCalls = (jsonl: string): Call[] =>
  jsonl.split("\n").flatMap((l) => {
    if (!l.includes('"tool_use"')) return [];
    let o: any;
    try { o = JSON.parse(l); } catch { return []; }
    if (o.type !== "assistant" || !Array.isArray(o.message?.content)) return [];
    return o.message.content.filter((x: any) => x.type === "tool_use").map((x: any) => ({ tool: String(x.name), path: String(x.input?.file_path ?? x.input?.notebook_path ?? x.input?.path ?? ""), query: String(x.input?.pattern ?? "") }));
  });

/** What a session read and searched for before it first edited the file. null when it never edited it. */
export const readsBefore = (calls: Call[], isTarget: (path: string) => boolean) => {
  const at = calls.findIndex((c) => /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(c.tool) && isTarget(c.path));
  if (at < 0) return null;
  const before = calls.slice(0, at);
  return {
    read: [...new Set(before.filter((c) => c.tool === "Read" && c.path && !isTarget(c.path)).map((c) => c.path))],
    searched: [...new Set(before.filter((c) => /^(Grep|Glob)$/.test(c.tool) && c.query).map((c) => c.query))],
    sawTarget: before.some((c) => c.tool === "Read" && isTarget(c.path)),
  };
};

// ---------- Reading the repository ----------

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const slash = (p: string) => p.replaceAll("\\", "/").replace(/\/$/, "");
/** Where Claude Code keeps this folder's session logs: the path with every other character turned into "-". */
const logDir = (root: string) => {
  const base = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects"), want = root.replace(/[^A-Za-z0-9]/g, "-").toLowerCase();
  try { const found = readdirSync(base).find((d) => d.toLowerCase() === want); return found ? join(base, found) : null; } catch { return null; }
};
const logsIn = (dir: string | null) => {
  try { return dir ? (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".jsonl")).map((f) => join(dir, f)) : []; } catch { return []; }
};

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
  const json = (p: string) => { try { return JSON.parse(read(p)); } catch { return null; } };
  const list = (...a: string[]) => git("ls-files", "-z", ...a).split("\0").filter(Boolean);
  const files = list(), loose = list("--others", "--exclude-standard");
  // Ignored instruction files (CLAUDE.local.md and the like) still reach the agent on this machine.
  const hidden = list("--others", "--ignored", "--exclude-standard", "--directory").filter((f) => !f.endsWith("/") && RULES.test(f) && !MADE.test(f));
  const notes: string[] = [];
  if (git("rev-parse", "--is-shallow-repository").trim() === "true") notes.push("Shallow clone: history, growth and churn are incomplete. Run `git fetch --unshallow` first.");

  // 1. Suppressions now, and the same search on the commit from `days` ago.
  const args = KINDS.flatMap((k) => [k.find].flat().flatMap((f) => ["-e", f])), spec = ["--", ...EXTS.map((e) => `*.${e}`)];
  const search = (rev: string) => countKinds(parseGrep(git("grep", "-nzIF", ...args, ...(rev ? [rev] : []), ...spec), rev));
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

  // Baseline files hide violations without a comment. Count them then and now, and add them to their rules.
  const baselines = files.filter((f) => /(^|\/)(eslint-suppressions\.json|\.rubocop_todo\.yml|phpstan-baseline\.neon|detekt-baseline[^/]*\.xml|lint-baseline\.xml|[^/]*mypy[^/]*baseline[^/]*)$/.test(f))
    .map((path) => ({ path, ...hiddenIn(path, read(path)), before: old ? hiddenIn(path, git("show", `${old}:${path}`).replace(/\r/g, "")).entries : null }));
  const silenced: Record<string, { count: number; hidden: number; files: Set<string>; at: string }> = {};
  for (const [kind, hits] of Object.entries(now)) for (const h of hits) for (const rule of rulesOf(h.text)) {
    const e = (silenced[`${kind}: ${rule}`] ??= { count: 0, hidden: 0, files: new Set(), at: `${h.path}:${h.line}` });
    e.count++; e.files.add(h.path);
  }
  for (const b of baselines) for (const [rule, n] of Object.entries(b.rules)) (silenced[`eslint-disable: ${rule}`] ??= { count: 0, hidden: 0, files: new Set(), at: b.path }).hidden += n;
  const silencedRules = Object.entries(silenced).map(([rule, e]) => ({ rule, count: e.count, hidden: e.hidden, files: e.files.size, at: e.at })).sort((a, b) => b.count + b.hidden - (a.count + a.hidden)).slice(0, 15);

  // 2. History: what changes most, what had to be repaired, and which commits an agent signed.
  const commits = parseLog(git("log", `--since=${days}.days.ago`, "--no-merges", "--name-only", "--format=%x01%h%x02%ct%x02%as%x02%an <%ae>%x02%(trailers:key=Co-Authored-By,valueonly,separator=%x03)%x02%s%x04"));
  const churn: Record<string, number> = {}, fixed: Record<string, number> = {}, areas: Record<string, number> = {}, live = new Set(files);
  for (const c of commits) {
    const touched = new Set<string>();
    for (const p of c.paths) if (live.has(p) && !LOCK.test(p) && !MADE.test(p) && CODE.test(p)) { churn[p] = (churn[p] ?? 0) + 1; if (FIX.test(c.subject)) fixed[p] = (fixed[p] ?? 0) + 1; touched.add(dirname(p)); }
    touched.forEach((a) => (areas[a] = (areas[a] ?? 0) + 1));
  }
  const rank = (o: Record<string, number>, n: number) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([path, commits]) => ({ path, commits }));
  const repairs = commits.filter((c) => isRepair(c.subject)).map((c) => ({ ...c, paths: c.paths.filter((p) => CODE.test(p)).slice(0, 4) }));
  const second = followUps(commits);
  const agents = {
    commits: commits.filter((c) => c.agent).length,
    fixes: commits.filter((c) => FIX.test(c.subject) || isRepair(c.subject)).length,
    followUps: second.length, followUpsOfAgent: second.filter((s) => s.of.agent).length,
    list: second.slice(0, 25).map((s) => ({ hash: s.fix.hash, date: s.fix.date, subject: s.fix.subject, days: s.days, of: s.of.hash, ofSubject: s.of.subject, ofAgent: s.of.agent, paths: s.paths.slice(0, 4) })),
    logs: logsIn(logDir(root)).length,
  };

  // 3. Agent instructions.
  const { paths, tails } = index([...files, ...loose]);
  const packages = files.filter((f) => /(^|\/)package\.json$/.test(f) && !MADE.test(f)).map((f) => ({ path: f, ...(json(f) ?? {}) }));
  const scripts = new Map<string, string>();
  for (const p of packages) for (const [k, v] of Object.entries<string>(p.scripts ?? {})) scripts.set(k, `${scripts.get(k) ?? ""}\n${v}`);
  const state = (f: string) => (live.has(f) ? "tracked" : hidden.includes(f) ? "ignored" : "untracked");
  const ruleFiles = [...files, ...loose, ...hidden].filter((f) => RULES.test(f) && !MADE.test(f)).map((path) => ({ path, text: read(path) }));
  const ignored = (refs: string[]) => {
    const q = Bun.spawnSync(["git", "-C", root, "check-ignore", "--stdin"], { stdin: Buffer.from(refs.join("\n")) });
    return new Set(q.stdout.toString().split("\n"));
  };
  // An import is read from the file that names it. `~/` is the user's home, outside the repo.
  const imported = (ref: string, from: string) => (ref.startsWith("~/") ? join(homedir(), ref.slice(2)) : join(root, posix.normalize(posix.join(posix.dirname(from), ref))));
  const loaded = (path: string, text: string, seen = new Set<string>()): number =>
    words(text) + importsIn(text).map((i) => imported(i.ref, path)).filter((abs) => existsSync(abs) && !seen.has(abs) && seen.add(abs) && seen.size < 30)
      .reduce((n, abs) => n + loaded(slash(abs).startsWith(slash(root) + "/") ? slash(abs).slice(slash(root).length + 1) : path, readFileSync(abs, "utf8"), seen), 0);
  const instructions = ruleFiles.map(({ path, text }) => ({
    path, words: words(text), loaded: loaded(path, text), load: loadOf(path, text), state: state(path),
    changed: git("log", "-1", "--format=%as", "--", path).trim() || null,
    deadPaths: pathsIn(text).filter((r) => (r.link || /\.[a-z]+$|\/$/i.test(r.ref) || paths.has(r.ref.split("/")[0]!)) && !isKnown(r.ref, path, paths, tails) && !existsSync(join(root, r.ref)) && !existsSync(join(root, dirname(path), r.ref))),
    deadImports: importsIn(text).filter((i) => !existsSync(imported(i.ref, path))),
    deadScripts: packages.length ? scriptsIn(text).filter((s) => !scripts.has(s)) : [],
    orders: orders(text),
  })).map((i) => {
    // Build output and other ignored paths come and go: not evidence of a stale rule.
    const near = (ref: string) => posix.join(posix.dirname(i.path), ref), skip = ignored(i.deadPaths.flatMap((d) => [d.ref, near(d.ref)]).filter((x) => !x.startsWith("..")));
    return { ...i, deadPaths: i.deadPaths.filter((d) => !/(^|\/)node_modules\//.test(d.ref) && !skip.has(d.ref) && !skip.has(near(d.ref))) };
  }).sort((a, b) => b.loaded - a.loaded);

  // Rules a search can check: is the code a rule names in the code, when the rule was written and now?
  const grepTokens = (tokens: string[], rev = "") => {
    const out = new Map<string, { n: number; files: Set<string> }>();
    if (!tokens.length) return out;
    // One pattern with every token in it, and whole words counted here. Measured on a 1,000-file repo:
    // 76 separate -e patterns took git 43 seconds, the same tokens as one pattern took 0.3.
    const any = tokens.map((t) => t.replace(/[.[\]{}()*+?^$|\\]/g, "\\$&")).join("|");
    for (const l of git("grep", "-zIE", "-e", any, ...(rev ? [rev] : [])).split("\n")) {
      const cut = l.indexOf("\0"), path = l.slice(rev ? rev.length + 1 : 0, cut), text = l.slice(cut + 1);
      if (cut < 0 || RULES.test(path) || /\.(mdx?|mdc|txt)$/i.test(path) || MADE.test(path) || LOCK.test(path)) continue;
      for (const t of tokens) {
        const n = timesIn(text, t);
        if (!n) continue;
        const e = out.get(t) ?? { n: 0, files: new Set<string>() };
        e.n += n; e.files.add(path); out.set(t, e);
      }
    }
    return out;
  };
  const checkable = instructions.flatMap((i) => {
    const born = new Map<number, string>();
    if (i.state === "tracked" && i.orders.length) for (const m of git("blame", "--porcelain", "--", i.path).matchAll(/^([0-9a-f]{40}) \d+ (\d+)/gm)) if (!/^0+$/.test(m[1]!)) born.set(Number(m[2]), m[1]!);
    return i.orders.map((o) => ({ file: i.path, ...o, rev: born.get(o.line) ?? null, tokens: o.tokens.filter((t) => !(PATHLIKE.test(t) && isKnown(t.replace(/:\d+(-\d+)?$/, ""), i.path, paths, tails))) })).filter((o) => o.tokens.length);
  });
  const hitsNow = grepTokens([...new Set(checkable.flatMap((o) => o.tokens))].slice(0, 300));
  // One search per commit that wrote a rule. Keep to the 15 commits that wrote the most rules.
  const revs = [...new Set(checkable.map((o) => o.rev).filter(Boolean) as string[])].map((rev) => ({ rev, n: checkable.filter((o) => o.rev === rev).length })).sort((a, b) => b.n - a.n).slice(0, 15);
  const hitsThen = new Map(revs.map(({ rev }) => [rev, { date: git("log", "-1", "--format=%as", rev).trim(), hits: grepTokens([...new Set(checkable.filter((o) => o.rev === rev).flatMap((o) => o.tokens))], rev) }]));
  const ruleChecks = checkable.map((o) => {
    const was = o.rev ? hitsThen.get(o.rev) : undefined;
    return { file: o.file, line: o.line, kind: o.kind, text: o.text, written: was?.date ?? null, tokens: o.tokens.map((t) => ({ token: t, now: hitsNow.get(t)?.n ?? 0, files: hitsNow.get(t)?.files.size ?? 0, then: was ? (was.hits.get(t)?.n ?? 0) : null })) };
  });

  // 4. Gates, and whether anything enforces them.
  const has = (re: RegExp) => files.filter((f) => re.test(f) && !MADE.test(f));
  const deps = new Map(packages.flatMap((p) => Object.entries<string>({ ...p.dependencies, ...p.devDependencies })));
  const manifests = has(/(^|\/)(pyproject\.toml|requirements[^/]*\.txt|Cargo\.toml|go\.mod|pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json)$/);
  const other = manifests.map(read).join("\n");
  const uses = (...n: string[]) => n.filter((x) => deps.has(x) || other.includes(x));
  const ci = has(/^\.github\/workflows\/.+\.ya?ml$|^\.gitlab-ci\.yml$|^\.gitlab\/.+\.ya?ml$|^azure-pipelines\.yml$|^\.circleci\/config\.yml$|^Jenkinsfile$/);
  const lint = has(/(^|\/)(eslint\.config\.[cm]?[jt]s|\.eslintrc[^/]*|biome\.jsonc?|\.?oxlintrc\.json|ruff\.toml|\.ruff\.toml|\.golangci\.ya?ml|clippy\.toml|\.rubocop\.yml|phpstan\.neon[^/]*)$/);
  const ciText = ci.map(read).join("\n"), reached = reach(ciText, scripts), ciAll = [ciText, ...[...reached].map((s) => scripts.get(s)!)].join("\n");
  const isCheck = (s: string) => /^(lint|typecheck|type-check|tsc|check|test|e2e|verify|format|fmt)(:|$)/.test(s);
  // Ways a gate is switched off without a comment in the code.
  const softened: { where: string; what: string }[] = [];
  const soft = (where: string, re: RegExp, what: (n: number, names: string[]) => string) => {
    const m = [...read(where).matchAll(re)];
    if (m.length) softened.push({ where, what: what(m.length, [...new Set(m.map((x) => x[1] ?? ""))].filter(Boolean)) });
  };
  for (const f of lint) soft(f, /["']?([@\w/-]+)["']?\s*:\s*\[?\s*["']off["']/g, (n, names) => `${n} rules set to "off": ${names.slice(0, 6).join(", ")}${names.length > 6 ? " and more" : ""}`);
  for (const f of has(/(^|\/)next\.config\.[cm]?[jt]s$/)) soft(f, /\b(ignoreBuildErrors|ignoreDuringBuilds)\s*:\s*true/g, (_, names) => `${names.join(" and ")}: the build passes with errors`);
  for (const f of has(/(^|\/)tsconfig[^/]*\.json$/)) soft(f, /"(strict|noImplicitAny|strictNullChecks)"\s*:\s*false/g, (_, names) => `${names.join(", ")} switched off`);
  for (const f of ci) soft(f, /continue-on-error:\s*true|\|\|\s*true\b/g, (n) => `${n} steps that can fail without failing the run (continue-on-error, || true)`);
  for (const p of packages) soft(p.path, /--no-verify|--passWithNoTests|\|\|\s*true\b/g, (n) => `${n} scripts that skip or forgive a check (--no-verify, --passWithNoTests, || true)`);
  const types = has(/(^|\/)(tsconfig[^/]*\.json|mypy\.ini|pyrightconfig\.json)$/).map((path) => {
    const text = read(path), strict = /"strict"\s*:\s*true|strict\s*=\s*true/i.test(text), base = /"extends"\s*:\s*\[?\s*"([^"]+)"/.exec(text)?.[1];
    return { path, strict: strict ? "strict" : base ? `strict not set here, extends ${base}` : "" };
  });
  const unusedText = [...ci, ...has(/(^|\/)(eslint\.config\.[cm]?[jt]s|\.eslintrc[^/]*|pyproject\.toml|mypy\.ini|ruff\.toml|package\.json)$/)].map(read).join("\n");
  const eslint = Number(/\d+/.exec(deps.get("eslint") ?? "")?.[0] ?? 0);
  // Names only. The values in these files can hold tokens.
  const agentConfig = [".claude/settings.json", ".claude/settings.local.json", ".mcp.json", ".cursor/mcp.json"].flatMap((f) => {
    const o = json(f);
    if (!o) return [];
    const hooks = Object.keys(o.hooks ?? {}), servers = Object.keys(o.mcpServers ?? {}), shared = live.has(f) ? "" : " (not committed)";
    return [`${f}${shared}: ${[hooks.length ? `hooks on ${hooks.join(", ")}` : "", servers.length ? `MCP servers ${servers.join(", ")}` : "", o.permissions ? "permissions" : ""].filter(Boolean).join("; ") || "no hooks or servers"}`];
  });
  let env: string[] = [];
  try { env = readdirSync(root).filter((f) => /^\.env/.test(f)).map((f) => `${f} (${live.has(f) ? (/(example|sample|template)/.test(f) ? "committed" : "COMMITTED: check it holds no secrets") : "local"})`); } catch {}
  const locks = files.filter((f) => !f.includes("/") && /^(package-lock\.json|bun\.lockb?|pnpm-lock\.yaml|yarn\.lock)$/.test(f));
  if (locks.length > 1) notes.push(`More than one JavaScript lockfile at the root (${locks.join(", ")}): an agent can't tell which package manager is the real one.`);
  const gates = {
    ci, lint, types,
    enforced: ci.length ? { lint: GATES.lint.test(ciAll), types: GATES.types.test(ciAll), tests: GATES.tests.test(ciAll) } : null,
    ciScripts: [...reached], notInCi: ci.length ? [...scripts.keys()].filter((s) => isCheck(s) && !reached.has(s)) : [],
    softened,
    hooks: has(/^(\.husky\/|\.pre-commit-config\.yaml|lefthook\.ya?ml|hk\.pkl)/),
    unusedSuppressions: [
      /report-unused-disable|reportUnusedDisableDirectives|warn_unused_ignores|unused-allow|RUF100/.test(unusedText) ? "yes, set in config"
        : eslint >= 9 && lint.some((f) => /eslint\.config\./.test(f)) ? "comments only as a warning (the ESLint 9 default), which fails CI only when set to error or run with --max-warnings 0" : "",
      baselines.some((b) => /eslint-suppressions\.json$/.test(b.path)) && !/pass-on-unpruned-suppressions/.test(unusedText) ? "unused baseline entries fail the ESLint run" : "",
    ].filter(Boolean).join("; ") || "no sign of it",
    tests: files.filter((f) => TEST.test(f) && CODE.test(f)).length,
    runtime: uses("@playwright/test", "playwright", "cypress", "puppeteer", "webdriverio", "detox", "maestro", "selenium", "testcontainers"),
    drivers: git("grep", "-lzIE", DRIVER, ...spec).split("\0").filter((f) => f && !MADE.test(f)),
    property: uses("fast-check", "hypothesis", "proptest", "quickcheck", "jqwik", "kani"),
    formal: has(/\.(tla|als|dfy|lean|thy)$/),
    observe: uses("@opentelemetry/api", "@opentelemetry/sdk-node", "opentelemetry", "@sentry/node", "@sentry/nextjs", "@sentry/react", "sentry-sdk", "dd-trace", "posthog-js"),
    run: packages.flatMap((p) => Object.keys(p.scripts ?? {}).filter((s) => /^(dev|start|serve|preview|test|e2e|lint|typecheck|check|verify)(:|$)/.test(s)).map((s) => `${p.path.replace(/\/?package\.json$/, "") || "."}: ${s}`)),
    agentConfig, env,
  };

  // 5. Where states and edge cases live. Server code first: a component named after a state is mostly drawing.
  const risky = files.filter((f) => CODE.test(f) && !TEST.test(f) && !MADE.test(f) && isStateful(f))
    .map((path) => ({ path, commits: churn[path] ?? 0, lines: read(path).split("\n").length }))
    .filter((r) => r.lines >= 40).sort((a, b) => Number(UI.test(a.path)) - Number(UI.test(b.path)) || b.commits * b.lines - a.commits * a.lines).slice(0, 15);

  return {
    root, days, commit: git("rev-parse", "--short", "HEAD").trim(), files: files.length, code: code.length, past: past && { commit: past.commit, date: past.date, code: past.files.length }, commits: commits.length, notes,
    suppressions, silencedRules, baselines, hotFiles: rank(churn, 15), hotAreas: rank(areas, 10), fixedFiles: rank(fixed, 10), repairs: { count: repairs.length, list: repairs.slice(0, 25) }, agents,
    instructions, ruleChecks, repeats: repeats(ruleFiles).slice(0, 20), gates, risky,
  };
}

/** What each session read before it first edited `file`, from the session logs of this folder. */
export function trace(dir: string, file: string) {
  const top = Bun.spawnSync(["git", "-C", dir, "rev-parse", "--show-toplevel"]).stdout.toString().trim();
  if (!top) throw new Error(`${dir} is not a git repository`);
  const root = slash(top).toLowerCase(), target = slash(file).toLowerCase().replace(/^\.\//, "");
  const inside = (p: string) => slash(p).toLowerCase().startsWith(root + "/");
  const rel = (p: string) => (inside(p) ? slash(p).slice(root.length + 1) : slash(p));
  const isTarget = (p: string) => rel(p).toLowerCase() === target || slash(p).toLowerCase() === target;
  const logs = logsIn(logDir(top));
  const sessions = logs.flatMap((log) => {
    let text = "";
    try { text = readFileSync(log, "utf8"); } catch {}
    const found = readsBefore(toolCalls(text), isTarget), date = /"timestamp":"(\d{4}-\d\d-\d\d)/.exec(text)?.[1] ?? "?";
    return found ? [{ date, session: slash(log).split("/").at(-1)!.replace(/\.jsonl$/, "").slice(0, 14), read: found.read.filter(inside).map(rel), searched: found.searched, sawTarget: found.sawTarget }] : [];
  }).sort((a, b) => b.date.localeCompare(a.date));
  const count: Record<string, number> = {};
  for (const s of sessions) for (const p of s.read) count[p] = (count[p] ?? 0) + 1;
  return { file, logs: logs.length, sessions, read: Object.entries(count).sort((a, b) => b[1] - a[1]).map(([path, n]) => ({ path, sessions: n })) };
}

const cell = (s: string) => s.replaceAll("|", "\\|").slice(0, 160);
const rows = (head: string[], body: (string | number)[][]) =>
  body.length ? [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...body.map((r) => `| ${r.map((c) => cell(String(c))).join(" | ")} |`)] : ["None found."];

export function traceReport(t: ReturnType<typeof trace>) {
  const o = [`# What agents read before they edited ${t.file}`, ""];
  if (!t.logs) return [...o, "No Claude Code session logs were found for this folder. Other agents keep theirs elsewhere: replay the task in a fresh session and watch what it opens."].join("\n");
  o.push(`${t.sessions.length} of ${t.logs} session logs edited it. Paths and search patterns only; the conversation is not read out. A file read here is a lead: open it and look for the pattern that was copied.`, "");
  if (!t.sessions.length) return o.join("\n");
  o.push("Read first, across those sessions:", "", ...rows(["File", "Sessions"], t.read.slice(0, 25).map((r) => [r.path, r.sessions])), "", "Each session, newest first:", "");
  for (const s of t.sessions.slice(0, 15)) o.push(`- **${s.date}** (${s.session})${s.sawTarget ? "" : ", edited it without reading it first"}. Searched: ${s.searched.slice(0, 8).map((q) => `\`${q}\``).join(", ") || "nothing"}. Read: ${s.read.slice(0, 12).join(", ") || "nothing else"}${s.read.length > 12 ? ` and ${s.read.length - 12} more` : ""}`);
  return o.join("\n");
}

export function report(a: ReturnType<typeof audit>) {
  const o: string[] = [], p = (...s: string[]) => o.push(...s);
  const table = (head: string[], body: (string | number)[][]) => p(...rows(head, body));
  p(`# What agents inherit at ${a.commit}`, "", `${a.code} code files of ${a.files}, ${a.commits} commits in the last ${a.days} days. Counts are leads: open the files before you repeat them.`);
  a.notes.forEach((n) => p("", `> ${n}`));
  p("", "## 1. Suppressions and escape hatches", "");
  if (a.past) p(`Compared with ${a.past.commit} (${a.past.date}), when there were ${a.past.code} code files. "Per 1,000" is per 1,000 files of that language: a count that only grows with the code is not spreading.`, "");
  table(["Kind", "Now", "In tests", "Files", "No reason given", "Before", "Per 1,000: before → now", "Most in"], a.suppressions.map((s) => [s.name, s.count, s.inTests, s.files, s.noReason ?? "", s.before ?? "?", `${s.rateBefore ?? "?"} → ${s.rate ?? "?"}`, s.top.slice(0, 3).map((t) => `${t.path}:${t.line} (${t.n})`).join(", ")]));
  p("", "Rules silenced most, in comments and in baseline files together:", "");
  table(["Rule", "In comments", "Hidden in a baseline", "Files with a comment", "For example"], a.silencedRules.map((r) => [r.rule, r.count, r.hidden, r.files, r.at]));
  p("", "Baseline files, which hide violations without a comment:", "");
  table(["File", "Hidden before", "Hidden now", "Mostly"], a.baselines.map((b) => [b.path, b.before ?? "?", b.entries, Object.entries(b.rules).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, n]) => `${k} (${n})`).join(", ")]));
  p("", "## 2. Where the work happens", "", "Busiest files:", "");
  table(["File", "Commits"], a.hotFiles.map((f) => [f.path, f.commits]));
  p("", "Files most often in a commit that starts with \"fix\":", "");
  table(["File", "Fix commits"], a.fixedFiles.map((f) => [f.path, f.commits]));
  p("", "Busiest folders:", "");
  table(["Folder", "Commits"], a.hotAreas.map((f) => [f.path, f.commits]));
  const g = a.agents;
  p("", `Commits signed by a coding agent (author or co-author): ${g.commits} of ${a.commits}. Session logs on this machine for this folder: ${g.logs}${g.logs ? " (use `--trace <file>` to see what a session read before it edited a file)" : ""}.`);
  p("", `Second attempts: ${g.followUps} of ${g.fixes} fix commits changed a file again within 7 days of an earlier commit. ${g.followUpsOfAgent} of those earlier commits were signed by an agent. A busy file gets fixed soon after any change, so read the pair before you call it a repair.`, "");
  table(["Fix", "Date", "Subject", "Days after", "Earlier commit", "Signed by an agent", "Files"], g.list.map((r) => [r.hash, r.date, r.subject, r.days, `${r.of} ${r.ofSubject}`.slice(0, 70), r.ofAgent ? "yes" : "no", r.paths.join(", ")]));
  p("", `Commits whose subject says repair (revert, again, regression): ${a.repairs.count}`, "");
  table(["Commit", "Date", "Subject", "Code files"], a.repairs.list.map((r) => [r.hash, r.date, r.subject, r.paths.join(", ")]));
  p("", "## 3. Agent instructions", "", "Personal files outside the repository (such as `~/.claude/CLAUDE.md`) also reach the agent. They are not read here.", "");
  table(["File", "Loaded", "Words", "With imports", "Last changed", "Orders with code in them", "Missing paths", "Missing scripts"], a.instructions.map((i) => [i.path + (i.state === "tracked" ? "" : ` (${i.state})`), i.load, i.words, i.loaded, i.changed ?? "never committed", i.orders.length, i.deadPaths.length + i.deadImports.length, i.deadScripts.length]));
  const dead = a.instructions.flatMap((i) => [...i.deadImports.map((d) => [`${i.path}:${d.line}`, `import \`@${d.ref}\`: the file it loads is gone`]), ...i.deadPaths.map((d) => [`${i.path}:${d.line}`, d.ref]), ...i.deadScripts.map((s) => [i.path, `script \`${s}\``])]);
  p("", `Mentions of things that don't seem to exist: ${dead.length}`, "");
  table(["Where", "What"], dead.slice(0, 40));
  type Check = (typeof a.ruleChecks)[number];
  // A word in a fifth of the code files says nothing about one rule.
  const common = Math.max(10, a.code / 5), told = (c: Check) => c.tokens.filter((t) => (t.now || t.then) && t.files <= common);
  const seen = (c: Check) => c.tokens.some((t) => t.now || t.then), most = (c: Check) => Math.max(0, ...told(c).map((t) => t.now));
  const where = (l: Check[]) => `${l.slice(0, 8).map((c) => `${c.file}:${c.line}`).join(", ")}${l.length > 8 ? ` and ${l.length - 8} more` : ""}`;
  const found = a.ruleChecks.filter((c) => told(c).length).sort((x, y) => Number(x.kind === "must") - Number(y.kind === "must") || most(y) - most(x));
  p("", `Rules a search can check: ${a.ruleChecks.length}. For each, the code it names, counted as whole words when the rule was written and now. A ban whose code is still there, or has grown, is a rule being ignored, or a word that means something else there: open the hits. Words found in more than a fifth of the code files are left out. "?" means the rule's first commit was not searched.`, "");
  table(["Rule", "Kind", "Written", "In the code: then → now (files)", "Says"], found.slice(0, 25).map((c) => [`${c.file}:${c.line}`, c.kind, c.written ?? "?", told(c).map((t) => `\`${t.token}\` ${t.then ?? "?"} → ${t.now} (${t.files})`).join(", "), c.text.replaceAll("`", "").slice(0, 90)]));
  const held = a.ruleChecks.filter((c) => c.kind === "ban" && !seen(c)), unused = a.ruleChecks.filter((c) => c.kind === "must" && !seen(c));
  if (held.length) p("", `Bans whose code is nowhere in the repository now: ${where(held)}. The ban holds, or its words differ from the code. Either way a check could carry it.`);
  if (unused.length) p("", `Orders to use something that the code never uses, so they may be stale: ${where(unused)}`);
  p("", `Sentences repeated in more than one instruction file: ${a.repeats.length}`, "");
  table(["Sentence", "Files"], a.repeats.map((r) => [r.text, r.files.join(", ")]));
  const list = (l: string[], max = 12) => (l.length ? l.slice(0, max).join(", ") + (l.length > max ? ` and ${l.length - max} more` : "") : "none");
  const gt = a.gates, yes = (b: boolean) => (b ? "yes" : "NO");
  p("", "## 4. Gates, hands and eyes", "", `- CI: ${list(gt.ci)}`,
    `- What CI runs, from its commands and the scripts they call: ${gt.enforced ? `lint ${yes(gt.enforced.lint)}, type check ${yes(gt.enforced.types)}, tests ${yes(gt.enforced.tests)}` : "there is no CI"}`,
    `- Scripts CI reaches: ${list(gt.ciScripts, 24)}`, `- Check scripts CI never runs: ${list(gt.notInCi, 24)}`,
    `- Lint config: ${list(gt.lint)}`, `- Type config: ${list(gt.types.map((t) => `${t.path}${t.strict ? ` (${t.strict})` : ""}`))}`, `- Local hooks: ${list(gt.hooks)}`,
    `- Unused suppressions reported: ${gt.unusedSuppressions}`, `- Test files: ${gt.tests}`, `- Tools that drive the running software: ${list(gt.runtime)}`, `- Code that drives a browser or device itself: ${list(gt.drivers, 8)}`,
    `- Property-based testing: ${list(gt.property)}`, `- Formal models: ${list(gt.formal)}`, `- Telemetry: ${list(gt.observe)}`, `- Scripts to run or check it: ${list(gt.run, 24)}`,
    `- Agent config: ${list(gt.agentConfig)}`, `- Env files, names only: ${list(gt.env)}. Read what they point at before you start the software.`);
  p("", "Gates switched off or softened in config, where no comment in the code shows it:", "");
  table(["Where", "What"], gt.softened.map((s) => [s.where, s.what]));
  p("", "## 5. Likely homes of hard states", "", "Chosen by file name, size and churn, server code first. Read them before you pick one.", "");
  table(["File", "Lines", "Commits"], a.risky.map((r) => [r.path, r.lines, r.commits]));
  return o.join("\n");
}

if (import.meta.main) {
  const argv = Bun.argv.slice(2), value = (flag: string) => { const at = argv.indexOf(flag); return at >= 0 ? argv[at + 1] : undefined; };
  const days = value("--days") === undefined ? 180 : Number(value("--days")), file = value("--trace");
  if (!Number.isInteger(days) || days < 1) { console.error("--days needs a whole number of days"); process.exit(2); }
  if (argv.includes("--trace") && !file) { console.error("--trace needs a file path"); process.exit(2); }
  const dir = argv.find((x, i) => !x.startsWith("--") && !["--days", "--trace"].includes(argv[i - 1] ?? "")) ?? ".";
  try {
    const out = file ? trace(dir, file) : audit(dir, days);
    console.log(argv.includes("--json") ? JSON.stringify(out, null, 2) : file ? traceReport(out as ReturnType<typeof trace>) : report(out as ReturnType<typeof audit>));
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}

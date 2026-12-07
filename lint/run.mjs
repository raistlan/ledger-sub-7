#!/usr/bin/env node
// Lint runner: runs every check on a set of files and applies the baseline ratchet.
//
//   node lint/run.mjs --files <path>...   working-tree files (PostToolUse hook). Never writes.
//   node lint/run.mjs --staged            staged content (pre-commit). Lowers the baseline
//                                         when violations were fixed, and stages it.
//   node lint/run.mjs --all [--write]     every tracked file. --write saves lowered counts.
//
// Checks: every ast-grep rule in lint/rules/ (one file per rule; id = check name)
// plus no-suppression-comment (lint/lib/suppressions.mjs).
// Baseline: lint/baseline.json, { [check]: { [file]: count } }. Counts may only
// go down. Raising one is owner-only: L7_BASELINE_GROW=1. Agents must never set it.
//
// Exit: 0 clean, 1 violations or ratchet failure, 2 the runner itself broke.
// Tests: npm run lint:test
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyRatchet, normalize } from "./lib/ratchet.mjs";
import * as suppressions from "./lib/suppressions.mjs";

const T0 = performance.now();
const BASELINE = "lint/baseline.json";
const RULES_DIR = "lint/rules";
// Checks whose counts other tools feed into the same baseline. Their keys are
// not files, so this runner never compares them; it only must not call them orphans.
//   pytest-warnings: scripts/infra-test.sh, via .githooks/lib/infra-report.mjs
const EXTERNAL_CHECKS = ["pytest-warnings"];

class RunnerError extends Error {}

function git(args, opts = {}) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20, ...opts });
}

const ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();

// --- Arguments -------------------------------------------------------------------

function parseArgs(argv) {
  const [mode, ...rest] = argv;
  if (mode === "--staged") return { mode: "staged" };
  if (mode === "--all") return { mode: "all", write: rest.includes("--write") };
  if (mode === "--files") return { mode: "files", files: rest };
  throw new RunnerError("usage: node lint/run.mjs --files <path>... | --staged | --all [--write]");
}

// --- What to lint ------------------------------------------------------------------

/** Repo-relative POSIX path, or null if outside the repo. */
function relative(p) {
  const rel = path.relative(ROOT, path.resolve(p));
  return rel.startsWith("..") || path.isAbsolute(rel) ? null : rel.split(path.sep).join("/");
}

/** Staged changes: scope (paths as they will be after the commit, plus deletions) and renames. */
function stagedChanges() {
  const fields = git(["diff", "--cached", "--name-status", "-M", "-z"]).split("\0").filter(Boolean);
  const scope = [];
  const present = [];
  const renames = {};
  for (let i = 0; i < fields.length; ) {
    const status = fields[i++];
    if (status.startsWith("R") || status.startsWith("C")) {
      const from = fields[i++];
      const to = fields[i++];
      if (status.startsWith("R")) renames[to] = from;
      scope.push(to);
      present.push(to);
    } else {
      const file = fields[i++];
      scope.push(file);
      if (status !== "D") present.push(file);
    }
  }
  return { scope, present, renames };
}

/**
 * Write the staged versions of `files`, plus the lint config and rules as staged,
 * into a temp dir. Checks then run there, so partly staged files are judged on
 * exactly what is being committed.
 */
function materializeIndex(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "l7-lint-"));
  const config = git(["ls-files", "-z", "--", "sgconfig.yml", RULES_DIR]).split("\0").filter(Boolean);
  const all = [...new Set([...files, ...config])];
  if (all.length) git(["checkout-index", "-z", "--stdin", `--prefix=${dir}/`], { input: all.join("\0") });
  return dir;
}

// --- Checks ------------------------------------------------------------------------

function ruleIds(root) {
  const dir = path.join(root, RULES_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yml"))
    .map((f) => /^id:\s*(\S+)/m.exec(readFileSync(path.join(dir, f), "utf8"))?.[1])
    .filter(Boolean);
}

function astGrepBinary() {
  if (process.env.L7_AST_GREP) return process.env.L7_AST_GREP;
  const local = path.join(ROOT, "node_modules/.bin/ast-grep");
  if (existsSync(local)) return local;
  // In a git worktree without its own node_modules, use the main checkout's.
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
  const main = path.join(path.dirname(common), "node_modules/.bin/ast-grep");
  if (existsSync(main)) return main;
  throw new RunnerError("ast-grep not found. Run `npm install` in the repo root.");
}

/** [{ check, file, line, message, note }] from every ast-grep rule, for `files` under `root`. */
function runAstGrep(root, files) {
  if (!files.length || !existsSync(path.join(root, "sgconfig.yml"))) return [];
  const out = [];
  // Batch to stay well under argv limits.
  for (let i = 0; i < files.length; i += 500) {
    const r = spawnSync(astGrepBinary(), ["scan", "--json=stream", ...files.slice(i, i + 500)], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 << 20,
    });
    if (r.error) throw new RunnerError(`ast-grep failed to start: ${r.error.message}`);
    // Exit 1 just means error-severity matches were found; anything else with no output is a crash.
    if (r.status !== 0 && r.status !== 1) throw new RunnerError(`ast-grep exited ${r.status}:\n${r.stderr}`);
    for (const line of r.stdout.split("\n")) {
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      out.push({ check: m.ruleId, file: m.file, line: m.range.start.line + 1, message: m.message, note: m.note });
    }
  }
  return out;
}

function runSuppressions(root, files) {
  const out = [];
  for (const file of files) {
    if (!suppressions.inSuppressionScope(file)) continue;
    const full = path.join(root, file);
    if (!existsSync(full)) continue;
    for (const s of suppressions.findSuppressions(readFileSync(full, "utf8"))) {
      out.push({ check: suppressions.CHECK, file, line: s.line, message: `Suppression comment (${s.marker})`, note: `Fix: ${suppressions.FIX}` });
    }
  }
  return out;
}

const ruleFile = (check) =>
  check === suppressions.CHECK ? "lint/lib/suppressions.mjs" : `${RULES_DIR}/${check}.yml`;

// --- Output ------------------------------------------------------------------------

function report({ failures, orphans }, violations) {
  const lines = [];
  for (const f of failures) {
    const hits = violations.filter((v) => v.check === f.check && v.file === f.file);
    for (const v of hits) lines.push(`${v.file}:${v.line}  [${v.check}]  ${v.message}`);
    const note = hits[0]?.note?.trim();
    if (note) lines.push(...note.split("\n").map((l) => `  ${l}`));
    lines.push(`  Rule: ${ruleFile(f.check)}   (git log this file for history)`);
    if (f.allowed > 0) lines.push(`  Baseline allows ${f.allowed} here; found ${f.count}. Fix the new one(s).`);
    lines.push(
      "  Do not add suppression comments, edit lint/baseline.json, or loosen the rule.",
      "  If you think the rule is wrong, stop and ask the user.",
      "",
    );
  }
  for (const check of orphans) {
    lines.push(
      `${BASELINE}  baseline has entries for "${check}", but there is no check named "${check}".`,
      `  Fix: the rule was removed or renamed; delete its entries from ${BASELINE} (owner only).`,
      "",
    );
  }
  return lines.join("\n");
}

function logTiming(mode, files) {
  try {
    const ms = Math.round(performance.now() - T0);
    appendFileSync(path.join(ROOT, "lint/.timings.log"), JSON.stringify({ at: new Date().toISOString(), mode, files, ms }) + "\n");
  } catch {
    // Timing is diagnostics only; never fail a lint run over it.
  }
}

// --- Main --------------------------------------------------------------------------

function main(argv) {
  const args = parseArgs(argv);
  let root = ROOT;
  let scope;
  let present;
  let renames = {};
  let baselineText;
  let tmp;

  if (args.mode === "staged") {
    ({ scope, present, renames } = stagedChanges());
    if (!scope.length) return 0;
    tmp = root = materializeIndex(present);
    baselineText = spawnSync("git", ["show", `:${BASELINE}`], { cwd: ROOT, encoding: "utf8" }).stdout || "{}";
  } else {
    if (args.mode === "all") {
      scope = git(["ls-files", "-z"]).split("\0").filter(Boolean);
    } else {
      scope = args.files.map(relative).filter(Boolean);
    }
    present = scope.filter((f) => existsSync(path.join(ROOT, f)));
    baselineText = existsSync(path.join(ROOT, BASELINE)) ? readFileSync(path.join(ROOT, BASELINE), "utf8") : "{}";
  }

  try {
    const knownChecks = [...ruleIds(root), suppressions.CHECK, ...EXTERNAL_CHECKS];
    const violations = [...runAstGrep(root, present), ...runSuppressions(root, present)];
    const counts = {};
    for (const v of violations) {
      counts[v.check] ??= {};
      counts[v.check][v.file] = (counts[v.check][v.file] ?? 0) + 1;
    }

    const baseline = JSON.parse(baselineText);
    const result = applyRatchet({
      baseline,
      counts,
      scope,
      renames,
      knownChecks,
      allowGrowth: process.env.L7_BASELINE_GROW === "1",
    });

    const text = report(result, violations);
    if (text) process.stderr.write(text + "\n");
    for (const l of result.lowered) process.stderr.write(`baseline: ${l.file} ${l.check} ${l.from} → ${l.to}\n`);
    for (const g of result.grown) process.stderr.write(`baseline GROWN: ${g.file} ${g.check} ${g.from} → ${g.to}  (L7_BASELINE_GROW=1, owner only)\n`);

    const failed = result.failures.length || result.orphans.length;
    // Any difference counts: lowered, grown, or moved by a rename.
    const changed = JSON.stringify(result.baseline) !== JSON.stringify(normalize(baseline));
    const write = args.mode === "staged" || (args.mode === "all" && args.write);
    if (!failed && changed && write) {
      writeFileSync(path.join(ROOT, BASELINE), JSON.stringify(result.baseline, null, 2) + "\n");
      if (args.mode === "staged") git(["add", "--", BASELINE]);
    }
    logTiming(args.mode, scope.length);
    return failed ? 1 : 0;
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`[lint] ${err instanceof RunnerError ? err.message : err.stack}\n`);
  process.exitCode = 2;
}

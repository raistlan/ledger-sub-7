#!/usr/bin/env node
// Lint runner: runs every check on a set of files and applies the baseline ratchet.
//
//   node lint/run.mjs --files <path>...   working-tree files (PostToolUse hook). Never writes.
//   node lint/run.mjs --staged            staged content (pre-commit). Lowers the baseline
//                                         when violations were fixed, and stages it.
//   node lint/run.mjs --all [--write]     every tracked file. --write saves lowered counts.
//
// Checks: every ast-grep rule in lint/rules/ (one file per rule; id = check name),
// no-suppression-comment (lint/lib/suppressions.mjs), and the generic linters as
// one check each: oxlint (.oxlintrc.json, JS/TS) and ruff (backend/ruff.toml, Python),
// and the structural checks route-length and neighbor-test (lint/lib/structure.mjs).
// Baseline: lint/baseline.json, { [check]: { [file]: count } }. Counts may only
// go down. Raising one is owner-only: L7_BASELINE_GROW=1. Agents must never set it.
//
// Exit: 0 clean, 1 violations or ratchet failure, 2 the runner itself broke.
// Tests: npm run lint:test
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyRatchet, normalize } from "./lib/ratchet.mjs";
import * as suppressions from "./lib/suppressions.mjs";
import * as structure from "./lib/structure.mjs";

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
  const config = git(["ls-files", "-z", "--", "sgconfig.yml", OXLINT_CONFIG, RUFF_CONFIG, RULES_DIR]).split("\0").filter(Boolean);
  const typeSources = files.some(isFrontendJs)
    ? git(["ls-files", "-z", "--", "frontend"]).split("\0").filter((f) => JS_FILE.test(f) || f.endsWith(".json"))
    : [];
  const all = [...new Set([...files, ...config, ...typeSources])];
  if (all.length) git(["checkout-index", "-z", "--stdin", `--prefix=${dir}/`], { input: all.join("\0") });
  return dir;
}

function linkTypePackages(root) {
  if (!existsSync(path.join(root, TSCONFIG))) return;
  const modules = findInCheckouts(FRONTEND_MODULES);
  if (!modules) throw new RunnerError(`${FRONTEND_MODULES} not found. Run \`npm install\` in frontend/.`);
  symlinkSync(modules, path.join(root, FRONTEND_MODULES));
  const routeTypes = findInCheckouts(ROUTE_TYPES);
  if (routeTypes) symlinkSync(routeTypes, path.join(root, ROUTE_TYPES));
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

/**
 * A tool's binary: $envVar, else `rel` in this checkout, else in the main checkout
 * (a git worktree without its own node_modules or venv).
 */
function toolBinary(envVar, rel, install) {
  const found = process.env[envVar] || findInCheckouts(rel);
  if (found) return found;
  throw new RunnerError(`${path.basename(rel)} not found. ${install}`);
}

function findInCheckouts(rel) {
  const local = path.join(ROOT, rel);
  if (existsSync(local)) return local;
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim();
  const main = path.join(path.dirname(common), rel);
  return existsSync(main) ? main : null;
}

const astGrepBinary = () => toolBinary("L7_AST_GREP", "node_modules/.bin/ast-grep", "Run `npm install` in the repo root.");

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

// --- Generic linters: one check per tool, counted per file like every other check.

const OXLINT_CONFIG = ".oxlintrc.json";
const RUFF_CONFIG = "backend/ruff.toml";
const JS_FILE = /\.(c|m)?(j|t)sx?$/;
const TSCONFIG = "frontend/tsconfig.json";
const FRONTEND_MODULES = "frontend/node_modules";
const ROUTE_TYPES = "frontend/.react-router";
const isFrontendJs = (file) => file.startsWith("frontend/") && JS_FILE.test(file);

/** Run a tool that prints JSON and exits 0 (clean) or 1 (findings); anything else is a crash. */
function runJsonTool(name, bin, args, root, env = {}) {
  const r = spawnSync(bin, args, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20, env: { ...process.env, ...env } });
  if (r.error) throw new RunnerError(`${name} failed to start: ${r.error.message}`);
  if (r.status !== 0 && r.status !== 1) throw new RunnerError(`${name} exited ${r.status}:\n${r.stderr}`);
  return JSON.parse(r.stdout || "null");
}

function runOxlint(root, files) {
  const js = files.filter((f) => JS_FILE.test(f));
  if (!js.length || !existsSync(path.join(root, OXLINT_CONFIG))) return [];
  const hasTypes = existsSync(path.join(root, TSCONFIG)) && existsSync(path.join(root, FRONTEND_MODULES));
  const typed = hasTypes ? js.filter(isFrontendJs) : [];
  const untyped = js.filter((f) => !typed.includes(f));
  if (!hasTypes && existsSync(path.join(root, TSCONFIG)) && js.some(isFrontendJs)) {
    process.stderr.write(`[lint] type-aware rules skipped: no ${FRONTEND_MODULES}. Run \`npm install\` in frontend/.\n`);
  }
  return [...runOxlintOn(root, untyped, false), ...runOxlintOn(root, typed, true)];
}

function runOxlintOn(root, js, typeAware) {
  if (!js.length) return [];
  const install = "Run `npm install` in the repo root.";
  const bin = toolBinary("L7_OXLINT", "node_modules/.bin/oxlint", install);
  const flags = ["-c", OXLINT_CONFIG, "-f", "json", ...(typeAware ? ["--type-aware"] : [])];
  const env = typeAware ? { OXLINT_TSGOLINT_PATH: toolBinary("L7_TSGOLINT", "node_modules/.bin/tsgolint", install) } : {};
  const out = [];
  for (let i = 0; i < js.length; i += 500) {
    const json = runJsonTool("oxlint", bin, [...flags, ...js.slice(i, i + 500)], root, env);
    for (const d of json?.diagnostics ?? []) {
      if (d.code?.includes("tsconfig-error")) throw new RunnerError(`oxlint can't load ${TSCONFIG}: ${d.message} ${d.help ?? ""}`);
      out.push({
        check: "oxlint",
        file: relativeTo(root, d.filename),
        line: d.labels?.[0]?.span?.line ?? 1,
        message: `${d.code}: ${d.message}`,
        note: `Fix: ${d.help || `see ${d.url || "the oxlint docs for " + d.code}`}`,
      });
    }
  }
  return out;
}

function runRuff(root, files) {
  const py = files.filter((f) => f.endsWith(".py"));
  if (!py.length || !existsSync(path.join(root, RUFF_CONFIG))) return [];
  const bin = toolBinary("L7_RUFF", "backend/.venv/bin/ruff", "Run `pip install -r requirements-dev.txt` in backend/'s venv.");
  const out = [];
  for (let i = 0; i < py.length; i += 500) {
    const args = ["check", "--no-cache", "--config", RUFF_CONFIG, "--output-format", "json", ...py.slice(i, i + 500)];
    for (const d of runJsonTool("ruff", bin, args, root) ?? []) {
      out.push({
        check: "ruff",
        file: relativeTo(root, d.filename),
        line: d.location?.row ?? 1,
        message: `${d.code}: ${d.message}`,
        note: `Fix: ${d.fix?.message || `see ${d.url || "the ruff docs for " + d.code}`}`,
      });
    }
  }
  return out;
}

/** Tool output path (absolute, or relative to root) → repo-relative POSIX path. */
function relativeTo(root, p) {
  return path.relative(root, path.resolve(root, p)).split(path.sep).join("/");
}

/** route-length and neighbor-test. `exists` answers for the content being judged (index or tree). */
function runStructure(root, files, exists) {
  const out = [];
  for (const file of files) {
    out.push(...structure.missingNeighborTest(file, exists));
    if (/\.tsx?$/.test(file)) out.push(...structure.routeLength(file, readFileSync(path.join(root, file), "utf8")));
  }
  return out;
}

/**
 * A changed hooks/utils test re-checks its source, so deleting a test fails on the
 * file it covered. The source joins the scope for every check (all of them scan it),
 * so its other counts are judged on its real content, not on an empty scan.
 */
function withTestedSources(scope, present, exists) {
  const extra = scope.flatMap(structure.sourceForTest).filter((s) => exists(s) && !scope.includes(s));
  return { scope: [...scope, ...extra], present: [...present, ...extra] };
}

const TOOL_CONFIG = {
  oxlint: OXLINT_CONFIG,
  ruff: RUFF_CONFIG,
  ...Object.fromEntries(structure.CHECKS.map((c) => [c, "lint/lib/structure.mjs"])),
};
const ruleFile = (check) =>
  check === suppressions.CHECK ? "lint/lib/suppressions.mjs" : TOOL_CONFIG[check] ?? `${RULES_DIR}/${check}.yml`;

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

  let exists;
  if (args.mode === "staged") {
    ({ scope, present, renames } = stagedChanges());
    if (!scope.length) return 0;
    const index = new Set(git(["ls-files", "-z"]).split("\0").filter(Boolean));
    exists = (p) => index.has(p);
    ({ scope, present } = withTestedSources(scope, present, exists));
    tmp = root = materializeIndex(present);
    baselineText = spawnSync("git", ["show", `:${BASELINE}`], { cwd: ROOT, encoding: "utf8" }).stdout || "{}";
  } else {
    if (args.mode === "all") {
      scope = git(["ls-files", "-z"]).split("\0").filter(Boolean);
    } else {
      scope = args.files.map(relative).filter(Boolean);
    }
    exists = (p) => existsSync(path.join(ROOT, p));
    present = scope.filter(exists);
    ({ scope, present } = withTestedSources(scope, present, exists));
    baselineText = existsSync(path.join(ROOT, BASELINE)) ? readFileSync(path.join(ROOT, BASELINE), "utf8") : "{}";
  }

  try {
    if (tmp) linkTypePackages(tmp);
    const knownChecks = [...ruleIds(root), suppressions.CHECK, "oxlint", "ruff", ...structure.CHECKS, ...EXTERNAL_CHECKS];
    const violations = [
      ...runAstGrep(root, present),
      ...runSuppressions(root, present),
      ...runOxlint(root, present),
      ...runRuff(root, present),
      ...runStructure(root, present, exists),
    ];
    const counts = {};
    for (const v of violations) {
      counts[v.check] ??= {};
      // weight: route-length counts lines over the limit; everything else counts hits.
      counts[v.check][v.file] = (counts[v.check][v.file] ?? 0) + (v.weight ?? 1);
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

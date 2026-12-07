#!/usr/bin/env node
// End of an infra-test run: apply the timing rules, the sustained-regression
// checks and the pytest-warnings ratchet, then append the run to the history.
//
// Called by scripts/infra-test.sh with:
//   --timings <file>   JSON from the l7_pytest_timings plugin (omitted if tests didn't run)
//   --phases a=1.2,b=0.3   phase times in seconds
//   --start cold|warm  --trigger hook-fired|manual  --outcome ok|fail  --matched N
// Hook mode (trigger hook-fired) reads the baseline from the index and writes and
// stages a lowered one; a manual run only reports, unless the owner seeds or
// raises it with L7_BASELINE_GROW=1.
// Tests: infra-report.test.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyRatchet, normalize } from "../../lint/lib/ratchet.mjs";
import { appendRun, readRuns, sustainedRegression } from "./history.mjs";
import { analyzeTimings } from "./timing.mjs";

const SELF = ".githooks/lib/infra-report.mjs";
const CHECK = "pytest-warnings";
const KEY = "backend";
const STATS = "scripts/infra-stats.sh";

/** Pure: everything except I/O. */
export function evaluateRun({ timings, phases, start, trigger, outcome, matched, history, baseline, allowGrowth }) {
  const failures = [];
  const notes = [];
  const entry = { at: new Date().toISOString(), trigger, start, outcome, matched, phases };
  let nextBaseline = baseline;
  let lowered = [];
  let grown = [];

  if (outcome === "ok" && timings) {
    const a = analyzeTimings(timings.tests);
    Object.assign(entry, {
      tests: a.count,
      warnings: timings.warnings,
      setup: (phases.start ?? 0) + (phases.migrations ?? 0) + a.fixtureSeconds,
      fixture: a.fixtureSeconds,
      median: a.median,
      refMedian: a.refMedian,
      slowest: a.slowest,
    });

    for (const v of a.violations) {
      failures.push({ what: `${v.rule}: ${v.test}: ${v.detail}`, fix: `speed the test up (fewer DB round trips, smaller data, no sleeps); see ${STATS}` });
    }

    const sustained = [
      ["setup (container start + migrations + fixtures)", (r) => r.setup, 0.5, "something made the container start, migrations or fixtures slower"],
      ["median DB-test time", (r) => r.refMedian, 0.005, "the typical DB test got slower"],
    ];
    for (const [label, metric, slack, cause] of sustained) {
      const r = sustainedRegression(history, entry, metric, { slack, label });
      if (r.status === "fail") failures.push({ what: r.detail, fix: `${cause}; compare runs with ${STATS}` });
      if (r.status === "skipped") notes.push(r.detail);
    }

    const known = [...new Set([...Object.keys(baseline), CHECK])];
    const r = applyRatchet({ baseline, counts: { [CHECK]: { [KEY]: timings.warnings } }, scope: [KEY], knownChecks: known, allowGrowth });
    nextBaseline = r.baseline;
    lowered = r.lowered;
    grown = r.grown;
    for (const f of r.failures) {
      failures.push({
        what: `${f.count} pytest warnings; the baseline allows ${f.allowed}`,
        fix:
          f.allowed === 0
            ? "the warning count has no baseline yet. The owner seeds it once with: L7_BASELINE_GROW=1 scripts/infra-test.sh"
            : "fix the new warning (see the pytest warnings summary above). Do not edit lint/baseline.json; if you think the warning is unavoidable, stop and ask the user.",
      });
    }
  }
  return { failures, notes, entry, baseline: nextBaseline, lowered, grown };
}

// --- CLI -------------------------------------------------------------------------

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) out[argv[i].replace(/^--/, "")] = argv[i + 1];
  return out;
}

function main() {
  const a = args(process.argv.slice(2));
  const hook = a.trigger === "hook-fired";
  const historyFile = path.join(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]), "l7-infra/history.jsonl");
  const baselineFile = path.join(ROOT, "lint/baseline.json");
  const baselineText = hook
    ? spawnSync("git", ["show", ":lint/baseline.json"], { cwd: ROOT, encoding: "utf8" }).stdout || "{}"
    : existsSync(baselineFile)
      ? readFileSync(baselineFile, "utf8")
      : "{}";
  const phases = Object.fromEntries(
    (a.phases ?? "").split(",").filter(Boolean).map((p) => {
      const [k, v] = p.split("=");
      return [k, Number(v)];
    }),
  );
  const timings = a.timings && existsSync(a.timings) ? JSON.parse(readFileSync(a.timings, "utf8")) : null;
  const allowGrowth = process.env.L7_BASELINE_GROW === "1";
  const baseline = JSON.parse(baselineText);

  const r = evaluateRun({
    timings,
    phases,
    start: a.start,
    trigger: a.trigger ?? "manual",
    outcome: a.outcome ?? "ok",
    matched: Number(a.matched ?? 0),
    history: readRuns(historyFile),
    baseline,
    allowGrowth,
  });

  for (const n of r.notes) process.stderr.write(`[infra-tests]  note: ${n}\n`);
  for (const f of r.failures) process.stderr.write(`[infra-tests]  ${f.what}\n  Fix: ${f.fix}\n  Check: ${SELF}   (git log for history)\n`);
  for (const l of r.lowered) process.stderr.write(`baseline: ${l.check} ${l.from} → ${l.to}\n`);
  for (const g of r.grown) process.stderr.write(`baseline GROWN: ${g.check} ${g.from} → ${g.to}  (L7_BASELINE_GROW=1, owner only)\n`);

  const changed = JSON.stringify(r.baseline) !== JSON.stringify(normalize(baseline));
  if (!r.failures.length && changed && (hook || allowGrowth)) {
    writeFileSync(baselineFile, JSON.stringify(r.baseline, null, 2) + "\n");
    if (hook) git(["add", "--", "lint/baseline.json"]);
  }

  r.entry.outcome = r.entry.outcome === "ok" && r.failures.length ? "fail" : r.entry.outcome;
  r.entry.worktree = ROOT;
  r.entry.branch = spawnSync("git", ["branch", "--show-current"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  appendRun(historyFile, r.entry);
  return r.failures.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (err) {
    process.stderr.write(`[infra-tests]  report failed to run: ${err.stack}\n`);
    process.exitCode = 2;
  }
}

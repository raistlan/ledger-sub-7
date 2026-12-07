#!/usr/bin/env node
// Report over the infra-test run history (scripts/infra-stats.sh). Report-only.
// Tests: infra-stats.test.mjs
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readRuns } from "./history.mjs";
import { median } from "./timing.mjs";

const s = (v) => `${v.toFixed(2)} s`;
const msf = (v) => `${(v * 1000).toFixed(1)} ms`;
const p90 = (vals) => [...vals].sort((a, b) => a - b)[Math.min(vals.length - 1, Math.floor(vals.length * 0.9))];

export function summarize(runs) {
  if (!runs.length) return "infra-test history: no runs recorded yet.";
  const lines = [];
  const commits = runs.filter((r) => r.trigger === "hook-fired" || r.trigger === "hook-skipped");
  const fired = commits.filter((r) => r.trigger === "hook-fired").length;
  const full = runs.filter((r) => r.trigger !== "hook-skipped");
  const ok = full.filter((r) => r.outcome === "ok");
  lines.push(
    `commits: ${commits.length} recorded, ${fired} ran the infra tests (${commits.length ? Math.round((fired / commits.length) * 100) : 0}%)`,
    `runs: ${full.length} (hook and manual), ok: ${ok.length}, failed: ${full.length - ok.length}`,
    "",
  );

  for (const kind of ["warm", "cold"]) {
    const group = ok.filter((r) => r.start === kind);
    if (!group.length) continue;
    lines.push(`${kind} (${group.length} run${group.length === 1 ? "" : "s"})`);
    const names = [...new Set(group.flatMap((r) => Object.keys(r.phases ?? {})))];
    for (const name of names) {
      const vals = group.map((r) => r.phases?.[name]).filter(Number.isFinite);
      lines.push(`  ${name.padEnd(12)} median ${s(median(vals))}   p90 ${s(p90(vals))}`);
    }
    const setup = group.map((r) => r.setup).filter(Number.isFinite);
    if (setup.length) lines.push(`  ${"setup".padEnd(12)} median ${s(median(setup))}   (start + migrations + fixtures; the sustained check's metric)`);
    const ref = group.map((r) => r.refMedian).filter(Number.isFinite);
    if (ref.length) lines.push(`  ${"DB test".padEnd(12)} median ${msf(median(ref))}   (median DB-test time per run)`);
    lines.push("");
  }

  const latest = [...ok].reverse().find((r) => r.slowest?.length);
  if (latest) {
    lines.push("slowest tests (latest run):");
    for (const t of latest.slowest.slice(0, 5)) lines.push(`  ${msf(t.call).padStart(9)}  ${t.id}`);
    lines.push("");
  }

  const warnings = ok.map((r) => r.warnings).filter(Number.isFinite);
  if (warnings.length) {
    const changes = warnings.filter((w, i) => i === 0 || w !== warnings[i - 1]);
    lines.push(`warnings: ${changes.join(" → ")}`);
  }
  return lines.join("\n").trimEnd();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
  console.log(summarize(readRuns(path.join(common, "l7-infra/history.jsonl"))));
}

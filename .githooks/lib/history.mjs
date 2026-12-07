// Run history for scripts/infra-test.sh: one JSON line per run, kept by COUNT,
// not age, because work on this project comes in bursts with long gaps.
// Lives in $(git rev-parse --git-common-dir)/l7-infra/history.jsonl: local,
// never committed, shared by every worktree of the clone.
// Tests: history.test.mjs
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { median } from "./timing.mjs";

export const KEEP_FULL = 50;
export const KEEP_SKIPPED = 200;

export function readRuns(file) {
  if (!existsSync(file)) return [];
  const runs = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      runs.push(JSON.parse(line));
    } catch {
      // A torn or hand-edited line: skip it rather than fail the commit.
    }
  }
  return runs;
}

/** Append one run, then prune to the last KEEP_FULL full runs and KEEP_SKIPPED skipped ones. */
export function appendRun(file, entry, { keepFull = KEEP_FULL, keepSkipped = KEEP_SKIPPED } = {}) {
  const runs = [...readRuns(file), entry];
  let full = runs.filter((r) => r.trigger !== "hook-skipped").length - keepFull;
  let skipped = runs.filter((r) => r.trigger === "hook-skipped").length - keepSkipped;
  const kept = runs.filter((r) => {
    if (r.trigger === "hook-skipped") return skipped-- <= 0;
    return full-- <= 0;
  });
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, kept.map((r) => JSON.stringify(r)).join("\n") + "\n");
  renameSync(tmp, file);
}

/**
 * Sustained-regression check: fails only when `current` AND the previous
 * (streak - 1) runs of the same start kind each exceed factor x median + slack,
 * where the median is over all earlier runs of that kind. A single slow run
 * never fails a commit. Fewer than `need` earlier runs: skipped.
 */
export function sustainedRegression(prior, current, metric, { factor = 1.5, slack = 0.5, need = 5, streak = 3, label = "time" } = {}) {
  const sameKind = prior.filter((r) => r.trigger !== "hook-skipped" && r.start === current.start && Number.isFinite(metric(r)));
  if (sameKind.length < need) {
    return { status: "skipped", detail: `${label}: ${sameKind.length} earlier ${current.start} runs, need ${need} for a baseline` };
  }
  const base = median(sameKind.map(metric));
  const limit = factor * base + slack;
  const recent = [...sameKind.slice(-(streak - 1)), current].map(metric);
  const fmt = (s) => `${s.toFixed(2)} s`;
  if (recent.length === streak && recent.every((v) => v > limit)) {
    return {
      status: "fail",
      detail: `${label} over ${fmt(limit)} (1.5 × the ${current.start}-run median ${fmt(base)} + 0.5 s) for ${streak} runs in a row: ${recent.map(fmt).join(", ")}`,
    };
  }
  return { status: "ok", detail: `${label} ${fmt(metric(current))} (limit ${fmt(limit)})` };
}

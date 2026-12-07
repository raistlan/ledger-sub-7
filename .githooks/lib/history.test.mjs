import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { appendRun, readRuns, sustainedRegression } from "./history.mjs";

const file = () => path.join(mkdtempSync(path.join(tmpdir(), "l7-hist-")), "history.jsonl");
const run = (n, extra = {}) => ({ at: `2026-12-07T00:00:${String(n % 60).padStart(2, "0")}Z`, trigger: "hook-fired", start: "warm", n, ...extra });

test("append and read round-trip; malformed lines are skipped", () => {
  const f = file();
  appendRun(f, run(1));
  appendFileSync(f, "not json\n");
  appendRun(f, run(2));
  assert.deepEqual(readRuns(f).map((r) => r.n), [1, 2]);
});

test("pruning keeps the last 50 full runs and the last 200 skipped runs, by count", () => {
  const f = file();
  for (let i = 0; i < 51; i++) appendRun(f, run(i));
  for (let i = 0; i < 205; i++) appendRun(f, { trigger: "hook-skipped", s: i });
  const runs = readRuns(f);
  const full = runs.filter((r) => r.trigger !== "hook-skipped");
  const skipped = runs.filter((r) => r.trigger === "hook-skipped");
  assert.equal(full.length, 50);
  assert.equal(full[0].n, 1); // the 51st drops the oldest
  assert.equal(skipped.length, 200);
  assert.equal(skipped[0].s, 5);
});

test("old entries survive a long gap: retention is by count, not age", () => {
  const f = file();
  writeFileSync(f, JSON.stringify(run(1, { at: "2025-01-01T00:00:00Z" })) + "\n");
  appendRun(f, run(2));
  assert.equal(readRuns(f).length, 2);
});

// --- sustained regression -------------------------------------------------------

const timed = (v, start = "warm") => ({ trigger: "hook-fired", start, setup: v });
const metric = (r) => r.setup;

test("fewer than 5 earlier runs of the same start kind: skipped", () => {
  const prior = [timed(1), timed(1), timed(1), timed(1)];
  assert.equal(sustainedRegression(prior, timed(9), metric).status, "skipped");
});

test("one or two slow runs pass; the third in a row fails", () => {
  const base = Array.from({ length: 10 }, () => timed(1.0));
  // threshold = 1.5 * 1.0 + 0.5 = 2.0
  assert.equal(sustainedRegression(base, timed(3), metric).status, "ok");
  assert.equal(sustainedRegression([...base, timed(3)], timed(3), metric).status, "ok");
  const r = sustainedRegression([...base, timed(3), timed(3)], timed(3), metric);
  assert.equal(r.status, "fail");
  assert.match(r.detail, /3 runs in a row/);
});

test("a normal run after the slow streak passes", () => {
  const base = Array.from({ length: 10 }, () => timed(1.0));
  assert.equal(sustainedRegression([...base, timed(3), timed(3), timed(3)], timed(1.1), metric).status, "ok");
});

test("cold and warm runs are compared only with their own kind", () => {
  const warm = Array.from({ length: 10 }, () => timed(1.0, "warm"));
  const cold = Array.from({ length: 10 }, () => timed(4.0, "cold"));
  // A cold run of 4 s is normal for cold, even though warm runs take 1 s.
  assert.equal(sustainedRegression([...warm, ...cold, timed(4, "cold"), timed(4, "cold")], timed(4, "cold"), metric).status, "ok");
  // With only warm history, a cold run has no baseline.
  assert.equal(sustainedRegression(warm, timed(4, "cold"), metric).status, "skipped");
});

test("runs without the metric (failed early) and skipped commits are ignored", () => {
  const base = Array.from({ length: 10 }, () => timed(1.0));
  const noise = [{ trigger: "hook-skipped" }, { trigger: "hook-fired", start: "warm" }];
  assert.equal(sustainedRegression([...base, timed(3), ...noise, timed(3)], timed(3), metric).status, "fail");
});

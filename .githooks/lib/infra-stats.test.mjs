import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize } from "./infra-stats.mjs";

const full = (start, setup, extra = {}) => ({
  trigger: "hook-fired",
  start,
  outcome: "ok",
  phases: { start: start === "cold" ? 2 : 0.9, migrations: 1.2, tests: 1.3 },
  setup,
  refMedian: 0.007,
  warnings: 23,
  slowest: [{ id: "tests/test_entries.py::test_slowish", call: 0.02 }],
  ...extra,
});

test("summarizes firing rate, phases by start kind, slowest tests and warnings", () => {
  const runs = [
    ...Array.from({ length: 6 }, () => ({ trigger: "hook-skipped" })),
    full("cold", 4.0),
    full("warm", 2.2),
    full("warm", 2.4, { warnings: 22 }),
    { trigger: "manual", start: "warm", outcome: "fail", phases: { start: 0.9 } },
  ];
  const text = summarize(runs);
  assert.match(text, /commits: 9 .*3 ran the infra tests \(33%\)/); // 6 skipped + 3 hook-fired
  assert.match(text, /warm \(2 runs\)/);
  assert.match(text, /cold \(1 run\)/);
  assert.match(text, /migrations\s+median 1\.20 s/);
  assert.match(text, /test_slowish/);
  assert.match(text, /warnings: 23 → 22/);
  assert.match(text, /failed: 1/);
});

test("empty history says so", () => {
  assert.match(summarize([]), /no runs recorded yet/);
});

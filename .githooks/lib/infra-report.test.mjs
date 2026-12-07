import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateRun } from "./infra-report.mjs";

const tests = (n = 40, call = 0.007) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, setup: 0.001, call, teardown: 0.001 }));
const base = (over = {}) => ({
  timings: { tests: tests(), warnings: 23 },
  phases: { start: 0.9, migrations: 1.2, tests: 1.3 },
  start: "warm",
  trigger: "hook-fired",
  outcome: "ok",
  history: [],
  baseline: { "no-hex-color": { "a.tsx": 1 }, "pytest-warnings": { backend: 23 } },
  allowGrowth: false,
  ...over,
});

test("a normal run passes and produces a history entry", () => {
  const r = evaluateRun(base());
  assert.deepEqual(r.failures, []);
  assert.equal(r.entry.start, "warm");
  assert.equal(r.entry.tests, 40);
  assert.equal(r.entry.warnings, 23);
  assert.ok(r.entry.setup > 2); // start + migrations + fixtures
  assert.ok(r.entry.refMedian > 0);
  assert.equal(r.entry.slowest.length, 10);
});

test("a new warning fails; owner growth raises the baseline", () => {
  const more = base({ timings: { tests: tests(), warnings: 24 } });
  assert.match(evaluateRun(more).failures.map((f) => f.what).join(), /24 pytest warnings; the baseline allows 23/);
  const grown = evaluateRun({ ...more, allowGrowth: true });
  assert.deepEqual(grown.failures, []);
  assert.equal(grown.baseline["pytest-warnings"].backend, 24);
});

test("a fixed warning lowers the baseline, leaving other checks alone", () => {
  const r = evaluateRun(base({ timings: { tests: tests(), warnings: 20 } }));
  assert.deepEqual(r.failures, []);
  assert.equal(r.baseline["pytest-warnings"].backend, 20);
  assert.deepEqual(r.baseline["no-hex-color"], { "a.tsx": 1 });
  assert.deepEqual(r.lowered, [{ check: "pytest-warnings", file: "backend", from: 23, to: 20 }]);
});

test("a hogging test fails with the outlier message", () => {
  const t = tests();
  t[3] = { ...t[3], id: "tests/test_x.py::test_hog", call: 0.5 };
  const r = evaluateRun(base({ timings: { tests: t, warnings: 23 } }));
  const f = r.failures.find((f) => f.what.includes("test_hog"));
  assert.ok(f, JSON.stringify(r.failures));
  assert.match(f.what, /× the median/);
});

test("sustained slow setup: the third slow run in a row fails", () => {
  const history = Array.from({ length: 6 }, () => ({ trigger: "hook-fired", start: "warm", setup: 2.2, refMedian: 0.007 }));
  const slow = { phases: { start: 5, migrations: 1.2, tests: 1.3 } };
  const h2 = [...history, { trigger: "hook-fired", start: "warm", setup: 6.3, refMedian: 0.007 }];
  assert.deepEqual(evaluateRun(base({ ...slow, history: h2 })).failures, []);
  const h3 = [...h2, { trigger: "hook-fired", start: "warm", setup: 6.3, refMedian: 0.007 }];
  assert.match(evaluateRun(base({ ...slow, history: h3 })).failures.map((f) => f.what).join(), /setup.*3 runs in a row/);
});

test("a failed run records its outcome and phases, and checks nothing else", () => {
  const r = evaluateRun(base({ outcome: "fail", timings: null }));
  assert.deepEqual(r.failures, []);
  assert.equal(r.entry.outcome, "fail");
  assert.equal(r.entry.tests, undefined);
});

test("no baseline entry yet: the warning count needs the owner to seed it", () => {
  const r = evaluateRun(base({ baseline: {} }));
  assert.match(r.failures.map((f) => f.what + f.fix).join(), /baseline allows 0.*L7_BASELINE_GROW=1 scripts\/infra-test\.sh/s);
});

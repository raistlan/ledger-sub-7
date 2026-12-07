import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeTimings } from "./timing.mjs";

const t = (id, call, setup = 0, teardown = 0) => ({ id, call, setup, teardown });
const rules = (r) => r.violations.map((v) => v.rule);

// A realistic suite: 60 unit tests at ~0.1 ms, 30 DB tests at 5-15 ms.
function suite() {
  const tests = [];
  for (let i = 0; i < 60; i++) tests.push(t(`unit_${i}`, 0.0001));
  for (let i = 0; i < 30; i++) tests.push(t(`db_${i}`, 0.005 + (i % 10) * 0.001));
  return tests;
}

test("a normal suite passes", () => {
  const r = analyzeTimings(suite());
  assert.deepEqual(r.violations, []);
  assert.equal(r.count, 90);
});

test("the outlier reference is the median of tests taking at least 1 ms", () => {
  const r = analyzeTimings(suite());
  // DB tests are 5..14 ms; their median is ~9-10 ms. The all-test median is 0.1 ms.
  assert.ok(r.refMedian > 0.008 && r.refMedian < 0.011, String(r.refMedian));
  assert.equal(r.median, 0.0001);
});

test("outlier: one test far above the reference median fails, naming the test and the multiple", () => {
  const r = analyzeTimings([...suite(), t("tests/test_x.py::test_slow", 0.5)]);
  const v = r.violations.find((v) => v.rule === "outlier");
  assert.ok(v, JSON.stringify(r.violations));
  assert.equal(v.test, "tests/test_x.py::test_slow");
  assert.match(v.detail, /\d+× the median/);
});

test("outlier: 1 test in 1000 taking 60% of the time fails, though the mean barely moves", () => {
  const tests = Array.from({ length: 999 }, (_, i) => t(`db_${i}`, 0.002));
  tests.push(t("hog", 0.002 * 999 * 1.5)); // 60% of the total
  assert.ok(rules(analyzeTimings(tests)).includes("outlier"));
});

test("outlier: a uniformly slower suite does not trip it", () => {
  const tests = Array.from({ length: 100 }, (_, i) => t(`db_${i}`, 0.08));
  assert.deepEqual(rules(analyzeTimings(tests)), []);
});

test("outlier: tests under the 100 ms floor never trip it", () => {
  const tests = [...Array.from({ length: 50 }, (_, i) => t(`db_${i}`, 0.002)), t("quick_but_relatively_slow", 0.09)];
  assert.ok(!rules(analyzeTimings(tests)).includes("outlier"));
});

test("concentration: the slowest 5% taking over half the time fails", () => {
  // 40 tests: the top 2 (5%) take 0.12 s each, the rest 0.01 s: 0.24 / 0.62 = 39%: passes.
  const ok = [...Array.from({ length: 38 }, (_, i) => t(`db_${i}`, 0.01)), t("a", 0.12), t("b", 0.12)];
  assert.ok(!rules(analyzeTimings(ok)).includes("concentration"));
  // Raise them to 0.2 s each: 0.4 / 0.78 = 51%: fails.
  const bad = [...Array.from({ length: 38 }, (_, i) => t(`db_${i}`, 0.01)), t("a", 0.2), t("b", 0.2)];
  assert.ok(rules(analyzeTimings(bad)).includes("concentration"));
});

test("concentration: skipped below 20 tests", () => {
  const tests = [...Array.from({ length: 18 }, (_, i) => t(`db_${i}`, 0.001)), t("a", 0.2)];
  assert.ok(!rules(analyzeTimings(tests)).includes("concentration"));
});

test("ceiling: any test over 1 s fails", () => {
  assert.ok(rules(analyzeTimings([...suite(), t("slow", 1.2)])).includes("ceiling"));
});

test("only call time counts: a heavy setup on the first test flags nothing", () => {
  const tests = suite();
  tests[0] = t(tests[0].id, 0.0001, 0.8); // session fixture lands on the first test's setup
  const r = analyzeTimings(tests);
  assert.deepEqual(r.violations, []);
  assert.ok(r.fixtureSeconds >= 0.8);
});

test("reports the slowest tests, slowest first", () => {
  const r = analyzeTimings(suite());
  assert.equal(r.slowest.length, 10);
  assert.ok(r.slowest[0].call >= r.slowest[9].call);
});

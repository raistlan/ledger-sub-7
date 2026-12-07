// Per-run test timing rules for scripts/infra-test.sh. Pure; tests: timing.test.mjs
//
// Input: [{ id, setup, call, teardown }] in seconds, from the l7_pytest_timings
// plugin. Only `call` counts for the per-test rules, so a session fixture that
// lands on the first test's setup flags nothing; setup + teardown is reported
// as fixtureSeconds and checked as overhead elsewhere.
//
//   outlier:        call > 20 x the median of tests taking >= 1 ms, and > 100 ms.
//                   The reference is the >= 1 ms tests (in practice the DB tests):
//                   most tests are ~0.1 ms unit tests, and against the median of
//                   all tests every DB test would look like an outlier.
//   concentration:  with >= 20 tests, the slowest 5% may take at most 50% of the
//                   total call time (catches a cluster under the outlier bar).
//   ceiling:        call > 1 s, whatever the medians say.
export const DEFAULTS = {
  outlierMultiple: 20,
  outlierFloor: 0.1,
  referenceMin: 0.001,
  topShare: 0.05,
  maxShare: 0.5,
  minTestsForShare: 20,
  ceiling: 1,
};

export function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const ms = (s) => `${(s * 1000).toFixed(s < 0.01 ? 1 : 0)} ms`;

export function analyzeTimings(tests, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const calls = tests.map((t) => t.call);
  const total = calls.reduce((a, b) => a + b, 0);
  const refMedian = median(calls.filter((c) => c >= o.referenceMin));
  const byCall = [...tests].sort((a, b) => b.call - a.call);
  const violations = [];

  if (refMedian > 0) {
    for (const t of byCall) {
      if (t.call > o.outlierMultiple * refMedian && t.call > o.outlierFloor) {
        violations.push({
          rule: "outlier",
          test: t.id,
          seconds: t.call,
          detail: `${ms(t.call)}: ${Math.round(t.call / refMedian)}× the median DB-test time (${ms(refMedian)}); the limit is ${o.outlierMultiple}×`,
        });
      }
    }
  }

  if (tests.length >= o.minTestsForShare && total > 0) {
    const k = Math.max(1, Math.ceil(tests.length * o.topShare));
    const top = byCall.slice(0, k);
    const share = top.reduce((a, t) => a + t.call, 0) / total;
    if (share > o.maxShare) {
      violations.push({
        rule: "concentration",
        test: top.map((t) => t.id).join(", "),
        seconds: share,
        detail: `the slowest ${k} tests (${Math.round(o.topShare * 100)}%) take ${Math.round(share * 100)}% of the test time; the limit is ${Math.round(o.maxShare * 100)}%`,
      });
    }
  }

  for (const t of byCall) {
    if (t.call > o.ceiling) {
      violations.push({ rule: "ceiling", test: t.id, seconds: t.call, detail: `${ms(t.call)}; no test may take over ${o.ceiling} s` });
    }
  }

  return {
    count: tests.length,
    totalCall: total,
    median: median(calls),
    refMedian,
    fixtureSeconds: tests.reduce((a, t) => a + (t.setup || 0) + (t.teardown || 0), 0),
    slowest: byCall.slice(0, 10).map((t) => ({ id: t.id, call: t.call })),
    violations,
  };
}

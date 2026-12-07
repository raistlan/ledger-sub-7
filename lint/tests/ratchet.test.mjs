import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRatchet } from "../lib/ratchet.mjs";

const known = ["no-hex-color", "no-suppression-comment"];

test("count above the baseline fails", () => {
  const r = applyRatchet({
    baseline: { "no-hex-color": { "a.tsx": 2 } },
    counts: { "no-hex-color": { "a.tsx": 3 } },
    scope: ["a.tsx"],
    knownChecks: known,
  });
  assert.deepEqual(r.failures, [{ check: "no-hex-color", file: "a.tsx", count: 3, allowed: 2 }]);
  assert.deepEqual(r.baseline, { "no-hex-color": { "a.tsx": 2 } });
});

test("a file missing from the baseline is allowed zero", () => {
  const r = applyRatchet({
    baseline: {},
    counts: { "no-hex-color": { "new.tsx": 1 } },
    scope: ["new.tsx"],
    knownChecks: known,
  });
  assert.deepEqual(r.failures, [{ check: "no-hex-color", file: "new.tsx", count: 1, allowed: 0 }]);
});

test("count below the baseline lowers it and reports the change", () => {
  const r = applyRatchet({
    baseline: { "no-hex-color": { "a.tsx": 8, "b.tsx": 1 } },
    counts: { "no-hex-color": { "a.tsx": 5 } },
    scope: ["a.tsx"],
    knownChecks: known,
  });
  assert.deepEqual(r.failures, []);
  assert.deepEqual(r.lowered, [{ check: "no-hex-color", file: "a.tsx", from: 8, to: 5 }]);
  assert.deepEqual(r.baseline, { "no-hex-color": { "a.tsx": 5, "b.tsx": 1 } });
});

test("reaching zero removes the entry, and an empty check is dropped", () => {
  const r = applyRatchet({
    baseline: { "no-hex-color": { "a.tsx": 1 } },
    counts: {},
    scope: ["a.tsx"],
    knownChecks: known,
  });
  assert.deepEqual(r.baseline, {});
  assert.deepEqual(r.lowered, [{ check: "no-hex-color", file: "a.tsx", from: 1, to: 0 }]);
});

test("files outside the scope are left alone", () => {
  const r = applyRatchet({
    baseline: { "no-hex-color": { "a.tsx": 4 } },
    counts: {},
    scope: ["other.tsx"],
    knownChecks: known,
  });
  assert.deepEqual(r.baseline, { "no-hex-color": { "a.tsx": 4 } });
  assert.deepEqual(r.lowered, []);
});

test("a renamed file keeps its allowance under the new path", () => {
  const r = applyRatchet({
    baseline: { "no-hex-color": { "old.tsx": 3 } },
    counts: { "no-hex-color": { "new.tsx": 3 } },
    scope: ["new.tsx"],
    renames: { "new.tsx": "old.tsx" },
    knownChecks: known,
  });
  assert.deepEqual(r.failures, []);
  assert.deepEqual(r.baseline, { "no-hex-color": { "new.tsx": 3 } });
});

test("growth is allowed only with allowGrowth, and is reported", () => {
  const args = {
    baseline: { "no-hex-color": { "a.tsx": 1 } },
    counts: { "no-hex-color": { "a.tsx": 2 } },
    scope: ["a.tsx"],
    knownChecks: known,
  };
  assert.equal(applyRatchet(args).failures.length, 1);
  const r = applyRatchet({ ...args, allowGrowth: true });
  assert.deepEqual(r.failures, []);
  assert.deepEqual(r.grown, [{ check: "no-hex-color", file: "a.tsx", from: 1, to: 2 }]);
  assert.deepEqual(r.baseline, { "no-hex-color": { "a.tsx": 2 } });
});

test("a baseline check with no rule behind it is an orphan", () => {
  const r = applyRatchet({
    baseline: { "deleted-rule": { "a.tsx": 1 } },
    counts: {},
    scope: [],
    knownChecks: known,
  });
  assert.deepEqual(r.orphans, ["deleted-rule"]);
});

test("the output baseline has sorted keys, so diffs stay stable", () => {
  const r = applyRatchet({
    baseline: { "no-suppression-comment": {}, "no-hex-color": { "b.tsx": 1 } },
    counts: { "no-hex-color": { "a.tsx": 1, "b.tsx": 1 } },
    scope: ["a.tsx", "b.tsx"],
    knownChecks: known,
    allowGrowth: true,
  });
  assert.equal(JSON.stringify(r.baseline), JSON.stringify({ "no-hex-color": { "a.tsx": 1, "b.tsx": 1 } }));
});

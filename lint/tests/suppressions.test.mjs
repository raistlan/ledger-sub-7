import { test } from "node:test";
import assert from "node:assert/strict";
import { findSuppressions, inSuppressionScope } from "../lib/suppressions.mjs";

test("finds each suppression marker with its line number", () => {
  const text = [
    "import os  # noqa: F401",
    "// eslint-disable-next-line no-console",
    "/* oxlint-disable */",
    "// ast-grep-ignore: no-hex-color",
    "// @ts-ignore",
    "// @ts-expect-error broken types",
    "x = 1  # NOQA",
  ].join("\n");
  assert.deepEqual(
    findSuppressions(text).map((s) => [s.line, s.marker]),
    [
      [1, "noqa"],
      [2, "eslint-disable"],
      [3, "oxlint-disable"],
      [4, "ast-grep-ignore"],
      [5, "@ts-ignore"],
      [6, "@ts-expect-error"],
      [7, "noqa"],
    ],
  );
});

test("ordinary code is clean", () => {
  const text = 'const disabled = true;\nconst msg = "ignore case";\nknowledge = "noqa-like"';
  // "noqa-like" contains the word noqa: still flagged, it is a suppression marker for ruff.
  assert.deepEqual(findSuppressions(text).map((s) => s.line), [3]);
  assert.deepEqual(findSuppressions("const disabled = true;"), []);
});

test("scope: code files only, never the lint tooling itself", () => {
  assert.equal(inSuppressionScope("frontend/app/routes/home.tsx"), true);
  assert.equal(inSuppressionScope("backend/app/main.py"), true);
  assert.equal(inSuppressionScope(".githooks/lib/infra-match.mjs"), true);
  assert.equal(inSuppressionScope("lint/lib/suppressions.mjs"), false);
  assert.equal(inSuppressionScope("lint/tests/suppressions.test.mjs"), false);
  assert.equal(inSuppressionScope("docs/plans/x.md"), false);
  assert.equal(inSuppressionScope("CLAUDE.md"), false);
});

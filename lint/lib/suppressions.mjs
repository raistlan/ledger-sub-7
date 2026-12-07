// Check "no-suppression-comment": inline lint suppressions are banned.
// Exceptions go through the baseline (owner-only) or a rule's own `ignores:`
// (editing a rule needs owner approval), never through a comment in the code.
// Tests: lint/tests/suppressions.test.mjs
export const CHECK = "no-suppression-comment";
export const FIX =
  "remove the comment and fix the underlying issue. If a file is legitimately exempt from a rule, " +
  "that belongs in the rule's own ignores: list (lint/rules/<check>.yml), which needs the owner's approval.";

const MARKER = /\b(noqa)\b|(eslint-disable|oxlint-disable|ast-grep-ignore)|(@ts-ignore|@ts-expect-error)\b/i;
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py)$/;

/** Files this check looks at: code, but not the lint tooling (which names the markers). */
export function inSuppressionScope(file) {
  return CODE.test(file) && !file.startsWith("lint/");
}

/** [{ line, marker }] for each line that carries a suppression marker. */
export function findSuppressions(text) {
  const found = [];
  text.split("\n").forEach((line, i) => {
    const m = MARKER.exec(line);
    if (m) found.push({ line: i + 1, marker: (m[1] || m[2] || m[3]).toLowerCase() });
  });
  return found;
}

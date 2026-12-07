#!/usr/bin/env node
// PreToolUse guard for Edit / Write / MultiEdit / NotebookEdit.
//
//   deny:  lint/baseline.json (only the pre-commit hook lowers it; only the owner grows it)
//   ask:   changing an existing check, fixture, hook or setting: a change there can loosen a rule
//   pass:  creating a new rule, fixture or lint test (new checks can only tighten)
//
// Matches by path suffix, so copies in git worktrees are covered too.
// Tests: lint/tests/hooks.test.mjs
import { existsSync, readFileSync } from "node:fs";

const BASELINE = /(^|\/)lint\/baseline\.json$/;
const PROTECTED = /(^|\/)(lint\/(rules|rule-tests|lib|hooks|tests)\/|lint\/run\.mjs$|sgconfig\.yml$|\.githooks\/|\.claude\/settings[^/]*\.json$|scripts\/infra-test\.sh$)/;
const FREE_TO_CREATE = /(^|\/)lint\/(rules\/[^/]+\.yml|rule-tests\/[^/]+\.yml|tests\/[^/]+\.test\.mjs)$/;

function decide(permissionDecision, permissionDecisionReason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason } }) + "\n");
  process.exit(0);
}

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const file = (input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? "").replaceAll("\\", "/");
if (!file) process.exit(0);

if (BASELINE.test(file)) {
  decide(
    "deny",
    "lint/baseline.json is never edited by hand: the pre-commit hook lowers it, and only the owner grows it. Fix the violation instead; if you are blocked, stop and ask the user.",
  );
}
if (PROTECTED.test(file)) {
  if (!existsSync(file) && FREE_TO_CREATE.test(file)) process.exit(0);
  decide("ask", "This file is part of the lint/hook setup. Changing it can loosen a check, so it needs the owner's approval.");
}

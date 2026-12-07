#!/usr/bin/env node
// PostToolUse lint: after an agent edits a file, lint just that file.
// Exit 2 feeds the failure back to the agent, so it fixes the violation right away.
// Tests: lint/tests/hooks.test.mjs
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
if (!file || path.relative(REPO, path.resolve(file)).startsWith("..")) process.exit(0);

const r = spawnSync("node", [path.join(REPO, "lint/run.mjs"), "--files", file], { cwd: REPO, encoding: "utf8" });
if (r.status === 1) {
  process.stderr.write(r.stderr);
  process.exit(2);
}
if (r.status !== 0) {
  // The runner itself broke: tell the user, don't block the agent on it.
  process.stderr.write(`[lint] post-edit hook: runner failed (exit ${r.status})\n${r.stderr}`);
  process.exit(1);
}

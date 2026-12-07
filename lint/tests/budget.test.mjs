// Time budgets for the hooks. Median of 5 runs; a test fails only above 3x the
// budget, so WSL2 and cold-start noise don't make it flaky, while a real
// regression (say, a hook that starts scanning the whole repo) still trips it.
//
//   Bash guard (runs before every agent shell command):  budget 50 ms
//   post-edit lint on one file:                          budget 1 s
//   pre-commit lint on 10 staged files:                  budget 5 s
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RUNS = 5;
const SLACK = 3;

function medianMs(fn) {
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    fn();
    times.push(performance.now() - t);
  }
  return times.sort((a, b) => a - b)[Math.floor(RUNS / 2)];
}

function within(t, name, ms, budget) {
  t.diagnostic(`${name}: median ${ms.toFixed(0)} ms (budget ${budget} ms, fails above ${budget * SLACK} ms)`);
  assert.ok(ms <= budget * SLACK, `${name} took ${ms.toFixed(0)} ms, over ${SLACK}x its ${budget} ms budget`);
}

test("Bash guard: 50 ms", (t) => {
  const input = JSON.stringify({ tool_name: "Bash", tool_input: { command: "sed -i 's/a/b/' lint/rules/no-hex-color.yml" } });
  const ms = medianMs(() => spawnSync("bash", [path.join(REPO, "lint/hooks/guard-bash.sh")], { input }));
  within(t, "guard-bash", ms, 50);
});

test("post-edit lint on one file: 1 s", (t) => {
  const file = path.join(REPO, "frontend/app/routes/home.tsx");
  const input = JSON.stringify({ tool_name: "Edit", tool_input: { file_path: file } });
  const ms = medianMs(() => spawnSync("node", [path.join(REPO, "lint/hooks/post-edit.mjs")], { input, cwd: REPO }));
  within(t, "post-edit", ms, 1000);
});

test("pre-commit lint on 10 staged files: 5 s", (t) => {
  const dir = mkdtempSync(path.join(process.env.L7_TEST_TMP || tmpdir(), "l7-budget-"));
  try {
    for (const p of ["sgconfig.yml", "lint/rules", "lint/lib", "lint/run.mjs", "lint/baseline.json"]) {
      cpSync(path.join(REPO, p), path.join(dir, p), { recursive: true });
    }
    const files = execFileSync("git", ["ls-files", "frontend/app/routes", "frontend/app/components"], { cwd: REPO, encoding: "utf8" })
      .split("\n")
      .filter((f) => f.endsWith(".tsx") && !f.includes(".test."))
      .slice(0, 10);
    for (const f of files) {
      mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
      cpSync(path.join(REPO, f), path.join(dir, f));
    }
    const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
    git("init", "-q");
    git("add", "-A");
    // Lint only; no commit, so every run sees the same 10 staged files.
    const env = { ...process.env, L7_AST_GREP: path.join(REPO, "node_modules/.bin/ast-grep") };
    const ms = medianMs(() => {
      const r = spawnSync("node", ["lint/run.mjs", "--staged"], { cwd: dir, env, encoding: "utf8" });
      assert.notEqual(r.status, 2, r.stderr);
    });
    t.diagnostic(`staged files: ${files.length}`);
    within(t, "pre-commit lint", ms, 5000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a hook's timing log line is written", () => {
  // run.mjs appends to lint/.timings.log (gitignored) for spotting slow drift.
  writeFileSync(path.join(REPO, "lint/.timings.log"), "", { flag: "a" });
  const r = spawnSync("node", [path.join(REPO, "lint/run.mjs"), "--files", "frontend/app/root.tsx"], { cwd: REPO, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const lines = execFileSync("tail", ["-n", "1", path.join(REPO, "lint/.timings.log")], { encoding: "utf8" });
  assert.match(lines, /"mode":"files"/);
});

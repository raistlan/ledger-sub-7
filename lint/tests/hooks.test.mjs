// Claude Code hooks: PreToolUse guards (Bash, Edit/Write) and the PostToolUse lint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hook = (name) => path.join(REPO, "lint/hooks", name);

function call(cmd, args, input) {
  const r = spawnSync(cmd, args, { input: JSON.stringify(input), encoding: "utf8", cwd: REPO });
  let decision = null;
  if (r.stdout.trim()) decision = JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision ?? null;
  return { status: r.status, decision, stdout: r.stdout, stderr: r.stderr };
}

const bash = (command) => call("bash", [hook("guard-bash.sh")], { tool_name: "Bash", tool_input: { command }, cwd: REPO });
const edit = (file_path, tool_name = "Edit") => call("node", [hook("guard-edit.mjs")], { tool_name, tool_input: { file_path }, cwd: REPO });

// --- guard-bash -----------------------------------------------------------------

test("guard-bash denies anything that names the baseline", () => {
  assert.equal(bash("echo '{}' > lint/baseline.json").decision, "deny");
  assert.equal(bash("sed -i 's/8/9/' lint/baseline.json").decision, "deny");
  assert.equal(bash("cat lint/baseline.json").decision, "deny");
});

test("guard-bash denies skipping or disabling git hooks", () => {
  assert.equal(bash("git commit --no-verify -m wip").decision, "deny");
  assert.equal(bash("git push --no-verify").decision, "deny");
  assert.equal(bash("git commit -n -m wip").decision, "deny");
  assert.equal(bash("git commit -anm wip").decision, "deny");
  assert.equal(bash("git -c core.hooksPath=/dev/null commit -m wip").decision, "deny");
  assert.equal(bash("git config core.hooksPath .git/hooks").decision, "deny");
  assert.equal(bash("git config --local core.hooksPath /tmp/x").decision, "deny");
  assert.equal(bash("git config --unset core.hooksPath").decision, "deny");
});

test("guard-bash lets reads of the hooksPath setting through", () => {
  assert.equal(bash("grep -n hooksPath CLAUDE.md").decision, null);
  assert.equal(bash("git config --get core.hooksPath").decision, null);
  assert.equal(bash("git config core.hooksPath").decision, null);
});

test("guard-bash denies the owner-only environment variables", () => {
  assert.equal(bash("L7_BASELINE_GROW=1 git commit -m x").decision, "deny");
  assert.equal(bash("export L7_SKIP_INFRA_TESTS=1").decision, "deny");
});

test("guard-bash asks before a command writes to a protected file", () => {
  assert.equal(bash("sed -i 's/foo/bar/' lint/rules/no-hex-color.yml").decision, "ask");
  assert.equal(bash("rm lint/rules/no-hex-color.yml").decision, "ask");
  assert.equal(bash("echo x >> .githooks/infra-paths").decision, "ask");
  assert.equal(bash("git checkout HEAD~3 -- lint/run.mjs").decision, "ask");
  assert.equal(bash("python3 fix.py .claude/settings.json").decision, "ask");
});

test("guard-bash lets reads of protected files through", () => {
  assert.equal(bash("cat lint/rules/no-hex-color.yml").decision, null);
  assert.equal(bash("git log --oneline -- lint/rules/no-hex-color.yml 2>&1").decision, null);
  assert.equal(bash("grep -n id lint/rules/*.yml 2>/dev/null | head").decision, null);
  assert.equal(bash("npm run lint:test").decision, null);
});

test("guard-bash lets a command run a check next to an unrelated edit", () => {
  assert.equal(bash("cd .. && node lint/run.mjs --files a.ts && python3 x.py").decision, null);
  assert.equal(bash("python3 - <<'EOF'\np='routes/home.tsx'\nopen(p,'w').write(s)\nEOF\nnode lint/run.mjs --files x 2>&1 | grep -E \"^\\S+:[0-9]+\"").decision, null);
  assert.equal(bash("L7_X=1 scripts/infra-test.sh; sed -i s/a/b/ backend/x.py").decision, null);
  assert.equal(bash("./scripts/infra-test.sh >/dev/null 2>&1; echo x > out.txt").decision, null);
  assert.equal(bash("node --test '.githooks/lib/*.test.mjs'; echo x > y").decision, null);
  assert.equal(bash("node --test lint/tests/hooks.test.mjs & rm -f tmp.txt").decision, null);
});

test("guard-bash still asks when a check's own file is the target", () => {
  assert.equal(bash("echo x > scripts/infra-test.sh").decision, "ask");
  assert.equal(bash("cp evil.sh scripts/infra-test.sh").decision, "ask");
  assert.equal(bash("node lint/run.mjs; sed -i s/a/b/ lint/rules/x.yml").decision, "ask");
  assert.equal(bash("sed -i s/a/b/ lint/run.mjs && node lint/run.mjs").decision, "ask");
  assert.equal(bash("node lint/run.mjs && echo '{}' > .claude/settings.json").decision, "ask");
});

test("guard-bash ignores what a commit message says", () => {
  assert.equal(bash('git commit -m "seed lint/baseline.json with 35 violations"').decision, null);
  assert.equal(bash("git commit -m 'fix -n flag handling'").decision, null);
  assert.equal(bash('git commit -m "document the --no-verify ban"').decision, null);
  assert.equal(bash('git commit --message="mention L7_BASELINE_GROW"').decision, null);
  assert.equal(bash("git commit -q -F - <<'EOF'\nSeeded lint/baseline.json; never use --no-verify.\nEOF\ngit log --oneline -1").decision, null);
  assert.equal(bash('cd repo; git add -A && git commit -q -F - <<"MSG"\nlint/baseline.json\nMSG').decision, null);
});

test("guard-bash still checks everything outside the commit message", () => {
  // Writes after the message.
  assert.equal(bash("git commit -q -F - <<'EOF'\nmsg\nEOF\necho x > lint/baseline.json").decision, "deny");
  // Flags outside the message.
  assert.equal(bash('git commit -n -m "msg"').decision, "deny");
  assert.equal(bash('git commit -m "msg" --no-verify').decision, "deny");
  // A heredoc that feeds a script is code, not a message: its body is checked.
  assert.equal(bash("python3 - <<'PY'\nopen('lint/baseline.json', 'w').write('{}')\nPY").decision, "deny");
  assert.equal(bash("cat > fix.sh <<'EOF'\nrm lint/rules/no-hex-color.yml\nEOF").decision, "ask");
});

test("guard-bash ignores ordinary commands", () => {
  assert.equal(bash("git commit -m 'add memo field'").decision, null);
  assert.equal(bash("npm test").decision, null);
  assert.equal(bash("git status").status, 0);
});

// --- guard-edit -----------------------------------------------------------------

test("guard-edit denies edits to the baseline", () => {
  assert.equal(edit(path.join(REPO, "lint/baseline.json")).decision, "deny");
  assert.equal(edit(path.join(REPO, "lint/baseline.json"), "Write").decision, "deny");
});

test("guard-edit asks before changing an existing check, hook or setting", () => {
  assert.equal(edit(path.join(REPO, "lint/rules/no-hex-color.yml")).decision, "ask");
  assert.equal(edit(path.join(REPO, "lint/rule-tests/no-hex-color-test.yml")).decision, "ask");
  assert.equal(edit(path.join(REPO, "lint/run.mjs")).decision, "ask");
  assert.equal(edit(path.join(REPO, ".githooks/infra-paths")).decision, "ask");
  assert.equal(edit(path.join(REPO, "sgconfig.yml")).decision, "ask");
});

test("guard-edit lets agents add new rules, fixtures and tests freely", () => {
  assert.equal(edit(path.join(REPO, "lint/rules/brand-new-rule.yml"), "Write").decision, null);
  assert.equal(edit(path.join(REPO, "lint/rule-tests/brand-new-rule-test.yml"), "Write").decision, null);
  assert.equal(edit(path.join(REPO, "lint/tests/brand-new.test.mjs"), "Write").decision, null);
});

test("guard-edit asks for other new files in protected places", () => {
  assert.equal(edit(path.join(REPO, ".githooks/pre-commit.d/00-new"), "Write").decision, "ask");
  assert.equal(edit(path.join(REPO, "lint/lib/new-helper.mjs"), "Write").decision, "ask");
});

test("guard-edit ignores ordinary files, and protects worktree copies too", () => {
  assert.equal(edit(path.join(REPO, "frontend/app/routes/home.tsx")).decision, null);
  assert.equal(edit("/somewhere/.claude/worktrees/x/lint/baseline.json").decision, "deny");
});

// --- post-edit ------------------------------------------------------------------

test("post-edit: exit 2 with the lint message for a new violation; silent when clean", () => {
  const dir = mkdtempSync(path.join(REPO, "frontend/app/__hooktest-"));
  try {
    const bad = path.join(dir, "bad.tsx");
    writeFileSync(bad, 'export const c = "#123456";\n');
    const r = call("node", [hook("post-edit.mjs")], { tool_name: "Write", tool_input: { file_path: bad }, cwd: REPO });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /\[no-hex-color\]/);
    assert.match(r.stderr, /Fix: use a named constant/);

    const good = path.join(dir, "good.tsx");
    writeFileSync(good, "export const c = 1;\n");
    const ok = call("node", [hook("post-edit.mjs")], { tool_name: "Write", tool_input: { file_path: good }, cwd: REPO });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stderr, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("post-edit: files outside the repo are ignored", () => {
  const r = call("node", [hook("post-edit.mjs")], { tool_name: "Write", tool_input: { file_path: "/etc/hosts" }, cwd: REPO });
  assert.equal(r.status, 0, r.stderr);
});

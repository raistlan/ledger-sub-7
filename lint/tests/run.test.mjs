// End-to-end tests for lint/run.mjs in a throwaway git repo.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const AST_GREP = path.join(REPO, "node_modules/.bin/ast-grep");
const OXLINT = path.join(REPO, "node_modules/.bin/oxlint");
const TSGOLINT = path.join(REPO, "node_modules/.bin/tsgolint");
const RUFF = path.join(REPO, "backend/.venv/bin/ruff");

function makeRepo() {
  const dir = mkdtempSync(path.join(process.env.L7_TEST_TMP || tmpdir(), "l7-lint-"));
  for (const p of ["sgconfig.yml", ".oxlintrc.json", "backend/ruff.toml", "lint/rules", "lint/lib", "lint/run.mjs"]) {
    cpSync(path.join(REPO, p), path.join(dir, p), { recursive: true });
  }
  mkdirSync(path.join(dir, "frontend/app"), { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  git("config", "core.hooksPath", "/dev/null");
  return { dir, git };
}

function run(dir, args, env = {}) {
  const r = spawnSync("node", ["lint/run.mjs", ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, L7_AST_GREP: AST_GREP, L7_OXLINT: OXLINT, L7_TSGOLINT: TSGOLINT, L7_RUFF: RUFF, L7_BASELINE_GROW: "", ...env },
  });
  return { status: r.status, out: r.stdout + r.stderr };
}

const write = (dir, p, text) => writeFileSync(path.join(dir, p), text);
const read = (dir, p) => readFileSync(path.join(dir, p), "utf8");
const hex = (n) => Array.from({ length: n }, (_, i) => `export const c${i} = "#00000${i}";`).join("\n") + "\n";

let repo;
before(() => {
  repo = makeRepo();
  write(repo.dir, "frontend/app/a.tsx", hex(3));
  write(repo.dir, "lint/baseline.json", JSON.stringify({ "no-hex-color": { "frontend/app/a.tsx": 3 } }, null, 2) + "\n");
  repo.git("add", "-A");
  repo.git("commit", "-qm", "init");
});

test("--staged: a new violation in a new file fails with the rule's fix and path", () => {
  const { dir, git } = repo;
  write(dir, "frontend/app/b.tsx", 'export const x = "#123456";\n');
  git("add", "frontend/app/b.tsx");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /frontend\/app\/b\.tsx:1/);
  assert.match(r.out, /\[no-hex-color\]/);
  assert.match(r.out, /Fix: use a named constant/);
  assert.match(r.out, /Rule: lint\/rules\/no-hex-color\.yml/);
  assert.match(r.out, /stop and ask the user/);
  git("reset", "-q", "frontend/app/b.tsx");
  rmSync(path.join(dir, "frontend/app/b.tsx"));
});

test("--staged: counts come from the index, not the working tree", () => {
  const { dir, git } = repo;
  // Stage a fix (3 -> 2), then add 2 more violations to the working tree only.
  write(dir, "frontend/app/a.tsx", hex(2));
  git("add", "frontend/app/a.tsx");
  write(dir, "frontend/app/a.tsx", hex(4));
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /baseline: frontend\/app\/a\.tsx no-hex-color 3 → 2/);
  // The lowered baseline is written and staged.
  assert.deepEqual(JSON.parse(read(dir, "lint/baseline.json")), { "no-hex-color": { "frontend/app/a.tsx": 2 } });
  assert.match(git("diff", "--cached", "--name-only"), /lint\/baseline\.json/);
  git("commit", "-qm", "fix one");
});

test("--staged: growth fails, and the owner's L7_BASELINE_GROW=1 allows it", () => {
  const { dir, git } = repo;
  write(dir, "frontend/app/a.tsx", hex(4)); // baseline is now 2
  git("add", "frontend/app/a.tsx");
  const blocked = run(dir, ["--staged"]);
  assert.equal(blocked.status, 1, blocked.out);
  assert.match(blocked.out, /allows 2 here; found 4/);
  const grown = run(dir, ["--staged"], { L7_BASELINE_GROW: "1" });
  assert.equal(grown.status, 0, grown.out);
  assert.match(grown.out, /baseline GROWN: frontend\/app\/a\.tsx no-hex-color 2 → 4/);
  git("commit", "-qm", "owner grows");
});

test("--staged: renaming a baselined file keeps its allowance", () => {
  const { dir, git } = repo;
  git("mv", "frontend/app/a.tsx", "frontend/app/renamed.tsx");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(JSON.parse(read(dir, "lint/baseline.json")), { "no-hex-color": { "frontend/app/renamed.tsx": 4 } });
  git("commit", "-qm", "rename");
});

test("--staged: a suppression comment fails", () => {
  const { dir, git } = repo;
  write(dir, "frontend/app/s.tsx", "// eslint-disable-next-line\nexport const y = 1;\n");
  git("add", "frontend/app/s.tsx");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /frontend\/app\/s\.tsx:1\s+\[no-suppression-comment\]/);
  git("reset", "-q", "frontend/app/s.tsx");
  rmSync(path.join(dir, "frontend/app/s.tsx"));
});

test("--staged: a baseline entry for a rule that no longer exists fails", () => {
  const { dir, git } = repo;
  write(dir, "lint/baseline.json", JSON.stringify({ gone: { "x.tsx": 1 } }) + "\n");
  git("add", "lint/baseline.json");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /no check named "gone"/);
  git("checkout", "-q", "HEAD", "--", "lint/baseline.json");
});

test("--staged: checks fed by other tools (pytest-warnings) are not orphans", () => {
  const { dir, git } = repo;
  const before = read(dir, "lint/baseline.json");
  const withWarnings = { ...JSON.parse(before), "pytest-warnings": { backend: 23 } };
  write(dir, "lint/baseline.json", JSON.stringify(withWarnings, null, 2) + "\n");
  git("add", "lint/baseline.json");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 0, r.out);
  // Its entry is left alone: "backend" is never a file in scope.
  assert.deepEqual(JSON.parse(read(dir, "lint/baseline.json"))["pytest-warnings"], { backend: 23 });
  git("checkout", "-q", "HEAD", "--", "lint/baseline.json");
});

test("--staged: an oxlint finding fails as check oxlint, with its rule code", () => {
  const { dir, git } = repo;
  write(dir, "frontend/app/c.ts", 'import { a } from "./a";\nexport const y = 1;\n');
  git("add", "frontend/app/c.ts");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /frontend\/app\/c\.ts:1  \[oxlint\]  eslint\(no-unused-vars\)/);
  assert.match(r.out, /Rule: \.oxlintrc\.json/);
  git("reset", "-q", "frontend/app/c.ts");
});

test("type-aware oxlint rules", async (t) => {
  const { dir, git } = makeRepo();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  write(dir, "lint/baseline.json", "{}\n");
  write(dir, "frontend/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", types: [] } }));
  write(dir, "frontend/app/save.ts", "export async function save() {\n  return 1;\n}\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  write(dir, "frontend/app/caller.ts", 'import { save } from "./save";\n\nsave();\n');
  git("add", "frontend/app/caller.ts");

  await t.test("--staged fails without frontend/node_modules, saying how to fix it", () => {
    const r = run(dir, ["--staged"]);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /Run `npm install` in frontend\//);
  });

  await t.test("--files skips them without frontend/node_modules, and says so", () => {
    const r = run(dir, ["--files", "frontend/app/caller.ts"]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /type-aware rules skipped/);
  });

  mkdirSync(path.join(dir, "frontend/node_modules"));
  write(dir, "frontend/node_modules/keep.txt", "keep");

  for (const args of [["--staged"], ["--files", "frontend/app/caller.ts"]]) {
    await t.test(`${args[0]} sees types from files outside the scope`, () => {
      const r = run(dir, args);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /frontend\/app\/caller\.ts:3  \[oxlint\]  typescript\(no-floating-promises\)/);
      assert.equal(read(dir, "frontend/node_modules/keep.txt"), "keep");
    });
  }

  await t.test("a broken tsconfig stops the runner", () => {
    write(dir, "frontend/tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: "." } }));
    const r = run(dir, ["--files", "frontend/app/caller.ts"]);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /can't load frontend\/tsconfig\.json/);
  });
});

test("--staged: a ruff finding fails as check ruff, with its rule code", () => {
  const { dir, git } = repo;
  mkdirSync(path.join(dir, "backend/app"), { recursive: true });
  write(dir, "backend/app/m.py", "import os\n\nX = 1\n");
  git("add", "backend/app/m.py");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /backend\/app\/m\.py:1  \[ruff\]  F401/);
  assert.match(r.out, /Rule: backend\/ruff\.toml/);
  git("reset", "-q", "backend/app/m.py");
});

test("--staged: clean JS and Python files pass every tool", () => {
  const { dir, git } = repo;
  mkdirSync(path.join(dir, "backend/app"), { recursive: true });
  write(dir, "frontend/app/d.ts", "export const z = 1;\n");
  write(dir, "backend/app/n.py", "X = 1\n");
  git("add", "frontend/app/d.ts", "backend/app/n.py");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 0, r.out);
  git("reset", "-q", "frontend/app/d.ts", "backend/app/n.py");
});

test("--staged: a route over 300 lines fails, counted as lines over the limit", () => {
  const { dir, git } = repo;
  mkdirSync(path.join(dir, "frontend/app/routes"), { recursive: true });
  write(dir, "frontend/app/routes/long.tsx", "export const a = 1;\n".repeat(302));
  git("add", "frontend/app/routes/long.tsx");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /routes\/long\.tsx:301  \[route-length\]  Route file is 302 lines; the limit is 300 \(2 over\)/);
  assert.match(r.out, /Rule: lint\/lib\/structure\.mjs/);
  git("reset", "-q", "frontend/app/routes/long.tsx");
});

test("--staged: a new util needs its test staged with it", () => {
  const { dir, git } = repo;
  mkdirSync(path.join(dir, "frontend/app/utils"), { recursive: true });
  write(dir, "frontend/app/utils/u.ts", "export const u = 1;\n");
  write(dir, "frontend/app/utils/u.test.ts", "test('u', () => {});\n");
  git("add", "frontend/app/utils/u.ts");
  const alone = run(dir, ["--staged"]);
  assert.equal(alone.status, 1, alone.out);
  assert.match(alone.out, /utils\/u\.ts:1  \[neighbor-test\]  No test next to it/);
  git("add", "frontend/app/utils/u.test.ts");
  const paired = run(dir, ["--staged"]);
  assert.equal(paired.status, 0, paired.out);
  git("commit", "-qm", "util with test");
});

test("--staged: deleting a util's test fails on the util", () => {
  const { dir, git } = repo;
  git("rm", "-q", "frontend/app/utils/u.test.ts");
  const r = run(dir, ["--staged"]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /utils\/u\.ts:1  \[neighbor-test\]/);
  git("reset", "-q", "HEAD", "--", "frontend/app/utils/u.test.ts");
  git("checkout", "-q", "--", "frontend/app/utils/u.test.ts");
});

test("--files: reports on the working tree and never writes the baseline", () => {
  const { dir } = repo;
  const before = read(dir, "lint/baseline.json");
  write(dir, "frontend/app/w.tsx", 'export const z = "#abcdef";\n');
  const r = run(dir, ["--files", path.join(dir, "frontend/app/w.tsx")]);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /frontend\/app\/w\.tsx:1/);
  assert.equal(read(dir, "lint/baseline.json"), before);
  rmSync(path.join(dir, "frontend/app/w.tsx"));
  const clean = run(dir, ["--files", "frontend/app/renamed.tsx"]);
  assert.equal(clean.status, 0, clean.out);
});

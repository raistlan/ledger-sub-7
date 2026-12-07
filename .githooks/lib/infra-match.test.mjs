// Run: node --test '.githooks/lib/*.test.mjs'
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { parseManifest, matchPaths } from "./infra-match.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.join(here, "..", "infra-paths");
const matcherPath = path.join(here, "infra-match.mjs");

test("parseManifest skips comment and blank lines and trims whitespace", () => {
  const text = [
    "# Server infrastructure",
    "",
    "backend/**",
    "   ",
    "  docker-compose.yml  ",
    "# scripts/ignored.sh",
    "\tscripts/infra-test.sh",
    "",
  ].join("\n");
  assert.deepEqual(parseManifest(text), [
    "backend/**",
    "docker-compose.yml",
    "scripts/infra-test.sh",
  ]);
});

test("parseManifest handles CRLF line endings", () => {
  assert.deepEqual(parseManifest("backend/**\r\n# c\r\ndocker-compose.yml\r\n"), [
    "backend/**",
    "docker-compose.yml",
  ]);
});

test("matchPaths returns a matching path", () => {
  assert.deepEqual(matchPaths(["docker-compose.yml"], ["docker-compose.yml"]), [
    "docker-compose.yml",
  ]);
});

test("matchPaths returns nothing for a non-matching path", () => {
  assert.deepEqual(matchPaths(["README.md"], ["backend/**", "docker-compose.yml"]), []);
});

test("an exact glob does not match the same filename in a subdirectory", () => {
  assert.deepEqual(matchPaths(["frontend/docker-compose.yml"], ["docker-compose.yml"]), []);
});

test("nested globs match deep paths", () => {
  assert.deepEqual(matchPaths(["backend/app/routers/entries.py"], ["backend/**"]), [
    "backend/app/routers/entries.py",
  ]);
});

test("a directory glob does not match a sibling with the same prefix", () => {
  assert.deepEqual(matchPaths(["backendx/app.py", "backend.md"], ["backend/**"]), []);
});

test("nested globs match dotfiles and dot-directories", () => {
  // path.matchesGlob skips dot-segments by default; the manifest must not.
  const paths = ["backend/.dockerignore", "backend/.env.example", "backend/app/.cache/x.py"];
  assert.deepEqual(matchPaths(paths, ["backend/**"]), paths);
});

test("globs that name a dot-directory match it", () => {
  assert.deepEqual(matchPaths([".githooks/infra-paths"], [".githooks/infra-paths"]), [
    ".githooks/infra-paths",
  ]);
  assert.deepEqual(matchPaths([".githooks/pre-commit.d/50-infra-tests"], [".githooks/**"]), [
    ".githooks/pre-commit.d/50-infra-tests",
  ]);
});

test("matchPaths keeps input order and returns only matches", () => {
  const paths = ["frontend/app/root.tsx", "backend/app/main.py", "docs/x.md", "docker-compose.yml"];
  assert.deepEqual(matchPaths(paths, ["docker-compose.yml", "backend/**"]), [
    "backend/app/main.py",
    "docker-compose.yml",
  ]);
});

test("matchPaths with an empty manifest matches nothing", () => {
  assert.deepEqual(matchPaths(["backend/app/main.py"], []), []);
});

// --- The real manifest -------------------------------------------------------

const realManifest = () => parseManifest(readFileSync(manifestPath, "utf8"));

test("real manifest: a frontend-only commit matches nothing", () => {
  const paths = [
    "frontend/app/routes/home.tsx",
    "frontend/app/utils/win95.ts",
    "frontend/package.json",
    "frontend/Dockerfile",
    "docs/plans/2026-12-06-feat-infra-test-commit-hook.md",
    "CLAUDE.md",
  ];
  assert.deepEqual(matchPaths(paths, realManifest()), []);
});

test("real manifest: backend code, migrations, requirements and compose match", () => {
  const paths = [
    "backend/app/routers/entries.py",
    "backend/alembic/versions/001_initial_schema.py",
    "backend/requirements.txt",
    "docker-compose.yml",
  ];
  assert.deepEqual(matchPaths(paths, realManifest()), paths);
});

test("real manifest: the hook covers itself", () => {
  const paths = [
    ".githooks/infra-paths",
    ".githooks/pre-commit.d/50-infra-tests",
    "scripts/infra-test.sh",
  ];
  assert.deepEqual(matchPaths(paths, realManifest()), paths);
});

// --- CLI used by the hook ----------------------------------------------------

test("CLI reads NUL-separated paths on stdin and prints matches one per line", () => {
  const input = ["frontend/app/root.tsx", "backend/app/main.py", "docker-compose.yml"].join("\0") + "\0";
  const r = spawnSync(process.execPath, [matcherPath, manifestPath], { input, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "backend/app/main.py\ndocker-compose.yml\n");
});

test("CLI prints nothing when no path matches", () => {
  const r = spawnSync(process.execPath, [matcherPath, manifestPath], {
    input: "frontend/app/root.tsx\0",
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
});

test("CLI fails when the manifest is missing", () => {
  const r = spawnSync(process.execPath, [matcherPath, path.join(here, "no-such-manifest")], {
    input: "",
    encoding: "utf8",
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no-such-manifest/);
});

#!/usr/bin/env node
// Config drift checks: the test-infrastructure settings that keep tests on the
// right database, and the .env templates that wire a new setup correctly.
//
//   node infra-config.mjs --index   staged content; only checks the commit touches
//                                   (.githooks/pre-commit.d/20-config, every commit)
//   node infra-config.mjs --tree    working tree; every check (scripts/infra-test.sh, run by hand)
//
// Needs the docker CLI (not the daemon) when docker-compose.yml or
// scripts/infra-test.sh is in play. Exit: 0 ok, 1 drift found, 2 the check broke.
// Tests: infra-config.test.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = ".githooks/lib/infra-config.mjs";
export const PORT = 5434;
export const PROJECT = "l7-test";
const RUNTIME_ENV = new Set(["NODE_ENV"]);
const NEON_HOST = /ep-[a-z0-9-]+\.[a-z0-9.-]*neon\.tech/g;

// --- Pure checks ----------------------------------------------------------------

/** Problems with the db-test service in `docker compose config --format json` output. */
export function checkCompose(config) {
  const s = config?.services?.["db-test"];
  if (!s) return ["docker-compose.yml has no db-test service"];
  const problems = [];
  if (!/^postgres:18([.-]|$)/.test(s.image ?? "")) {
    problems.push(`db-test image is ${s.image}; it must be PostgreSQL 18 (postgres:18*), Neon's major version`);
  }
  const ports = s.ports ?? [];
  const published = ports.find((p) => String(p.published) === String(PORT));
  if (!published) problems.push(`db-test must publish host port ${PORT} (found ${ports.map((p) => p.published).join(", ") || "none"})`);
  else if (Number(published.target) !== 5432) problems.push(`db-test port ${PORT} must map to 5432 in the container (found ${published.target})`);
  if (!s.tmpfs?.length) problems.push("db-test data must live on tmpfs, so every container start is clean");
  const named = (s.volumes ?? []).filter((v) => v.type === "volume");
  if (named.length) problems.push(`db-test must not use a named volume (found ${named.map((v) => v.source).join(", ")})`);
  if (!s.profiles?.includes("test")) problems.push('db-test must be under the compose profile "test", so plain `docker compose up` doesn\'t start it');
  if (s.environment?.POSTGRES_DB !== "l7_test") problems.push(`db-test POSTGRES_DB must be l7_test (found ${s.environment?.POSTGRES_DB})`);
  return problems;
}

/** Problems with scripts/infra-test.sh's port and compose project. */
export function checkScriptAgreesWithCompose(script) {
  const problems = [];
  const port = /^DB_PORT=(\d+)/m.exec(script)?.[1];
  if (Number(port) !== PORT) problems.push(`scripts/infra-test.sh DB_PORT is ${port}; it must be ${PORT}, db-test's port`);
  if (!new RegExp(`-p ${PROJECT}\\b`).test(script)) problems.push(`scripts/infra-test.sh must use the compose project ${PROJECT}`);
  return problems;
}

export const envKeys = (text) =>
  text.split("\n").map((l) => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1]).filter(Boolean);

/** Field names of `class Settings(...)` in app/config.py (UPPER_CASE annotated attributes). */
export function settingsFields(configPy) {
  const body = /^class Settings\b[^\n]*\n((?:[ \t]+[^\n]*\n|\s*\n)*)/m.exec(configPy)?.[1] ?? "";
  return [...body.matchAll(/^[ \t]+([A-Z][A-Z0-9_]*)\s*:/gm)].map((m) => m[1]);
}

export const environReads = (text) => [...new Set([...text.matchAll(/os\.environ(?:\.get\(|\[)\s*["']([A-Z0-9_]+)["']/g)].map((m) => m[1]))];

export const processEnvReads = (text) => [...new Set([...text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]))];

/** Both directions: every key the code reads is in its template, and every template key is read. */
export function checkEnvTemplates({ backendTemplate, configPy, alembicEnv, frontendTemplate, frontendReads }) {
  const problems = [];
  const compare = (template, read, name, readers) => {
    const keys = new Set(envKeys(template));
    for (const k of read) if (!keys.has(k)) problems.push(`${k} is read by ${readers} but missing from ${name}`);
    for (const k of keys) if (!read.has(k)) problems.push(`${k} is in ${name} but not read by ${readers}`);
  };
  compare(backendTemplate, new Set([...settingsFields(configPy), ...environReads(alembicEnv)]), "backend/.env.example", "app/config.py Settings or alembic/env.py");
  compare(frontendTemplate, new Set(frontendReads.filter((k) => !RUNTIME_ENV.has(k))), "frontend/.env.example", "frontend/app");
  return problems;
}

export function findNeonHosts(text) {
  const found = [];
  text.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(NEON_HOST)) found.push({ line: i + 1, host: m[0] });
  });
  return found;
}

// --- Reading the repo (index or working tree) --------------------------------------

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (args, input) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", input, maxBuffer: 64 << 20 });

function source(mode) {
  const index = mode === "index";
  return {
    read: (p) => (index ? git(["show", `:${p}`]) : readFileSync(path.join(ROOT, p), "utf8")),
    grep: (args) => {
      const r = spawnSync("git", ["grep", ...(index ? ["--cached"] : []), ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
      return r.status === 0 ? r.stdout : "";
    },
    compose: () => {
      const file = index ? git(["show", ":docker-compose.yml"]) : null;
      const r = spawnSync(
        "docker",
        ["compose", "-f", index ? "-" : path.join(ROOT, "docker-compose.yml"), "--project-directory", ROOT, "-p", PROJECT, "--profile", "test", "config", "--format", "json"],
        { cwd: ROOT, encoding: "utf8", input: file ?? undefined },
      );
      if (r.error || r.status !== 0) throw new Error(`docker compose config failed: ${r.error?.message ?? r.stderr}`);
      return JSON.parse(r.stdout);
    },
  };
}

const ENV_FILES = /^(backend\/\.env\.example|frontend\/\.env\.example|backend\/app\/config\.py|backend\/alembic\/env\.py|frontend\/app\/.*\.(ts|tsx))$/;
const COMPOSE_FILES = /^(docker-compose\.yml|scripts\/infra-test\.sh)$/;

function run(mode) {
  const src = source(mode);
  let staged = null;
  if (mode === "index") {
    staged = git(["diff", "--cached", "--name-only", "--diff-filter=d", "-z"]).split("\0").filter(Boolean);
    if (!staged.length) return [];
  }
  const touches = (re) => staged === null || staged.some((f) => re.test(f));
  const problems = [];

  if (touches(COMPOSE_FILES)) {
    problems.push(...checkCompose(src.compose()).map((p) => ({ what: p, fix: "restore db-test's test settings in docker-compose.yml" })));
    problems.push(...checkScriptAgreesWithCompose(src.read("scripts/infra-test.sh")).map((p) => ({ what: p, fix: "keep scripts/infra-test.sh and db-test in step" })));
  }

  if (touches(ENV_FILES)) {
    const frontendReads = processEnvReads(src.grep(["-h", "-E", "process\\.env\\.[A-Z][A-Z0-9_]*", "--", "frontend/app", ":!*.test.*"]));
    const found = checkEnvTemplates({
      backendTemplate: src.read("backend/.env.example"),
      configPy: src.read("backend/app/config.py"),
      alembicEnv: src.read("backend/alembic/env.py"),
      frontendTemplate: src.read("frontend/.env.example"),
      frontendReads,
    });
    problems.push(...found.map((p) => ({ what: p, fix: "add or remove the key in the .env.example template, with a placeholder value, never a secret" })));
  }

  const neonArgs = ["-n", "-I", "-E", NEON_HOST.source, "--", ...(staged ?? ["."])];
  for (const line of src.grep(neonArgs).split("\n").filter(Boolean)) {
    const [file, lineNo] = line.split(":", 2);
    problems.push({ what: `${file}:${lineNo} contains a Neon database host`, fix: "remove it; real connection strings belong in .env (gitignored) or Cloud Run secrets" });
  }
  return problems;
}

function main() {
  const mode = process.argv[2] === "--index" ? "index" : process.argv[2] === "--tree" ? "tree" : null;
  if (!mode) {
    process.stderr.write("usage: node .githooks/lib/infra-config.mjs --index | --tree\n");
    return 2;
  }
  let problems;
  try {
    problems = run(mode);
  } catch (err) {
    process.stderr.write(`[config]  check failed to run: ${err.message}\n  Fix: is the docker CLI installed? Check: ${SELF}\n`);
    return 2;
  }
  for (const p of problems) process.stderr.write(`[config]  ${p.what}\n  Fix: ${p.fix}\n  Check: ${SELF}   (git log for history)\n`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}

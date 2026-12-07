// Match staged paths against the infrastructure manifest (.githooks/infra-paths).
//
// Library:  parseManifest(text) -> globs; matchPaths(paths, globs) -> matched paths
// CLI:      node infra-match.mjs <manifest>   (NUL-separated paths on stdin,
//           matched paths on stdout, one per line; exit 2 on error)
//
// Tests: node --test '.githooks/lib/*.test.mjs'
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Globs from manifest text: one per line, `#` comment lines and blank lines skipped. */
export function parseManifest(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

// path.matchesGlob never lets `*` or `**` match a segment that starts with a
// dot, so `backend/**` would miss `backend/.dockerignore`. Rewrite leading dots
// in both path and glob to a placeholder, so dot-segments match like any other
// and a glob that names a dot-segment (`.githooks/...`) still matches it.
const DOT = "__l7dot__";
const undot = (s) => s.replace(/(^|\/)\./g, `$1${DOT}`);

/** The paths (in input order) that match at least one glob. */
export function matchPaths(paths, globs) {
  const patterns = globs.map(undot);
  return paths.filter((p) => {
    const candidate = undot(p);
    return patterns.some((g) => path.posix.matchesGlob(candidate, g));
  });
}

function main(argv) {
  const manifestFile = argv[2];
  if (!manifestFile) {
    process.stderr.write("usage: node infra-match.mjs <manifest>  (paths on stdin, NUL-separated)\n");
    return 2;
  }
  let globs;
  try {
    globs = parseManifest(readFileSync(manifestFile, "utf8"));
  } catch (err) {
    process.stderr.write(`infra-match: cannot read manifest ${manifestFile}: ${err.message}\n`);
    return 2;
  }
  const paths = readFileSync(0, "utf8").split("\0").filter(Boolean);
  const matched = matchPaths(paths, globs);
  if (matched.length) process.stdout.write(matched.join("\n") + "\n");
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv);
}

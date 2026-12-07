// Structural checks that need a file's size or its neighbours, not its syntax.
// Pure: callers pass text and an exists(path) function. Tests: lint/tests/structure.test.mjs
//
//   route-length   route files stay under ROUTE_LIMIT lines. The count is the number of
//                  lines over the limit, so a long route may shrink but never grow.
//   neighbor-test  every hook and util has a test next to it (x.ts → x.test.ts(x)).

export const ROUTE_LIMIT = 300;
const ROUTE = /^frontend\/app\/routes\/[^/]+\.tsx?$/;
const NEIGHBOR_SOURCE = /^(frontend\/app\/(?:hooks|utils)\/[^/]+?)\.tsx?$/;
const NEIGHBOR_TEST = /^(frontend\/app\/(?:hooks|utils)\/[^/]+?)\.test\.tsx?$/;
const isTest = (file) => /\.test\.tsx?$/.test(file);

export const CHECKS = ["route-length", "neighbor-test"];

export const NOTES = {
  "route-length":
    `Fix: route files are orchestration only. Move logic into a hook (frontend/app/hooks/),\n` +
    `UI into a component (frontend/app/components/), pure functions into frontend/app/utils/.\n` +
    `The count is lines over ${ROUTE_LIMIT}: a route already over may shrink but not grow.`,
  "neighbor-test":
    "Fix: write the test next to the file (Jest + React Testing Library): at least one\n" +
    "test proving the hook or util works, before or with the code.",
};

/** Lines as `wc -l` would count them, plus a last line with no newline. */
function lineCount(text) {
  if (!text) return 0;
  const n = text.split("\n").length;
  return text.endsWith("\n") ? n - 1 : n;
}

export function routeLength(file, text) {
  if (!ROUTE.test(file) || isTest(file)) return [];
  const n = lineCount(text);
  if (n <= ROUTE_LIMIT) return [];
  return [{
    check: "route-length",
    file,
    line: ROUTE_LIMIT + 1,
    weight: n - ROUTE_LIMIT,
    message: `Route file is ${n} lines; the limit is ${ROUTE_LIMIT} (${n - ROUTE_LIMIT} over)`,
    note: NOTES["route-length"],
  }];
}

export function missingNeighborTest(file, exists) {
  const m = NEIGHBOR_SOURCE.exec(file);
  if (!m || isTest(file)) return [];
  const [ts, tsx] = [`${m[1]}.test.ts`, `${m[1]}.test.tsx`];
  if (exists(ts) || exists(tsx)) return [];
  return [{
    check: "neighbor-test",
    file,
    line: 1,
    message: `No test next to it: expected ${ts.replace("frontend/app/", "")} (or .tsx)`,
    note: NOTES["neighbor-test"],
  }];
}

/** The source files a hooks/utils test belongs to, so changing the test re-checks them. */
export function sourceForTest(file) {
  const m = NEIGHBOR_TEST.exec(file);
  return m ? [`${m[1]}.ts`, `${m[1]}.tsx`] : [];
}

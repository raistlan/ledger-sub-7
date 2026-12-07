import { test } from "node:test";
import assert from "node:assert/strict";
import { routeLength, missingNeighborTest, sourceForTest, ROUTE_LIMIT } from "../lib/structure.mjs";

const lines = (n) => "x\n".repeat(n);

test("routeLength: a route at the limit is fine", () => {
  assert.deepEqual(routeLength("frontend/app/routes/home.tsx", lines(ROUTE_LIMIT)), []);
});

test("routeLength: counts the lines over the limit, reported at the first one", () => {
  const [v] = routeLength("frontend/app/routes/home.tsx", lines(ROUTE_LIMIT + 7));
  assert.equal(v.check, "route-length");
  assert.equal(v.weight, 7);
  assert.equal(v.line, ROUTE_LIMIT + 1);
  assert.match(v.message, /307 lines/);
});

test("routeLength: a missing final newline still counts the last line", () => {
  assert.equal(routeLength("frontend/app/routes/a.ts", lines(ROUTE_LIMIT) + "y")[0].weight, 1);
});

test("routeLength: ignores tests and files outside routes/", () => {
  assert.deepEqual(routeLength("frontend/app/routes/home.test.tsx", lines(400)), []);
  assert.deepEqual(routeLength("frontend/app/components/Big.tsx", lines(400)), []);
});

test("missingNeighborTest: a hook or util without a .test.ts(x) next to it", () => {
  const has = (set) => (p) => set.includes(p);
  const [v] = missingNeighborTest("frontend/app/utils/api.ts", has([]));
  assert.equal(v.check, "neighbor-test");
  assert.match(v.message, /utils\/api\.test\.ts/);
  assert.deepEqual(missingNeighborTest("frontend/app/utils/fmt.ts", has(["frontend/app/utils/fmt.test.ts"])), []);
  assert.deepEqual(missingNeighborTest("frontend/app/hooks/useX.ts", has(["frontend/app/hooks/useX.test.tsx"])), []);
});

test("missingNeighborTest: only hooks/ and utils/ sources, never tests or other folders", () => {
  const none = () => false;
  assert.deepEqual(missingNeighborTest("frontend/app/utils/fmt.test.ts", none), []);
  assert.deepEqual(missingNeighborTest("frontend/app/components/W95Btn.tsx", none), []);
  assert.deepEqual(missingNeighborTest("frontend/app/utils/nested/x.ts", none), []);
  assert.deepEqual(missingNeighborTest("frontend/app/utils/notes.md", none), []);
});

test("sourceForTest: maps a hooks/utils test back to its source, both extensions", () => {
  assert.deepEqual(sourceForTest("frontend/app/utils/fmt.test.ts"), ["frontend/app/utils/fmt.ts", "frontend/app/utils/fmt.tsx"]);
  assert.deepEqual(sourceForTest("frontend/app/hooks/useX.test.tsx"), ["frontend/app/hooks/useX.ts", "frontend/app/hooks/useX.tsx"]);
  assert.deepEqual(sourceForTest("frontend/app/routes/home.test.tsx"), []);
  assert.deepEqual(sourceForTest("frontend/app/utils/fmt.ts"), []);
});

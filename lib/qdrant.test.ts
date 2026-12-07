import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFilter } from "./qdrant.ts";
import type { Filters } from "./types.ts";

// Request bodies are untyped at runtime; cast the way a route receives them.
const build = (f: unknown) => buildFilter(f as Filters);

test("storefront filters build the expected conditions", () => {
  assert.equal(build(undefined), undefined);
  assert.equal(build({}), undefined);
  assert.deepEqual(build({ department: "Women", priceMin: 10, priceMax: 50, ratingMin: 4, inStock: true }), {
    must: [
      { key: "department", match: { value: "Women" } },
      { key: "price", range: { gte: 10, lte: 50 } },
      { key: "average_rating", range: { gte: 4 } },
      { key: "stock", range: { gt: 0 } },
    ],
  });
  // A cleared or unparseable URL param arrives as null and means "not set".
  assert.equal(build({ brand: "", priceMin: null, inStock: null }), undefined);
  assert.equal(buildFilter({ brand: "Acme" }, "brand"), undefined);
});

test("filter values of the wrong type or size are rejected", () => {
  for (const bad of [
    { department: { any: ["a"] } },
    { brand: ["a", "b"] },
    { category: 5 },
    { group: "x".repeat(257) },
    { priceMin: "10" },
    { priceMax: { gt: 0 } },
    { ratingMin: Infinity },
    { inStock: "1" },
    "department",
    [],
  ]) {
    assert.throws(() => build(bad), /Invalid filter/, JSON.stringify(bad));
  }
});

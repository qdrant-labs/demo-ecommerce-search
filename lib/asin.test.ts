import { test } from "node:test";
import assert from "node:assert/strict";
import { asinToPointId } from "./asin.ts";

// Reference values from Python's uuid.uuid5(NAMESPACE_URL, "asin:" + asin),
// the exact call the ingest script makes. A mismatch means the route would
// address the wrong point.
test("asinToPointId matches Python's uuid5 for known ASINs", () => {
  assert.equal(asinToPointId("B092MTZTWD"), "84447a54-cd19-56fb-aa8a-4ace689556ce");
  assert.equal(asinToPointId("B0B3DDK2LV"), "7263ec3a-c7f4-5b09-aa20-15a79e830b94");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFormula, resolveWeights, DEFAULT_WEIGHTS } from "./formula.ts";

const NOW = "2026-07-09T00:00:00Z";

type Preset = { id: string; name: string; description: string; weights: Record<string, number> };
const presets = JSON.parse(
  readFileSync(new URL("../fixtures/presets.json", import.meta.url), "utf8"),
) as Preset[];

const KNOWN_KEYS = new Set(Object.keys(DEFAULT_WEIGHTS));

test("every shipped preset resolves and builds without throwing", () => {
  for (const preset of presets) {
    assert.doesNotThrow(() => resolveWeights(preset.weights), `preset ${preset.id}`);
    assert.doesNotThrow(() => buildFormula(preset.weights, NOW), `preset ${preset.id}`);
  }
});

test("every preset has a nonempty description", () => {
  for (const preset of presets) {
    assert.equal(typeof preset.description, "string", `preset ${preset.id}`);
    assert.ok(preset.description.trim().length > 0, `preset ${preset.id} description is empty`);
  }
});

test("preset ids are unique", () => {
  const ids = presets.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("every preset weight key is a known Weights key", () => {
  for (const preset of presets) {
    for (const key of Object.keys(preset.weights)) {
      assert.ok(KNOWN_KEYS.has(key), `preset ${preset.id} has unknown weight key: ${key}`);
    }
  }
});

test("winter-high-margin builds the exact expected formula terms", () => {
  const preset = presets.find((p) => p.id === "winter-high-margin");
  assert.ok(preset, "winter-high-margin preset present");
  const formula = buildFormula(preset!.weights, NOW);
  // buildFormula lays terms out as [weight, field] in a fixed order.
  assert.deepEqual(formula.sum[1].mult, [0.35, "margin_norm"]);
  assert.deepEqual(formula.sum[2].mult, [0.2, "pop_norm"]);
  assert.equal(formula.sum[3].mult[0], 0.25); // freshness (exp_decay term)
  assert.equal(formula.sum[6].mult[0], -10); // stock gate
});

test("each preset's margin weight lands at the margin_norm position", () => {
  for (const preset of presets) {
    const formula = buildFormula(preset.weights, NOW);
    const expected = resolveWeights(preset.weights).margin;
    assert.deepEqual(formula.sum[1].mult, [expected, "margin_norm"], `preset ${preset.id}`);
  }
});

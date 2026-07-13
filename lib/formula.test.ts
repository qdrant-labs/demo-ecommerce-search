import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFormula, resolveWeights, scoreBreakdown, DEFAULT_WEIGHTS } from "./formula.ts";

const NOW = "2026-07-09T00:00:00Z";

test("default weights produce the expected formula JSON", () => {
  const formula = buildFormula({}, NOW);
  assert.deepEqual(formula, {
    sum: [
      { mult: [1, "$score"] },
      { mult: [0, "margin_norm"] },
      { mult: [0, "pop_norm"] },
      {
        mult: [
          0,
          {
            exp_decay: {
              x: { datetime_key: "listed_at" },
              target: { datetime: NOW },
              scale: 7776000,
              midpoint: 0.5,
            },
          },
        ],
      },
      { mult: [0, { lin_decay: { x: "price", target: 0, scale: 300 } }] },
      { mult: [0, 0.2, "average_rating"] },
      { mult: [-10, { key: "stock", range: { lte: 0 } }] },
    ],
  });
});

test("a preset weight-set substitutes into the fixed shape", () => {
  // "Margin Boost"-style preset (margin + freshness weighted).
  const formula = buildFormula(
    { relevance: 1, margin: 8, freshness: 3, stockGate: -10 },
    NOW,
  );
  assert.equal(formula.sum[0].mult[0], 1); // relevance -> $score
  assert.equal(formula.sum[1].mult[0], 8); // margin
  assert.equal(formula.sum[3].mult[0], 3); // freshness
  assert.equal(formula.sum[6].mult[0], -10); // stock gate
});

test("out-of-range weights are clamped to [-10, 10]", () => {
  const w = resolveWeights({ relevance: 99, margin: -50 });
  assert.equal(w.relevance, 10);
  assert.equal(w.margin, -10);
});

test("unknown weight keys throw", () => {
  assert.throws(() => resolveWeights({ bogus: 1 } as never), /Unknown weight key: bogus/);
});

test("scoreBreakdown recomputes terms and derives relevance", () => {
  const payload = {
    margin_norm: 0.5,
    pop_norm: 0.8,
    listed_at: NOW, // zero age -> exp_decay = 1
    price: 300,
    average_rating: 4,
    stock: 0, // out of stock -> gate active
  };
  const weights = { relevance: 1, margin: 2, popularity: 1, freshness: 1, cheapness: 1, rating: 0, stockGate: -10 };
  const terms = scoreBreakdown(payload, weights, NOW, 5);
  const byKey = Object.fromEntries(terms.map((t) => [t.key, t.value]));
  assert.equal(byKey.margin, 1); // 2 * 0.5
  assert.equal(byKey.popularity, 0.8); // 1 * 0.8
  assert.ok(Math.abs(byKey.freshness - 1) < 1e-9); // 1 * exp_decay(0) = 1
  assert.ok(Math.abs(byKey.cheapness - 0.5) < 1e-9); // 1 * (1 - 0.5/300*300) = 0.5
  assert.equal(byKey.rating, 0); // weight 0
  assert.equal(byKey.stockGate, -10); // -10 * 1
  assert.equal(terms[0].key, "relevance"); // listed first
  // relevance = final - sum(others) = 5 - (1 + 0.8 + 1 + 0.5 + 0 - 10) = 11.7
  assert.ok(Math.abs(byKey.relevance - 11.7) < 1e-9);
});

test("DEFAULT_WEIGHTS matches the documented preset baseline", () => {
  assert.deepEqual(DEFAULT_WEIGHTS, {
    relevance: 1, margin: 0, popularity: 0, freshness: 0, cheapness: 0, rating: 0, stockGate: -10,
  });
});

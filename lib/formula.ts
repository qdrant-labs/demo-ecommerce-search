// The one formula template. Every merchandiser knob changes weights, never
// the shape: relevance ($score) plus one weighted term per payload field, plus
// the stock gate. The server clamps weights and substitutes them here, so a
// shelf request stays a single Qdrant Query API call.

export type Weights = {
  relevance: number;
  margin: number;
  popularity: number;
  freshness: number;
  cheapness: number;
  rating: number;
  stockGate: number;
};

export const DEFAULT_WEIGHTS: Weights = {
  relevance: 1,
  margin: 0,
  popularity: 0,
  freshness: 0,
  cheapness: 0,
  rating: 0,
  stockGate: -10,
};

// exp_decay scale: 90 days in seconds. lin_decay scale: $300.
const FRESHNESS_SCALE_SECONDS = 7776000;
const CHEAPNESS_SCALE = 300;
// Qdrant's default midpoint for decay functions when none is given in the JSON.
const DECAY_MIDPOINT = 0.5;

const WEIGHT_MIN = -10;
const WEIGHT_MAX = 10;

const WEIGHT_KEYS = Object.keys(DEFAULT_WEIGHTS) as (keyof Weights)[];

function clamp(v: number): number {
  return Math.max(WEIGHT_MIN, Math.min(WEIGHT_MAX, v));
}

// Merge partial weights over the defaults, rejecting unknown keys and clamping
// every value to [-10, 10].
export function resolveWeights(input: Partial<Weights>): Weights {
  for (const key of Object.keys(input)) {
    if (!(key in DEFAULT_WEIGHTS)) {
      throw new Error(`Unknown weight key: ${key}`);
    }
  }
  const out = { ...DEFAULT_WEIGHTS };
  for (const key of WEIGHT_KEYS) {
    if (input[key] !== undefined) out[key] = clamp(input[key]!);
  }
  return out;
}

// Build the Qdrant formula expression for the outer rescoring query.
export function buildFormula(input: Partial<Weights>, nowIso: string) {
  const w = resolveWeights(input);
  return {
    sum: [
      { mult: [w.relevance, "$score"] },
      { mult: [w.margin, "margin_norm"] },
      { mult: [w.popularity, "pop_norm"] },
      {
        mult: [
          w.freshness,
          {
            exp_decay: {
              x: { datetime_key: "listed_at" },
              target: { datetime: nowIso },
              scale: FRESHNESS_SCALE_SECONDS,
              midpoint: DECAY_MIDPOINT,
            },
          },
        ],
      },
      {
        mult: [
          w.cheapness,
          { lin_decay: { x: "price", target: 0, scale: CHEAPNESS_SCALE } },
        ],
      },
      // 0.2 normalizes the 0-5 star scale to 0-1, same units as the other terms.
      { mult: [w.rating, 0.2, "average_rating"] },
      { mult: [w.stockGate, { key: "stock", range: { lte: 0 } }] },
    ],
  };
}

// Payload fields the breakdown reads. Kept local so this module has no imports.
type ScorePayload = {
  margin_norm?: number;
  pop_norm?: number;
  listed_at?: string;
  price?: number;
  average_rating?: number;
  stock?: number;
};

export type ScoreTerm = { key: keyof Weights; label: string; value: number };

function expDecay(listedAt: string | undefined, nowIso: string): number {
  if (!listedAt) return 0;
  const diffSeconds =
    Math.abs(Date.parse(listedAt) - Date.parse(nowIso)) / 1000;
  return Math.exp((Math.log(DECAY_MIDPOINT) / FRESHNESS_SCALE_SECONDS) * diffSeconds);
}

function linDecay(price: number | undefined): number {
  const x = Math.abs(price ?? 0);
  return Math.max(0, (-(1 - DECAY_MIDPOINT) / CHEAPNESS_SCALE) * x + 1);
}

// Recompute each formula term client-side, exactly as the server scores them.
// The relevance term is derived: finalScore minus every other term. This powers
// the "why is this item first" hover breakdown. Relevance is listed first.
export function scoreBreakdown(
  payload: ScorePayload,
  input: Partial<Weights>,
  nowIso: string,
  finalScore: number,
): ScoreTerm[] {
  const w = resolveWeights(input);
  const others: ScoreTerm[] = [
    { key: "margin", label: "Margin", value: w.margin * (payload.margin_norm ?? 0) },
    { key: "popularity", label: "Popularity", value: w.popularity * (payload.pop_norm ?? 0) },
    { key: "freshness", label: "Freshness", value: w.freshness * expDecay(payload.listed_at, nowIso) },
    { key: "cheapness", label: "Cheapness", value: w.cheapness * linDecay(payload.price) },
    { key: "rating", label: "Rating", value: w.rating * 0.2 * (payload.average_rating ?? 0) },
    { key: "stockGate", label: "Stock Gate", value: w.stockGate * ((payload.stock ?? 0) <= 0 ? 1 : 0) },
  ];
  const relevance = finalScore - others.reduce((sum, t) => sum + t.value, 0);
  return [{ key: "relevance", label: "Relevance", value: relevance }, ...others];
}

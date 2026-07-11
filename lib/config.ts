// The on-screen store wordmark. Single config constant per the publish rules.
export const STORE_NAME = "MERIDIAN";

// Weighted RRF for the three hybrid branches: dense text, bm25 text, taste.
export const RRF_WEIGHTS = [1.0, 1.0, 0.6];

// Candidates each prefetch branch contributes before fusion.
export const PREFETCH_LIMIT = 200;
// Fused candidate set the formula rescoring runs over.
export const FUSION_LIMIT = 100;

export const DENSE_MODEL = "sentence-transformers/all-minilm-l6-v2";
export const SPARSE_MODEL = "qdrant/bm25";

// A result shows a "For {shopper}" badge when its cosine similarity to the
// persona profile vector clears this bar. Calibrated on three generic queries
// (running shoes, winter jacket, gold hoop earrings) x maya/walt: 0.72 badges
// ~1/3 of those results (0.333 of 141), while the profile-driven landing wall
// stays at 100% (min observed 0.857).
export const STYLE_MATCH_THRESHOLD = 0.72;

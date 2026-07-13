// The on-screen store wordmark. Single config constant per the publish rules.
export const STORE_NAME = "Qdrant Shopping";

// Weighted RRF for the three hybrid branches: dense text, bm25 text, taste.
// Taste 0.45 measured best: same persona differentiation as 0.6, but off-query
// taste items stop cracking the top 10 (intrusion@10 1.72 -> 0.03) and on-query
// relevance recovers to the no-taste level.
export const RRF_WEIGHTS = [1.0, 1.0, 0.45];

// Candidates each prefetch branch contributes before fusion.
export const PREFETCH_LIMIT = 200;
// Fused candidate set the formula rescoring runs over.
export const FUSION_LIMIT = 100;

export const DENSE_MODEL = "sentence-transformers/all-minilm-l6-v2";
export const SPARSE_MODEL = "qdrant/bm25";

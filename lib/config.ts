// The on-screen store wordmark. Single config constant per the publish rules.
export const STORE_NAME = "Qdrant Shopping";

// Equal-weight RRF for the two text-query branches: dense, bm25. The persona
// taste vector is not a retrieval branch on explicit search; it re-ranks the
// returned candidates instead (see TASTE_RERANK_WEIGHT).
export const RRF_WEIGHTS = [1.0, 1.0];

// Text-query personalization: the shelf route blends each result's formula
// rank with its style-match rank (cosine of persona taste to the item's dense
// vector). 0 = query/formula order only, 1 = taste order only. Taste reorders
// the on-query result set; it never changes which items qualify. 0.45 measured
// best: formula stays the majority signal, walt's top-10 mean style match on
// "jeans" rises 0.552 -> 0.605, and persona order visibly differs (maya vs
// james spearman 0.61-0.80 across eval queries vs 0.999 unblended).
export const TASTE_RERANK_WEIGHT = 0.45;

// Candidates each prefetch branch contributes before fusion.
export const PREFETCH_LIMIT = 200;
// Fused candidate set the formula rescoring runs over.
export const FUSION_LIMIT = 100;

export const DENSE_MODEL = "sentence-transformers/all-minilm-l6-v2";
export const SPARSE_MODEL = "qdrant/bm25";

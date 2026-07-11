# Qdrant Shopping: E-Commerce Search on One Vector Search Engine

E-commerce search usually means a stack: a text search engine, a reranker service to fuse business signals, a recommender system, and glue code to keep them consistent. Every added system is another source of drift between what relevance says and what the business wants on the shelf.

This demo is a fashion storefront over 5,781,746 real Amazon products where that whole stack is one request to Qdrant, a vector search engine. Hybrid retrieval (dense + BM25), the shopper's taste vector, faceted filters, and a merchandising formula that fuses relevance, margin, popularity, freshness, price, and stock all run server-side in a single Query API call. Product pages pull "similar" and "visually similar" shelves from the same engine through the Recommend API.

Measured on a 2-node Qdrant Cloud cluster: shelf queries return in 32 ms p50, 50 ms p95 server-side, with query text embedded in-cluster by [Qdrant Cloud Inference](https://qdrant.tech/documentation/inference/cloud-inference/).

## The Hero Moment

A merchandiser flips on the Winter High-Margin Push campaign. The scoring formula updates on screen as live code, and the shelf reorders in one request: the top 10 cards' average margin score rises from 0.54 to 0.77 while relevance still anchors the ranking. No reranker service, no recommender, no second system.

## Demo Script

1. Type "waterproof hiking boots": hybrid results, latency chip, facet counts.
2. Filter brand and price: filters apply inside the same request, counts update.
3. Open the merchandiser desk and drag Margin up: the shelf reorders, the formula shows a diff. Hover the new top card: the margin term now dominates its score breakdown.
4. Flip on Winter High-Margin Push. The formula updates as live code and the shelf reorders in one request.
5. Switch persona: same query, different shelf. Top-50 rank correlation between two personas measures 0.47.
6. Open a product: three Recommend shelves, including "visually similar" from CLIP vectors.
7. Toggle Auto-Play and walk away. ESC exits.

## How a Shelf Is Built

Every shelf is one Query API request with three prefetch branches fused by weighted reciprocal rank fusion, then rescored by a formula:

```jsonc
{
  "prefetch": {
    "prefetch": [
      { "query": { "text": "<query>", "model": "sentence-transformers/all-minilm-l6-v2" }, "using": "dense", "limit": 200 },
      { "query": { "text": "<query>", "model": "qdrant/bm25" }, "using": "bm25", "limit": 200 },
      { "query": "<persona taste vector>", "using": "dense", "limit": 200 }
    ],
    "query": { "rrf": { "weights": [1.0, 1.0, 0.6] } },
    "limit": 100
  },
  "query": {
    "formula": {
      "sum": [
        { "mult": [1.0, "$score"] },
        { "mult": [0.35, "margin_norm"] },
        { "mult": [0.2, "pop_norm"] },
        { "mult": [0.25, { "exp_decay": { "x": { "datetime_key": "listed_at" }, "target": { "datetime": "<now>" }, "scale": 7776000, "midpoint": 0.5 } }] },
        { "mult": [-10.0, { "key": "stock", "range": { "lte": 0 } }] }
      ]
    },
    "defaults": { "margin_norm": 0, "pop_norm": 0, "price": 0, "average_rating": 0 }
  },
  "filter": { "must": [ { "key": "brand", "match": { "value": "Columbia" } } ] },
  "limit": 24
}
```

The numbers in the formula are the merchandiser's weights. Presets and sliders change weights only; the server clamps them to [-10, 10] and substitutes them into this fixed template, so every knob in the UI is safe and every shelf stays one request. The top-level `filter` applies inside every prefetch branch during index traversal, not as a second pass. Query text embeds in-cluster through Cloud Inference `Document` objects, so the serving path contains no embedding code.

With no search text, the persona's taste vector is the only branch: the landing wall is personalized before the shopper types anything.

```
Browser ── Next.js API routes ──> Qdrant Cloud (2 nodes, 4 shards)
              /api/shelf   ────────  1 Query API request
              /api/facets  ────────  3 facet requests (counted in the UI)
              /api/product ────────  retrieve + 3 Recommend requests

Ingest (Python, runs on a laptop, never on Vercel):
  18 GB Amazon metadata JSONL ──> FastEmbed (MiniLM + BM25) ──> batched upserts
```

## Data

[Amazon Reviews 2023](https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023) item metadata, Clothing, Shoes & Jewelry category: 5,781,746 items after filtering to the Women, Men, Girls, Boys, and Baby departments, each with a title and product image. Product images hotlink from the Amazon CDN, which resizes on the URL, so the demo needs no image pipeline.

Margin, stock, and listing dates do not exist in any public dataset, so ingest synthesizes them deterministically (seeded by item ID): re-running ingest reproduces identical values. Prices missing from the source (a large share) are filled with the category median and marked `price_estimated`. About 2% of Men/Women items carry a department that contradicts their own title in the source data; `ingest/fix_departments.py` corrects those from the title when it names exactly one gender.

Vectors per item: 384-d MiniLM dense (int8 scalar quantization in RAM, float32 originals on disk) and a BM25 sparse vector with server-side IDF. A 50,000-item flagship subset also carries 512-d CLIP image vectors for the "visually similar" shelf; full-catalog CLIP is a scale-up path, not a demo requirement.

## Setup

Prerequisites: a Qdrant Cloud cluster (Cloud Inference enabled), Node 20+, Python 3.11+ with [uv](https://docs.astral.sh/uv/).

```bash
# .env at the repo root
QDRANT_URL=https://<cluster>.qdrant.io:6333
QDRANT_API_KEY=<key>

uv sync
uv run python ingest/phase0_check.py       # gate: local and in-cluster embeddings match

curl -L -C - -o data/meta_Clothing_Shoes_and_Jewelry.jsonl \
  "https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023/resolve/main/raw/meta_categories/meta_Clothing_Shoes_and_Jewelry.jsonl"

uv run python ingest/schema.py             # collection, quantization, payload indexes
uv run python ingest/scan_stats.py         # one pass: category price medians, popularity max
uv run python ingest/ingest.py             # checkpointed; resumes after interruption
uv run python ingest/make_personas.py      # six shopper personas from the live catalog
uv run python ingest/clip_subset.py        # 50k flagship items: download, embed, update

npm install && npm run dev                 # storefront on localhost:3000
```

The full ingest embeds locally with FastEmbed and ran at 197 items/s on a laptop (about 8 hours for the full catalog). `--limit 100000` gives a working smoke corpus in 10 minutes.

## Evals

```bash
uv run python evals/api_contract.py        # 6 behavioral tests against a throwaway collection
uv run python evals/golden_queries.py      # 30 golden queries, pass at >= 80%
uv run python evals/shelf_evals.py         # persona differentiation, latency, facet counts
npm test                                   # formula template, presets, uuid5 port
```

Measured on the full catalog (idle cluster, from the app's serving path):

| Eval | Bar | Measured |
|---|---|---|
| Golden queries (30) | >= 80% in top 10 | 100% |
| Persona differentiation | Spearman < 0.7 | 0.47 |
| Shelf latency, server-side | p95 < 150 ms | p50 32 ms, p95 50 ms |
| Facet counts vs. exact recount | equal | 9/9 exact |
| API contract suite | all behavioral asserts | 6/6 |

The API contract suite recomputes every result client-side (RRF fusion, formula scores, best_score recommendations) and includes a canary that asserts misspelled parameters are rejected, so a silently ignored field cannot pass.

## Decisions Worth Knowing

- **BM25, not miniCOIL, for the sparse branch.** Query text embeds in-cluster, and Cloud Inference serves BM25 today. miniCOIL's term-aware scoring is the upgrade path once it lands there; ingest already isolates the sparse model behind one constant.
- **The catalog is every eligible apparel item, not a sample.** The department whitelist (Women, Men, Girls, Boys, Baby) drops Amazon-internal nodes like "Toddler Test" that would pollute the facet rail.
- **Personas are checked-in fixtures.** Purchase histories and taste vectors (mean of purchased items' dense vectors) live in `fixtures/personas.json`, so the demo boots identically every run. Regenerate them with `make_personas.py` after a re-ingest.
- **Cluster: 2 nodes, 4 shards.** Two shards per node, per the [distributed deployment guidance](https://qdrant.tech/documentation/guides/distributed_deployment/), so the cluster can grow to 4 nodes without resharding. Observed resident memory on the serving node was 1.9 GB at full scale with int8 quantization.

## Deploy

```bash
vercel deploy --prod
```

Set `QDRANT_URL` and `QDRANT_API_KEY` in the Vercel project. Ingest never runs on Vercel.

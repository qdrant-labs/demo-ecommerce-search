# Qdrant Shopping: Best-in-Class E-Commerce Search on One Engine

**Live demo: [demo-ecommerce-search.vercel.app](https://demo-ecommerce-search.vercel.app)**

E-commerce search usually means a stack: a text search engine, a reranker to fuse business signals, and a separate recommender, each a new source of drift between what relevance says and what the business wants on the shelf. This demo collapses that stack into one request to Qdrant, a vector search engine. It is a fashion storefront over 5,781,746 real Amazon products where hybrid retrieval (dense + BM25), the shopper's taste vector, faceted filters, and a live merchandising formula all run server-side in a single [Query API](https://qdrant.tech/documentation/concepts/hybrid-queries/) call. Product pages pull "similar" and "visually similar" shelves from the same engine through the [Recommend API](https://qdrant.tech/documentation/concepts/explore/).

![Qdrant Shopping: search, filter, and re-rank 5.8M products in one request](public/ecommerce-demo.gif)

## Performance

Each number below is the time Qdrant spends on one request, measured on a two-node Qdrant Cloud cluster over the full 5.78M-product catalog.

| What the shopper does | Qdrant work | Typical time |
|---|---|---|
| Search a shelf (query, filters, and personalization together) | 1 Query API request | 32 ms |
| Load facet counts (brand, price, category) | 1 Facet request | 75 ms |
| Open a product's "similar" shelf | 1 Recommend request | 5 ms |
| Open a product | 1 point lookup | under 1 ms |

Across 30 hand-picked test queries, every expected product lands in the top 10. The catalog runs in 1.9 GB of RAM on the serving node with int8 quantization, so it fits a small cluster. Query text embeds inside the cluster through [Cloud Inference](https://qdrant.tech/documentation/inference/cloud-inference/), so the serving path holds no embedding code.

## How It's Built

Every shelf is one Query API request: three prefetch branches fused by weighted reciprocal rank fusion, then rescored by a formula.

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

The numbers in the formula are the merchandiser's weights. Presets and sliders change weights only; the server clamps them to [-10, 10] and substitutes them into this fixed template, so every shelf stays one request. The top-level `filter` applies inside each prefetch branch during index traversal, so a filtered query for a rare brand returns a full ranked page even when that brand appears nowhere in the unfiltered top 100. With no search text, the persona's taste vector is the only branch, so the landing wall is personalized before the shopper types.

The catalog is [Amazon Reviews 2023](https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023) item metadata (Clothing, Shoes & Jewelry), filtered to items with a title and image in the Women, Men, Girls, Boys, and Baby departments. Images hotlink from the Amazon CDN, which resizes on the URL, so the demo needs no image pipeline. Margin, stock, and listing dates exist in no public dataset, so ingest synthesizes them deterministically (seeded by item ID) and fills missing prices from the category median. Each item stores a 384-d MiniLM dense vector (int8 scalar quantization in RAM, float32 originals on disk) and a BM25 sparse vector with server-side IDF; a 50,000-item flagship subset also carries 512-d CLIP image vectors for the "visually similar" shelf.

## Run It

Prerequisites: a Qdrant Cloud cluster with Cloud Inference enabled, Node 20+, Python 3.11+ with [uv](https://docs.astral.sh/uv/).

```bash
# .env at the repo root
QDRANT_URL=https://<cluster>.qdrant.io:6333
QDRANT_API_KEY=<key>

uv sync
uv run python ingest/phase0_check.py       # gate: local and in-cluster embeddings match
curl -L -C - -o data/meta_Clothing_Shoes_and_Jewelry.jsonl \
  "https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023/resolve/main/raw/meta_categories/meta_Clothing_Shoes_and_Jewelry.jsonl"
uv run python ingest/schema.py             # collection, quantization, payload indexes
uv run python ingest/scan_stats.py         # category price medians, popularity max
uv run python ingest/ingest.py             # checkpointed; resumes after interruption
uv run python ingest/make_personas.py      # six shopper personas from the live catalog
uv run python ingest/clip_subset.py        # 50k flagship items: download, embed, update

npm install && npm run dev                 # storefront on localhost:3000
```

Ingest embeds locally with FastEmbed at 197 items/s on a laptop (about 8 hours for the full catalog). `--limit 100000` gives a working smoke corpus in 10 minutes. Check the build with the evals, then deploy:

```bash
uv run python evals/api_contract.py        # behavioral tests against a throwaway collection
uv run python evals/golden_queries.py      # 30 golden queries, pass at >= 80%
uv run python evals/shelf_evals.py         # persona differentiation, latency, facet counts
npm test                                   # formula template, presets, uuid5 port

vercel deploy --prod                       # set QDRANT_URL and QDRANT_API_KEY in Vercel
```

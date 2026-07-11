# Qdrant Shopping: E-Commerce Search in One Query

**Live demo:** [demo-ecommerce-search.vercel.app](https://demo-ecommerce-search.vercel.app)

Qdrant Shopping is a fashion search demo built on 5.8M real Amazon products. It shows how Qdrant can handle hybrid search, personalization, faceted filtering, merchandising signals, similar-item recommendations, and visual similarity from one search engine.

A single [Query API](https://qdrant.tech/documentation/concepts/hybrid-queries/) request combines:

- Dense semantic search
- BM25 keyword search
- Shopper taste vectors
- Faceted filters
- Merchandising rules for margin, popularity, freshness, and stock

Product pages use the same engine for "similar" and "visually similar" shelves through Qdrant's [Recommend API](https://qdrant.tech/documentation/concepts/explore/).

![Qdrant Shopping: search, filter, and re-rank 5.8M products in one request](public/ecommerce-demo.gif)

## Performance

Measured on a two-node Qdrant Cloud cluster over the full 5.78M-product catalog.

| Shopper Action | Qdrant Request | Typical Time |
|---|---:|---:|
| Search with filters and personalization | 1 Query API request | 32 ms |
| Load facet counts | 1 Facet request | 75 ms |
| Load similar products | 1 Recommend request | 5 ms |
| Open a product | 1 point lookup | <1 ms |

Across 30 test queries, every expected product appears in the top 10. The serving node uses 1.9 GB of RAM with int8 quantization. Query text embeds inside Qdrant Cloud through [Cloud Inference](https://qdrant.tech/documentation/inference/cloud-inference/), so the serving path does not run embedding code.

## How It Works

Each search shelf runs as one Query API request:

1. Retrieve candidates from dense vectors, BM25, and the shopper taste vector.
2. Fuse those branches with weighted reciprocal rank fusion.
3. Re-score the result set with a merchandising formula.
4. Apply filters during index traversal, not after retrieval.

The formula lets merchandisers tune ranking without changing the retrieval pipeline. Presets and sliders change weights only. The server clamps those weights to `[-10, 10]` and inserts them into a fixed query template.

With no search text, the taste vector becomes the only retrieval branch, so the landing shelf is personalized before the shopper types.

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

The top-level `filter` applies inside each prefetch branch during index traversal. That means a filtered query for a rare brand can still return a full ranked page, even when that brand does not appear in the unfiltered top 100.

## Dataset

The catalog uses [Amazon Reviews 2023](https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023) item metadata for Clothing, Shoes & Jewelry, filtered to products with a title and image in the Women, Men, Girls, Boys, and Baby departments. Images hotlink from the Amazon CDN and resize through the URL, so the demo does not need an image pipeline.

Each item stores:

- A 384-dimensional MiniLM dense vector
- A BM25 sparse vector with server-side inverse document frequency
- Payload fields for filtering and merchandising
- Int8 scalar quantization in RAM, with float32 vectors on disk

A 50,000-item flagship subset also stores 512-dimensional CLIP image vectors for the visually similar shelf.

Margin, stock, and listing dates are synthesized deterministically from item IDs because they are not present in the public dataset. Missing prices are filled from category medians.

## Run It

Prerequisites:

- Qdrant Cloud cluster with Cloud Inference enabled
- Node 20+
- Python 3.11+
- [uv](https://docs.astral.sh/uv/)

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

Ingest embeds locally with FastEmbed at 197 items/s on a laptop, or about eight hours for the full catalog. Use `--limit 100000` for a working smoke corpus in 10 minutes.

Check the build with the evals, then deploy:

```bash
uv run python evals/api_contract.py        # behavioral tests against a throwaway collection
uv run python evals/golden_queries.py      # 30 golden queries, pass at >= 80%
uv run python evals/shelf_evals.py         # persona differentiation, latency, facet counts
npm test                                   # formula template, presets, uuid5 port

vercel deploy --prod                       # set QDRANT_URL and QDRANT_API_KEY in Vercel
```

# Qdrant Shopping: E-Commerce Search in One Query

**Live demo:** [demo-ecommerce-search.vercel.app](https://demo-ecommerce-search.vercel.app)

Qdrant Shopping is a fashion search demo over 5.8M real Amazon products. It shows how one [Qdrant](https://qdrant.tech) Query API request can do hybrid search, personalization, faceted filtering, and merchandising together, and how a few implementation choices keep that fast and relevant at scale.

A single [Query API](https://qdrant.tech/documentation/concepts/hybrid-queries/) request combines:

- Dense semantic search
- BM25 keyword search
- Faceted filters
- Merchandising rules for margin, popularity, freshness, and stock

Personalization respects the query: on a text search, the shopper's taste vector reorders the results without changing which items match, so searching "jeans" returns only jeans, in the shopper's style order. With no search text, the taste vector ranks the landing wall outright, and the same persona history drives the recommendation shelves.

Product pages reuse the same engine for "similar" and "visually similar" shelves through the [Recommend API](https://qdrant.tech/documentation/concepts/explore/).

![Qdrant Shopping: search, filter, and re-rank 5.8M products in one request](public/ecommerce-demo.gif)

## How It Works

Each shelf is one Query API request with three stages:

1. **Prefetch** two branches in parallel (dense semantic and BM25 keyword), each returning its 200 best candidates.
2. **Fuse** the branches with reciprocal rank fusion into one ranked list.
3. **Re-score** that list with a merchandising formula.

The route then personalizes the order: each result's style match (cosine between the shopper's taste vector and the item's dense vector) blends into the final rank. Taste reorders the results; it never adds items the query did not retrieve. With no search text, the shopper's taste vector is the only prefetch, so the landing page is personalized before the shopper types.

Filters ride on the top-level request, so Qdrant applies them *inside* each branch during index traversal, and a filtered search for a rare brand still returns a full ranked page.

```jsonc
{
  "prefetch": {
    "prefetch": [
      { "query": { "text": "<query>", "model": "sentence-transformers/all-minilm-l6-v2" }, "using": "dense", "limit": 200 },
      { "query": { "text": "<query>", "model": "qdrant/bm25" }, "using": "bm25", "limit": 200 }
    ],
    "query": { "rrf": { "weights": [1.0, 1.0] } },
    "limit": 100
  },
  "query": {
    "formula": {
      "sum": [
        { "mult": [1.0, "$score"] },
        { "mult": [0.35, "margin_norm"] },
        { "mult": [0.2, "pop_norm"] },
        { "mult": [0.25, { "exp_decay": { "x": { "datetime_key": "listed_at" }, "target": { "datetime": "<now>" }, "scale": 7776000, "midpoint": 0.5 } }] },
        { "mult": [0, { "lin_decay": { "x": "price", "target": 0, "scale": 300 } }] },
        { "mult": [0, 0.2, "average_rating"] },
        { "mult": [-10.0, { "key": "stock", "range": { "lte": 0 } }] }
      ]
    },
    "defaults": { "margin_norm": 0, "pop_norm": 0, "price": 0, "average_rating": 0 }
  },
  "filter": { "must": [ { "key": "brand", "match": { "value": "Columbia" } } ] },
  "limit": 24
}
```

This is the text-search request. With an empty query, the taste vector replaces the prefetch branches and ranks the wall alone.

The [merchandising formula](https://qdrant.tech/documentation/concepts/hybrid-queries/#score-boosting) keeps one fixed shape; presets and sliders change only the weights, which the server clamps to `[-10, 10]`. Merchandisers re-rank without touching retrieval.

## How It's Built

The catalog is one collection with three vectors per product:

- A 384-dimensional MiniLM dense vector, embedded from the product **title and category**
- A BM25 sparse vector (title, brand, and category) with server-side inverse document frequency
- A 512-dimensional CLIP image vector, on a 50,000-item flagship subset, for the visually-similar shelf

Vectors are stored with int8 scalar [quantization](https://qdrant.tech/documentation/guides/quantization/) in RAM and float32 originals on disk. The full catalog serves from one shard on a single node using about 1.9 GB of RAM. Query text is embedded in-cluster through [Cloud Inference](https://qdrant.tech/documentation/inference/cloud-inference/), so the serving app never runs an embedding model.

The six shopper personas ship as a static fixture. Each persona's taste vector is the normalized mean of the dense vectors of their purchase history, so it lives in the same vector space as the catalog: it queries the landing wall directly and scores the style match that reorders search results.

The data is [Amazon Reviews 2023](https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023) metadata for Clothing, Shoes & Jewelry, filtered to items with a title and image across the Women, Men, Girls, Boys, and Baby departments. Images hotlink from the Amazon CDN and resize through the URL. Margin, stock, and listing dates are synthesized deterministically from item IDs, since the public data has none; missing prices fill from category medians.

## Performance

Measured on a single-node Qdrant Cloud cluster over the full 5.78M-product catalog.

| Shopper action | Qdrant request | Typical time |
|---|---:|---:|
| Search with filters and personalization | 1 Query API request | 40 ms |
| Load similar products | 1 Recommend request | 10 ms |
| Open a product | 1 point lookup | <1 ms |
| Load facet counts | 1 Facet request | 260 ms |

Faceting is the slow path: on a single shard the count aggregation runs without cross-node parallelism. Relevance is scored by an LLM judge that rates each top-10 result for its query: 96% precision@10 across 30 evaluation queries.

## Decisions We Made

Building this meant choosing at several forks. Here is what we picked and why. Your data may point elsewhere.

- **Personalize the order, not the candidate set.** An earlier build retrieved with the taste vector as a third branch, and off-query favorites leaked into search results (a flannel shirt in a "jeans" search). Now a text query alone decides which items qualify, and taste blends into the rank of that set. The landing wall, with no query to honor, ranks by taste outright.
- **Model: MiniLM (384-dimensional).** A larger model scored two points higher on precision@10, at roughly 4.5x the latency and more memory. Not worth it for this catalog.
- **Vector text: title and category; brand only in BM25.** Brand names containing a category word (a brand called "... Jeans") skewed the dense vector toward that category. The category token countered it, and keeping brand out of the dense text kept it clean.
- **One shard.** The merchandising formula re-scores a fused result, and fusion resolves per shard, so one shard keeps ranking global. The tradeoff is facet latency, which loses cross-node parallelism.
- **int8 quantization, no query-time rescore.** Rescoring against the float32 originals added latency with no measurable relevance gain, so the int8 vectors in RAM decide ranking.
- **Single node, replication 1.** A cost choice for a demo. A production deployment would run at least two nodes with a replication factor of 2 for availability.
- **Merchandising as a clamped formula.** Weights change, the retrieval pipeline does not, so business rules never touch how candidates are found.
- **Relevance by LLM judge.** Rating each result for its query survives a model or recipe change, unlike a fixed list of expected answers that only measures agreement with the configuration that produced it.

### Run It

Prerequisites: a Qdrant Cloud cluster with Cloud Inference enabled, Node 20+, Python 3.11+, and [uv](https://docs.astral.sh/uv/).

```bash
# .env at the repo root
QDRANT_URL=https://<cluster>.qdrant.io:6333
QDRANT_API_KEY=<key>
ANTHROPIC_API_KEY=<key>          # for the relevance-judge eval

uv sync
uv run python ingest/phase0_check.py       # gate: local and in-cluster embeddings match
curl -L -C - -o data/meta_Clothing_Shoes_and_Jewelry.jsonl \
  "https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023/resolve/main/raw/meta_categories/meta_Clothing_Shoes_and_Jewelry.jsonl"
uv run python ingest/schema.py             # collection, quantization, payload indexes
uv run python ingest/scan_stats.py         # category price medians, popularity max
uv run python ingest/ingest.py             # checkpointed; resumes after interruption
uv run python ingest/clip_subset.py        # 50k flagship items: download, embed, update

npm install && npm run dev                 # storefront on localhost:3005
```

Ingest embeds in-cluster through Cloud Inference: under two hours for the full catalog, and the laptop stays free. Use `--limit 100000` for a working smoke corpus in minutes.

Check the build, then deploy:

```bash
uv run python evals/api_contract.py        # behavioral tests against a throwaway collection
uv run python evals/relevance_judge.py     # LLM-judge precision@10, pass at >= 80%
uv run python evals/shelf_evals.py         # persona differentiation, latency, facet counts
npm test                                   # formula template, presets, uuid5 port

vercel deploy --prod                       # set QDRANT_URL and QDRANT_API_KEY in Vercel
```

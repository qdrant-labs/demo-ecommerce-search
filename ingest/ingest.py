"""Streaming ingest: local JSONL -> transform -> embed locally -> upsert to
Qdrant. Resumable via a line checkpoint; deterministic point IDs make a
re-processed boundary batch harmless.

Run: uv run python ingest/ingest.py [--limit N] [--batch 256] [--fresh]
"""

import argparse
import json
import math
import random
import time
import uuid
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

from dotenv import dotenv_values
from fastembed import SparseTextEmbedding, TextEmbedding
from qdrant_client import QdrantClient
from qdrant_client.models import PointStruct, SparseVector

from scan_stats import DATA_FILE, is_eligible, leaf_category

COLLECTION = "products"
DENSE_MODEL_LOCAL = "sentence-transformers/all-MiniLM-L6-v2"
SPARSE_MODEL_LOCAL = "Qdrant/bm25"
STATS_FILE = Path("fixtures/dataset_stats.json")
CHECKPOINT_FILE = Path("data/ingest_checkpoint.json")
# Fixed so re-ingest reproduces identical listed_at values (not runtime now).
NOW = datetime(2026, 7, 9, tzinfo=timezone.utc)


def clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def build_payload(item: dict, stats: dict) -> dict:
    asin = item["parent_asin"]
    cats = item.get("categories") or []
    category = leaf_category(item)
    department = cats[1] if len(cats) >= 2 else "Other"

    price = item.get("price")
    if isinstance(price, (int, float)) and price > 0:
        price, price_estimated = float(price), False
    else:
        price = stats["category_median_price"].get(category) or stats["global_median_price"]
        price_estimated = True

    rating_number = int(item.get("rating_number") or 0)

    # margin: category band base plus a seeded spread within the band.
    band_base = 0.05 + (zlib.crc32(category.encode()) % 40) / 100
    margin = clamp(
        band_base + random.Random("margin:" + asin).random() * 0.21, 0.05, 0.65
    )

    stock_rng = random.Random("stock:" + asin)
    stock = 0 if stock_rng.random() < 0.08 else stock_rng.randint(1, 500)

    # listed_at: skewed recent (square of uniform), within the last two years.
    days_ago = 730 * (random.Random("listed_at:" + asin).random() ** 2)
    listed_at = (NOW - timedelta(days=days_ago)).isoformat().replace("+00:00", "Z")

    max_rating = stats["global_max_rating_number"]
    pop_norm = clamp(math.log10(1 + rating_number) / math.log10(1 + max_rating), 0.0, 1.0)

    return {
        "asin": asin,
        "title": item["title"],
        "brand": (item.get("store") or "").strip() or "Unknown",
        "category": category,
        "department": department,
        "price": price,
        "price_estimated": price_estimated,
        "average_rating": float(item.get("average_rating") or 0.0),
        "rating_number": rating_number,
        "image_url": image_url(item),
        "margin": margin,
        "stock": stock,
        "listed_at": listed_at,
        "pop_norm": pop_norm,
        "margin_norm": clamp((margin - 0.05) / 0.60, 0.0, 1.0),
    }


def image_url(item: dict) -> str:
    images = item.get("images", [])
    for img in images:
        if img.get("large"):
            return img["large"]
    for img in images:
        if img.get("hi_res"):
            return img["hi_res"]
    return ""


def point_id(asin: str) -> str:
    # Deterministic: re-upsert is idempotent, so resume never duplicates points.
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "asin:" + asin))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, help="max eligible items to ingest")
    parser.add_argument("--batch", type=int, default=256)
    parser.add_argument("--fresh", action="store_true", help="delete checkpoint first")
    args = parser.parse_args()

    if not STATS_FILE.exists():
        raise SystemExit(f"missing {STATS_FILE}; run: uv run python ingest/scan_stats.py")
    stats = json.loads(STATS_FILE.read_text())
    if stats["global_max_rating_number"] <= 0 or stats["global_median_price"] <= 0:
        raise SystemExit(
            "stats look wrong (zero max rating or median price); "
            "re-run scan_stats.py over the full file"
        )

    if args.fresh:
        CHECKPOINT_FILE.unlink(missing_ok=True)

    raw_lines, ingested = 0, 0
    if CHECKPOINT_FILE.exists():
        cp = json.loads(CHECKPOINT_FILE.read_text())
        raw_lines, ingested = cp["raw_lines"], cp["ingested"]
        print(f"resuming from checkpoint: {raw_lines:,} lines, {ingested:,} ingested")

    env = dotenv_values()
    client = QdrantClient(
        url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"], prefer_grpc=True
    )
    dense_model = TextEmbedding(DENSE_MODEL_LOCAL)
    sparse_model = SparseTextEmbedding(SPARSE_MODEL_LOCAL)

    def flush(batch: list[dict], line_no: int) -> None:
        nonlocal ingested
        titles = [p["payload"]["title"] for p in batch]
        dense_vecs = list(dense_model.embed(titles))
        sparse_vecs = list(sparse_model.embed(titles))
        points = [
            PointStruct(
                id=p["id"],
                vector={
                    "dense": dense.tolist(),
                    "bm25": SparseVector(
                        indices=sparse.indices.tolist(), values=sparse.values.tolist()
                    ),
                },
                payload=p["payload"],
            )
            for p, dense, sparse in zip(batch, dense_vecs, sparse_vecs, strict=True)
        ]
        client.upsert(COLLECTION, points=points, wait=True)
        ingested += len(points)
        CHECKPOINT_FILE.write_text(
            json.dumps({"raw_lines": line_no, "ingested": ingested})
        )

    batch: list[dict] = []
    line_no = raw_lines
    batches_done = 0
    start = time.monotonic()

    with DATA_FILE.open() as f:
        for _ in range(raw_lines):  # fast-skip already-processed lines
            next(f, None)

        for line in f:
            if args.limit and ingested + len(batch) >= args.limit:
                break
            line_no += 1
            item = json.loads(line)
            if not is_eligible(item):
                continue
            asin = item["parent_asin"]
            batch.append({"id": point_id(asin), "payload": build_payload(item, stats)})

            if len(batch) >= args.batch:
                flush(batch, line_no)
                batch = []
                batches_done += 1
                if batches_done % 10 == 0:
                    rate = ingested / (time.monotonic() - start)
                    print(f"{ingested:,} ingested, {line_no:,} lines, {rate:.0f} items/s")

    if batch:
        flush(batch, line_no)

    rate = ingested / (time.monotonic() - start) if ingested else 0
    print(f"done: {ingested:,} ingested, {line_no:,} lines read, {rate:.0f} items/s")


if __name__ == "__main__":
    main()

"""Streaming ingest: local JSONL -> transform -> embed in-cluster via Cloud
Inference -> upsert to Qdrant. Resumable via a line checkpoint; deterministic
point IDs make a re-processed boundary batch harmless.

Run: uv run python ingest/ingest.py [--limit N] [--batch 256] [--fresh]
"""

import argparse
import json
import math
import os
import random
import re
import time
import uuid
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from dotenv import dotenv_values
from qdrant_client import QdrantClient
from qdrant_client.models import Document, PointStruct

from scan_stats import DATA_FILE, is_eligible, leaf_category

COLLECTION = "products"
# Embedding runs in-cluster via Cloud Inference (frees the laptop and is fast at
# scale). Vectors match a local FastEmbed run — see ingest/phase0_check.py.
DENSE_MODEL_CI = "sentence-transformers/all-minilm-l6-v2"
SPARSE_MODEL_CI = "qdrant/bm25"
# Concurrent in-flight upserts. Each batch's embedding + indexing happens
# server-side, so overlapping batches keeps the cluster busy.
CONCURRENCY = 8


def dense_text(payload: dict) -> str:
    # Dense embeds title + category. Category is a counter-signal against brand
    # tokens that leak into the title (e.g. "Calvin Klein Jeans" on a dress
    # shirt); the taxonomy word pulls the vector toward the real category.
    return f'{payload["title"]}. {payload["category"]}'


def bm25_text(payload: dict) -> str:
    # BM25 is lexical, so brand and category tokens only match queries that
    # contain them. Include both for keyword and faceted-style matching.
    return f'{payload["title"]} {payload["brand"]} {payload["category"]}'


STATS_FILE = Path("fixtures/dataset_stats.json")
CHECKPOINT_FILE = Path("data/ingest_checkpoint.json")
# Fixed so re-ingest reproduces identical listed_at values (not runtime now).
NOW = datetime(2026, 7, 9, tzinfo=timezone.utc)


def clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


WOMEN = re.compile(r"\bwomen'?s?\b|\bwoman'?s?\b|\bladies\b", re.I)
MEN = re.compile(r"\bmen'?s?\b|\bman'?s?\b", re.I)


def corrected_department(department: str, title: str) -> str:
    """About 2% of the source catalog's Men/Women items carry a department that
    contradicts their own title ("Thigh High Stiletto ... Women" listed under
    Men). The title is the better signal: where it names exactly one gender and
    disagrees with the department, follow the title. Unisex titles (both
    genders named) and the kids/baby departments pass through unchanged."""
    if department not in ("Men", "Women"):
        return department
    has_w = bool(WOMEN.search(title))
    has_m = bool(MEN.search(title))
    if has_w and not has_m:
        return "Women"
    if has_m and not has_w:
        return "Men"
    return department


assert corrected_department("Men", "Holibanna Woman Thigh High Boots") == "Women"
assert corrected_department("Women", "Mens Leather Belt") == "Men"
assert corrected_department("Men", "Mens and Womens Unisex Beanie") == "Men"
assert corrected_department("Girls", "Womens Dress") == "Girls"


def build_payload(item: dict, stats: dict) -> dict:
    asin = item["parent_asin"]
    cats = item.get("categories") or []
    category = leaf_category(item)
    department = cats[1] if len(cats) >= 2 else "Other"
    department = corrected_department(department, item.get("title") or "")
    # Mid-level group the grouped facet rail needs; falls back to department.
    category_group = cats[2] if len(cats) >= 3 else department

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
        "category_group": category_group,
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
    # timeout 300s: under concurrency each Cloud-Inference upsert embeds 256
    # docs server-side and can exceed httpx's 5s default; a timeout would kill
    # the run and re-bill the embedding on retry.
    client = QdrantClient(
        url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"],
        cloud_inference=True, timeout=300,
    )

    def write_checkpoint(raw_lines: int, done: int) -> None:
        # Atomic: write to a temp file then os.replace, so a kill mid-write
        # can't leave truncated JSON that crashes the next resume.
        tmp = CHECKPOINT_FILE.with_name(CHECKPOINT_FILE.name + ".tmp")
        tmp.write_text(json.dumps({"raw_lines": raw_lines, "ingested": done}))
        os.replace(tmp, CHECKPOINT_FILE)

    def build_points(items: list[dict]) -> list[PointStruct]:
        # Send text, not vectors: Cloud Inference embeds dense + bm25 in-cluster.
        return [
            PointStruct(
                id=p["id"],
                vector={
                    "dense": Document(text=dense_text(p["payload"]), model=DENSE_MODEL_CI),
                    "bm25": Document(text=bm25_text(p["payload"]), model=SPARSE_MODEL_CI),
                },
                payload=p["payload"],
            )
            for p in items
        ]

    def upsert_with_retry(points: list[PointStruct]) -> None:
        # Exponential backoff over a multi-hour unattended run: a node restart
        # or 429 burst gets several minutes to clear. Deterministic point IDs
        # make a re-upsert idempotent, so retries never duplicate. Final failure
        # re-raises and stops the run without advancing the checkpoint.
        backoff = [5, 15, 45, 120, 300]
        for attempt, wait_s in enumerate([*backoff, None], start=1):
            try:
                client.upsert(COLLECTION, points=points, wait=True)
                return
            except Exception as e:  # noqa: BLE001
                if wait_s is None:
                    raise
                print(f"  upsert attempt {attempt} failed: {e!r}; retry in {wait_s}s", flush=True)
                time.sleep(wait_s)

    line_no = raw_lines
    start = time.monotonic()
    wave: list[tuple[list[PointStruct], int]] = []  # (points, end line_no)
    batch: list[dict] = []

    with ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:

        def run_wave() -> None:
            # Upsert every batch in the wave concurrently, then advance the
            # checkpoint to the wave's last line once all have applied. A batch
            # that keeps failing re-raises here and stops the run (resume-safe).
            nonlocal ingested
            if not wave:
                return
            futures = [pool.submit(upsert_with_retry, pts) for pts, _ in wave]
            for fut in futures:
                fut.result()
            ingested += sum(len(pts) for pts, _ in wave)
            write_checkpoint(wave[-1][1], ingested)
            wave.clear()

        with DATA_FILE.open() as f:
            for _ in range(raw_lines):  # fast-skip already-processed lines
                next(f, None)

            for line in f:
                pending = sum(len(pts) for pts, _ in wave) + len(batch)
                if args.limit and ingested + pending >= args.limit:
                    break
                line_no += 1
                item = json.loads(line)
                if not is_eligible(item):
                    continue
                asin = item["parent_asin"]
                batch.append({"id": point_id(asin), "payload": build_payload(item, stats)})

                if len(batch) >= args.batch:
                    wave.append((build_points(batch), line_no))
                    batch = []
                    if len(wave) >= CONCURRENCY:
                        run_wave()
                        rate = ingested / (time.monotonic() - start)
                        print(f"{ingested:,} ingested, {line_no:,} lines, {rate:.0f} items/s")

            if batch:
                wave.append((build_points(batch), line_no))
            run_wave()

    rate = ingested / (time.monotonic() - start) if ingested else 0
    print(f"done: {ingested:,} ingested, {line_no:,} lines read, {rate:.0f} items/s")


if __name__ == "__main__":
    main()

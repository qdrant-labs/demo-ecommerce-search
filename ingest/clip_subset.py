"""Phase 7: add CLIP image vectors to a flagship subset of the catalog.

Selects ~target flagship items (every persona ASIN plus the top-rated items per
category, quota proportional to category size), downloads their thumbnails,
embeds them locally with FastEmbed CLIP, and writes the "clip" named vector onto
the existing points. Deterministic selection plus idempotent vector updates make
the checkpoint resume safe.

Run after the full ingest: uv run python ingest/clip_subset.py [--target 50000] [--limit N] [--fresh]
"""

import argparse
import asyncio
import json
import re
import sys
import time
from io import BytesIO
from pathlib import Path

import httpx
from dotenv import dotenv_values
from fastembed import ImageEmbedding
from PIL import Image
from qdrant_client import QdrantClient
from qdrant_client.models import Direction, FieldCondition, Filter, MatchValue, OrderBy, PointVectors

from ingest import point_id

COLLECTION = "products"
CLIP_MODEL = "Qdrant/clip-ViT-B-32-vision"  # verified 512-d in fastembed 0.8.0
PERSONAS_FILE = Path("fixtures/personas.json")
CHECKPOINT_FILE = Path("data/clip_checkpoint.jsonl")

DEFAULT_TARGET = 50_000
BATCH = 256  # points per download->embed->update cycle; also the update batch size
CONCURRENCY = 32
TIMEOUT = 15.0
MIN_PER_CATEGORY = 8

# Port of thumbUrl() in lib/image.ts: request the "._SL400_" CDN size so CLIP
# embeds the same thumbnail the storefront grid shows.
_EXT = re.compile(r"\.(jpe?g|png)$", re.I)
_WITH_MOD = re.compile(r"\._[A-Za-z0-9_]+_\.(jpe?g|png)$", re.I)


def thumb_url(url: str) -> str:
    if not url:
        return url
    if _WITH_MOD.search(url):
        return _WITH_MOD.sub(r"._SL400_.\1", url)
    return _EXT.sub(r"._SL400_.\1", url)


def load_must_haves(client: QdrantClient) -> list[dict]:
    """Every persona history/return ASIN, in the catalog, with its image URL."""
    personas = json.loads(PERSONAS_FILE.read_text())
    asins = {a for p in personas for a in p["history_asins"] + p["return_asins"]}
    ids = [point_id(a) for a in asins]
    records = client.retrieve(COLLECTION, ids=ids, with_payload=["asin", "image_url"])
    return [
        {"id": r.id, "asin": r.payload["asin"], "image_url": r.payload["image_url"]}
        for r in records
        if r.payload.get("image_url")
    ]


def select_flagship(client: QdrantClient, target: int) -> list[dict]:
    """Must-have persona items first, then top-rated items per category with a
    quota proportional to category size. Dedupes by point id; stops at target."""
    selected: dict[str, dict] = {}
    for item in load_must_haves(client):
        selected[item["id"]] = item

    facets = client.facet(COLLECTION, key="category", limit=1000).hits
    total = sum(h.count for h in facets)

    for hit in facets:  # facet hits are sorted by count desc, so big shelves fill first
        remaining = target - len(selected)
        if remaining <= 0:
            break
        quota = max(MIN_PER_CATEGORY, round(target * hit.count / total))
        records, _ = client.scroll(
            COLLECTION,
            scroll_filter=Filter(
                must=[FieldCondition(key="category", match=MatchValue(value=hit.value))]
            ),
            order_by=OrderBy(key="pop_norm", direction=Direction.DESC),  # needs pop_norm's float range index
            limit=min(quota, remaining) if quota > remaining else quota,
            with_payload=["asin", "image_url"],
        )
        for r in records:
            if r.id in selected or not r.payload.get("image_url"):
                continue
            selected[r.id] = {
                "id": r.id,
                "asin": r.payload["asin"],
                "image_url": r.payload["image_url"],
            }
            if len(selected) >= target:
                break

    return list(selected.values())


async def _fetch(client: httpx.AsyncClient, sem: asyncio.Semaphore, url: str) -> bytes | None:
    for attempt in range(2):  # one retry, then skip
        try:
            async with sem:
                resp = await client.get(thumb_url(url), timeout=TIMEOUT)
            resp.raise_for_status()
            return resp.content
        except Exception as exc:
            if attempt == 1:
                print(f"skip {url}: {exc}", file=sys.stderr)
                return None
    return None


async def download(items: list[dict]) -> list[bytes | None]:
    limits = httpx.Limits(max_connections=CONCURRENCY)
    sem = asyncio.Semaphore(CONCURRENCY)
    async with httpx.AsyncClient(limits=limits, follow_redirects=True) as client:
        return await asyncio.gather(*(_fetch(client, sem, it["image_url"]) for it in items))


def load_checkpoint() -> set[str]:
    if not CHECKPOINT_FILE.exists():
        return set()
    return {json.loads(line)["id"] for line in CHECKPOINT_FILE.read_text().splitlines() if line}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--target", type=int, default=DEFAULT_TARGET, help="flagship subset size")
    parser.add_argument("--limit", type=int, help="cap selection for validation (overrides target)")
    parser.add_argument("--fresh", action="store_true", help="delete checkpoint first")
    parser.add_argument("--selftest", action="store_true", help="assert URL rewrite, then exit")
    args = parser.parse_args()

    if args.selftest:
        assert thumb_url("https://m.media-amazon.com/i/x._AC_SL1500_.jpg") == \
            "https://m.media-amazon.com/i/x._SL400_.jpg"
        assert thumb_url("https://m.media-amazon.com/i/x.jpg") == \
            "https://m.media-amazon.com/i/x._SL400_.jpg"
        assert thumb_url("https://m.media-amazon.com/i/x.PNG").endswith("._SL400_.PNG")
        assert thumb_url("") == ""
        print("selftest ok")
        return

    target = args.limit or args.target
    if args.fresh:
        CHECKPOINT_FILE.unlink(missing_ok=True)

    env = dotenv_values()
    client = QdrantClient(url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"], prefer_grpc=True)
    model = ImageEmbedding(CLIP_MODEL)

    selected = select_flagship(client, target)
    done = load_checkpoint()
    pending = [it for it in selected if it["id"] not in done]
    print(f"selected {len(selected):,} ({len(pending):,} pending, {len(done):,} in checkpoint)")

    downloaded = dead = embedded = updated = 0
    start = time.monotonic()

    with CHECKPOINT_FILE.open("a") as cp:
        for i in range(0, len(pending), BATCH):
            batch = pending[i : i + BATCH]  # only this batch's images live in memory
            assert len(batch) <= BATCH
            blobs = asyncio.run(download(batch))

            live_items, images = [], []
            for item, blob in zip(batch, blobs, strict=True):
                if blob is None:
                    dead += 1
                    continue
                downloaded += 1
                images.append(Image.open(BytesIO(blob)).convert("RGB"))
                live_items.append(item)
            if not live_items:
                continue

            vectors = list(model.embed(images))
            embedded += len(vectors)
            client.update_vectors(
                COLLECTION,
                points=[
                    PointVectors(id=it["id"], vector={"clip": vec.tolist()})
                    for it, vec in zip(live_items, vectors, strict=True)
                ],
                wait=True,
            )
            updated += len(live_items)
            cp.write("".join(json.dumps({"id": it["id"]}) + "\n" for it in live_items))
            cp.flush()

            rate = updated / (time.monotonic() - start)
            print(f"{updated:,} updated, {dead} dead, {rate:.1f} items/s")

    elapsed = time.monotonic() - start
    rate = updated / elapsed if elapsed else 0
    print(
        f"done: selected {len(selected):,}, downloaded {downloaded:,}, "
        f"dead links {dead}, embedded {embedded:,}, updated {updated:,}, "
        f"{elapsed:.0f}s, {rate:.1f} items/s"
    )


if __name__ == "__main__":
    main()

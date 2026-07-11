"""Backfill the category_group payload field onto the live "products" collection.

The collection stores category (leaf) and department (categories[1]) but not the
mid-level group (categories[2]) the grouped facet rail needs. This streams the
same local JSONL with the same eligibility rule as ingest, then sets one payload
field per matching point. Deterministic point IDs (uuid5 of the ASIN, reused
from ingest) mean a re-run over an already-processed prefix is harmless.

Run: uv run python ingest/backfill_category_group.py [--limit N] [--fresh]
"""

import argparse
import json
import time
from collections import defaultdict
from pathlib import Path

from dotenv import dotenv_values
from qdrant_client import QdrantClient
from qdrant_client.models import PayloadSchemaType

from ingest import point_id
from scan_stats import DATA_FILE, is_eligible

COLLECTION = "products"
FIELD = "category_group"
CHECKPOINT_FILE = Path("data/backfill_checkpoint.json")
READ_BATCH = 2000  # items per read-batch; grouped by value into a few set_payload calls
REPORT_EVERY = 100_000  # raw lines


def category_group(item: dict) -> str:
    # is_eligible guarantees len(categories) >= 2, so cats[1] always exists.
    cats = item.get("categories") or []
    return cats[2] if len(cats) >= 3 else cats[1]


def _selfcheck() -> None:
    assert category_group({"categories": ["Clothing", "Women", "Shoes", "Boots"]}) == "Shoes"
    assert category_group({"categories": ["Clothing", "Men"]}) == "Men"  # falls back to department
    assert category_group({"categories": ["Clothing", "Women", "Jewelry"]}) == "Jewelry"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, help="stop after N raw lines (validation)")
    parser.add_argument("--fresh", action="store_true", help="delete checkpoint first")
    args = parser.parse_args()

    if not DATA_FILE.exists():
        raise SystemExit(f"missing {DATA_FILE}")

    if args.fresh:
        CHECKPOINT_FILE.unlink(missing_ok=True)

    raw_lines = 0
    if CHECKPOINT_FILE.exists():
        raw_lines = json.loads(CHECKPOINT_FILE.read_text())["raw_lines"]
        print(f"resuming from checkpoint: {raw_lines:,} lines")

    env = dotenv_values()
    # Generous timeout: a single-value set_payload can carry ~1k ids and update
    # the keyword index across 5.7M points, which can exceed the default gRPC
    # deadline.
    client = QdrantClient(
        url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"], prefer_grpc=True,
        timeout=120,
    )

    # Create just this index. Idempotent server-side, but catch-and-continue in
    # case a build re-raises on an existing index.
    try:
        client.create_payload_index(
            COLLECTION, field_name=FIELD, field_schema=PayloadSchemaType.KEYWORD
        )
        print(f"created payload index {FIELD!r}")
    except Exception as e:  # noqa: BLE001
        print(f"payload index {FIELD!r} not created ({type(e).__name__}: {e}); continuing")

    updated = 0

    def flush(items: list[dict], line_no: int) -> None:
        nonlocal updated
        groups: dict[str, list[str]] = defaultdict(list)
        for it in items:
            groups[category_group(it)].append(point_id(it["parent_asin"]))
        for value, ids in groups.items():
            # One retry on transient RPC failure: this is a multi-hour
            # unattended run and the checkpoint only advances per read-batch.
            for attempt in (1, 2):
                try:
                    client.set_payload(
                        COLLECTION, payload={FIELD: value}, points=ids, wait=True
                    )
                    break
                except Exception:  # noqa: BLE001
                    if attempt == 2:
                        raise
                    time.sleep(5)
            updated += len(ids)
        CHECKPOINT_FILE.write_text(json.dumps({"raw_lines": line_no}))

    line_no = raw_lines
    next_report = raw_lines + REPORT_EVERY
    batch: list[dict] = []
    start = time.monotonic()

    with DATA_FILE.open() as f:
        for _ in range(raw_lines):  # fast-skip already-processed lines
            next(f, None)

        for line in f:
            if args.limit and line_no >= args.limit:
                break
            line_no += 1
            item = json.loads(line)
            if not is_eligible(item):
                continue
            batch.append(item)

            if len(batch) >= READ_BATCH:
                flush(batch, line_no)
                batch = []
                if line_no >= next_report:
                    rate = (line_no - raw_lines) / (time.monotonic() - start)
                    print(f"{updated:,} updated, {line_no:,} lines, {rate:.0f} lines/s")
                    next_report += REPORT_EVERY

    if batch:
        flush(batch, line_no)

    rate = line_no / (time.monotonic() - start) if line_no > raw_lines else 0
    print(f"done: {updated:,} updated, {line_no:,} lines read, {rate:.0f} lines/s")


if __name__ == "__main__":
    _selfcheck()
    main()

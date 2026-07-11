"""Correct mislabeled departments on the live "products" collection.

About 2% of the source catalog's Men/Women items carry a department that
contradicts their own title ("Thigh High Stiletto ... Women" listed under
Men). The title is the better signal: where it names exactly one gender and
disagrees with the department, set the department to match. Unisex titles
(both genders named) and the kids/baby departments are never touched.

Run: uv run python ingest/fix_departments.py [--limit N] [--fresh]
"""

import argparse
import json
import re
import time
from collections import defaultdict
from pathlib import Path

from dotenv import dotenv_values
from qdrant_client import QdrantClient

from ingest import point_id
from scan_stats import DATA_FILE, is_eligible

COLLECTION = "products"
CHECKPOINT_FILE = Path("data/fix_departments_checkpoint.json")
READ_BATCH = 2000
REPORT_EVERY = 500_000  # raw lines

WOMEN = re.compile(r"\bwomen'?s?\b|\bwoman'?s?\b|\bladies\b", re.I)
MEN = re.compile(r"\bmen'?s?\b|\bman'?s?\b", re.I)


def corrected_department(item: dict) -> str | None:
    """The department the title implies, or None when no correction applies."""
    cats = item.get("categories") or []
    dept = cats[1] if len(cats) >= 2 else ""
    if dept not in ("Men", "Women"):
        return None
    title = item.get("title") or ""
    has_w = bool(WOMEN.search(title))
    has_m = bool(MEN.search(title))
    if has_w and not has_m and dept == "Men":
        return "Women"
    if has_m and not has_w and dept == "Women":
        return "Men"
    return None


def _selfcheck() -> None:
    assert corrected_department({"categories": ["R", "Men"], "title": "Holibanna Woman Thigh High Boots"}) == "Women"
    assert corrected_department({"categories": ["R", "Women"], "title": "Mens Leather Belt"}) == "Men"
    assert corrected_department({"categories": ["R", "Men"], "title": "Mens and Womens Unisex Beanie"}) is None
    assert corrected_department({"categories": ["R", "Girls"], "title": "Womens Dress"}) is None
    assert corrected_department({"categories": ["R", "Men"], "title": "Mens Boots"}) is None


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
    client = QdrantClient(
        url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"], prefer_grpc=True,
        timeout=120,
    )

    updated = 0

    def flush(items: list[tuple[str, str]], line_no: int) -> None:
        nonlocal updated
        groups: dict[str, list[str]] = defaultdict(list)
        for asin, dept in items:
            groups[dept].append(point_id(asin))
        for dept, ids in groups.items():
            for attempt in (1, 2):
                try:
                    client.set_payload(
                        COLLECTION, payload={"department": dept}, points=ids, wait=True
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
    batch: list[tuple[str, str]] = []
    start = time.monotonic()

    with DATA_FILE.open() as f:
        for _ in range(raw_lines):
            next(f, None)
        for line in f:
            if args.limit and line_no >= args.limit:
                break
            line_no += 1
            item = json.loads(line)
            if not is_eligible(item):
                continue
            dept = corrected_department(item)
            if dept:
                batch.append((item["parent_asin"], dept))
            if len(batch) >= READ_BATCH:
                flush(batch, line_no)
                batch = []
            if line_no >= next_report:
                rate = (line_no - raw_lines) / (time.monotonic() - start)
                print(f"{updated:,} corrected, {line_no:,} lines, {rate:.0f} lines/s")
                next_report += REPORT_EVERY

    if batch:
        flush(batch, line_no)
    print(f"done: {updated:,} departments corrected, {line_no:,} lines read")


if __name__ == "__main__":
    _selfcheck()
    main()

"""One streaming pass over the local JSONL to collect the stats ingest needs to
fill missing prices and normalize popularity. Writes fixtures/dataset_stats.json.

Run: uv run python ingest/scan_stats.py [--limit N]
"""

import argparse
import json
import statistics
from collections import defaultdict
from pathlib import Path

DATA_FILE = Path("data/meta_Clothing_Shoes_and_Jewelry.jsonl")
OUT_FILE = Path("fixtures/dataset_stats.json")


# Real shopper departments only. The raw feed's department node (categories[1])
# has a long tail of Amazon-internal values ("Westlake", "Toddler Test", ...)
# that would pollute the facet rail; jewelry and shoes live under Women/Men.
DEPARTMENTS = {"Women", "Men", "Girls", "Boys", "Baby"}


def is_eligible(item: dict) -> bool:
    """Same rule as ingest: an ID, a real title, a real department, and at
    least one usable image."""
    if not item.get("parent_asin") or not (item.get("title") or "").strip():
        return False
    cats = item.get("categories") or []
    if len(cats) < 2 or cats[1] not in DEPARTMENTS:
        return False
    return any(img.get("large") or img.get("hi_res") for img in item.get("images", []))


def leaf_category(item: dict) -> str:
    cats = item.get("categories") or []
    return cats[-1] if len(cats) >= 2 else "Other"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, help="stop after N raw lines")
    args = parser.parse_args()

    if not DATA_FILE.exists():
        raise SystemExit(f"missing {DATA_FILE}")

    prices_by_category: dict[str, list[float]] = defaultdict(list)
    all_prices: list[float] = []
    max_rating_number = 0
    eligible = 0

    with DATA_FILE.open() as f:
        for raw_lines, line in enumerate(f, start=1):
            if args.limit and raw_lines > args.limit:
                break
            if raw_lines % 200_000 == 0:
                print(f"{raw_lines:,} lines scanned, {eligible:,} eligible")
            item = json.loads(line)
            if not is_eligible(item):
                continue
            eligible += 1
            max_rating_number = max(max_rating_number, int(item.get("rating_number") or 0))
            price = item.get("price")
            if isinstance(price, (int, float)) and price > 0:
                price = float(price)
                prices_by_category[leaf_category(item)].append(price)
                all_prices.append(price)

    stats = {
        "eligible_count": eligible,
        "global_max_rating_number": max_rating_number,
        "global_median_price": statistics.median(all_prices) if all_prices else 0.0,
        "category_median_price": {
            cat: statistics.median(prices) for cat, prices in prices_by_category.items()
        },
    }

    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(json.dumps(stats, indent=2))
    print(
        f"wrote {OUT_FILE}: {eligible:,} eligible, "
        f"{len(prices_by_category):,} categories, "
        f"global median {stats['global_median_price']}"
    )


if __name__ == "__main__":
    main()

"""Golden-query relevance eval (plan eval 2). Retrieval-level, talks to Qdrant
directly (no app server). Runs the plain hybrid shelf (dense + bm25, fused with
RRF, no persona branch, no formula) for each query in fixtures/golden_queries.json
and checks that every expected ASIN lands in the top 10. Suite passes at >= 80%
of queries passing.

Run: uv run python evals/golden_queries.py
"""

import json
from pathlib import Path

from dotenv import dotenv_values
from qdrant_client import QdrantClient
from qdrant_client.models import Document, Fusion, FusionQuery, Prefetch

COLLECTION = "products"
FIXTURE = Path(__file__).resolve().parent.parent / "fixtures" / "golden_queries.json"
PASS_THRESHOLD = 0.80


def top_asins(client: QdrantClient, query: str, dense: str, sparse: str) -> list[str]:
    """Plain hybrid shelf: dense + bm25 branches, RRF weights [1, 1], top 10.
    Prefetch limit 200 matches the authoring run so ranking is identical."""
    result = client.query_points(
        COLLECTION,
        prefetch=[
            Prefetch(query=Document(text=query, model=dense), using="dense", limit=200),
            Prefetch(query=Document(text=query, model=sparse), using="bm25", limit=200),
        ],
        query=FusionQuery(fusion=Fusion.RRF),
        limit=10,
        with_payload=["asin"],
    )
    return [p.payload["asin"] for p in result.points]


def main() -> None:
    env = dotenv_values()
    client = QdrantClient(
        url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"], cloud_inference=True
    )
    dense, sparse = env["QDRANT_DENSE_MODEL"], env["QDRANT_SPARSE_MODEL"]
    queries = json.loads(FIXTURE.read_text())

    passed = 0
    for entry in queries:
        got = top_asins(client, entry["q"], dense, sparse)
        missing = [a for a in entry["expected_asins"] if a not in got]
        if missing:
            print(f"FAIL  {entry['q']!r}  missing from top 10: {missing}")
        else:
            passed += 1
            print(f"PASS  {entry['q']!r}")

    rate = passed / len(queries)
    print(f"\ngolden_queries: {passed}/{len(queries)} passing ({rate:.0%})")
    if rate < PASS_THRESHOLD:
        raise SystemExit(f"GOLDEN QUERIES: FAIL (< {PASS_THRESHOLD:.0%})")
    print("GOLDEN QUERIES: PASS")


if __name__ == "__main__":
    main()

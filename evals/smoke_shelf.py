"""Phase 1 gate: run the hybrid shelf query (dense + bm25, fused with RRF)
against "products" using in-cluster Cloud Inference. Prints the top 10.

Run: uv run python evals/smoke_shelf.py "waterproof hiking boots"
"""

import sys
import time

from dotenv import dotenv_values
from qdrant_client import QdrantClient
from qdrant_client.models import Document, Fusion, FusionQuery, Prefetch

COLLECTION = "products"
DENSE_MODEL = "sentence-transformers/all-minilm-l6-v2"  # Cloud Inference name
SPARSE_MODEL = "qdrant/bm25"  # Cloud Inference name


def main() -> None:
    query_text = sys.argv[1] if len(sys.argv) > 1 else "waterproof hiking boots"

    env = dotenv_values()
    client = QdrantClient(
        url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"], cloud_inference=True
    )

    # query_points returns only points in this client; server time isn't
    # surfaced, so time the round trip here. Phase 8 measures server-side p95.
    started = time.perf_counter()
    result = client.query_points(
        COLLECTION,
        prefetch=[
            Prefetch(
                query=Document(text=query_text, model=DENSE_MODEL),
                using="dense",
                limit=100,
            ),
            Prefetch(
                query=Document(text=query_text, model=SPARSE_MODEL),
                using="bm25",
                limit=100,
            ),
        ],
        query=FusionQuery(fusion=Fusion.RRF),
        limit=10,
        with_payload=True,
    )

    elapsed_ms = (time.perf_counter() - started) * 1000
    print(f'query: "{query_text}"  ({elapsed_ms:.0f} ms round trip)')
    for i, point in enumerate(result.points, start=1):
        p = point.payload
        print(
            f"{i:2}. {p['title'][:70]:<70} | {p['brand'][:20]:<20} "
            f"| ${p['price']:>8.2f} | {point.score:.4f}"
        )


if __name__ == "__main__":
    main()

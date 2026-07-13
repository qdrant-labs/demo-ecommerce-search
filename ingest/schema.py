"""Create the "products" collection with the vectors, quantization, and payload
indexes the shelf query needs.

Run: uv run python ingest/schema.py [--recreate]
"""

import argparse
from pathlib import Path

from dotenv import dotenv_values
from qdrant_client import QdrantClient
from qdrant_client.models import (
    Distance,
    Modifier,
    PayloadSchemaType,
    ScalarQuantization,
    ScalarQuantizationConfig,
    ScalarType,
    SparseIndexParams,
    SparseVectorParams,
    VectorParams,
)

COLLECTION = "products"

# Payload field -> index type. Filters and formula terms read these.
PAYLOAD_INDEXES = {
    "category": PayloadSchemaType.KEYWORD,
    "category_group": PayloadSchemaType.KEYWORD,
    "department": PayloadSchemaType.KEYWORD,
    "brand": PayloadSchemaType.KEYWORD,
    "price": PayloadSchemaType.FLOAT,
    "average_rating": PayloadSchemaType.FLOAT,
    "margin_norm": PayloadSchemaType.FLOAT,
    "stock": PayloadSchemaType.INTEGER,
    "listed_at": PayloadSchemaType.DATETIME,
    "pop_norm": PayloadSchemaType.FLOAT,
}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--recreate", action="store_true", help="drop collection first")
    args = parser.parse_args()

    env = dotenv_values()
    client = QdrantClient(url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"])

    if client.collection_exists(COLLECTION):
        if not args.recreate:
            raise SystemExit(
                f"collection {COLLECTION!r} exists; pass --recreate to drop it"
            )
        client.delete_collection(COLLECTION)
        # A checkpoint from the dropped collection would make the next ingest
        # silently skip its prefix.
        Path("data/ingest_checkpoint.json").unlink(missing_ok=True)
        print(f"dropped existing {COLLECTION!r} and any stale ingest checkpoint")

    client.create_collection(
        COLLECTION,
        # One shard: the shelf query nests fusion inside a formula rescore, and
        # nested fusion is resolved per shard. A single shard keeps RRF global,
        # which is what the demo's hybrid ranking depends on. It also matches the
        # single-node deployment (shard count should be a multiple of node
        # count). Replication 1 is a deliberate cost choice for this demo; a
        # production deployment would run >= 2 nodes with replication 2 for HA.
        shard_number=1,
        replication_factor=1,
        vectors_config={
            # all-MiniLM-L6-v2: 384-dim. Originals on disk; int8 scalar
            # quantization kept in RAM for fast scoring.
            "dense": VectorParams(
                size=384,
                distance=Distance.COSINE,
                on_disk=True,
                quantization_config=ScalarQuantization(
                    scalar=ScalarQuantizationConfig(
                        type=ScalarType.INT8, quantile=0.99, always_ram=True
                    )
                ),
            ),
            # Populated later for the 50k CLIP subset only.
            "clip": VectorParams(size=512, distance=Distance.COSINE, on_disk=True),
        },
        sparse_vectors_config={
            "bm25": SparseVectorParams(
                modifier=Modifier.IDF, index=SparseIndexParams(on_disk=True)
            )
        },
        on_disk_payload=True,
    )
    print(f"created {COLLECTION!r}")

    for field, schema in PAYLOAD_INDEXES.items():
        client.create_payload_index(COLLECTION, field_name=field, field_schema=schema)
    print(f"created {len(PAYLOAD_INDEXES)} payload indexes")


if __name__ == "__main__":
    main()

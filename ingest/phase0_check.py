"""Phase 0 gate: Cloud Inference works, and its embeddings match a local
FastEmbed run of the same models. Ingest and queries both embed in-cluster, so
this proves the Cloud Inference model names resolve to the models we expect
before a multi-hour ingest depends on them.

Run: uv run python ingest/phase0_check.py
"""

import math
import uuid

from dotenv import dotenv_values
from fastembed import SparseTextEmbedding, TextEmbedding
from qdrant_client import QdrantClient
from qdrant_client.models import (
    Distance,
    Document,
    Modifier,
    PointStruct,
    SparseVector,
    SparseVectorParams,
    VectorParams,
)

DENSE_MODEL = "sentence-transformers/all-minilm-l6-v2"  # Cloud Inference name
DENSE_MODEL_LOCAL = "sentence-transformers/all-MiniLM-L6-v2"  # FastEmbed name
SPARSE_MODEL = "qdrant/bm25"  # Cloud Inference name
SPARSE_MODEL_LOCAL = "Qdrant/bm25"  # FastEmbed name
DENSE_DIM = 384
SENTENCE = "waterproof hiking boots for winter trails"
COLLECTION = "_phase0_gate"

env = dotenv_values()
client = QdrantClient(
    url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"], cloud_inference=True
)


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(x * x for x in b))
    return dot / (na * nb)


def main() -> None:
    if client.collection_exists(COLLECTION):
        client.delete_collection(COLLECTION)
    client.create_collection(
        COLLECTION,
        vectors_config={"dense": VectorParams(size=DENSE_DIM, distance=Distance.COSINE)},
        sparse_vectors_config={"bm25": SparseVectorParams(modifier=Modifier.IDF)},
    )

    # Upsert one point embedded entirely in-cluster.
    cloud_id = str(uuid.uuid4())
    client.upsert(
        COLLECTION,
        points=[
            PointStruct(
                id=cloud_id,
                vector={
                    "dense": Document(text=SENTENCE, model=DENSE_MODEL),
                    "bm25": Document(text=SENTENCE, model=SPARSE_MODEL),
                },
                payload={"src": "cloud"},
            )
        ],
        wait=True,
    )
    print("cloud-inference upsert: ok")

    # Query it back with an in-cluster embedded query.
    hits = client.query_points(
        COLLECTION,
        query=Document(text="boots for hiking", model=DENSE_MODEL),
        using="dense",
        limit=1,
    ).points
    assert hits and hits[0].id == cloud_id, "cloud-inference query missed the point"
    print("cloud-inference query: ok")

    # Parity gate: same sentence embedded locally must match the stored
    # cloud-embedded vectors.
    stored = client.retrieve(COLLECTION, ids=[cloud_id], with_vectors=True)[0].vector

    dense_local = list(TextEmbedding(DENSE_MODEL_LOCAL).embed([SENTENCE]))[0].tolist()
    cos = cosine(dense_local, stored["dense"])
    print(f"dense parity cosine: {cos:.6f}")
    assert cos >= 0.99, f"dense model mismatch: cosine {cos:.4f} < 0.99"

    sparse_local = list(SparseTextEmbedding(SPARSE_MODEL_LOCAL).embed([SENTENCE]))[0]
    cloud_sparse: SparseVector = stored["bm25"]
    local_pairs = dict(zip(sparse_local.indices.tolist(), sparse_local.values.tolist()))
    cloud_pairs = dict(zip(cloud_sparse.indices, cloud_sparse.values))
    assert set(local_pairs) == set(cloud_pairs), (
        f"bm25 token indices differ: local {sorted(local_pairs)} "
        f"vs cloud {sorted(cloud_pairs)}"
    )
    max_dv = max(abs(local_pairs[i] - cloud_pairs[i]) for i in local_pairs)
    print(f"bm25 parity: {len(local_pairs)} tokens, max value delta {max_dv:.6f}")
    assert max_dv < 1e-3, f"bm25 weighting differs: max delta {max_dv}"

    client.delete_collection(COLLECTION)
    print("PHASE 0 GATE: PASS")


if __name__ == "__main__":
    main()

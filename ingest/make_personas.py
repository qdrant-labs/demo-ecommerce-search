"""Build fixtures/personas.json: six shopper personas, each with a purchase
history picked from the live catalog by a theme query, a few returns, and a
taste vector (mean of the purchased items' dense vectors, re-normalized).

Run after an ingest: uv run python ingest/make_personas.py
"""

import json
from pathlib import Path

from dotenv import dotenv_values
from qdrant_client import QdrantClient
from qdrant_client.models import (
    Document,
    FieldCondition,
    Filter,
    Range,
)

COLLECTION = "products"
DENSE_MODEL = "sentence-transformers/all-minilm-l6-v2"  # Cloud Inference name
OUT_FILE = Path("fixtures/personas.json")
HISTORY_SIZE = 40
RETURNS_SIZE = 3

PERSONAS = [
    {
        "id": "maya",
        "name": "Maya",
        "blurb": "Trail running, hiking, and anything for the outdoors",
        "buys": "women's trail running shoes hiking outdoor gear",
        "returns": "high heels evening clutch",
    },
    {
        "id": "james",
        "name": "James",
        "blurb": "Office classics, tailored fits, and good leather",
        "buys": "men's oxford dress shirt chinos leather belt",
        "returns": "graphic hoodie neon sneakers",
    },
    {
        "id": "sofia",
        "name": "Sofia",
        "blurb": "Boho prints, flowing dresses, and layered jewelry",
        "buys": "women's boho maxi dress layered necklace sandals",
        "returns": "running cleats compression tights",
    },
    {
        "id": "derek",
        "name": "Derek",
        "blurb": "Streetwear, hoodies, and limited sneakers",
        "buys": "men's streetwear hoodie retro sneakers snapback",
        "returns": "wingtip dress shoes cufflinks",
    },
    {
        "id": "priya",
        "name": "Priya",
        "blurb": "Yoga, athleisure, and studio-to-street looks",
        "buys": "women's yoga leggings sports bra athleisure",
        "returns": "stiletto pumps sequin dress",
    },
    {
        "id": "walt",
        "name": "Walt",
        "blurb": "Workwear, flannel, and winter boots",
        "buys": "men's winter work boots flannel shirt insulated jacket",
        "returns": "linen shorts boat shoes",
    },
]


def main() -> None:
    env = dotenv_values()
    client = QdrantClient(
        url=env["QDRANT_URL"],
        api_key=env["QDRANT_API_KEY"],
        cloud_inference=True,
        timeout=600,  # cluster is slow under the payload backfill
    )

    # Only well-reviewed items (indexed fields): histories should look like
    # plausible purchases.
    reviewed = Filter(
        must=[
            FieldCondition(key="pop_norm", range=Range(gte=0.4)),
            FieldCondition(key="average_rating", range=Range(gte=4.0)),
        ]
    )

    out = []
    for persona in PERSONAS:
        # Over-fetch, then keep distinct titles only: the catalog lists
        # color/size variants as separate items, and a history of 12 copies of
        # one product makes a degenerate taste vector.
        candidates = client.query_points(
            COLLECTION,
            query=Document(text=persona["buys"], model=DENSE_MODEL),
            using="dense",
            query_filter=reviewed,
            limit=HISTORY_SIZE * 6,
            with_payload=["asin", "title"],
        ).points
        seen_titles: set[str] = set()
        history = []
        for p in candidates:
            if p.payload["title"] in seen_titles:
                continue
            seen_titles.add(p.payload["title"])
            history.append(p)
            if len(history) == HISTORY_SIZE:
                break
        returns = client.query_points(
            COLLECTION,
            query=Document(text=persona["returns"], model=DENSE_MODEL),
            using="dense",
            query_filter=reviewed,
            limit=RETURNS_SIZE,
            with_payload=["asin"],
        ).points

        vectors = [
            r.vector["dense"]
            for r in client.retrieve(
                COLLECTION, ids=[p.id for p in history], with_vectors=["dense"]
            )
        ]
        taste = [sum(dim) / len(vectors) for dim in zip(*vectors, strict=True)]
        norm = sum(x * x for x in taste) ** 0.5
        taste = [x / norm for x in taste]

        out.append(
            {
                "id": persona["id"],
                "name": persona["name"],
                "blurb": persona["blurb"],
                "history_asins": [p.payload["asin"] for p in history],
                "history_titles": [p.payload["title"] for p in history],
                "return_asins": [p.payload["asin"] for p in returns],
                "taste": [round(x, 6) for x in taste],
            }
        )
        print(f"{persona['name']}: {len(history)} purchases, e.g. "
              f"{history[0].payload['title'][:60]}")

    OUT_FILE.write_text(json.dumps(out, indent=1))
    print(f"wrote {OUT_FILE}")


if __name__ == "__main__":
    main()

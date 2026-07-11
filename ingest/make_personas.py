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

# Each persona shops several interests, like a real account: a primary hobby
# plus everyday basics. The history blends purchases across all of them.
PERSONAS = [
    {
        "id": "maya",
        "name": "Maya",
        "blurb": "Trail running, hiking gear, and comfortable basics",
        "buys": [
            "women's trail running shoes",
            "women's rain jacket hiking",
            "women's casual joggers",
            "athletic socks women",
        ],
        "returns": "high heels evening clutch",
    },
    {
        "id": "james",
        "name": "James",
        "blurb": "Office classics, good leather, and clean sneakers",
        "buys": [
            "men's oxford dress shirt",
            "men's slim chinos",
            "men's leather belt wallet",
            "men's minimal white sneakers",
        ],
        "returns": "graphic hoodie neon sneakers",
    },
    {
        "id": "sofia",
        "name": "Sofia",
        "blurb": "Boho dresses, layered jewelry, and denim",
        "buys": [
            "women's boho maxi dress",
            "layered necklace boho jewelry",
            "women's flat sandals",
            "denim jacket women",
        ],
        "returns": "running cleats compression tights",
    },
    {
        "id": "derek",
        "name": "Derek",
        "blurb": "Streetwear, retro sneakers, and caps",
        "buys": [
            "men's graphic hoodie streetwear",
            "retro basketball sneakers",
            "men's snapback cap",
            "men's cargo pants",
        ],
        "returns": "wingtip dress shoes cufflinks",
    },
    {
        "id": "priya",
        "name": "Priya",
        "blurb": "Yoga, running, and studio-to-street looks",
        "buys": [
            "women's yoga leggings high waist",
            "sports bra medium support",
            "women's cushioned running shoes",
            "canvas tote bag",
        ],
        "returns": "stiletto pumps sequin dress",
    },
    {
        "id": "walt",
        "name": "Walt",
        "blurb": "Flannel, work boots, and everything winter",
        "buys": [
            "men's flannel shirt",
            "men's waterproof work boots",
            "men's insulated winter jacket",
            "men's straight fit jeans",
            "wool beanie men",
        ],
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
        # Blend the history evenly across the persona's interests, keeping
        # distinct titles only (the catalog lists color/size variants as
        # separate items, and a history of near-duplicates makes a degenerate
        # taste vector).
        per_interest = -(-HISTORY_SIZE // len(persona["buys"]))  # ceil
        seen_titles: set[str] = set()
        seen_asins: set[str] = set()
        history = []
        for interest in persona["buys"]:
            candidates = client.query_points(
                COLLECTION,
                query=Document(text=interest, model=DENSE_MODEL),
                using="dense",
                query_filter=reviewed,
                limit=per_interest * 6,
                with_payload=["asin", "title"],
            ).points
            taken = 0
            for p in candidates:
                if p.payload["title"] in seen_titles or p.payload["asin"] in seen_asins:
                    continue
                seen_titles.add(p.payload["title"])
                seen_asins.add(p.payload["asin"])
                history.append(p)
                taken += 1
                if taken == per_interest or len(history) == HISTORY_SIZE:
                    break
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

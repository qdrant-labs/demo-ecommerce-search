"""API-contract eval suite.

One small behavioral test per recent Qdrant feature this demo leans on. Each
test runs against a throwaway collection of 100 synthetic points we fully
control, recomputes the expected result client-side, and compares values.
Absence of errors is never enough: a server may silently ignore an unknown
field, so every test asserts on numbers (or the canary asserts on rejection).

Scoring rules verified 2026-07 against the Qdrant docs (markdown mirror):
- Weighted RRF, https://skills.qdrant.tech/md/documentation/search/hybrid-queries/
    score(d) = sum_r 1 / (k + (r_d + 1)/w_r - 1), k defaults to 2,
    ranks are ZERO-BASED ("the top result has r_d = 0"), w_r defaults to 1.
- best_score, https://skills.qdrant.tech/md/documentation/search/explore/
    sigmoid(x) = 0.5*(1 + x/(1 + |x|));
    score = sigmoid(best_positive) if best_positive > best_negative
            else -sigmoid(best_negative).
- exp_decay, https://skills.qdrant.tech/md/documentation/search/search-relevance/
    exp_decay(x) = exp( ln(midpoint)/scale * |x - target| ).

Run: uv run python evals/api_contract.py
"""

import json
import math
import random
import urllib.error
import urllib.request
from datetime import UTC, datetime, timedelta

from dotenv import dotenv_values
from qdrant_client import QdrantClient
from qdrant_client.models import (
    DatetimeExpression,
    DatetimeKeyExpression,
    DecayParamsExpression,
    Distance,
    Document,
    ExpDecayExpression,
    FieldCondition,
    Filter,
    FormulaQuery,
    MultExpression,
    PointStruct,
    Prefetch,
    Range,
    RecommendInput,
    RecommendQuery,
    RecommendStrategy,
    Rrf,
    RrfQuery,
    SumExpression,
    VectorParams,
)

COLLECTION = "_api_contract"
DIM = 384  # matches the dense model (all-MiniLM-L6-v2) so the cloud-inference test fits
N = 100
SEED = 42
CATEGORIES = ["shirts", "shoes", "jewelry"]  # 40 / 35 / 25 split
DENSE_MODEL = "sentence-transformers/all-minilm-l6-v2"
TARGET_DT = datetime(2026, 7, 9, tzinfo=UTC)  # exp_decay peak
SCALE_S = 7776000.0  # 90 days in seconds
MIDPOINT = 0.5
DOC_ID = 999  # cloud-inference point, upserted last so it can't skew tests 1/2/4

env = dotenv_values()
client = QdrantClient(
    url=env["QDRANT_URL"], api_key=env["QDRANT_API_KEY"], cloud_inference=True
)


def cosine(a, b):
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(x * x for x in b))
    return dot / (na * nb)


def unit(rng):
    v = [rng.gauss(0, 1) for _ in range(DIM)]
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v]


def build_points():
    """Deterministic synthetic catalog. Returns (points, vectors-by-id)."""
    rng = random.Random(SEED)
    points, vecs = [], {}
    base = datetime(2024, 1, 1, tzinfo=UTC)
    for i in range(1, N + 1):
        vec = unit(rng)
        vecs[i] = vec
        cat = CATEGORIES[0] if i <= 40 else CATEGORIES[1] if i <= 75 else CATEGORIES[2]
        listed = base + timedelta(days=(i * 7) % 900)
        payload = {
            "category": cat,
            "margin_norm": round(rng.random(), 6),
            "pop_norm": round(rng.random(), 6),
            "price": round(rng.uniform(10, 200), 2),
            "stock": rng.randint(0, 500),
            "listed_at": listed.isoformat(),
        }
        # "boost" is present only on even ids, so the formula test exercises
        # the defaults entry on the odd ones.
        if i % 2 == 0:
            payload["boost"] = round(rng.random(), 6)
        points.append(PointStruct(id=i, vector={"dense": vec}, payload=payload))
    return points, vecs


def qvec(tag):
    """A seeded query vector, deterministic per tag."""
    return unit(random.Random(hash(tag) & 0xFFFFFFFF))


def rrf_score(ranks, weights, k=2):
    return sum(1.0 / (k + (r + 1) / w - 1) for r, w in zip(ranks, weights, strict=True))


# ---- tests -----------------------------------------------------------------


def test_weighted_rrf(vecs):
    """Two dense branches fused with weighted RRF; order and scores must match.

    Deviation from the demo's dense+sparse hybrid: both branches query the
    `dense` space with different vectors. RRF fuses ranks, not raw scores, and
    two controlled dense rankings make the expected fusion exactly
    recomputable; a sparse branch would force us to re-derive BM25/IDF weights
    client-side, testing our arithmetic instead of the server's fusion.
    """
    qa, qb = qvec("rrf-a"), qvec("rrf-b")
    weights = [2.0, 1.0]
    res = client.query_points(
        COLLECTION,
        prefetch=[
            Prefetch(query=qa, using="dense", limit=N),
            Prefetch(query=qb, using="dense", limit=N),
        ],
        query=RrfQuery(rrf=Rrf(weights=weights)),
        limit=10,
    ).points

    def ranking(q):
        order = sorted(range(1, N + 1), key=lambda i: cosine(q, vecs[i]), reverse=True)
        return {pid: rank for rank, pid in enumerate(order)}  # zero-based

    ra, rb = ranking(qa), ranking(qb)
    expected = sorted(
        range(1, N + 1),
        key=lambda i: rrf_score([ra[i], rb[i]], weights),
        reverse=True,
    )[:10]
    got_ids = [p.id for p in res]
    assert got_ids == expected, f"RRF order: got {got_ids} expected {expected}"
    for p in res:
        exp = rrf_score([ra[p.id], rb[p.id]], weights)
        assert abs(p.score - exp) < 1e-6, f"RRF score id {p.id}: {p.score} vs {exp}"


def test_formula_rescore(points, vecs):
    """Prefetch + formula (sum, mult, $score, exp_decay, defaults) on 5 points."""
    qc = qvec("formula")
    w_boost, w_fresh, default_boost = 0.7, 1.5, 0.1
    formula = FormulaQuery(
        formula=SumExpression(
            sum=[
                "$score",
                MultExpression(mult=[w_boost, "boost"]),
                MultExpression(
                    mult=[
                        w_fresh,
                        ExpDecayExpression(
                            exp_decay=DecayParamsExpression(
                                x=DatetimeKeyExpression(datetime_key="listed_at"),
                                target=DatetimeExpression(datetime=TARGET_DT.isoformat()),
                                scale=SCALE_S,
                                midpoint=MIDPOINT,
                            )
                        ),
                    ]
                ),
            ]
        ),
        defaults={"boost": default_boost},
    )
    res = client.query_points(
        COLLECTION,
        prefetch=Prefetch(query=qc, using="dense", limit=N),
        query=formula,
        limit=N,
    ).points
    by_id = {p.id: p for p in points}
    scored = {p.id: p.score for p in res}
    for i in [1, 2, 3, 4, 5]:
        pl = by_id[i].payload
        boost = pl.get("boost", default_boost)
        listed_ts = datetime.fromisoformat(pl["listed_at"]).timestamp()
        decay = math.exp(math.log(MIDPOINT) / SCALE_S * abs(listed_ts - TARGET_DT.timestamp()))
        exp = cosine(qc, vecs[i]) + w_boost * boost + w_fresh * decay
        assert abs(scored[i] - exp) < 1e-4, f"formula id {i}: {scored[i]} vs {exp}"


def test_recommend_best_score(vecs):
    """RecommendQuery(best_score) with 2 positives + 1 negative; top-3 order."""
    pos, neg = [10, 20], [30]
    res = client.query_points(
        COLLECTION,
        query=RecommendQuery(
            recommend=RecommendInput(
                positive=pos, negative=neg, strategy=RecommendStrategy.BEST_SCORE
            )
        ),
        using="dense",
        limit=3,
    ).points

    def sigmoid(x):
        return 0.5 * (1 + x / (1 + abs(x)))

    def score(i):
        best_pos = max(cosine(vecs[i], vecs[p]) for p in pos)
        best_neg = max(cosine(vecs[i], vecs[p]) for p in neg)
        return sigmoid(best_pos) if best_pos > best_neg else -sigmoid(best_neg)

    # Example points are excluded from recommend results.
    candidates = [i for i in range(1, N + 1) if i not in pos + neg]
    expected = sorted(candidates, key=score, reverse=True)[:3]
    got = [p.id for p in res]
    assert got == expected, f"best_score top-3: got {got} expected {expected}"


def test_facet_counts(points):
    """Exact facet counts on `category`, with and without an in-stock filter."""
    payloads = [p.payload for p in points]

    def server_counts(f=None):
        r = client.facet(COLLECTION, key="category", facet_filter=f, exact=True)
        return {h.value: h.count for h in r.hits}

    expected_all = {c: sum(pl["category"] == c for pl in payloads) for c in CATEGORIES}
    assert server_counts() == expected_all, f"facet all: {expected_all}"

    in_stock = Filter(must=[FieldCondition(key="stock", range=Range(gt=0))])
    expected_f = {
        c: sum(pl["category"] == c and pl["stock"] > 0 for pl in payloads)
        for c in CATEGORIES
    }
    got_f = server_counts(in_stock)
    assert got_f == expected_f, f"facet filtered: got {got_f} expected {expected_f}"


def test_canary_misspelled_param():
    """Raw REST: misspelled keys must be rejected (4xx). Typed models can't
    build these, which is the point - a hallucinated field must fail loudly at
    the server, not be silently ignored."""
    e0 = [1.0] + [0.0] * (DIM - 1)
    decay = {
        "x": {"datetime_key": "listed_at"},
        "target": {"datetime": TARGET_DT.isoformat()},
        "scale": SCALE_S,
        "midpoint": MIDPOINT,
    }
    cases = {
        "exp_decayy (expression key)": {
            "prefetch": {"query": e0, "using": "dense", "limit": 10},
            "query": {"formula": {"sum": ["$score", {"mult": [0.5, {"exp_decayy": decay}]}]}},
            "limit": 5,
        },
        # The rrf query needs its prefetch. Misspelling `prefetch` as
        # `prefetchh` must not silently take effect: if it is ignored the query
        # has no prefetch and the server rejects it (4xx); a 2xx would mean the
        # typo was honored, which we report as a live failure mode. (Qdrant
        # does tolerate a purely *extra* unknown top-level key, so the canary
        # targets a key the request depends on.)
        "prefetchh (top-level key)": {
            "prefetchh": [{"query": e0, "using": "dense", "limit": 10}],
            "query": {"rrf": {}},
            "limit": 5,
        },
    }
    url = env["QDRANT_URL"].rstrip("/") + f"/collections/{COLLECTION}/points/query"
    for label, body in cases.items():
        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json", "api-key": env["QDRANT_API_KEY"]},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req) as resp:
                status = resp.status
        except urllib.error.HTTPError as exc:
            status = exc.code
        assert 400 <= status < 500, (
            f"SILENT ACCEPTANCE: {label} returned {status}, expected 4xx. "
            "The server ignored a misspelled field instead of rejecting it - "
            "every other test must assert on values, not absence of errors."
        )


def test_cloud_inference_document():
    """Upsert a point embedded in-cluster; a similar-text query returns it first.

    Runs last: this point carries a real text embedding that would skew the
    dense rankings in the RRF, formula, and recommend tests.
    """
    client.upsert(
        COLLECTION,
        points=[
            PointStruct(
                id=DOC_ID,
                vector={
                    "dense": Document(
                        text="waterproof leather hiking boots for winter mountain trails",
                        model=DENSE_MODEL,
                    )
                },
                payload={"src": "cloud"},
            )
        ],
        wait=True,
    )
    hits = client.query_points(
        COLLECTION,
        query=Document(text="winter waterproof boots for hiking", model=DENSE_MODEL),
        using="dense",
        limit=1,
    ).points
    assert hits and hits[0].id == DOC_ID, f"cloud-inference doc not first: {hits}"


# ---- runner ----------------------------------------------------------------


def main():
    if client.collection_exists(COLLECTION):
        client.delete_collection(COLLECTION)
    client.create_collection(
        COLLECTION,
        vectors_config={"dense": VectorParams(size=DIM, distance=Distance.COSINE)},
    )
    client.create_payload_index(COLLECTION, "category", "keyword", wait=True)
    client.create_payload_index(COLLECTION, "stock", "integer", wait=True)
    client.create_payload_index(COLLECTION, "listed_at", "datetime", wait=True)
    # A formula can only read a payload key that is indexed.
    client.create_payload_index(COLLECTION, "boost", "float", wait=True)
    points, vecs = build_points()
    client.upsert(COLLECTION, points=points, wait=True)

    tests = [
        ("weighted_rrf", lambda: test_weighted_rrf(vecs)),
        ("formula_rescore", lambda: test_formula_rescore(points, vecs)),
        ("recommend_best_score", lambda: test_recommend_best_score(vecs)),
        ("facet_counts", lambda: test_facet_counts(points)),
        ("canary_misspelled_param", test_canary_misspelled_param),
        ("cloud_inference_document", test_cloud_inference_document),
    ]
    failures = 0
    try:
        for name, fn in tests:
            try:
                fn()
                print(f"PASS  {name}")
            except Exception as exc:  # noqa: BLE001 - report, don't crash the suite
                failures += 1
                print(f"FAIL  {name}: {exc}")
    finally:
        client.delete_collection(COLLECTION)

    if failures:
        raise SystemExit(f"{failures} of {len(tests)} tests failed")
    print("API CONTRACT SUITE: PASS")


if __name__ == "__main__":
    main()

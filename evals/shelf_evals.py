"""App-level evals against the running storefront: persona differentiation,
latency budget, and facet correctness. These hit the app's API routes so they
exercise the real serving path, not a re-derivation.

Run: uv run python evals/shelf_evals.py [--base-url http://localhost:3005]
Latency numbers only mean something at full scale on an idle cluster, measured
from the Vercel region for the official run.
"""

import argparse
import json
import statistics

import httpx
from dotenv import dotenv_values

QUERIES = [
    "running shoes",
    "winter jacket",
    "gold hoop earrings",
    "leather belt",
    "yoga leggings",
    "waterproof hiking boots",
]


def spearman(ranks_a: dict, ranks_b: dict, absent_rank: int) -> float:
    """Spearman over the union of ids; an id missing from one list gets
    absent_rank. Hand-rolled to avoid a scipy dependency."""
    ids = sorted(set(ranks_a) | set(ranks_b))
    xs = [ranks_a.get(i, absent_rank) for i in ids]
    ys = [ranks_b.get(i, absent_rank) for i in ids]
    n = len(ids)
    if n < 2:
        return 1.0
    mx, my = sum(xs) / n, sum(ys) / n
    cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    sx = sum((x - mx) ** 2 for x in xs) ** 0.5
    sy = sum((y - my) ** 2 for y in ys) ** 0.5
    return cov / (sx * sy) if sx and sy else 1.0


def shelf(client: httpx.Client, base: str, **body) -> dict:
    r = client.post(f"{base}/api/shelf", json=body, timeout=30)
    r.raise_for_status()
    return r.json()


def persona_differentiation(client: httpx.Client, base: str) -> bool:
    """Personalization on both surfaces. Landing wall (no query): personas see
    different item sets, spearman < 0.7. Text search: personas see the same
    on-query set with a taste-blended order, so the order must differ, spearman
    < 0.9 (an identical request repeated scores ~0.999; full < 0.7 divergence
    is not the goal because taste only reorders within the query's results)."""
    ok = True

    tops = {}
    for persona in ["maya", "james"]:
        pts = shelf(client, base, personaId=persona, limit=48)["points"]
        tops[persona] = {p["id"]: rank for rank, p in enumerate(pts, start=1)}
    rho = spearman(tops["maya"], tops["james"], absent_rank=49)
    line = f"  landing wall (no query): maya vs james spearman {rho:.3f}"
    if rho < 0.7:
        print(f"{line} (< 0.7)")
    else:
        print(f"{line} TOO SIMILAR (>= 0.7)")
        ok = False

    for q in ["running shoes", "winter jacket"]:
        tops = {}
        for persona in ["maya", "james"]:
            pts = shelf(client, base, q=q, personaId=persona, limit=48)["points"]
            tops[persona] = {p["id"]: rank for rank, p in enumerate(pts, start=1)}
        rho = spearman(tops["maya"], tops["james"], absent_rank=49)
        line = f'  search "{q}": maya vs james spearman {rho:.3f}'
        if rho < 0.9:
            print(f"{line} (< 0.9)")
        else:
            print(f"{line} NOT REORDERED (>= 0.9)")
            ok = False

    print(f"persona_differentiation: {'PASS' if ok else 'FAIL'}")
    return ok


def latency_budget(client: httpx.Client, base: str) -> bool:
    """p95 server-side shelf time < 150 ms. Warm-up request excluded."""
    shelf(client, base, q=QUERIES[0], personaId="maya")
    times = []
    for i in range(30):
        q = QUERIES[i % len(QUERIES)]
        times.append(shelf(client, base, q=q, personaId="maya")["serverTimeMs"])
    p50 = statistics.median(times)
    p95 = statistics.quantiles(times, n=20)[18]
    ok = p95 < 150
    print(f"  server-side ms over 30 shelves: p50 {p50:.0f}, p95 {p95:.0f}")
    print(f"latency_budget: {'PASS' if ok else 'FAIL'} (p95 < 150 ms)")
    return ok


def facet_correctness(client: httpx.Client, base: str) -> bool:
    """Three spot checks: facet counts match a direct filtered count."""
    env = dotenv_values()
    qdrant = env["QDRANT_URL"].rstrip("/")
    headers = {"api-key": env["QDRANT_API_KEY"]}
    checks = [
        ({"department": "Men"}, "brand"),
        ({"brand": "Nike"}, "department"),
        ({"department": "Women", "ratingMin": 4}, "category"),
    ]
    ok = True
    for filters, facet_key in checks:
        r = client.post(f"{base}/api/facets", json={"filters": filters}, timeout=30)
        r.raise_for_status()
        hits = r.json()[facet_key][:3]
        for hit in hits:
            must = [{"key": facet_key, "match": {"value": hit["value"]}}]
            if "department" in filters:
                must.append({"key": "department", "match": {"value": filters["department"]}})
            if "brand" in filters:
                must.append({"key": "brand", "match": {"value": filters["brand"]}})
            if "ratingMin" in filters:
                must.append({"key": "average_rating", "range": {"gte": filters["ratingMin"]}})
            count = httpx.post(
                f"{qdrant}/collections/products/points/count",
                headers=headers,
                json={"filter": {"must": must}, "exact": True},
                timeout=30,
            ).json()["result"]["count"]
            match = count == hit["count"]
            ok = ok and match
            print(
                f"  {filters} -> {facet_key}={hit['value']!r}: "
                f"facet {hit['count']}, recount {count} {'OK' if match else 'MISMATCH'}"
            )
    print(f"facet_correctness: {'PASS' if ok else 'FAIL'}")
    return ok


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://localhost:3005")
    args = parser.parse_args()

    with httpx.Client() as client:
        results = [
            persona_differentiation(client, args.base_url),
            latency_budget(client, args.base_url),
            facet_correctness(client, args.base_url),
        ]
    if not all(results):
        raise SystemExit("SHELF EVALS: FAIL")
    print("SHELF EVALS: PASS")


if __name__ == "__main__":
    main()

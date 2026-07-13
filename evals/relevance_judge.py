"""Relevance eval: LLM-judge precision@10 over the hybrid shelf.

Judges the top-10 for each query directly, so the eval survives a model or
recipe change; a fixed list of expected ASINs would only measure agreement
with the configuration that produced it.

Runs the plain hybrid shelf (dense + bm25, RRF, no persona, no formula) against
"products" via Cloud Inference, then a cheap LLM rates each result relevant or
not. Suite passes at mean precision@10 >= 0.80.

Run: uv run python evals/relevance_judge.py
"""

import json
import re
import statistics
import time
from pathlib import Path

import httpx
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parent.parent
env = dotenv_values(ROOT / ".env")
BASE = env["QDRANT_URL"].rstrip("/")
QH = {"api-key": env["QDRANT_API_KEY"]}
DENSE = "sentence-transformers/all-minilm-l6-v2"
SPARSE = "qdrant/bm25"
QUERIES = json.loads((ROOT / "fixtures/eval_queries.json").read_text())
JUDGE_MODEL = "claude-haiku-4-5-20251001"
PASS_THRESHOLD = 0.80


def hybrid(query: str, limit: int = 10) -> list[str]:
    r = httpx.post(f"{BASE}/collections/products/points/query", headers=QH, timeout=60, json={
        "prefetch": [{"query": {"text": query, "model": DENSE}, "using": "dense", "limit": 200},
                     {"query": {"text": query, "model": SPARSE}, "using": "bm25", "limit": 200}],
        "query": {"rrf": {}}, "limit": limit, "with_payload": ["title"]})
    r.raise_for_status()
    return [p["payload"].get("title", "") for p in r.json()["result"]["points"]]


def judge(query: str, titles: list[str]) -> list[bool]:
    numbered = "\n".join(f"{i + 1}. {t}" for i, t in enumerate(titles))
    prompt = (
        f'A shopper searched a clothing store for: "{query}".\n'
        f"For each product below, is it a relevant result for that search? "
        f"Judge whether a shopper would consider it a reasonable match.\n\n{numbered}\n\n"
        f"Reply with ONLY a JSON array of {len(titles)} booleans, in order."
    )
    for attempt in range(3):
        try:
            r = httpx.post("https://api.anthropic.com/v1/messages", timeout=60,
                headers={"x-api-key": env["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01",
                         "content-type": "application/json"},
                json={"model": JUDGE_MODEL, "max_tokens": 200,
                      "messages": [{"role": "user", "content": prompt}]})
            r.raise_for_status()
            arr = json.loads(re.search(r"\[.*\]", r.json()["content"][0]["text"], re.S).group(0))
            return [bool(x) for x in arr][:len(titles)]
        except Exception:
            if attempt == 2:
                raise
            time.sleep(3)


def main() -> None:
    precisions = []
    for q in QUERIES:
        titles = hybrid(q, 10)
        if not titles:
            continue
        p_at_10 = sum(judge(q, titles)) / len(titles)
        precisions.append(p_at_10)
        print(f"  {p_at_10:.0%}  {q}")
    mean = statistics.mean(precisions)
    print(f"\nrelevance_judge: mean precision@10 = {mean:.1%} over {len(precisions)} queries")
    if mean < PASS_THRESHOLD:
        raise SystemExit(f"RELEVANCE JUDGE: FAIL (< {PASS_THRESHOLD:.0%})")
    print("RELEVANCE JUDGE: PASS")


if __name__ == "__main__":
    main()

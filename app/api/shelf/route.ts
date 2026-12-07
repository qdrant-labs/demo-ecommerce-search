import type { Schemas } from "@qdrant/js-client-rest";
import { buildFormula, type Weights } from "@/lib/formula";
import { getPersona } from "@/lib/personas";
import { buildFilter, qdrantPost, upstreamError } from "@/lib/qdrant";
import {
  DENSE_MODEL,
  SPARSE_MODEL,
  RRF_WEIGHTS,
  PREFETCH_LIMIT,
  FUSION_LIMIT,
  TASTE_RERANK_WEIGHT,
} from "@/lib/config";
import type { Filters, ShelfPoint } from "@/lib/types";

const MAX_QUERY_LENGTH = 256;

type ShelfBody = {
  q?: string;
  personaId: string;
  weights?: Partial<Weights>;
  filters?: Filters;
  limit?: number;
};

// Cosine similarity, normalizing both sides defensively (stored vectors may not
// be unit-length). Returns 0 if either vector is degenerate.
function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}

export async function POST(req: Request) {
  let body: ShelfBody;
  try {
    body = (await req.json()) as ShelfBody;
  } catch {
    // Empty or truncated body: a request aborted mid-flight during auto-play's
    // rapid navigation still reaches the route with no stream to parse. The
    // client already moved on, so reject cleanly instead of throwing.
    return Response.json({ error: "Empty request body" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || (body.q != null && typeof body.q !== "string")) {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }

  const persona = getPersona(body.personaId);
  if (!persona) {
    return Response.json({ error: `Unknown persona: ${body.personaId}` }, { status: 400 });
  }

  const limit = Number.isInteger(body.limit) && body.limit! > 0 ? Math.min(body.limit!, 48) : 24;
  const nowIso = new Date().toISOString();

  let formula;
  let filter;
  try {
    // Clamps weights and rejects unknown keys.
    formula = buildFormula(body.weights ?? {}, nowIso);
    // Rejects filter values of the wrong type or size.
    filter = buildFilter(body.filters);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }

  // Cut rather than refuse an over-long query: it comes straight from the URL.
  const q = body.q?.trim().slice(0, MAX_QUERY_LENGTH);

  // Empty query: the landing wall is the taste vector alone (no text branches,
  // no RRF). With a query: fuse dense text and bm25 via RRF. Taste is not a
  // retrieval branch here, so the candidate set honors the query as typed;
  // taste personalizes the order afterwards (see the re-rank below).
  const prefetch: Schemas["Prefetch"] = q
    ? {
        prefetch: [
          { query: { text: q, model: DENSE_MODEL }, using: "dense", limit: PREFETCH_LIMIT },
          { query: { text: q, model: SPARSE_MODEL }, using: "bm25", limit: PREFETCH_LIMIT },
        ],
        query: { rrf: { weights: RRF_WEIGHTS } },
        limit: FUSION_LIMIT,
      }
    : { query: persona.taste, using: "dense", limit: FUSION_LIMIT };

  const requestJson: Schemas["QueryRequest"] = {
    prefetch,
    query: {
      formula,
      defaults: { margin_norm: 0, pop_norm: 0, price: 0, average_rating: 0 },
    },
    ...(filter ? { filter } : {}),
    // The catalog lists color/size variants as separate items with identical
    // titles; ask for 2x and dedupe by title below so the wall shows distinct
    // products. Rescoring runs over the fused candidate set either way, so the
    // larger limit costs nothing extra.
    limit: limit * 2,
    with_payload: true,
    // Dense vector comes back only so we can compute the persona style-match
    // server-side; it drives the personalized re-rank below and shows in the
    // hover breakdown. The vector is stripped before the response.
    with_vector: ["dense"],
  };

  try {
    type RawPoint = ShelfPoint & { vector?: { dense?: number[] } | number[] };
    const data = await qdrantPost<{ result: { points: RawPoint[] }; time: number }>(
      "/collections/products/points/query",
      requestJson,
    );
    const seenTitles = new Set<string>();
    const history = new Set(persona.history_asins);
    const points: ShelfPoint[] = [];
    for (const p of data.result.points) {
      const title = p.payload?.title ?? "";
      if (seenTitles.has(title)) continue;
      seenTitles.add(title);
      const dense = Array.isArray(p.vector) ? p.vector : p.vector?.dense;
      const styleMatch =
        dense && dense.length ? Number(cosine(persona.taste, dense).toFixed(3)) : undefined;
      const asin = p.payload?.asin;
      // Push payload + styleMatch only; the 384-float vector never ships.
      // purchasedBefore flags items already in the persona's history.
      points.push({
        id: p.id,
        score: p.score,
        payload: p.payload,
        styleMatch,
        ...(asin && history.has(asin) ? { purchasedBefore: true } : {}),
      });
      if (points.length === limit) break;
    }
    // Personalized re-rank, text queries only (the no-query wall is already
    // taste-ranked). Blend each item's formula rank with its style-match rank:
    // taste reorders the on-query set, it never changes which items qualify.
    if (q) {
      const formulaRank = new Map(points.map((p, i) => [p.id, i]));
      const tasteRank = new Map(
        [...points]
          .sort((a, b) => (b.styleMatch ?? -1) - (a.styleMatch ?? -1))
          .map((p, i) => [p.id, i]),
      );
      const blended = (p: ShelfPoint) =>
        (1 - TASTE_RERANK_WEIGHT) * (formulaRank.get(p.id) ?? 0) +
        TASTE_RERANK_WEIGHT * (tasteRank.get(p.id) ?? 0);
      points.sort((a, b) => blended(a) - blended(b));
    }
    return Response.json({
      points,
      serverTimeMs: Number((data.time * 1000).toFixed(1)),
      requestJson,
      nowIso,
    });
  } catch (e) {
    return upstreamError(e);
  }
}

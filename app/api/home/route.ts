import type { Schemas } from "@qdrant/js-client-rest";
import { asinToPointId } from "@/lib/asin";
import { buildFormula, type Weights } from "@/lib/formula";
import { getPersona, personaSummaries } from "@/lib/personas";
import { qdrantPost } from "@/lib/qdrant";
import { FUSION_LIMIT } from "@/lib/config";
import presetsJson from "@/fixtures/presets.json";
import type { HomeSection, Preset, ProductPayload, ShelfPoint } from "@/lib/types";

const COLLECTION = "/collections/products";
const PRESETS = presetsJson as Preset[];
// Over-fetch before title-dedup so variant listings don't shrink a shelf.
const PRE_DEDUP_LIMIT = 24;
const SECTION_CAP = 12;
const HISTORY_CAP = 10;

type RetrieveResp = {
  result: Array<{ id: string | number; payload?: ProductPayload }>;
  time: number;
};
type QueryResp = { result: { points: ShelfPoint[] }; time: number };

function presetWeights(id: string): Partial<Weights> {
  return PRESETS.find((p) => p.id === id)?.weights ?? {};
}

// GET /api/home?persona=<id>: the four home shelves in one response, four
// Qdrant round trips run in parallel. Buy Again is a payload retrieve over the
// persona's history; the other three are taste-prefetch + formula rescoring,
// each excluding the history ids so "again" and "new to you" stay distinct.
export async function GET(req: Request) {
  const personaId = new URL(req.url).searchParams.get("persona") ?? personaSummaries[0].id;
  const persona = getPersona(personaId);
  if (!persona) {
    return Response.json({ error: `Unknown persona: ${personaId}` }, { status: 400 });
  }

  const nowIso = new Date().toISOString();
  const history = new Set(persona.history_asins);
  const historyIds = persona.history_asins.map(asinToPointId);

  // Dedupe by title, cap the row, and flag history items. Buy Again forces the
  // flag (every row is a past purchase); the ranked rows compute it, though the
  // must_not filter already removes history, so it stays false there.
  const dedupe = (points: ShelfPoint[], cap: number, forcePurchased = false): ShelfPoint[] => {
    const seen = new Set<string>();
    const out: ShelfPoint[] = [];
    for (const p of points) {
      const title = p.payload?.title ?? "";
      if (seen.has(title)) continue;
      seen.add(title);
      const asin = p.payload?.asin;
      out.push({
        ...p,
        ...(forcePurchased || (asin && history.has(asin)) ? { purchasedBefore: true } : {}),
      });
      if (out.length === cap) break;
    }
    return out;
  };

  // Taste-prefetch + one preset's weights, history excluded during traversal.
  const rankedReq = (weights: Partial<Weights>): Schemas["QueryRequest"] => ({
    prefetch: { query: persona.taste, using: "dense", limit: FUSION_LIMIT },
    query: {
      formula: buildFormula(weights, nowIso),
      defaults: { margin_norm: 0, pop_norm: 0, price: 0, average_rating: 0 },
    },
    filter: { must_not: [{ has_id: historyIds }] },
    limit: PRE_DEDUP_LIMIT,
    with_payload: true,
  });

  try {
    const [hist, picked, newIn, deals] = await Promise.all([
      qdrantPost<RetrieveResp>(`${COLLECTION}/points`, { ids: historyIds, with_payload: true }),
      qdrantPost<QueryResp>(`${COLLECTION}/points/query`, rankedReq(presetWeights("standard"))),
      qdrantPost<QueryResp>(`${COLLECTION}/points/query`, rankedReq(presetWeights("new-arrivals"))),
      qdrantPost<QueryResp>(`${COLLECTION}/points/query`, rankedReq(presetWeights("clearance"))),
    ]);

    // Retrieve is unordered; restore the history order before dedup/cap.
    const byId = new Map(hist.result.map((r) => [String(r.id), r]));
    const historyPoints: ShelfPoint[] = [];
    for (const asin of persona.history_asins) {
      const r = byId.get(asinToPointId(asin));
      if (r?.payload) historyPoints.push({ id: r.id, score: 0, payload: r.payload });
    }

    const sections: HomeSection[] = [
      { key: "buy-again", title: "Buy Again", points: dedupe(historyPoints, HISTORY_CAP, true) },
      { key: "picked", title: "Picked for You", points: dedupe(picked.result.points, SECTION_CAP) },
      { key: "new-in", title: "New In", points: dedupe(newIn.result.points, SECTION_CAP) },
      { key: "deals", title: "Budget Picks", points: dedupe(deals.result.points, SECTION_CAP) },
    ];

    const serverTimeMs = Number(
      ((hist.time + picked.time + newIn.time + deals.time) * 1000).toFixed(1),
    );
    return Response.json({ sections, serverTimeMs, requestCount: 4, nowIso });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

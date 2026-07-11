import type { Schemas } from "@qdrant/js-client-rest";
import { asinToPointId } from "@/lib/asin";
import { getPersona, personaSummaries } from "@/lib/personas";
import { qdrantPost } from "@/lib/qdrant";
import type { ProductPayload, ShelfPoint } from "@/lib/types";

const COLLECTION = "/collections/products";
const SHELF_LIMIT = 10;
// The catalog lists color/size variants as separate items with identical
// titles and near-identical images, so recommend shelves over-fetch and
// dedupe by title (variant grouping), keeping the best-scored variant.
const SHELF_FETCH_LIMIT = 30;

type RetrieveResp = {
  result: Array<{ id: string | number; payload?: ProductPayload; vector?: Record<string, number[]> }>;
  time: number;
};
type QueryResp = { result: { points: ShelfPoint[] }; time: number };

const liveExampleIds = new Map<string, { history: string[]; returns: string[] }>();

export async function GET(req: Request, { params }: { params: Promise<{ asin: string }> }) {
  const { asin } = await params;
  const pointId = asinToPointId(asin);

  const personaId = new URL(req.url).searchParams.get("persona") ?? personaSummaries[0].id;
  const persona = getPersona(personaId) ?? getPersona(personaSummaries[0].id)!;

  // Track every Qdrant round trip so the latency chip stays honest.
  const times: number[] = [];
  async function call<T extends { time: number }>(path: string, body: unknown): Promise<T> {
    const r = await qdrantPost<T>(path, body);
    times.push(r.time);
    return r;
  }

  try {
    // Retrieve the product's title (for the dedup seed) and its clip vector so
    // we know whether the "visually similar" shelf can run (clip is only on the
    // 50k subset).
    const found = await call<RetrieveResp>(`${COLLECTION}/points`, {
      ids: [pointId],
      with_payload: true,
      with_vector: ["clip"],
    });
    const record = found.result[0];
    if (!record) {
      return Response.json({ error: `Unknown product: ${asin}` }, { status: 404 });
    }
    const product = record.payload ?? ({ asin } as ProductPayload);
    const hasClip = !!record.vector && "clip" in record.vector;

    // Which persona history/return points actually exist: recommend errors on
    // a missing example (possible mid-ingest). Cached per persona per server
    // instance so steady state pays no extra round trip.
    let ids = liveExampleIds.get(persona.id);
    if (!ids) {
      const personaIds = [...persona.history_asins, ...persona.return_asins].map(asinToPointId);
      const existing = await call<RetrieveResp>(`${COLLECTION}/points`, {
        ids: personaIds,
        with_payload: false,
        with_vector: false,
      });
      const live = new Set(existing.result.map((p) => String(p.id)));
      ids = {
        history: persona.history_asins.map(asinToPointId).filter((id) => live.has(id)),
        returns: persona.return_asins.map(asinToPointId).filter((id) => live.has(id)),
      };
      // Only cache a fully-live persona; during ingest keep rechecking.
      if (ids.history.length === persona.history_asins.length) {
        liveExampleIds.set(persona.id, ids);
      }
    }
    const historyIds = ids.history;
    const returnIds = ids.returns;

    const mapPoints = (r: QueryResp): ShelfPoint[] => {
      const seenTitles = new Set<string>([product.title ?? ""]);
      const out: ShelfPoint[] = [];
      const skipped: ShelfPoint[] = [];
      for (const p of r.result.points) {
        const title = p.payload?.title ?? "";
        const point = { id: p.id, score: p.score, payload: p.payload };
        if (seenTitles.has(title)) {
          skipped.push(point);
          continue;
        }
        seenTitles.add(title);
        out.push(point);
        if (out.length === SHELF_LIMIT) break;
      }
      // Variant-heavy products can fill the whole fetch window with their own
      // siblings; a shelf of variants beats an empty shelf.
      return out.concat(skipped.slice(0, SHELF_LIMIT - out.length));
    };

    // "Similar": recommend on the dense vector, self excluded via the filter.
    const similarReq: Schemas["QueryRequest"] = {
      query: { recommend: { positive: [pointId] } },
      using: "dense",
      filter: { must_not: [{ has_id: [pointId] }] },
      limit: SHELF_FETCH_LIMIT,
      with_payload: true,
    };

    // "Visually similar": same shape on the clip vector, only when the product
    // has one (recommend errors on an example that lacks the named vector).
    const visualReq: Schemas["QueryRequest"] | null = hasClip
      ? {
          query: { recommend: { positive: [pointId] } },
          using: "clip",
          filter: { must_not: [{ has_id: [pointId] }] },
          limit: SHELF_FETCH_LIMIT,
          with_payload: true,
        }
      : null;

    // "Shoppers like you also bought": recommend with best_score over the
    // persona's purchases (positive) and returns (negative), history excluded.
    const alsoReq: Schemas["QueryRequest"] | null = historyIds.length
      ? {
          query: { recommend: { positive: historyIds, negative: returnIds, strategy: "best_score" } },
          using: "dense",
          filter: { must_not: [{ has_id: historyIds }] },
          limit: SHELF_FETCH_LIMIT,
          with_payload: true,
        }
      : null;

    const [similar, visual, also] = await Promise.all([
      call<QueryResp>(`${COLLECTION}/points/query`, similarReq),
      visualReq ? call<QueryResp>(`${COLLECTION}/points/query`, visualReq) : Promise.resolve(null),
      alsoReq ? call<QueryResp>(`${COLLECTION}/points/query`, alsoReq) : Promise.resolve(null),
    ]);

    return Response.json({
      shelves: {
        similar: mapPoints(similar),
        visuallySimilar: visual ? mapPoints(visual) : null,
        alsoBought: also ? mapPoints(also) : [],
      },
      serverTimeMs: Number((times.reduce((a, b) => a + b, 0) * 1000).toFixed(1)),
      requestCount: times.length,
      personaId: persona.id,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

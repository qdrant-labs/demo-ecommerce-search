import { asinToPointId } from "@/lib/asin";
import { getPersona, personaSummaries } from "@/lib/personas";
import { qdrantPost } from "@/lib/qdrant";
import type { PersonaCard, ProductPayload } from "@/lib/types";

type RetrieveResp = {
  result: Array<{ id: string | number; payload?: ProductPayload }>;
};

// Built once per server instance: fixtures are static per deploy, so the
// payloads behind each persona's sample never change. One retrieve fills every
// card. shortcut: module-level cache, fine at demo scale.
let cache: PersonaCard[] | null = null;

export async function GET() {
  if (cache) return Response.json(cache);

  // Full history per persona (sample picked after payload lookup, so variant
  // listings with identical titles don't fill all three slots); first 2
  // returns. Taste vectors stay out.
  const wanted = personaSummaries.map((s) => {
    const p = getPersona(s.id)!;
    return { s, history: p.history_asins, returns: p.return_asins.slice(0, 2) };
  });

  const allAsins = [...new Set(wanted.flatMap((w) => [...w.history, ...w.returns]))];
  const idToAsin = new Map(allAsins.map((a) => [asinToPointId(a), a]));

  try {
    const found = await qdrantPost<RetrieveResp>("/collections/products/points", {
      ids: [...idToAsin.keys()],
      with_payload: true,
    });
    const byAsin = new Map<string, ProductPayload>();
    for (const r of found.result) {
      const asin = idToAsin.get(String(r.id));
      if (asin && r.payload) byAsin.set(asin, r.payload);
    }

    cache = wanted.map(({ s, history, returns }) => ({
      id: s.id,
      name: s.name,
      blurb: s.blurb,
      sampleProducts: (() => {
        const seen = new Set<string>();
        const out = [];
        for (const asin of history) {
          const pl = byAsin.get(asin);
          if (!pl || seen.has(pl.title)) continue;
          seen.add(pl.title);
          out.push({ asin, title: pl.title, image_url: pl.image_url ?? "" });
          if (out.length === 4) break;
        }
        return out;
      })(),
      returnSample: returns
        .map((asin) => byAsin.get(asin)?.title)
        .filter((t): t is string => Boolean(t)),
    }));
    return Response.json(cache);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

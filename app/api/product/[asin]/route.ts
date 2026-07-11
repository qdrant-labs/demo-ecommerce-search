import { asinToPointId } from "@/lib/asin";
import { qdrantPost } from "@/lib/qdrant";
import type { ProductPayload } from "@/lib/types";

const COLLECTION = "/collections/products";

type RetrieveResp = {
  result: Array<{ id: string | number; payload?: ProductPayload }>;
  time: number;
};

// The product retrieve, on its own: one round trip that returns the payload the
// hero renders from. Recommend shelves live at ./shelves so the page can paint
// the hero without waiting on them.
export async function GET(req: Request, { params }: { params: Promise<{ asin: string }> }) {
  const { asin } = await params;
  const pointId = asinToPointId(asin);

  try {
    const found = await qdrantPost<RetrieveResp>(`${COLLECTION}/points`, {
      ids: [pointId],
      with_payload: true,
    });
    const record = found.result[0];
    if (!record) {
      return Response.json({ error: `Unknown product: ${asin}` }, { status: 404 });
    }
    return Response.json({
      product: record.payload ?? ({ asin } as ProductPayload),
      serverTimeMs: Number((found.time * 1000).toFixed(1)),
      requestCount: 1,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

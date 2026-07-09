import type { Schemas } from "@qdrant/js-client-rest";
import { buildFilter, qdrantPost } from "@/lib/qdrant";
import type { Filters, FacetHit } from "@/lib/types";

type FacetsBody = { filters?: Filters };

type FacetResult = { result: { hits: FacetHit[] }; time: number };

// Each facet excludes its own active selection so its other options stay
// visible; the rest of the active filter still applies.
function facet(key: "department" | "category" | "brand", filters?: Filters) {
  const request: Schemas["FacetRequest"] = { key, limit: 30 };
  const filter = buildFilter(filters, key);
  if (filter) request.filter = filter;
  return qdrantPost<FacetResult>("/collections/products/facet", request);
}

export async function POST(req: Request) {
  const { filters } = (await req.json()) as FacetsBody;

  try {
    const [department, category, brand] = await Promise.all([
      facet("department", filters),
      facet("category", filters),
      facet("brand", filters),
    ]);
    return Response.json({
      department: department.result.hits,
      category: category.result.hits,
      brand: brand.result.hits,
      serverTimeMs: Number(
        ((department.time + category.time + brand.time) * 1000).toFixed(1),
      ),
      requestCount: 3,
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

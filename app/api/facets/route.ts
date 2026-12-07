import type { Schemas } from "@qdrant/js-client-rest";
import { buildFilter, qdrantPost, upstreamError } from "@/lib/qdrant";
import type { Filters, FacetHit } from "@/lib/types";

type FacetsBody = { filters?: Filters };

type FacetResult = { result: { hits: FacetHit[] }; time: number };

// Each facet excludes its own active selection so its other options stay
// visible; the rest of the active filter still applies. `key` is the payload
// field; category_group backs the "group" filter.
function facet(
  key: "department" | "category_group" | "category" | "brand",
  filters?: Filters,
) {
  const request: Schemas["FacetRequest"] = { key, limit: 30 };
  const filter = buildFilter(filters, key);
  if (filter) request.filter = filter;
  return qdrantPost<FacetResult>("/collections/products/facet", request);
}

export async function POST(req: Request) {
  // An aborted request (auto-play navigating away) can arrive with an empty
  // body; fall back to global counts instead of throwing.
  let filters: Filters | undefined;
  try {
    ({ filters } = ((await req.json()) as FacetsBody) ?? {});
  } catch {
    filters = undefined;
  }

  try {
    // Rejects filter values of the wrong type or size before any request goes out.
    buildFilter(filters);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }

  try {
    const [department, category_group, category, brand] = await Promise.all([
      facet("department", filters),
      facet("category_group", filters),
      facet("category", filters),
      facet("brand", filters),
    ]);
    return Response.json({
      department: department.result.hits,
      category_group: category_group.result.hits,
      category: category.result.hits,
      brand: brand.result.hits,
      serverTimeMs: Number(
        ((department.time + category_group.time + category.time + brand.time) * 1000).toFixed(1),
      ),
      requestCount: 4,
    });
  } catch (e) {
    return upstreamError(e);
  }
}

import type { Schemas } from "@qdrant/js-client-rest";
import type { Filters } from "./types";

// Facet filters become a `must` filter. On the shelf request Qdrant propagates
// this into every prefetch branch, so it applies during HNSW traversal. `omit`
// drops one keyword facet so that facet's own counts stay populated when it is
// the active selection.
export function buildFilter(
  f: Filters | undefined,
  omit?: "department" | "category_group" | "category" | "brand",
): Schemas["Filter"] | undefined {
  if (!f) return undefined;
  const must: Schemas["Condition"][] = [];
  if (f.department && omit !== "department") must.push({ key: "department", match: { value: f.department } });
  if (f.group && omit !== "category_group") must.push({ key: "category_group", match: { value: f.group } });
  if (f.category && omit !== "category") must.push({ key: "category", match: { value: f.category } });
  if (f.brand && omit !== "brand") must.push({ key: "brand", match: { value: f.brand } });
  if (f.priceMin !== undefined || f.priceMax !== undefined) {
    must.push({ key: "price", range: { gte: f.priceMin, lte: f.priceMax } });
  }
  if (f.ratingMin !== undefined) {
    must.push({ key: "average_rating", range: { gte: f.ratingMin } });
  }
  // In Stock Only: stock strictly above zero.
  if (f.inStock) {
    must.push({ key: "stock", range: { gt: 0 } });
  }
  return must.length ? { must } : undefined;
}

// Single POST to the Qdrant REST API. Throws the Qdrant error text on non-2xx
// so the route can surface it as a 502. One retry on network-level failure
// only (transient DNS blips have broken a demo click); Qdrant errors never
// retry.
export async function qdrantPost<T>(path: string, body: unknown): Promise<T> {
  const send = () =>
    fetch(`${process.env.QDRANT_URL}${path}`, {
      method: "POST",
      headers: {
        "api-key": process.env.QDRANT_API_KEY ?? "",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  let res: Response;
  try {
    res = await send();
  } catch {
    res = await send();
  }
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

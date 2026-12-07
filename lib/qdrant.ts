import type { Schemas } from "@qdrant/js-client-rest";
import type { Filters } from "./types";

// Facet filters become a `must` filter. On the shelf request Qdrant propagates
// this into every prefetch branch, so it applies during HNSW traversal. `omit`
// drops one keyword facet so that facet's own counts stay populated when it is
// the active selection.
const MAX_FILTER_STRING = 256;

// Request bodies are untyped at runtime, so each filter value is checked before
// it goes into a condition. Empty and null count as "not set", which is what
// the storefront sends for a cleared or unparseable URL param.
function str(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || v.length > MAX_FILTER_STRING) throw new Error(`Invalid filter: ${name}`);
  return v;
}

function num(v: unknown, name: string): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`Invalid filter: ${name}`);
  return v;
}

// Throws on a value of the wrong type or size; routes answer that with a 400.
export function buildFilter(
  f: Filters | undefined,
  omit?: "department" | "category_group" | "category" | "brand",
): Schemas["Filter"] | undefined {
  if (f === undefined || f === null) return undefined;
  if (typeof f !== "object" || Array.isArray(f)) throw new Error("Invalid filter: filters");
  const department = str(f.department, "department");
  const group = str(f.group, "group");
  const category = str(f.category, "category");
  const brand = str(f.brand, "brand");
  const priceMin = num(f.priceMin, "priceMin");
  const priceMax = num(f.priceMax, "priceMax");
  const ratingMin = num(f.ratingMin, "ratingMin");
  if (f.inStock != null && typeof f.inStock !== "boolean") throw new Error("Invalid filter: inStock");

  const must: Schemas["Condition"][] = [];
  if (department && omit !== "department") must.push({ key: "department", match: { value: department } });
  if (group && omit !== "category_group") must.push({ key: "category_group", match: { value: group } });
  if (category && omit !== "category") must.push({ key: "category", match: { value: category } });
  if (brand && omit !== "brand") must.push({ key: "brand", match: { value: brand } });
  if (priceMin !== undefined || priceMax !== undefined) {
    must.push({ key: "price", range: { gte: priceMin, lte: priceMax } });
  }
  if (ratingMin !== undefined) {
    must.push({ key: "average_rating", range: { gte: ratingMin } });
  }
  // In Stock Only: stock strictly above zero.
  if (f.inStock) {
    must.push({ key: "stock", range: { gt: 0 } });
  }
  return must.length ? { must } : undefined;
}

// Single POST to the Qdrant REST API. Throws the Qdrant error text on non-2xx;
// routes pass that to upstreamError, which logs it and answers with a generic
// 502. One retry on network-level failure only (transient DNS blips have
// broken a demo click); Qdrant errors never retry.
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

// The 502 every route returns when a Qdrant call fails. The cause goes to the
// server log; the caller gets a fixed message.
export function upstreamError(e: unknown): Response {
  console.error("Qdrant request failed:", e);
  return Response.json({ error: "Search is temporarily unavailable." }, { status: 502 });
}

import type { ProductPayload } from "./types";

// Client-side, module-level product cache. A grid card writes its payload here
// on click; the product page reads it to paint the hero immediately, skipping
// the retrieve. Misses (direct link / refresh) fall back to /api/product.
// ponytail: plain Map, unbounded — fine at demo scale (a session visits tens of
// products); add an LRU cap if it ever backs a long-lived tab.
export const productCache = new Map<string, ProductPayload>();

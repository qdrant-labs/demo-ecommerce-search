// Shared API contract types used by the routes and the client.

import type { Weights } from "@/lib/formula";

// A campaign preset: a named weight-set. Presets set weights only; the fixed
// formula shape and clamping live server-side.
export type Preset = { id: string; name: string; weights: Partial<Weights> };

export type Filters = {
  department?: string;
  category?: string;
  brand?: string;
  priceMin?: number;
  priceMax?: number;
  ratingMin?: number;
};

export type ProductPayload = {
  asin: string;
  title: string;
  brand?: string;
  category?: string;
  department?: string;
  price?: number;
  price_estimated?: boolean;
  average_rating?: number;
  rating_number?: number;
  image_url?: string;
  margin?: number;
  stock?: number;
  listed_at?: string;
  pop_norm?: number;
  margin_norm?: number;
};

export type ShelfPoint = {
  id: string | number;
  score: number;
  payload: ProductPayload;
};

export type ShelfResponse = {
  points: ShelfPoint[];
  serverTimeMs: number;
  requestJson: unknown;
  nowIso: string;
};

export type ProductResponse = {
  product: ProductPayload;
  shelves: {
    similar: ShelfPoint[];
    visuallySimilar: ShelfPoint[] | null;
    alsoBought: ShelfPoint[];
  };
  serverTimeMs: number;
  requestCount: number;
  personaId: string;
};

export type FacetHit = { value: string; count: number };

export type FacetsResponse = {
  department: FacetHit[];
  category: FacetHit[];
  brand: FacetHit[];
  serverTimeMs: number;
  requestCount: number;
};

// Shared API contract types used by the routes and the client.

import type { Weights } from "@/lib/formula";

// A campaign preset: a named weight-set with a one-line plain-language
// description. Presets set weights only; the fixed formula shape and clamping
// live server-side.
export type Preset = { id: string; name: string; description: string; weights: Partial<Weights> };

export type Filters = {
  department?: string;
  group?: string;
  category?: string;
  brand?: string;
  priceMin?: number;
  priceMax?: number;
  ratingMin?: number;
  inStock?: boolean;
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
  // Cosine similarity between the persona's profile vector and this item's
  // dense vector, computed server-side. Shown in the hover score breakdown. The
  // vector itself never reaches the client.
  styleMatch?: number;
  // Set when this item's asin is in the active persona's purchase history.
  // Drives the "Purchased Before" pill; omitted otherwise.
  purchasedBefore?: boolean;
};

export type ShelfResponse = {
  points: ShelfPoint[];
  serverTimeMs: number;
  requestJson: unknown;
  nowIso: string;
};

// Product page is served by two endpoints: the retrieve (product only) and the
// recommend shelves. The client fetches them in parallel so the hero paints
// without waiting for the shelves.
export type ProductOnlyResponse = {
  product: ProductPayload;
  serverTimeMs: number;
  requestCount: number;
};

export type ShelvesResponse = {
  shelves: {
    similar: ShelfPoint[];
    visuallySimilar: ShelfPoint[] | null;
    alsoBought: ShelfPoint[];
  };
  serverTimeMs: number;
  requestCount: number;
  personaId: string;
};

// Personalized home page: four shelves in one response. Each section is a
// title + its ranked points; the client renders one carousel per section.
export type HomeSection = { key: string; title: string; points: ShelfPoint[] };

export type HomeResponse = {
  sections: HomeSection[];
  serverTimeMs: number;
  requestCount: number;
  nowIso: string;
};

export type FacetHit = { value: string; count: number };

// The before/after readout shown in the desk after a weights or preset change
// reorders the shelf. margin and days are omitted when their delta is below the
// meaningful threshold.
export type ShelfImpact = {
  moved: number;
  total: number;
  margin?: { from: number; to: number };
  days?: { from: number; to: number };
};

export type FacetsResponse = {
  department: FacetHit[];
  category_group: FacetHit[];
  category: FacetHit[];
  brand: FacetHit[];
  serverTimeMs: number;
  requestCount: number;
};

// One persona card for the "Shopping As" slide-over. Built server-side from
// fixtures + Qdrant payloads; taste vectors never appear here.
export type PersonaCard = {
  id: string;
  name: string;
  blurb: string;
  sampleProducts: { asin: string; title: string; image_url: string }[];
};

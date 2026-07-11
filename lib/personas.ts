// Server-only persona access. The taste arrays are 384 floats each, so the
// full fixture never ships to the client: the switcher gets summaries only,
// and the shelf route reads the taste vector server-side by id.
import "server-only";
import personas from "@/fixtures/personas.json";

// Avatars in public/avatars/<id>.svg are DiceBear "notionists", licensed CC0 1.0
// (public domain, no attribution required). Generated once via the DiceBear HTTP
// API and checked in as static files; no runtime calls.

export type Persona = {
  id: string;
  name: string;
  blurb: string;
  history_asins: string[];
  history_titles: string[];
  return_asins: string[];
  taste: number[];
};

// firstHistoryAsin is a plain ASIN string, safe to ship: auto-play uses it to
// open a persona's product page. The 384-float taste vectors stay server-side.
export type PersonaSummary = { id: string; name: string; blurb: string; firstHistoryAsin: string };

const all = personas as Persona[];

export const personaSummaries: PersonaSummary[] = all.map(({ id, name, blurb, history_asins }) => ({
  id,
  name,
  blurb,
  firstHistoryAsin: history_asins[0],
}));

export function getPersona(id: string): Persona | undefined {
  return all.find((p) => p.id === id);
}

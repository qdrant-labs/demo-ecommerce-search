"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { STORE_NAME } from "@/lib/config";
import { DEFAULT_WEIGHTS } from "@/lib/formula";
import type { Filters, ShelfPoint, FacetsResponse } from "@/lib/types";
import type { PersonaSummary } from "@/lib/personas";
import { FacetRail } from "@/components/facet-rail";
import { ProductCard } from "@/components/product-card";

// Map Filters keys to their short URL param names.
const PARAM = {
  department: "dept",
  category: "cat",
  brand: "brand",
  priceMin: "pmin",
  priceMax: "pmax",
  ratingMin: "rmin",
} as const;

function readFilters(sp: URLSearchParams): Filters {
  const num = (v: string | null) => (v === null || v === "" ? undefined : Number(v));
  return {
    department: sp.get("dept") ?? undefined,
    category: sp.get("cat") ?? undefined,
    brand: sp.get("brand") ?? undefined,
    priceMin: num(sp.get("pmin")),
    priceMax: num(sp.get("pmax")),
    ratingMin: num(sp.get("rmin")),
  };
}

export function Storefront({ personas }: { personas: PersonaSummary[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const key = sp.toString();

  const q = sp.get("q") ?? "";
  const personaId = sp.get("persona") ?? personas[0].id;
  const filters = readFilters(sp);
  const filterKey = [
    filters.department,
    filters.category,
    filters.brand,
    filters.priceMin,
    filters.priceMax,
    filters.ratingMin,
  ].join("|");

  const [points, setPoints] = useState<ShelfPoint[]>([]);
  const [serverTimeMs, setServerTimeMs] = useState<number | null>(null);
  const [nowIso, setNowIso] = useState<string>("");
  const [facets, setFacets] = useState<FacetsResponse | null>(null);
  const [text, setText] = useState(q);
  // The param key whose response is currently on screen. A shelf is loading
  // while this trails the live key, which drives the chip's opacity pulse
  // without a setState at the top of the fetch effect.
  const [appliedKey, setAppliedKey] = useState<string | null>(null);
  const loading = appliedKey !== key;

  const shelfAbort = useRef<AbortController | null>(null);
  const facetAbort = useRef<AbortController | null>(null);

  // Write a set of param updates to the URL; null clears a param.
  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [router, pathname, sp],
  );

  const setFilter = useCallback(
    (patch: Partial<Record<keyof Filters, string | null>>) => {
      const named: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(patch)) {
        named[PARAM[k as keyof Filters]] = v;
      }
      updateParams(named);
    },
    [updateParams],
  );

  // Debounce the search text into the URL (250 ms). The shelf fetch reacts to
  // the URL, so this drives search-as-you-type without an extra fetch path.
  useEffect(() => {
    if (text === q) return;
    const t = setTimeout(() => updateParams({ q: text || null }), 250);
    return () => clearTimeout(t);
  }, [text, q, updateParams]);

  // Shelf fetch: reacts to any param change. AbortController drops stale
  // responses; the previous grid stays on screen while the next one loads.
  useEffect(() => {
    shelfAbort.current?.abort();
    const ac = new AbortController();
    shelfAbort.current = ac;
    fetch("/api/shelf", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ q, personaId, filters, weights: DEFAULT_WEIGHTS }),
      signal: ac.signal,
    })
      .then((r) => r.json())
      .then((data: { points: ShelfPoint[]; serverTimeMs: number; nowIso: string }) => {
        if (ac.signal.aborted) return;
        const apply = () => {
          setPoints(data.points ?? []);
          setServerTimeMs(data.serverTimeMs ?? null);
          setNowIso(data.nowIso ?? "");
          setAppliedKey(key);
        };
        // FLIP reorder via the native View Transitions API when supported.
        if (typeof document !== "undefined" && document.startViewTransition) {
          document.startViewTransition(() => flushSync(apply));
        } else {
          apply();
        }
      })
      .catch((e) => {
        if (e.name !== "AbortError") setAppliedKey(key);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Facet counts: react to filter changes only, not to every keystroke.
  useEffect(() => {
    facetAbort.current?.abort();
    const ac = new AbortController();
    facetAbort.current = ac;
    fetch("/api/facets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ filters }),
      signal: ac.signal,
    })
      .then((r) => r.json())
      .then((data: FacetsResponse) => {
        if (!ac.signal.aborted) setFacets(data);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  return (
    <div className="mx-auto max-w-[1400px] px-6">
      <header className="flex items-center justify-between border-b border-neutral-200 py-5">
        <span className="text-2xl font-semibold tracking-[0.2em]">{STORE_NAME}</span>
        <div className="flex items-center gap-3">
          <select
            aria-label="Shopper persona"
            value={personaId}
            onChange={(e) => updateParams({ persona: e.target.value })}
            className="rounded-sm border border-neutral-300 bg-white px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
          >
            {personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.blurb}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className="py-6">
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search 2 million products"
          className="w-full border-b border-neutral-300 pb-3 text-xl placeholder:text-neutral-400 focus:border-accent focus:outline-none"
        />
      </div>

      <div className="grid grid-cols-[220px_1fr] gap-10 pb-16">
        <FacetRail facets={facets} filters={filters} setFilter={setFilter} />

        <section>
          <div className="mb-4 flex items-baseline gap-3 text-[13px]">
            <span
              className={`font-mono text-accent transition-opacity ${loading ? "opacity-40" : "opacity-100"}`}
            >
              {serverTimeMs !== null ? `${serverTimeMs} ms · 1 Qdrant request` : "…"}
            </span>
            {facets && (
              <span className="font-mono text-neutral-400">
                + {facets.requestCount} facet requests · {facets.serverTimeMs} ms
              </span>
            )}
          </div>

          {points.length === 0 && !loading ? (
            <p className="py-24 text-center text-neutral-500">No results</p>
          ) : (
            <div className="grid grid-cols-2 gap-x-5 gap-y-8 md:grid-cols-3 lg:grid-cols-4">
              {points.map((p) => (
                <ProductCard key={p.payload.asin} point={p} nowIso={nowIso} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

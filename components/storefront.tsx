"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { STORE_NAME } from "@/lib/config";
import { resolveWeights, type Weights } from "@/lib/formula";
import type { Filters, ShelfPoint, FacetsResponse, Preset } from "@/lib/types";
import type { PersonaSummary } from "@/lib/personas";
import { FacetRail } from "@/components/facet-rail";
import { ProductCard } from "@/components/product-card";
import { MerchandiserDesk } from "@/components/merchandiser-desk";
import presetsJson from "@/fixtures/presets.json";

const PRESETS = presetsJson as Preset[];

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

export function Storefront({
  personas,
  catalogCount,
}: {
  personas: PersonaSummary[];
  catalogCount: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const key = sp.toString();

  const q = sp.get("q") ?? "";
  const personaId = sp.get("persona") ?? personas[0].id;
  const autoplay = sp.get("autoplay") === "1";
  // desk=1 opens the merchandiser desk. Deriving it from the URL keeps manual
  // open/close working, makes a desk-open view shareable, and lets auto-play
  // open the desk with a plain param.
  const deskOpen = sp.get("desk") === "1";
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

  // Merchandiser desk state: weights and the active preset live here and flow
  // into the shelf fetch. The active preset id round-trips through the URL;
  // slider-customized weights beyond a preset are not URL-persisted (a reload
  // restores the preset, not the tweaks).
  const initialPreset = PRESETS.find((p) => p.id === (sp.get("preset") ?? "standard")) ?? PRESETS[0];
  const [weights, setWeights] = useState<Weights>(() => resolveWeights(initialPreset.weights));
  const [activePreset, setActivePreset] = useState<string | null>(initialPreset.id);
  // Debounce weight changes into the shelf fetch (~150ms) so slider drags don't
  // fire a request per tick.
  const [debouncedWeights, setDebouncedWeights] = useState(weights);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedWeights(weights), 150);
    return () => clearTimeout(t);
  }, [weights]);
  const weightsKey = JSON.stringify(debouncedWeights);
  // The query object from the last shelf response, shown as live code in the desk.
  const [formulaQuery, setFormulaQuery] = useState<unknown>(null);

  // The param key whose response is currently on screen, including the sent
  // weights. A shelf is loading while this trails the live key, which drives
  // the chip's opacity pulse without a setState at the top of the fetch effect.
  const fetchKey = `${key}::${weightsKey}`;
  const [appliedKey, setAppliedKey] = useState<string | null>(null);
  const loading = appliedKey !== fetchKey;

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

  // Apply a preset's weights wholesale and persist the preset id in the URL.
  const selectPreset = useCallback(
    (id: string) => {
      const preset = PRESETS.find((p) => p.id === id);
      if (!preset) return;
      setWeights(resolveWeights(preset.weights));
      setActivePreset(id);
      updateParams({ preset: id });
    },
    [updateParams],
  );

  // A manual weight edit deselects the preset (shows "Custom").
  const changeWeight = useCallback((key: keyof Weights, value: number) => {
    setWeights((w) => resolveWeights({ ...w, [key]: value }));
    setActivePreset(null);
  }, []);

  // Apply the preset when the `preset` param changes from outside selectPreset
  // (auto-play, a shared link, or Back/Forward). A ref tracks the last applied
  // value so a manual slider tweak, which leaves the param untouched, is not
  // clobbered back to the preset's weights.
  const lastPresetParam = useRef(initialPreset.id);
  useEffect(() => {
    const id = sp.get("preset") ?? "standard";
    if (id === lastPresetParam.current) return;
    lastPresetParam.current = id;
    const preset = PRESETS.find((p) => p.id === id);
    if (preset) {
      // Syncing React state from the URL (an external source) on param change.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWeights(resolveWeights(preset.weights));
      setActivePreset(preset.id);
    }
  }, [sp]);

  // Debounce the search text into the URL (250 ms). The shelf fetch reacts to
  // the URL, so this drives search-as-you-type without an extra fetch path.
  // During auto-play the engine owns q (the input mirrors it, see `value`
  // below), so this stays out of the way.
  useEffect(() => {
    if (autoplay) {
      // The engine owns q; keep local text mirrored so exiting auto-play
      // doesn't debounce a stale value back into the URL.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (text !== q) setText(q);
      return;
    }
    if (text === q) return;
    const t = setTimeout(() => updateParams({ q: text || null }), 250);
    return () => clearTimeout(t);
  }, [text, q, autoplay, updateParams]);

  // Shelf fetch: reacts to any param change. AbortController drops stale
  // responses; the previous grid stays on screen while the next one loads.
  useEffect(() => {
    shelfAbort.current?.abort();
    const ac = new AbortController();
    shelfAbort.current = ac;
    fetch("/api/shelf", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ q, personaId, filters, weights: debouncedWeights }),
      signal: ac.signal,
    })
      .then((r) => r.json())
      .then((data: { points: ShelfPoint[]; serverTimeMs: number; nowIso: string; requestJson?: { query: unknown } }) => {
        if (ac.signal.aborted) return;
        setFormulaQuery(data.requestJson?.query ?? null);
        const apply = () => {
          setPoints(data.points ?? []);
          setServerTimeMs(data.serverTimeMs ?? null);
          setNowIso(data.nowIso ?? "");
          setAppliedKey(fetchKey);
        };
        // FLIP reorder via the native View Transitions API when supported.
        if (typeof document !== "undefined" && document.startViewTransition) {
          document.startViewTransition(() => flushSync(apply));
        } else {
          apply();
        }
      })
      .catch((e) => {
        if (e.name !== "AbortError") setAppliedKey(fetchKey);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey]);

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
          <button
            onClick={() => updateParams({ desk: "1" })}
            className="rounded-sm border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:border-neutral-400"
          >
            Merchandiser
          </button>
          <button
            onClick={() => updateParams({ autoplay: autoplay ? null : "1" })}
            aria-pressed={autoplay}
            className={`rounded-sm border px-3 py-1.5 text-sm ${
              autoplay
                ? "border-accent bg-accent text-white"
                : "border-neutral-300 text-neutral-700 hover:border-neutral-400"
            }`}
          >
            Auto-Play
          </button>
        </div>
      </header>

      <MerchandiserDesk
        open={deskOpen}
        onClose={() => updateParams({ desk: null })}
        presets={PRESETS}
        weights={weights}
        activePreset={activePreset}
        onSelectPreset={selectPreset}
        onWeightChange={changeWeight}
        formulaQuery={formulaQuery}
      />

      <div className="py-6">
        <input
          type="search"
          // During auto-play the engine types into q; mirror it so the typing
          // is visible. Otherwise the box is the source of truth.
          value={autoplay ? q : text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            catalogCount > 0
              ? `Search ${catalogCount.toLocaleString("en-US")} products`
              : "Search products"
          }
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
                <ProductCard
                  key={p.payload.asin}
                  point={p}
                  // Carry persona + q so the product page personalizes its
                  // shelves and a Back link can restore the search.
                  href={`/product/${p.payload.asin}?${new URLSearchParams({ persona: personaId, ...(q ? { q } : {}) })}`}
                  nowIso={nowIso}
                  weights={debouncedWeights}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

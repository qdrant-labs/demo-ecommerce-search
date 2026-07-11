"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { resolveWeights, type Weights } from "@/lib/formula";
import { thumbUrl } from "@/lib/image";
import { productCache } from "@/lib/product-cache";
import type { Filters, ShelfPoint, FacetsResponse, HomeResponse, Preset, ShelfImpact } from "@/lib/types";
import type { PersonaSummary } from "@/lib/personas";
import { FacetRail, PriceFilter } from "@/components/facet-rail";
import { Carousel, CarouselSkeleton } from "@/components/carousel";
import { ProductCard } from "@/components/product-card";
import { MerchandiserDesk } from "@/components/merchandiser-desk";
import { PersonaPanel } from "@/components/persona-panel";
import { EntryOverlay } from "@/components/entry-overlay";
import presetsJson from "@/fixtures/presets.json";

const PRESETS = presetsJson as Preset[];

// Map Filters keys to their short URL param names. group backs category_group;
// inStock rides on stock=1.
const PARAM = {
  department: "dept",
  group: "group",
  category: "cat",
  brand: "brand",
  priceMin: "pmin",
  priceMax: "pmax",
  ratingMin: "rmin",
  inStock: "stock",
} as const;

function readFilters(sp: URLSearchParams): Filters {
  const num = (v: string | null) => (v === null || v === "" ? undefined : Number(v));
  return {
    department: sp.get("dept") ?? undefined,
    group: sp.get("group") ?? undefined,
    category: sp.get("cat") ?? undefined,
    brand: sp.get("brand") ?? undefined,
    priceMin: num(sp.get("pmin")),
    priceMax: num(sp.get("pmax")),
    ratingMin: num(sp.get("rmin")),
    inStock: sp.get("stock") === "1" ? true : undefined,
  };
}

// Days between a listed_at ISO string and now, for the Ranking Impact readout.
function daysListed(listedAt: string | undefined, nowIso: string): number {
  if (!listedAt) return 0;
  return (Date.parse(nowIso) - Date.parse(listedAt)) / 86_400_000;
}

// Compare the shelf before and after a scoring change: how many cards moved,
// and how the average margin and freshness shifted. margin/days are dropped
// when their delta is too small to be worth showing.
function computeImpact(prev: ShelfPoint[], next: ShelfPoint[], nowIso: string): ShelfImpact {
  const prevIndex = new Map(prev.map((p, i) => [p.payload.asin, i]));
  let moved = 0;
  next.forEach((p, i) => {
    if (prevIndex.get(p.payload.asin) !== i) moved++;
  });
  const avg = (arr: ShelfPoint[], f: (p: ShelfPoint) => number) =>
    arr.length ? arr.reduce((s, p) => s + f(p), 0) / arr.length : 0;
  const marginFrom = avg(prev, (p) => p.payload.margin_norm ?? 0);
  const marginTo = avg(next, (p) => p.payload.margin_norm ?? 0);
  const daysFrom = avg(prev, (p) => daysListed(p.payload.listed_at, nowIso));
  const daysTo = avg(next, (p) => daysListed(p.payload.listed_at, nowIso));
  const impact: ShelfImpact = { moved, total: next.length };
  if (Math.abs(marginTo - marginFrom) >= 0.02) impact.margin = { from: marginFrom, to: marginTo };
  if (Math.abs(daysTo - daysFrom) >= 10) impact.days = { from: daysFrom, to: daysTo };
  return impact;
}

// One row in the search autocomplete. Products navigate to a product page;
// categories/groups apply a filter and clear the query; brands apply a filter
// and keep it.
type SuggestItem =
  | { kind: "product"; point: ShelfPoint }
  | { kind: "category"; value: string; param: "group" | "category" }
  | { kind: "brand"; value: string };

const SUGGEST_SECTION: Record<SuggestItem["kind"], string> = {
  product: "Products",
  category: "Categories",
  brand: "Brands",
};

// A shelf response ready to show: the points plus the query that produced them
// (grid card hrefs carry it), the weights key that scored them (for the impact
// diff), and the server clock (for the freshness readouts).
type ShelfData = { points: ShelfPoint[]; q: string; nowIso: string; weightsKey: string };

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

  const q = sp.get("q") ?? "";
  const personaId = sp.get("persona") ?? personas[0].id;
  const activePersona = personas.find((p) => p.id === personaId) ?? personas[0];
  const autoplay = sp.get("autoplay") === "1";
  // Persona-first entry screen: no persona in the URL and no auto-play means the
  // visitor hasn't picked a shopper yet, so show the entry overlay instead of
  // the store. Any ?persona= link (shared, auto-play, product page) skips it.
  const showEntry = !sp.get("persona") && !autoplay;
  // desk=1 opens the merchandiser desk. Deriving it from the URL keeps manual
  // open/close working, makes a desk-open view shareable, and lets auto-play
  // open the desk with a plain param.
  const deskOpen = sp.get("desk") === "1";
  // Auto-play spotlight target. Only the auto-play engine writes this param;
  // manual browsing never sets it, so no ring shows outside the demo.
  const spot = sp.get("spot");
  const filters = readFilters(sp);
  const filterKey = [
    filters.department,
    filters.group,
    filters.category,
    filters.brand,
    filters.priceMin,
    filters.priceMax,
    filters.ratingMin,
    filters.inStock,
  ].join("|");

  const [points, setPoints] = useState<ShelfPoint[]>([]);
  const [serverTimeMs, setServerTimeMs] = useState<number | null>(null);
  const [nowIso, setNowIso] = useState<string>("");
  // The query that produced the points on screen. Grid card hrefs carry it (so
  // a product page's Back link restores that search); using the applied value,
  // not the live q, keeps the frozen grid byte-identical while the dropdown is
  // open and a newer q has already committed.
  const [shownQ, setShownQ] = useState("");
  const [facets, setFacets] = useState<FacetsResponse | null>(null);
  const [text, setText] = useState(q);
  const [personaOpen, setPersonaOpen] = useState(false);
  // Search autocomplete: shows while the input is focused with >= 2 typed
  // characters, built only from data already on the client (current shelf +
  // loaded facets). highlight indexes the flat suggestion list for keyboard nav.
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  // Latest shelf response NOT yet applied to the grid: while the dropdown is
  // open the grid is frozen, so responses land here. State, not a ref, because
  // the dropdown's Products section renders fresh results from it; the grid
  // ignores it. Applied with one View Transition when the dropdown closes.
  const [held, setHeld] = useState<ShelfData | null>(null);
  // Home mode: no query, no filters, a persona picked. The grid gives way to
  // the four personalized carousels; any typed query or filter click leaves it.
  const filtersActive = Object.values(filters).some((v) => v !== undefined);
  const [home, setHome] = useState<HomeResponse | null>(null);
  // Shelf Impact readout, recomputed only when a weights/preset change reorders
  // the wall; it persists across query/filter/persona changes until the next
  // scoring change.
  const [impact, setImpact] = useState<ShelfImpact | null>(null);
  // The points currently on screen and the weights that scored them, read in
  // the fetch closure to detect a scoring change and diff against.
  const displayedPoints = useRef<ShelfPoint[]>([]);
  const appliedWeightsKey = useRef<string | null>(null);

  // Merchandiser desk state: weights and the active preset live here and flow
  // into the shelf fetch. The active preset id round-trips through the URL;
  // slider-customized weights beyond a preset are not URL-persisted (a reload
  // restores the preset, not the tweaks).
  const initialPreset = PRESETS.find((p) => p.id === (sp.get("preset") ?? "standard")) ?? PRESETS[0];
  const [weights, setWeights] = useState<Weights>(() => resolveWeights(initialPreset.weights));
  const [activePreset, setActivePreset] = useState<string | null>(initialPreset.id);
  // A non-standard campaign shows the browse wall so its re-rank is visible, even with no query or filter; home's fixed-weight rows can't show the reorder.
  const homeMode = !q && !filtersActive && activePreset === "standard";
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

  // The key whose response is currently on screen. Built from only the params
  // the shelf query depends on (text, persona, filters, weights), so opening
  // the desk, spotlighting a zone, or toggling auto-play never refetches or
  // re-applies the grid. A shelf is loading while this trails the live key,
  // which drives the chip's opacity pulse without a setState at the top of the
  // fetch effect.
  const fetchKey = `${q}::${personaId}::${filterKey}::${weightsKey}`;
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
      // Only a category-group change is navigation that resets the search;
      // department scopes the current query (searching "boots" then clicking
      // Women means women's boots), and sub-category, brand, price, rating,
      // and stock refine it. setText mirrors q the same way the auto-play
      // branch does, so the debounce effect sees text === q ("") and doesn't
      // rewrite a stale value back.
      if ("group" in patch && patch.group !== null) {
        named.q = null;
        setText("");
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

  // Put a shelf response on the grid: impact diff on a scoring change, then
  // the points themselves. Shared by the fetch path and the held-apply path.
  const applyShelf = useCallback((data: ShelfData) => {
    const prev = displayedPoints.current;
    // A scoring change is a weights/preset flip: the weights key moved.
    // Query/filter/persona changes leave it untouched, so they don't
    // trigger the impact diff.
    const scoringChanged =
      appliedWeightsKey.current !== null && appliedWeightsKey.current !== data.weightsKey;
    if (scoringChanged && prev.length && data.points.length) {
      setImpact(computeImpact(prev, data.points, data.nowIso));
    }
    appliedWeightsKey.current = data.weightsKey;
    displayedPoints.current = data.points;
    setPoints(data.points);
    setShownQ(data.q);
    setNowIso(data.nowIso);
  }, []);

  // FLIP reorder via the native View Transitions API when supported. Skipped in
  // home mode: the same product can sit in two carousels, and duplicate
  // view-transition-names abort the transition with a console error.
  const dropdownOpenRef = useRef(false);
  const homeModeRef = useRef(homeMode);
  const withViewTransition = useCallback((fn: () => void) => {
    if (!homeModeRef.current && typeof document !== "undefined" && document.startViewTransition) {
      document.startViewTransition(() => flushSync(fn));
    } else {
      fn();
    }
  }, []);

  // Shelf fetch: reacts to any param change. AbortController drops stale
  // responses; the previous grid stays on screen while the next one loads.
  useEffect(() => {
    if (showEntry) return; // no shopper picked yet; the overlay covers the store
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
        // The chip updates numbers even while the grid is frozen, and a held
        // response still marks the key applied so "loading" never sticks.
        setServerTimeMs(data.serverTimeMs ?? null);
        setAppliedKey(fetchKey);
        const shelf: ShelfData = { points: data.points ?? [], q, nowIso: data.nowIso ?? "", weightsKey };
        if (dropdownOpenRef.current) {
          // Dropdown open: hold instead of applying, so the grid neither swaps
          // nor FLIPs under it. Newest response wins.
          setHeld(shelf);
          return;
        }
        setHeld(null);
        withViewTransition(() => applyShelf(shelf));
      })
      .catch((e) => {
        if (e.name !== "AbortError") setAppliedKey(fetchKey);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey]);

  // Facet counts: react to filter changes only, not to every keystroke.
  useEffect(() => {
    if (showEntry) return;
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
    // showEntry gates the fetch; include it so dismissing the entry overlay
    // (which leaves filterKey unchanged) re-fires the skipped facet fetch.
    // showEntry gates the fetch; include it so dismissing the entry overlay
    // (which leaves filterKey unchanged) re-fires the skipped facet fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, showEntry]);

  // Home sections: one /api/home call per persona while in home mode.
  const homeKey = !showEntry && homeMode ? personaId : null;
  useEffect(() => {
    if (!homeKey) return;
    const ac = new AbortController();
    // Clear stale sections when the persona changes, so skeletons show instead.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHome(null);
    fetch(`/api/home?persona=${encodeURIComponent(homeKey)}`, { signal: ac.signal })
      .then((r) => r.json())
      .then((data: HomeResponse & { error?: string }) => {
        if (!ac.signal.aborted && !data.error) setHome(data);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [homeKey]);

  // Autocomplete suggestions, rebuilt from the freshest shelf + loaded facets
  // as the user types. No new request: the shelf fetch already runs per
  // keystroke; while the dropdown holds the grid frozen, `held` carries the
  // fresh points the Products section needs.
  const query = text.trim().toLowerCase();
  const dropdownOpen = !autoplay && searchFocused && query.length >= 2;
  useEffect(() => {
    dropdownOpenRef.current = dropdownOpen;
    homeModeRef.current = homeMode;
  });
  // Dropdown closed (blur, Escape, selection, Enter-commit): apply the newest
  // held response with a single View Transition.
  useEffect(() => {
    if (dropdownOpen || !held) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHeld(null);
    withViewTransition(() => applyShelf(held));
  }, [dropdownOpen, held, withViewTransition, applyShelf]);
  const suggestPoints = held?.points ?? points;
  const suggestions = useMemo<SuggestItem[]>(() => {
    if (!dropdownOpen) return [];
    const products: SuggestItem[] = suggestPoints
      .slice(0, 5)
      .map((point) => ({ kind: "product", point }));
    const catSource = [
      ...(facets?.category_group ?? []).map((h) => ({ value: h.value, param: "group" as const })),
      ...(facets?.category ?? []).map((h) => ({ value: h.value, param: "category" as const })),
    ];
    const seenCat = new Set<string>();
    const categories: SuggestItem[] = [];
    for (const h of catSource) {
      const key = h.value.toLowerCase();
      if (seenCat.has(key) || !key.includes(query)) continue;
      seenCat.add(key);
      categories.push({ kind: "category", value: h.value, param: h.param });
      if (categories.length >= 4) break;
    }
    const brands: SuggestItem[] = (facets?.brand ?? [])
      .filter((h) => h.value.toLowerCase().includes(query))
      .slice(0, 4)
      .map((h) => ({ kind: "brand", value: h.value }));
    return [...products, ...categories, ...brands];
  }, [dropdownOpen, suggestPoints, facets, query]);

  // Persona-first entry: cover the store until a shopper is picked. Selecting a
  // card writes ?persona= (via router.replace) and this unmounts.
  if (showEntry) {
    return <EntryOverlay personas={personas} onSelect={(id) => updateParams({ persona: id })} />;
  }

  // Active pre-filter chips: one removable chip per applied filter, so the
  // current filter state is always visible above the wall.
  const chips: { label: string; onRemove: () => void }[] = [];
  if (filters.department) chips.push({ label: filters.department, onRemove: () => setFilter({ department: null }) });
  if (filters.group) chips.push({ label: filters.group, onRemove: () => setFilter({ group: null, category: null }) });
  if (filters.category) chips.push({ label: filters.category, onRemove: () => setFilter({ category: null }) });
  if (filters.brand) chips.push({ label: filters.brand, onRemove: () => setFilter({ brand: null }) });
  if (filters.priceMin !== undefined || filters.priceMax !== undefined) {
    chips.push({
      label: `$${filters.priceMin ?? 0}–${filters.priceMax ?? "∞"}`,
      onRemove: () => setFilter({ priceMin: null, priceMax: null }),
    });
  }
  if (filters.ratingMin !== undefined) {
    chips.push({ label: `${filters.ratingMin}+ Rating`, onRemove: () => setFilter({ ratingMin: null }) });
  }
  if (filters.inStock) chips.push({ label: "In Stock", onRemove: () => setFilter({ inStock: null }) });
  // Clear All resets every filter but keeps the query: it is a filter reset, not
  // top-level navigation, so it goes straight to the params and skips setFilter's
  // department/group query-clear.
  const clearAll = () =>
    updateParams(Object.fromEntries(Object.values(PARAM).map((p) => [p, null])));

  const selectSuggestion = (item: SuggestItem) => {
    setSearchFocused(false);
    setHighlight(-1);
    if (item.kind === "product") {
      // Same click-time cache write ProductCard does, so the product page paints
      // the hero without a retrieve.
      productCache.set(item.point.payload.asin, item.point.payload);
      const params = new URLSearchParams({ persona: personaId, ...(q ? { q } : {}) });
      router.push(`/product/${item.point.payload.asin}?${params}`);
    } else if (item.kind === "category") {
      // A category/group pick is navigation: apply the filter and clear q.
      setText("");
      updateParams({ [PARAM[item.param]]: item.value, q: null });
    } else {
      // A brand pick refines the current query, so q stays.
      setFilter({ brand: item.value });
    }
  };

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownOpen) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, suggestions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      if (highlight >= 0 && highlight < suggestions.length) {
        e.preventDefault();
        selectSuggestion(suggestions[highlight]);
      } else {
        // Enter with nothing highlighted commits the query: close the dropdown
        // so the frozen grid applies (the debounce writes q to the URL).
        setSearchFocused(false);
      }
    } else if (e.key === "Escape") {
      // Only act while the dropdown is open, and stop here so this never reaches
      // the auto-play ESC handler (which is scoped to autoplay=1 anyway).
      e.preventDefault();
      e.stopPropagation();
      setSearchFocused(false);
      setHighlight(-1);
    }
  };

  return (
    <div className="mx-auto max-w-[1400px] px-6">
      <header className="flex items-center justify-between border-b border-neutral-200 py-5">
        {/* Local static SVG lockup; next/image adds no value over a plain img. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/qdrant-shopping-lockup.svg" alt="Qdrant Shopping" className="h-10 w-auto" />
        <div className="flex items-center gap-3">
          <button
            onClick={() => updateParams({ desk: "1" })}
            className={`flex items-center gap-2 rounded-sm bg-neutral-950 px-3 py-1.5 text-sm text-white transition-colors hover:bg-neutral-800 ${
              spot === "desk-button" ? "spotlight" : ""
            }`}
          >
            {/* Local static white brand mark; plain img is enough. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/qdrant-shopping-mark-white.svg" alt="" className="h-4 w-auto" />
            Merchandiser Desk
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
        impact={impact}
        spotlightCampaigns={spot === "desk-campaigns"}
      />

      <PersonaPanel
        open={personaOpen}
        onClose={() => setPersonaOpen(false)}
        activeId={personaId}
        personas={personas}
        onSelect={(id) => {
          updateParams({ persona: id });
          setPersonaOpen(false);
        }}
      />

      <div
        className="relative py-6"
        // Close the dropdown when focus leaves the input + dropdown together
        // (click-outside / tab-away). relatedTarget stays inside when a
        // suggestion button is focused, so selecting one doesn't close early.
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setSearchFocused(false);
            setHighlight(-1);
          }
        }}
      >
        <input
          type="search"
          // During auto-play the engine types into q; mirror it so the typing
          // is visible. Otherwise the box is the source of truth.
          value={autoplay ? q : text}
          onChange={(e) => {
            setText(e.target.value);
            setHighlight(-1);
          }}
          onFocus={() => setSearchFocused(true)}
          onKeyDown={onSearchKeyDown}
          role="combobox"
          aria-expanded={dropdownOpen}
          aria-controls="search-suggest"
          placeholder={
            catalogCount > 0
              ? `Search ${catalogCount.toLocaleString("en-US")} products`
              : "Search products"
          }
          className={`w-full border-b border-neutral-300 pb-3 text-xl placeholder:text-neutral-400 focus:border-accent focus:outline-none ${
            spot === "search" ? "spotlight" : ""
          }`}
        />
        {dropdownOpen && suggestions.length > 0 && (
          <ul
            id="search-suggest"
            role="listbox"
            className="absolute left-0 right-0 top-full z-40 mt-1 max-h-[70vh] overflow-y-auto border border-neutral-200 bg-white py-1 shadow-lg"
          >
            {suggestions.map((item, i) => {
              const label =
                item.kind === "product"
                  ? item.point.payload.title
                  : item.value;
              const highlighted = i === highlight;
              const first = i === 0 || suggestions[i - 1].kind !== item.kind;
              return (
                <Fragment key={item.kind === "product" ? item.point.payload.asin : `${item.kind}-${item.value}`}>
                  {first && (
                    <li className="px-3 pb-1 pt-2 text-[11px] uppercase tracking-wider text-neutral-500">
                      {SUGGEST_SECTION[item.kind]}
                    </li>
                  )}
                  <li role="option" aria-selected={highlighted}>
                    <button
                      type="button"
                      // Keep the input focused through the click so onBlur
                      // doesn't fire before the selection is handled.
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setHighlight(i)}
                      onClick={() => selectSuggestion(item)}
                      className={`flex w-full items-center gap-3 px-3 py-1.5 text-left transition-colors ${
                        highlighted ? "bg-neutral-100" : "hover:bg-neutral-50"
                      }`}
                    >
                      {item.kind === "product" ? (
                        <>
                          {item.point.payload.image_url && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={thumbUrl(item.point.payload.image_url)}
                              alt=""
                              loading="lazy"
                              className="h-9 w-9 shrink-0 bg-white object-contain"
                            />
                          )}
                          <span className="min-w-0 flex-1 truncate text-sm text-neutral-800">{label}</span>
                          {item.point.payload.price !== undefined && (
                            <span className="shrink-0 text-sm tabular-nums text-neutral-500">
                              {item.point.payload.price_estimated ? "~" : ""}${item.point.payload.price.toFixed(2)}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="min-w-0 flex-1 truncate text-sm text-neutral-800">{label}</span>
                      )}
                    </button>
                  </li>
                </Fragment>
              );
            })}
          </ul>
        )}
      </div>

      {/* Control strip: profile and campaign, the two knobs that reorder the
          whole wall, in one slim row. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md border border-neutral-200 bg-white px-4 py-2 shadow-sm">
        <button
          onClick={() => setPersonaOpen(true)}
          className={`group/persona flex items-center gap-2 rounded-sm px-1 py-0.5 text-sm text-neutral-900 ${
            spot === "profile" ? "spotlight" : ""
          }`}
        >
          {/* Local static CC0 avatar; plain img is enough. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/avatars/${activePersona.id}.svg`}
            alt=""
            className="h-7 w-7 rounded-full bg-neutral-100"
          />
          <span className="font-medium">Shopping as {activePersona.name}</span>
          <span className="text-[12px] text-neutral-500 underline underline-offset-2 transition-colors group-hover/persona:text-accent">
            Change
          </span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] uppercase tracking-wider text-neutral-500">Campaign</span>
          {PRESETS.map((preset) => {
            const active = preset.id === activePreset;
            return (
              <button
                key={preset.id}
                onClick={() => selectPreset(preset.id)}
                className={`rounded-full px-3 py-1 text-[12px] transition-colors ${
                  active
                    ? "bg-accent text-white"
                    : "border border-neutral-300 bg-white text-neutral-700 hover:border-neutral-400"
                } ${spot === "campaign" && active ? "spotlight" : ""}`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-[220px_1fr] gap-10 pb-16">
        <FacetRail facets={facets} filters={filters} setFilter={setFilter} spotlightDept={spot === "dept"} />

        {/* min-w-0: without it the 1fr column stretches to fit a carousel's
            full content width instead of letting it scroll. */}
        <section className="min-w-0">
          {/* Toolbar: latency chip on the left, the price / rating / stock
              filters on the right, one row above the grid. */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[13px]">
            <div className="flex items-baseline gap-3">
              {homeMode ? (
                <span className="font-mono text-accent">
                  {home ? `${home.serverTimeMs} ms · ${home.requestCount} Qdrant requests` : "…"}
                </span>
              ) : (
                <span
                  className={`font-mono text-accent transition-opacity ${loading ? "opacity-40" : "opacity-100"}`}
                >
                  {serverTimeMs !== null ? `${serverTimeMs} ms · 1 Qdrant request` : "…"}
                </span>
              )}
              {facets && (
                <span
                  className="font-mono text-neutral-400"
                  title="Sidebar counts: one facet call each for department, category group, category, and brand"
                >
                  + {facets.requestCount} facet requests · {facets.serverTimeMs} ms
                </span>
              )}
            </div>

            <div
              className={`flex flex-wrap items-center gap-4 rounded-md px-2 py-1 ${
                spot === "filters" ? "spotlight" : ""
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="text-neutral-500">Price</span>
                <PriceFilter
                  key={`${filters.priceMin ?? ""}-${filters.priceMax ?? ""}`}
                  min={filters.priceMin}
                  max={filters.priceMax}
                  onCommit={(min, max) => setFilter({ priceMin: min || null, priceMax: max || null })}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-neutral-500">Rating</span>
                {["4", "3"].map((r) => {
                  const selected = filters.ratingMin?.toString() === r;
                  return (
                    <button
                      key={r}
                      onClick={() => setFilter({ ratingMin: selected ? null : r })}
                      className={`rounded-sm border px-2 py-1 transition-colors ${
                        selected
                          ? "border-accent bg-accent/[0.06] text-accent"
                          : "border-neutral-300 text-neutral-700 hover:border-neutral-400"
                      }`}
                    >
                      {r}+
                    </button>
                  );
                })}
              </div>

              <label className="flex cursor-pointer items-center gap-1.5 text-neutral-700">
                <input
                  type="checkbox"
                  checked={!!filters.inStock}
                  onChange={(e) => setFilter({ inStock: e.target.checked ? "1" : null })}
                  className="accent-accent"
                />
                In Stock
              </label>
            </div>
          </div>

          {chips.length > 0 && (
            <div className="mb-5 flex flex-wrap items-center gap-2">
              {chips.map((chip) => (
                <button
                  key={chip.label}
                  onClick={chip.onRemove}
                  className="inline-flex items-center gap-1.5 rounded-full border border-neutral-300 bg-neutral-50 py-1 pl-3 pr-2 text-[12px] text-neutral-700 transition-colors hover:border-neutral-400"
                >
                  {chip.label}
                  <span aria-hidden className="text-neutral-400">
                    ×
                  </span>
                  <span className="sr-only">Remove filter</span>
                </button>
              ))}
              <button
                onClick={clearAll}
                className="text-[12px] text-neutral-500 underline-offset-2 transition-colors hover:text-accent hover:underline"
              >
                Clear All
              </button>
            </div>
          )}

          {homeMode ? (
            // Personalized home: four carousels from one /api/home response.
            // Score breakdowns are omitted: each row is ranked by its own
            // weights, not the merchandiser's, so the grid breakdown wouldn't
            // match.
            home ? (
              home.sections.map(
                (s) =>
                  s.points.length > 0 && (
                    <section key={s.key} className="mb-10">
                      <h2 className="mb-4 text-lg font-medium">{s.title}</h2>
                      <Carousel>
                        {s.points.map((p) => (
                          <li key={p.payload.asin} className="w-[200px] shrink-0 snap-start">
                            <ProductCard
                              point={p}
                              href={`/product/${p.payload.asin}?${new URLSearchParams({ persona: personaId })}`}
                            />
                          </li>
                        ))}
                      </Carousel>
                    </section>
                  ),
              )
            ) : (
              <div className="space-y-10 pt-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <CarouselSkeleton key={i} />
                ))}
              </div>
            )
          ) : points.length === 0 && !loading ? (
            <p className="py-24 text-center text-neutral-500">No results</p>
          ) : (
            <div className="grid grid-cols-2 gap-x-5 gap-y-8 md:grid-cols-3 lg:grid-cols-4">
              {points.map((p) => (
                <ProductCard
                  key={p.payload.asin}
                  point={p}
                  // Carry persona + the applied query so the product page
                  // personalizes its shelves and a Back link can restore the
                  // search that produced this grid.
                  href={`/product/${p.payload.asin}?${new URLSearchParams({ persona: personaId, ...(shownQ ? { q: shownQ } : {}) })}`}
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

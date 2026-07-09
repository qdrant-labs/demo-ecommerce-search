"use client";

import { useState } from "react";
import type { Filters, FacetsResponse, FacetHit } from "@/lib/types";

type SetFilter = (patch: Partial<Record<keyof Filters, string | null>>) => void;

const LABEL = "text-[11px] uppercase tracking-wider text-neutral-500";

// Local price inputs, committed on blur so typing doesn't refetch per digit.
// Remounted via `key` in the parent when the committed price changes, so the
// initial values come from props without a syncing effect.
function PriceFilter({
  min,
  max,
  onCommit,
}: {
  min?: number;
  max?: number;
  onCommit: (min: string, max: string) => void;
}) {
  const [pmin, setPmin] = useState(min?.toString() ?? "");
  const [pmax, setPmax] = useState(max?.toString() ?? "");
  const commit = () => onCommit(pmin, pmax);
  const cls =
    "w-20 rounded-sm border border-neutral-300 px-2 py-1 focus:border-accent focus:outline-none";
  return (
    <div className="flex items-center gap-2 text-[13px]">
      <input
        type="number"
        inputMode="numeric"
        min={0}
        value={pmin}
        onChange={(e) => setPmin(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        placeholder="Min"
        className={cls}
      />
      <span className="text-neutral-400">–</span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        value={pmax}
        onChange={(e) => setPmax(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        placeholder="Max"
        className={cls}
      />
    </div>
  );
}

function FacetList({
  title,
  hits,
  active,
  onPick,
}: {
  title: string;
  hits: FacetHit[] | undefined;
  active?: string;
  onPick: (value: string | null) => void;
}) {
  if (!hits || hits.length === 0) return null;
  return (
    <div>
      <h3 className={`${LABEL} mb-2`}>{title}</h3>
      <ul className="space-y-1">
        {hits.map((h) => {
          const selected = active === h.value;
          return (
            <li key={h.value}>
              <button
                onClick={() => onPick(selected ? null : h.value)}
                className={`flex w-full items-baseline justify-between gap-2 text-left text-[13px] ${
                  selected ? "font-medium text-accent" : "text-neutral-700 hover:text-neutral-900"
                }`}
              >
                <span className="truncate">{h.value}</span>
                <span className="tabular-nums text-neutral-400">{h.count}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function FacetRail({
  facets,
  filters,
  setFilter,
}: {
  facets: FacetsResponse | null;
  filters: Filters;
  setFilter: SetFilter;
}) {
  return (
    <aside className="space-y-7">
      <FacetList
        title="Department"
        hits={facets?.department}
        active={filters.department}
        onPick={(v) => setFilter({ department: v })}
      />
      <FacetList
        title="Category"
        hits={facets?.category}
        active={filters.category}
        onPick={(v) => setFilter({ category: v })}
      />
      <FacetList
        title="Brand"
        hits={facets?.brand}
        active={filters.brand}
        onPick={(v) => setFilter({ brand: v })}
      />

      <div>
        <h3 className={`${LABEL} mb-2`}>Price</h3>
        <PriceFilter
          key={`${filters.priceMin ?? ""}-${filters.priceMax ?? ""}`}
          min={filters.priceMin}
          max={filters.priceMax}
          onCommit={(min, max) => setFilter({ priceMin: min || null, priceMax: max || null })}
        />
      </div>

      <div>
        <h3 className={`${LABEL} mb-2`}>Min Rating</h3>
        <div className="flex gap-2">
          {["4", "3"].map((r) => {
            const selected = filters.ratingMin?.toString() === r;
            return (
              <button
                key={r}
                onClick={() => setFilter({ ratingMin: selected ? null : r })}
                className={`rounded-sm border px-3 py-1 text-[13px] ${
                  selected
                    ? "border-accent text-accent"
                    : "border-neutral-300 text-neutral-700 hover:border-neutral-400"
                }`}
              >
                {r}+
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}

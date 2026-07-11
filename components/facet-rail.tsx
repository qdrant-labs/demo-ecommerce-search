"use client";

import { useState } from "react";
import type { Filters, FacetsResponse, FacetHit } from "@/lib/types";

type SetFilter = (patch: Partial<Record<keyof Filters, string | null>>) => void;

const LABEL = "text-[11px] uppercase tracking-wider text-neutral-500";

// A collapsible facet section. Native <details> handles open/close; the summary
// shows the section label plus the active selection inline when collapsed.
function Section({
  label,
  active,
  defaultOpen,
  children,
}: {
  label: string;
  active?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details open={defaultOpen} className="section border-t border-neutral-200 py-3">
      <summary className="flex cursor-pointer list-none items-center justify-between">
        <span className={LABEL}>{label}</span>
        {active ? (
          <span className="max-w-[110px] truncate text-[12px] font-medium text-accent">{active}</span>
        ) : (
          <span className="chevron text-neutral-400 transition-transform">+</span>
        )}
      </summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}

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
    "w-20 rounded-sm border border-neutral-300 px-2 py-1 transition-colors focus:border-accent focus:outline-none";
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

// A list of selectable facet values with live counts. Selected value gets the
// accent tint, an accent left bar, and a check.
function FacetList({
  hits,
  active,
  onPick,
}: {
  hits: FacetHit[] | undefined;
  active?: string;
  onPick: (value: string | null) => void;
}) {
  if (!hits || hits.length === 0) return null;
  return (
    <ul className="space-y-0.5">
      {hits.map((h) => {
        const selected = active === h.value;
        return (
          <li key={h.value}>
            <button
              onClick={() => onPick(selected ? null : h.value)}
              className={`flex w-full items-baseline justify-between gap-2 border-l-2 px-2 py-1 text-left text-[13px] transition-colors ${
                selected
                  ? "border-accent bg-accent/[0.06] font-medium text-accent"
                  : "border-transparent text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900"
              }`}
            >
              <span className="flex min-w-0 items-baseline gap-1.5">
                {selected && <span aria-hidden className="text-[11px]">✓</span>}
                <span className="truncate">{h.value}</span>
              </span>
              <span className="tabular-nums text-neutral-400">{h.count}</span>
            </button>
          </li>
        );
      })}
    </ul>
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
  const departments = facets?.department ?? [];
  const groups = facets?.category_group ?? [];

  return (
    <aside className="space-y-1">
      {/* Departments: a horizontal pill row at the top of the rail. */}
      {departments.length > 0 && (
        <div className="pb-3">
          <h3 className={`${LABEL} mb-2`}>Department</h3>
          <div className="flex flex-wrap gap-2">
            {departments.map((h) => {
              const selected = filters.department === h.value;
              return (
                <button
                  key={h.value}
                  onClick={() => setFilter({ department: selected ? null : h.value })}
                  className={`rounded-full border px-3 py-1 text-[13px] transition-colors ${
                    selected
                      ? "border-accent bg-accent/[0.06] font-medium text-accent"
                      : "border-neutral-300 text-neutral-700 hover:border-neutral-400"
                  }`}
                >
                  {h.value}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Category Group: hidden until the payload backfill populates it. */}
      {groups.length > 0 && (
        <Section label="Category Group" active={filters.group} defaultOpen>
          <FacetList hits={groups} active={filters.group} onPick={(v) => setFilter({ group: v })} />
        </Section>
      )}

      <Section label="Category" active={filters.category} defaultOpen>
        <FacetList
          hits={facets?.category}
          active={filters.category}
          onPick={(v) => setFilter({ category: v })}
        />
      </Section>

      <Section label="Brand" active={filters.brand} defaultOpen>
        <FacetList
          hits={facets?.brand}
          active={filters.brand}
          onPick={(v) => setFilter({ brand: v })}
        />
      </Section>

      <Section
        label="Price"
        active={
          filters.priceMin !== undefined || filters.priceMax !== undefined
            ? `${filters.priceMin ?? 0}–${filters.priceMax ?? "∞"}`
            : undefined
        }
        defaultOpen
      >
        <PriceFilter
          key={`${filters.priceMin ?? ""}-${filters.priceMax ?? ""}`}
          min={filters.priceMin}
          max={filters.priceMax}
          onCommit={(min, max) => setFilter({ priceMin: min || null, priceMax: max || null })}
        />
      </Section>

      <Section label="Rating" active={filters.ratingMin ? `${filters.ratingMin}+` : undefined}>
        <div className="flex gap-2">
          {["4", "3"].map((r) => {
            const selected = filters.ratingMin?.toString() === r;
            return (
              <button
                key={r}
                onClick={() => setFilter({ ratingMin: selected ? null : r })}
                className={`rounded-sm border px-3 py-1 text-[13px] transition-colors ${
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
      </Section>

      <Section label="Availability" active={filters.inStock ? "In Stock" : undefined}>
        <label className="flex cursor-pointer items-center gap-2 px-2 py-1 text-[13px] text-neutral-700">
          <input
            type="checkbox"
            checked={!!filters.inStock}
            onChange={(e) => setFilter({ inStock: e.target.checked ? "1" : null })}
            className="accent-accent"
          />
          In Stock Only
        </label>
      </Section>
    </aside>
  );
}

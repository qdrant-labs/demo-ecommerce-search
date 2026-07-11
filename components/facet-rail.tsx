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
// initial values come from props without a syncing effect. Exported for the
// storefront's above-grid filter toolbar.
export function PriceFilter({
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

// Navigation rail: Department pills, then Categories (the category_group list
// with a sub-category drill-down), then Brand. Price / rating / stock filters
// live in the above-grid toolbar, not here.
export function FacetRail({
  facets,
  filters,
  setFilter,
  spotlightDept,
}: {
  facets: FacetsResponse | null;
  filters: Filters;
  setFilter: SetFilter;
  spotlightDept?: boolean;
}) {
  const departments = facets?.department ?? [];
  const groups = facets?.category_group ?? [];
  const categories = facets?.category ?? [];

  return (
    <aside className="space-y-1">
      {/* Departments: a horizontal pill row at the top of the rail. */}
      {departments.length > 0 && (
        <div className="pb-3">
          <h3 className={`${LABEL} mb-2`}>Department</h3>
          <div className={`flex flex-wrap gap-2 rounded-md ${spotlightDept ? "spotlight" : ""}`}>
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

      {/* Categories: the category_group list. Selecting a group unfolds its
          sub-categories (the group-scoped `category` facet) indented beneath
          its row; selecting a group clears any stale sub-category. */}
      <div className="border-t border-neutral-200 py-3">
        <h3 className={`${LABEL} mb-2`}>Categories</h3>
        {groups.length > 0 ? (
          <ul className="space-y-0.5">
            {groups.map((g) => {
              const selected = filters.group === g.value;
              return (
                <li key={g.value}>
                  <button
                    onClick={() =>
                      setFilter({ group: selected ? null : g.value, category: null })
                    }
                    className={`flex w-full items-baseline justify-between gap-2 border-l-2 px-2 py-1 text-left text-[13px] transition-colors ${
                      selected
                        ? "border-accent bg-accent/[0.06] font-medium text-accent"
                        : "border-transparent text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900"
                    }`}
                  >
                    <span className="truncate">{g.value}</span>
                    <span className="tabular-nums text-neutral-400">{g.count}</span>
                  </button>
                  {selected && categories.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5 border-l border-neutral-200 pl-3">
                      {categories.map((c) => {
                        const subSelected = filters.category === c.value;
                        return (
                          <li key={c.value}>
                            <button
                              onClick={() =>
                                setFilter({ category: subSelected ? null : c.value })
                              }
                              className={`flex w-full items-baseline justify-between gap-2 border-l-2 px-2 py-1 text-left text-[12px] transition-colors ${
                                subSelected
                                  ? "border-accent bg-accent/[0.06] font-medium text-accent"
                                  : "border-transparent text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
                              }`}
                            >
                              <span className="flex min-w-0 items-baseline gap-1.5">
                                {subSelected && <span aria-hidden className="text-[11px]">✓</span>}
                                <span className="truncate">{c.value}</span>
                              </span>
                              <span className="tabular-nums text-neutral-400">{c.count}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          // ponytail: mid-backfill the category_group payload can be empty; fall
          // back to a flat category list so the rail isn't blank.
          <FacetList
            hits={categories}
            active={filters.category}
            onPick={(v) => setFilter({ category: v })}
          />
        )}
      </div>

      <Section label="Brand" active={filters.brand}>
        <FacetList
          hits={facets?.brand}
          active={filters.brand}
          onPick={(v) => setFilter({ brand: v })}
        />
      </Section>
    </aside>
  );
}

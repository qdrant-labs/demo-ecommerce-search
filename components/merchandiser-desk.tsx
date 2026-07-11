"use client";

import { useEffect, useRef, useState } from "react";
import type { Weights } from "@/lib/formula";
import type { Preset, ShelfImpact } from "@/lib/types";

// The sliders, top to bottom. stockGate is a checkbox, not a slider.
const SLIDERS: { key: keyof Weights; label: string; desc: string; min: number; max: number; step: number }[] = [
  { key: "relevance", label: "Relevance", desc: "How much the search match itself counts", min: 0, max: 2, step: 0.05 },
  { key: "margin", label: "Margin", desc: "Push higher-profit items up the ranking", min: -1, max: 1, step: 0.05 },
  { key: "popularity", label: "Popularity", desc: "Favor items with many reviews", min: -1, max: 1, step: 0.05 },
  { key: "freshness", label: "Freshness", desc: "Favor recently listed items", min: -1, max: 1, step: 0.05 },
  { key: "cheapness", label: "Cheapness", desc: "Favor lower-priced items", min: -1, max: 1, step: 0.05 },
  { key: "rating", label: "Rating", desc: "Favor higher-rated items", min: -0.2, max: 0.2, step: 0.01 },
];

const HEADING = "text-[11px] uppercase tracking-wider text-neutral-400";

// Pretty-print the query object the last shelf response actually sent, and
// flash the lines that changed since the previous formula. Line compare is
// hand-rolled: pretty JSON split into lines, index by index.
function FormulaCode({ query }: { query: unknown }) {
  const text = query ? JSON.stringify(query, null, 2) : "";
  const prev = useRef<string[]>([]);
  const [changed, setChanged] = useState<Set<number>>(new Set());
  // gen forces changed lines to remount so the flash animation replays.
  const [gen, setGen] = useState(0);

  useEffect(() => {
    const lines = text.split("\n");
    if (prev.current.length) {
      const c = new Set<number>();
      lines.forEach((ln, i) => {
        if (ln !== prev.current[i]) c.add(i);
      });
      setChanged(c);
      setGen((g) => g + 1);
    }
    prev.current = lines;
  }, [text]);

  const lines = text.split("\n");
  return (
    <pre className="overflow-x-auto rounded-sm bg-black/40 p-3 font-mono text-[12px] leading-relaxed text-neutral-200">
      {lines.map((ln, i) => (
        <div key={`${gen}-${i}`} className={changed.has(i) ? "formula-flash" : undefined}>
          {ln || " "}
        </div>
      ))}
    </pre>
  );
}

// One "from → to" row in the Shelf Impact block. The new value shows in accent
// when it rose, muted otherwise.
function DeltaRow({ label, from, to, rose }: { label: string; from: string; to: string; rose: boolean }) {
  return (
    <div className="flex items-baseline justify-between text-[13px]">
      <span className="text-neutral-300">{label}</span>
      <span className="font-mono tabular-nums">
        <span className="text-neutral-400">{from}</span>
        <span className="text-neutral-500"> → </span>
        <span className={rose ? "text-accent-bright" : "text-neutral-300"}>{to}</span>
      </span>
    </div>
  );
}

export function MerchandiserDesk({
  open,
  onClose,
  presets,
  weights,
  activePreset,
  onSelectPreset,
  onWeightChange,
  formulaQuery,
  impact,
  spotlightCampaigns,
}: {
  open: boolean;
  onClose: () => void;
  presets: Preset[];
  weights: Weights;
  activePreset: string | null;
  onSelectPreset: (id: string) => void;
  onWeightChange: (key: keyof Weights, value: number) => void;
  formulaQuery: unknown;
  impact: ShelfImpact | null;
  spotlightCampaigns?: boolean;
}) {
  // Escape closes the desk.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <>
      {/* Click-outside backdrop. */}
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-black/20 transition-opacity ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        aria-hidden={!open}
      />
      <aside
        aria-label="Merchandiser desk"
        className={`fixed right-0 top-0 z-50 flex h-full w-[420px] max-w-full flex-col overflow-y-auto bg-neutral-950 text-neutral-200 shadow-2xl transition-transform duration-300 ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-neutral-800 px-6 py-5">
          <span className="text-sm font-semibold uppercase tracking-[0.2em]">Merchandiser</span>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-100"
            aria-label="Close merchandiser desk"
          >
            Close
          </button>
        </div>

        <div className="space-y-8 px-6 py-6">
          {/* Campaigns */}
          <section>
            <h3 className={`${HEADING} mb-3`}>Campaigns</h3>
            <ul className={`space-y-1 rounded-md ${spotlightCampaigns ? "spotlight" : ""}`}>
              {presets.map((preset) => {
                const active = preset.id === activePreset;
                return (
                  <li key={preset.id}>
                    <button
                      onClick={() => onSelectPreset(preset.id)}
                      className={`w-full border-l-2 py-1.5 pl-3 text-left transition-colors ${
                        active
                          ? "border-accent-bright text-accent-bright"
                          : "border-transparent text-neutral-300 hover:text-neutral-100"
                      }`}
                    >
                      <span className={`block text-sm ${active ? "font-medium" : ""}`}>
                        {preset.name}
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-neutral-400">
                        {preset.description}
                      </span>
                    </button>
                  </li>
                );
              })}
              {activePreset === null && (
                <li className="border-l-2 border-accent-bright py-1.5 pl-3 text-sm font-medium text-accent-bright">
                  Custom
                </li>
              )}
            </ul>
          </section>

          {/* Shelf Impact: proof the formula change reordered the wall. Stays
              until the next weights/preset change. */}
          {impact && (
            <section>
              <h3 className={`${HEADING} mb-3`}>Ranking Impact</h3>
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between text-[13px]">
                  <span className="text-neutral-300">cards moved</span>
                  <span className="font-mono tabular-nums text-accent-bright">
                    {impact.moved} of {impact.total}
                  </span>
                </div>
                {impact.margin && (
                  <DeltaRow
                    label="avg margin"
                    from={impact.margin.from.toFixed(2)}
                    to={impact.margin.to.toFixed(2)}
                    rose={impact.margin.to > impact.margin.from}
                  />
                )}
                {impact.days && (
                  <DeltaRow
                    label="avg days listed"
                    from={String(Math.round(impact.days.from))}
                    to={String(Math.round(impact.days.to))}
                    rose={impact.days.to > impact.days.from}
                  />
                )}
              </div>
            </section>
          )}

          {/* Weights */}
          <section>
            <h3 className={`${HEADING} mb-3`}>Weights</h3>
            <div className="space-y-4">
              {SLIDERS.map((s) => {
                const value = weights[s.key];
                return (
                  <div key={s.key}>
                    <div className="flex items-baseline justify-between text-sm">
                      <label htmlFor={`w-${s.key}`} className="text-neutral-300">
                        {s.label}
                      </label>
                      <span
                        className={`font-mono text-[12px] ${
                          value !== 0 ? "text-accent-bright" : "text-neutral-400"
                        }`}
                      >
                        {value.toFixed(2)}
                      </span>
                    </div>
                    <p className="mb-1.5 text-[11px] leading-tight text-neutral-400">{s.desc}</p>
                    <input
                      id={`w-${s.key}`}
                      type="range"
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      value={value}
                      onChange={(e) => onWeightChange(s.key, Number(e.target.value))}
                      className="range-dark w-full"
                    />
                  </div>
                );
              })}
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-sm text-neutral-300">
                <input
                  type="checkbox"
                  checked={weights.stockGate !== 0}
                  onChange={(e) => onWeightChange("stockGate", e.target.checked ? -10 : 0)}
                  className="range-dark"
                />
                Hide Out of Stock
              </label>
            </div>
          </section>

          {/* Formula */}
          <section>
            <h3 className={`${HEADING} mb-3`}>Formula</h3>
            <FormulaCode query={formulaQuery} />
            <p className="mt-3 text-[11px] leading-relaxed text-neutral-400">
              Weights are clamped server-side and substituted into one fixed formula. The results
              reorder in a single Qdrant request.
            </p>
          </section>
        </div>
      </aside>
    </>
  );
}

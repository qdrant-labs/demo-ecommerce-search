"use client";

import { useEffect, useState } from "react";
import { thumbUrl } from "@/lib/image";
import type { PersonaCard } from "@/lib/types";
import type { PersonaSummary } from "@/lib/personas";

const HEADING = "text-[11px] uppercase tracking-wider text-neutral-500";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function Avatar({ name, selected }: { name: string; selected: boolean }) {
  return (
    <span
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[12px] font-medium ${
        selected ? "bg-accent text-white" : "bg-neutral-200 text-neutral-600"
      }`}
    >
      {initials(name)}
    </span>
  );
}

function Card({
  card,
  selected,
  onSelect,
}: {
  card: PersonaCard;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      onClick={onSelect}
      aria-pressed={selected}
      className={`w-full border p-4 text-left transition-colors ${
        selected
          ? "border-accent bg-accent/[0.06]"
          : "border-neutral-200 hover:border-neutral-400"
      }`}
    >
      <div className="flex items-center gap-3">
        <Avatar name={card.name} selected={selected} />
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium text-neutral-900">
            {card.name}
            {selected && <span className="text-[11px] font-normal text-accent">Selected</span>}
          </p>
          <p className="truncate text-[12px] text-neutral-500">{card.blurb}</p>
        </div>
      </div>

      {card.sampleProducts.length > 0 && (
        <div className="mt-4">
          <p className={`${HEADING} mb-2`}>Recently Bought</p>
          <div className="grid grid-cols-3 gap-2">
            {card.sampleProducts.map((s) => (
              <div key={s.asin}>
                <div className="aspect-square overflow-hidden bg-neutral-100">
                  {s.image_url && (
                    // Amazon CDN resizes via the URL; plain img is enough.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={thumbUrl(s.image_url)}
                      alt={s.title}
                      loading="lazy"
                      className="h-full w-full object-contain"
                    />
                  )}
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] leading-tight text-neutral-600">
                  {s.title}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {card.returnSample.length > 0 && (
        <p className="mt-3 text-[12px] text-neutral-500">
          Returns: {card.returnSample.join(", ")}
        </p>
      )}

      <div className="mt-3">
        <p className={`${HEADING} mb-1`}>How It Ranks</p>
        <p className="text-[12px] leading-relaxed text-neutral-600">
          {card.name}&apos;s taste vector (the mean of their purchases) is fused into every shelf as
          a third retrieval branch, weight 0.6.
        </p>
      </div>
    </button>
  );
}

// Right slide-over listing every shopper persona. Light surface: the
// merchandiser desk stays the only dark one. Selecting a persona closes the
// panel and reorders the wall (the parent updates the persona URL param).
export function PersonaPanel({
  open,
  onClose,
  activeId,
  personas,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  activeId: string;
  personas: PersonaSummary[];
  onSelect: (id: string) => void;
}) {
  const [cards, setCards] = useState<PersonaCard[] | null>(null);

  // Fetch the rich persona cards once, the first time the panel opens.
  useEffect(() => {
    if (!open || cards) return;
    fetch("/api/personas")
      .then((r) => r.json())
      .then((data: PersonaCard[]) => setCards(data))
      .catch(() => {});
  }, [open, cards]);

  // Escape closes the panel.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Before the fetch lands, fall back to the summaries so the list is never empty.
  const list: PersonaCard[] =
    cards ??
    personas.map((p) => ({
      id: p.id,
      name: p.name,
      blurb: p.blurb,
      sampleProducts: [],
      returnSample: [],
    }));

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-black/20 transition-opacity ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        aria-hidden={!open}
      />
      <aside
        aria-label="Shopping as"
        className={`fixed right-0 top-0 z-50 flex h-full w-[420px] max-w-full flex-col overflow-y-auto bg-white text-neutral-900 shadow-xl transition-transform duration-300 ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 px-6 py-5">
          <span className="text-sm font-semibold uppercase tracking-[0.2em]">Shopping As</span>
          <button
            onClick={onClose}
            className="text-neutral-500 transition-colors hover:text-neutral-900"
            aria-label="Close persona panel"
          >
            Close
          </button>
        </div>

        <div className="space-y-3 px-6 py-6">
          {list.map((card) => (
            <Card
              key={card.id}
              card={card}
              selected={card.id === activeId}
              onSelect={() => onSelect(card.id)}
            />
          ))}
        </div>
      </aside>
    </>
  );
}

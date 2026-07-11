"use client";

import { useEffect, useState } from "react";
import { PersonaCardView } from "@/components/persona-card-view";
import type { PersonaCard } from "@/lib/types";
import type { PersonaSummary } from "@/lib/personas";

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
            <PersonaCardView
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

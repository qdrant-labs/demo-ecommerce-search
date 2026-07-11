"use client";

import { useEffect, useState } from "react";
import { PersonaCardView } from "@/components/persona-card-view";
import type { PersonaCard } from "@/lib/types";
import type { PersonaSummary } from "@/lib/personas";

// Persona-first entry screen. Shown on the storefront when the URL carries no
// persona (and auto-play is off): the store stays hidden until a shopper is
// picked, so the first wall the visitor sees is already personalized. Clicking
// a card sets the persona param and this unmounts.
export function EntryOverlay({
  personas,
  onSelect,
}: {
  personas: PersonaSummary[];
  onSelect: (id: string) => void;
}) {
  const [cards, setCards] = useState<PersonaCard[] | null>(null);

  useEffect(() => {
    fetch("/api/personas")
      .then((r) => r.json())
      .then((data: PersonaCard[]) => setCards(data))
      .catch(() => {});
  }, []);

  // Before the fetch lands, fall back to summaries so the six cards are never
  // empty.
  const list: PersonaCard[] =
    cards ??
    personas.map((p) => ({
      id: p.id,
      name: p.name,
      blurb: p.blurb,
      sampleProducts: [],
    }));

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-white text-neutral-900">
      <div className="mx-auto max-w-[1000px] px-6 py-12">
        {/* Local static SVG lockup; next/image adds no value over a plain img. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/qdrant-shopping-lockup.svg" alt="Qdrant Shopping" className="mx-auto h-12 w-auto" />

        <div className="mx-auto mt-10 max-w-[640px] text-center">
          <h1 className="text-3xl font-semibold leading-tight">Choose Who You Shop As</h1>
          <p className="mt-3 text-sm leading-relaxed text-neutral-600">
            Each profile has its own preferences and past purchases. They shape what you see:
            search results are reordered around what that shopper loves.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((card) => (
            <PersonaCardView
              key={card.id}
              card={card}
              selected={false}
              elevated
              onSelect={() => onSelect(card.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

"use client";

import { thumbUrl } from "@/lib/image";
import type { PersonaCard } from "@/lib/types";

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

// One shopper persona as a clickable card: avatar, name, blurb, the three
// recently-bought thumbnails, and the "How It Ranks" line. Shared by the
// "Shopping As" slide-over and the persona-first entry screen.
export function PersonaCardView({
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

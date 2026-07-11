"use client";

import { thumbUrl } from "@/lib/image";
import type { PersonaCard } from "@/lib/types";

const HEADING = "text-[11px] uppercase tracking-wider text-neutral-500";

// Static CC0 avatar checked into public/avatars/<id>.svg (DiceBear notionists).
function Avatar({ id, name, selected }: { id: string; name: string; selected: boolean }) {
  return (
    // Local static SVG; plain img is enough.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/avatars/${id}.svg`}
      alt={name}
      className={`h-9 w-9 shrink-0 rounded-full ${
        selected ? "ring-2 ring-accent" : "bg-neutral-100"
      }`}
    />
  );
}

// One shopper persona as a clickable card: avatar, name, what they love, the
// recent purchases thumbnails, and the items they often return. Shared by the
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
        <Avatar id={card.id} name={card.name} selected={selected} />
        <p className="flex items-center gap-2 text-sm font-medium text-neutral-900">
          {card.name}
          {selected && <span className="text-[11px] font-normal text-accent">Selected</span>}
        </p>
      </div>

      <div className="mt-3">
        <p className={`${HEADING} mb-1`}>Loves</p>
        <p className="text-[12px] leading-relaxed text-neutral-600">{card.blurb}</p>
      </div>

      {card.sampleProducts.length > 0 && (
        <div className="mt-4">
          <p className={`${HEADING} mb-2`}>Recent Purchases</p>
          <div className="grid grid-cols-4 gap-2">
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
              </div>
            ))}
          </div>
        </div>
      )}

      {card.returnSample.length > 0 && (
        <div className="mt-3">
          <p className={`${HEADING} mb-1`}>Often Returns</p>
          <p className="text-[12px] leading-relaxed text-neutral-500">
            {card.returnSample.join(", ")}
          </p>
        </div>
      )}
    </button>
  );
}

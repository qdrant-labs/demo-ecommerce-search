"use client";

import Link from "next/link";
import { STYLE_MATCH_THRESHOLD } from "@/lib/config";
import { scoreBreakdown, type Weights } from "@/lib/formula";
import { thumbUrl } from "@/lib/image";
import { productCache } from "@/lib/product-cache";
import type { ShelfPoint } from "@/lib/types";

export function ProductCard({
  point,
  href,
  nowIso,
  weights,
  personaFirstName,
}: {
  point: ShelfPoint;
  href?: string;
  // Present on the storefront (formula-scored); omitted on the product-page
  // recommend shelves, where the score breakdown does not apply.
  nowIso?: string;
  weights?: Weights;
  // First name of the active shopper, for the "For {name}" style-match badge.
  personaFirstName?: string;
}) {
  const p = point.payload;
  const outOfStock = p.stock === 0;
  const showBreakdown = weights !== undefined && nowIso !== undefined;
  const showBadge =
    personaFirstName !== undefined &&
    point.styleMatch !== undefined &&
    point.styleMatch >= STYLE_MATCH_THRESHOLD;

  const inner = (
    <>
      {/* object-contain on white: catalog shots vary in aspect ratio, and
          cover-cropping zooms into sleeves and hems. Contain shows the whole
          product, centered; the padding keeps it off the card edges. */}
      <div className="relative aspect-[3/4] overflow-hidden bg-white p-3">
        {p.image_url && (
          // Amazon CDN resizes via the URL, so plain img + lazy loading is enough.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumbUrl(p.image_url)}
            alt={p.title}
            loading="lazy"
            className={`h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.02] ${outOfStock ? "opacity-40" : ""}`}
          />
        )}
        {showBadge && (
          <span className="absolute left-2 top-2 bg-white/90 px-2 py-0.5 text-[11px] font-medium text-accent">
            For {personaFirstName}
          </span>
        )}
        {outOfStock && (
          <span className="absolute bottom-2 left-2 bg-white/90 px-2 py-0.5 text-[11px] uppercase tracking-wider text-neutral-700">
            Out of Stock
          </span>
        )}
      </div>

      <div className="mt-2 space-y-0.5 px-2 pb-2">
        {p.brand && (
          <p className="text-[11px] uppercase tracking-wider text-neutral-500">{p.brand}</p>
        )}
        <p className="line-clamp-2 text-sm leading-snug">{p.title}</p>
        {p.price !== undefined && (
          <p className="text-sm tabular-nums text-neutral-900">
            {p.price_estimated ? "~" : ""}${p.price.toFixed(2)}
          </p>
        )}
      </div>

      {showBreakdown && <Breakdown point={point} weights={weights} nowIso={nowIso} />}
    </>
  );

  const className =
    "group relative block border border-neutral-200 transition-colors hover:border-neutral-400";
  const style = { viewTransitionName: `p-${p.asin}` };

  return href ? (
    // Click-time cache write: the grid payload is the same shape the product
    // retrieve returns, so the product page can paint the hero from it with no
    // fetch.
    <Link
      href={href}
      className={className}
      style={style}
      onClick={() => productCache.set(p.asin, p)}
    >
      {inner}
    </Link>
  ) : (
    <div className={className} style={style}>
      {inner}
    </div>
  );
}

// Score breakdown: appears on hover after a short delay, hides at once.
function Breakdown({ point, weights, nowIso }: { point: ShelfPoint; weights: Weights; nowIso: string }) {
  const terms = scoreBreakdown(point.payload, weights, nowIso, point.score);
  const maxAbs = Math.max(...terms.map((t) => Math.abs(t.value)), 1e-6);
  return (
    <div className="pointer-events-none absolute left-0 right-0 top-full z-20 mt-1 border border-neutral-200 bg-white p-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-hover:delay-300">
      <p className="mb-2 text-[11px] uppercase tracking-wider text-neutral-500">
        Score {point.score.toFixed(3)}
      </p>
      <ul className="space-y-1.5">
        {terms.map((t) => (
          <li key={t.key}>
            <div className="flex items-baseline justify-between text-[11px]">
              <span className="text-neutral-700">{t.label}</span>
              <span className="tabular-nums text-neutral-500">
                {t.value >= 0 ? "+" : ""}
                {t.value.toFixed(3)}
              </span>
            </div>
            <div className="mt-0.5 h-1 bg-neutral-100">
              <div
                className={t.value >= 0 ? "h-full bg-accent" : "h-full bg-neutral-400"}
                style={{ width: `${(Math.abs(t.value) / maxAbs) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      {point.styleMatch !== undefined && (
        <div className="mt-2 flex items-baseline justify-between border-t border-neutral-100 pt-2 text-[11px]">
          <span className="text-neutral-700">Style Match</span>
          <span className="tabular-nums text-neutral-500">{point.styleMatch.toFixed(2)}</span>
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { STORE_NAME } from "@/lib/config";
import { productCache } from "@/lib/product-cache";
import type { PersonaSummary } from "@/lib/personas";
import type { ProductOnlyResponse, ProductPayload, ShelfPoint, ShelvesResponse } from "@/lib/types";
import { ProductCard } from "@/components/product-card";
import { Carousel, CarouselSkeleton } from "@/components/carousel";
import { PersonaPanel } from "@/components/persona-panel";

export function ProductView({ asin, personas }: { asin: string; personas: PersonaSummary[] }) {
  const router = useRouter();
  const sp = useSearchParams();
  const persona = sp.get("persona") ?? personas[0].id;
  const q = sp.get("q") ?? "";
  const activePersona = personas.find((p) => p.id === persona) ?? personas[0];

  const fetchKey = `${asin}::${persona}`;
  // Product hero: painted from the click-time cache when present (no retrieve),
  // otherwise from /api/product. Shelves always come from /api/product/[asin]/
  // shelves in parallel, so the hero never waits on the recommend calls.
  const [product, setProduct] = useState<ProductPayload | null>(null);
  const [productError, setProductError] = useState(false);
  // Product-call latency, null on a cache hit (no product call was made) so the
  // chip only counts calls actually issued.
  const [productMeta, setProductMeta] = useState<{ ms: number; reqs: number } | null>(null);
  const [shelvesData, setShelvesData] = useState<ShelvesResponse | null>(null);
  // Header search box; committing navigates to the storefront with the query.
  const [text, setText] = useState("");
  const [personaOpen, setPersonaOpen] = useState(false);

  useEffect(() => {
    const ac = new AbortController();
    const cached = productCache.get(asin);
    // Reset to the new product's state on navigation between product pages.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProduct(cached ?? null);
    setProductError(false);
    setProductMeta(null);
    setShelvesData(null);

    if (!cached) {
      fetch(`/api/product/${asin}?persona=${encodeURIComponent(persona)}`, { signal: ac.signal })
        .then((r) => r.json())
        .then((d: ProductOnlyResponse & { error?: string }) => {
          if (ac.signal.aborted) return;
          if (d.error) {
            setProductError(true);
            return;
          }
          setProduct(d.product);
          setProductMeta({ ms: d.serverTimeMs, reqs: d.requestCount });
        })
        .catch((e) => {
          if (e.name !== "AbortError") setProductError(true);
        });
    }

    fetch(`/api/product/${asin}/shelves?persona=${encodeURIComponent(persona)}`, { signal: ac.signal })
      .then((r) => r.json())
      .then((d: ShelvesResponse & { error?: string }) => {
        if (ac.signal.aborted || d.error) return;
        setShelvesData(d);
      })
      .catch(() => {});

    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey]);

  // Header search: navigate to the storefront on Enter, carrying the current
  // persona so the wall stays personalized. (Enter, not a debounce: one commit,
  // no history spam.)
  const submitSearch = () => {
    const query = text.trim();
    if (!query) return;
    router.push(`/?${new URLSearchParams({ q: query, persona })}`);
  };

  // Switching persona here updates the URL param, which reruns the shelf fetch.
  const selectPersona = (id: string) => {
    const next = new URLSearchParams(sp.toString());
    next.set("persona", id);
    router.replace(`?${next.toString()}`, { scroll: false });
    setPersonaOpen(false);
  };

  // Back to the storefront with the search that led here.
  const backParams = new URLSearchParams({ persona, ...(q ? { q } : {}) });
  const backHref = `/?${backParams}`;
  // Product-page shelf cards keep the persona so their pages stay personalized.
  const productHref = (a: string) => `/product/${a}?${new URLSearchParams({ persona })}`;

  const totalMs = (productMeta?.ms ?? 0) + (shelvesData?.serverTimeMs ?? 0);
  const totalReqs = (productMeta?.reqs ?? 0) + (shelvesData?.requestCount ?? 0);

  return (
    <div className="mx-auto max-w-[1400px] px-6">
      <header className="flex items-center gap-6 border-b border-neutral-200 py-5">
        <Link href="/" className="shrink-0 text-2xl font-semibold tracking-[0.2em]">
          {STORE_NAME}
        </Link>
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitSearch();
          }}
          placeholder="Search products"
          className="min-w-0 flex-1 border-b border-neutral-300 pb-1.5 text-base placeholder:text-neutral-400 focus:border-accent focus:outline-none"
        />
        <button
          onClick={() => setPersonaOpen(true)}
          className="flex shrink-0 items-center gap-2 rounded-sm border border-neutral-300 py-1.5 pl-1.5 pr-3 text-sm text-neutral-700 transition-colors hover:border-neutral-400"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/avatars/${activePersona.id}.svg`}
            alt={activePersona.name}
            className="h-6 w-6 rounded-full bg-neutral-100"
          />
          Shopping as {activePersona.name}
        </button>
      </header>

      <PersonaPanel
        open={personaOpen}
        onClose={() => setPersonaOpen(false)}
        activeId={persona}
        personas={personas}
        onSelect={selectPersona}
      />

      <Link
        href={backHref}
        className="mt-6 inline-block text-sm text-neutral-600 hover:text-accent"
      >
        ← Back to Search
      </Link>

      {!product && productError && (
        <p className="py-24 text-center text-neutral-500">Product not found</p>
      )}
      {!product && !productError && (
        <p className="py-24 text-center text-neutral-500">Loading…</p>
      )}

      {product && (
        <>
          <Detail product={product} />

          <p className="mt-10 font-mono text-[13px] text-accent">
            {shelvesData ? `${totalMs} ms · ${totalReqs} Qdrant requests` : "…"}
          </p>

          {shelvesData ? (
            <>
              <Shelf title="Similar Items" points={shelvesData.shelves.similar} productHref={productHref} />
              {shelvesData.shelves.visuallySimilar && (
                <Shelf
                  title="Visually Similar"
                  points={shelvesData.shelves.visuallySimilar}
                  productHref={productHref}
                />
              )}
              <Shelf
                title="Shoppers Like You Also Bought"
                points={shelvesData.shelves.alsoBought}
                productHref={productHref}
              />
            </>
          ) : (
            <>
              <ShelfSkeleton />
              <ShelfSkeleton />
              <ShelfSkeleton />
            </>
          )}
        </>
      )}
    </div>
  );
}

function Detail({ product: p }: { product: ProductPayload }) {
  const outOfStock = p.stock === 0;
  return (
    <div className="mt-4 grid grid-cols-1 gap-10 md:grid-cols-2">
      {/* Cap the image column so the details don't collapse into a thin strip. */}
      <div className="flex max-h-[480px] items-center justify-center bg-neutral-100">
        {p.image_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.image_url} alt={p.title} className="max-h-[480px] w-full object-contain" />
        )}
      </div>

      <div className="space-y-4">
        {p.brand && (
          <p className="text-[11px] uppercase tracking-wider text-neutral-500">{p.brand}</p>
        )}
        <h1 className="text-2xl font-semibold leading-snug">{p.title}</h1>

        {p.price !== undefined && (
          <p className="text-lg tabular-nums">
            ${p.price.toFixed(2)}
            {p.price_estimated && <span className="ml-2 text-sm text-neutral-400">Estimated</span>}
          </p>
        )}

        {p.average_rating !== undefined && (
          <p className="text-sm text-neutral-700">
            {p.average_rating.toFixed(1)}
            {p.rating_number !== undefined && (
              <span className="text-neutral-500"> ({p.rating_number.toLocaleString()})</span>
            )}
          </p>
        )}

        <p className={`text-sm ${outOfStock ? "text-red-700/70" : "text-neutral-700"}`}>
          {outOfStock ? "Out of Stock" : `In Stock · ${p.stock ?? 0}`}
        </p>

        {(p.department || p.category) && (
          <p className="text-sm text-neutral-500">
            {[p.department, p.category].filter(Boolean).join(" / ")}
          </p>
        )}

        <table className="mt-2 text-[13px] text-neutral-500">
          <tbody>
            {p.margin !== undefined && (
              <tr>
                <td className="pr-6 uppercase tracking-wider text-[11px]">Margin</td>
                <td className="tabular-nums">{(p.margin * 100).toFixed(0)}%</td>
              </tr>
            )}
            {p.listed_at && (
              <tr>
                <td className="pr-6 uppercase tracking-wider text-[11px]">Listed</td>
                <td className="tabular-nums">{new Date(p.listed_at).toLocaleDateString()}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Shelf({
  title,
  points,
  productHref,
}: {
  title: string;
  points: ShelfPoint[];
  productHref: (asin: string) => string;
}) {
  if (!points.length) return null;
  return (
    <section className="mt-10">
      <h2 className="mb-4 text-[11px] uppercase tracking-wider text-neutral-500">{title}</h2>
      <Carousel>
        {points.map((point) => (
          <li key={point.payload.asin} className="w-[200px] shrink-0 snap-start">
            <ProductCard point={point} href={productHref(point.payload.asin)} />
          </li>
        ))}
      </Carousel>
    </section>
  );
}

// Neutral placeholder while a shelf's recommend call is still in flight.
function ShelfSkeleton() {
  return (
    <section className="mt-10">
      <div className="mb-4 h-3 w-40 bg-neutral-100" />
      <CarouselSkeleton />
    </section>
  );
}

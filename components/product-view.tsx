"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { STORE_NAME } from "@/lib/config";
import { productCache } from "@/lib/product-cache";
import type { ProductOnlyResponse, ProductPayload, ShelfPoint, ShelvesResponse } from "@/lib/types";
import { ProductCard } from "@/components/product-card";

export function ProductView({ asin }: { asin: string }) {
  const sp = useSearchParams();
  const persona = sp.get("persona") ?? "";
  const q = sp.get("q") ?? "";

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

  // Back to the storefront with the search that led here.
  const backParams = new URLSearchParams({ ...(persona ? { persona } : {}), ...(q ? { q } : {}) });
  const backHref = `/?${backParams}`;
  // Product-page shelf cards keep the persona so their pages stay personalized.
  const productHref = (a: string) => `/product/${a}?${new URLSearchParams(persona ? { persona } : {})}`;

  const totalMs = (productMeta?.ms ?? 0) + (shelvesData?.serverTimeMs ?? 0);
  const totalReqs = (productMeta?.reqs ?? 0) + (shelvesData?.requestCount ?? 0);

  return (
    <div className="mx-auto max-w-[1400px] px-6">
      <header className="flex items-center justify-between border-b border-neutral-200 py-5">
        <Link href="/" className="text-2xl font-semibold tracking-[0.2em]">
          {STORE_NAME}
        </Link>
      </header>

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

          <p className="mt-12 font-mono text-[13px] text-accent">
            {shelvesData ? `${totalMs} ms · ${totalReqs} Qdrant requests` : "…"}
          </p>

          {shelvesData ? (
            <>
              <Shelf title="Similar" points={shelvesData.shelves.similar} productHref={productHref} />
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
    <div className="mt-4 grid grid-cols-1 gap-10 md:grid-cols-[1fr_1fr]">
      <div className="flex items-center justify-center bg-neutral-100">
        {p.image_url && (
          // Full-res image (no CDN size suffix), letterboxed on neutral-100.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.image_url} alt={p.title} className="max-h-[70vh] w-full object-contain" />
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
      <ul className="flex gap-5 overflow-x-auto pb-2">
        {points.map((point) => (
          <li key={point.payload.asin} className="w-[180px] shrink-0">
            <ProductCard point={point} href={productHref(point.payload.asin)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// Neutral placeholder while a shelf's recommend call is still in flight. Plain
// blocks, no animation lib.
function ShelfSkeleton() {
  return (
    <section className="mt-10">
      <div className="mb-4 h-3 w-40 bg-neutral-100" />
      <div className="flex gap-5 overflow-hidden pb-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="w-[180px] shrink-0">
            <div className="aspect-[3/4] bg-neutral-100" />
            <div className="mt-2 h-3 w-3/4 bg-neutral-100" />
          </div>
        ))}
      </div>
    </section>
  );
}

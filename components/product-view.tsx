"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { STORE_NAME } from "@/lib/config";
import type { ProductResponse, ShelfPoint } from "@/lib/types";
import { ProductCard } from "@/components/product-card";

export function ProductView({ asin }: { asin: string }) {
  const sp = useSearchParams();
  const persona = sp.get("persona") ?? "";
  const q = sp.get("q") ?? "";

  const [data, setData] = useState<ProductResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Loading is derived: the response on screen trails the live asin+persona key
  // until its fetch lands. This keeps every setState inside an async callback.
  const fetchKey = `${asin}::${persona}`;
  const [appliedKey, setAppliedKey] = useState<string | null>(null);
  const loading = appliedKey !== fetchKey;

  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/product/${asin}?persona=${encodeURIComponent(persona)}`, { signal: ac.signal })
      .then((r) => r.json())
      .then((d: ProductResponse & { error?: string }) => {
        if (ac.signal.aborted) return;
        if (d.error) {
          setError(d.error);
          setData(null);
        } else {
          setData(d);
          setError(null);
        }
        setAppliedKey(fetchKey);
      })
      .catch((e) => {
        if (e.name !== "AbortError") {
          setError(String(e));
          setAppliedKey(fetchKey);
        }
      });
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey]);

  // Back to the storefront with the search that led here.
  const backParams = new URLSearchParams({ ...(persona ? { persona } : {}), ...(q ? { q } : {}) });
  const backHref = `/?${backParams}`;
  // Product-page shelf cards keep the persona so their pages stay personalized.
  const productHref = (a: string) => `/product/${a}?${new URLSearchParams(persona ? { persona } : {})}`;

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

      {loading && <p className="py-24 text-center text-neutral-500">Loading…</p>}
      {error && !loading && (
        <p className="py-24 text-center text-neutral-500">Product not found</p>
      )}

      {data && !loading && (
        <>
          <Detail product={data.product} />

          <p className="mt-12 font-mono text-[13px] text-accent">
            {data.serverTimeMs} ms · {data.requestCount} Qdrant requests
          </p>

          <Shelf title="Similar" points={data.shelves.similar} productHref={productHref} />
          {data.shelves.visuallySimilar && (
            <Shelf title="Visually Similar" points={data.shelves.visuallySimilar} productHref={productHref} />
          )}
          <Shelf title="Shoppers Like You Also Bought" points={data.shelves.alsoBought} productHref={productHref} />
        </>
      )}
    </div>
  );
}

function Detail({ product: p }: { product: ProductResponse["product"] }) {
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

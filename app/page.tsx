import { Suspense } from "react";
import { personaSummaries } from "@/lib/personas";
import { Storefront } from "@/components/storefront";

// Live catalog size for the search placeholder: an honest number beats a
// hardcoded claim. Cached for a minute; 0 on failure hides the count.
async function catalogCount(): Promise<number> {
  try {
    const res = await fetch(`${process.env.QDRANT_URL}/collections/products`, {
      headers: { "api-key": process.env.QDRANT_API_KEY ?? "" },
      next: { revalidate: 60 },
    });
    if (!res.ok) return 0;
    const data = await res.json();
    return data.result?.points_count ?? 0;
  } catch {
    return 0;
  }
}

export default async function Page() {
  const count = await catalogCount();
  return (
    <Suspense>
      <Storefront personas={personaSummaries} catalogCount={count} />
    </Suspense>
  );
}

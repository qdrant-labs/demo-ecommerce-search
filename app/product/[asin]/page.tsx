import { Suspense } from "react";
import { personaSummaries } from "@/lib/personas";
import { ProductView } from "@/components/product-view";

export default async function Page({ params }: { params: Promise<{ asin: string }> }) {
  const { asin } = await params;
  return (
    <Suspense>
      <ProductView asin={asin} personas={personaSummaries} />
    </Suspense>
  );
}

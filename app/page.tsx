import { Suspense } from "react";
import { personaSummaries } from "@/lib/personas";
import { Storefront } from "@/components/storefront";

export default function Page() {
  return (
    <Suspense>
      <Storefront personas={personaSummaries} />
    </Suspense>
  );
}

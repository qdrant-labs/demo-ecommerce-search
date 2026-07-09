import type { Metadata } from "next";
import { Suspense } from "react";
import { Inter } from "next/font/google";
import { STORE_NAME } from "@/lib/config";
import { personaSummaries } from "@/lib/personas";
import { AutoPlay } from "@/components/auto-play";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

// Persona id -> first purchase-history ASIN, for auto-play's product step.
// Plain ASINs only; the taste vectors stay server-side.
const firstHistoryByPersona = Object.fromEntries(
  personaSummaries.map((p) => [p.id, p.firstHistoryAsin]),
);

export const metadata: Metadata = {
  title: `${STORE_NAME} · Vector Search Storefront`,
  description: "A fashion storefront where every shelf is one Qdrant request.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-full bg-white text-neutral-900">
        <Suspense>
          <AutoPlay firstHistoryByPersona={firstHistoryByPersona} />
        </Suspense>
        {children}
      </body>
    </html>
  );
}

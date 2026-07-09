import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { STORE_NAME } from "@/lib/config";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: `${STORE_NAME} · Vector Search Storefront`,
  description: "A fashion storefront where every shelf is one Qdrant request.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-full bg-white text-neutral-900">{children}</body>
    </html>
  );
}

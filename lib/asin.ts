import { createHash } from "node:crypto";

// Point ids are uuid5(NAMESPACE_URL, "asin:" + asin), matching the ingest
// script, so a route can address any point by its ASIN without a lookup table.
const NAMESPACE_URL = "6ba7b811-9dad-11d1-80b4-00c04fd430c8";

export function asinToPointId(asin: string): string {
  const ns = Buffer.from(NAMESPACE_URL.replace(/-/g, ""), "hex");
  const bytes = createHash("sha1")
    .update(ns)
    .update(`asin:${asin}`, "utf8")
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

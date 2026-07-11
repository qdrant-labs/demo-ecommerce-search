import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev-only: allow other devices on the local network to load dev assets
  // (a phone or laptop pointed at the dev machine). No effect on production.
  allowedDevOrigins: ["192.168.1.149"],
};

export default nextConfig;

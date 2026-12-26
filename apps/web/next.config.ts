import path from "node:path";
import type { NextConfig } from "next";

// On Vercel, vercel.json sends /api and /mcp to the server, so nothing is passed on here.
const apiUrl = process.env.API_URL ?? (process.env.VERCEL ? undefined : "http://localhost:4000");

const nextConfig: NextConfig = {
  // The workspace root, so a lockfile in a parent folder is never picked up.
  turbopack: { root: path.join(__dirname, "../..") },

  poweredByHeader: false,

  // The development badge would cover the chat box.
  devIndicators: false,

  // The browser only talks to the web app, which passes /api calls on.
  // AI assistants can use /mcp at the same address.
  async rewrites() {
    if (!apiUrl) return [];
    return [
      { source: "/api/:path*", destination: `${apiUrl}/api/:path*` },
      { source: "/mcp", destination: `${apiUrl}/mcp` },
    ];
  },

  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
      ],
    }];
  },
};

export default nextConfig;

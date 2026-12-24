import path from "node:path";
import type { NextConfig } from "next";

const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  // The workspace root, so a lockfile in a parent folder is never picked up.
  turbopack: { root: path.join(__dirname, "../..") },

  // The development badge would cover the chat box.
  devIndicators: false,

  // The browser only talks to the web app, which passes /api calls on.
  // AI assistants can use /mcp at the same address.
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${apiUrl}/api/:path*` },
      { source: "/mcp", destination: `${apiUrl}/mcp` },
    ];
  },
};

export default nextConfig;

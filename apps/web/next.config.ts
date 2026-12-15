import type { NextConfig } from "next";

// NEXT_PUBLIC_API_URL is inlined into the client bundle at build time, so an
// isolated E2E build needs its own output directory; otherwise it would
// overwrite the normal `.next` build that may be serving port 3000.
const distDir = process.env.NEXT_DIST_DIR?.trim();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(distDir ? { distDir } : {}),
  // The repository root has its own lockfile (npm without workspaces), so point
  // file tracing at this app to keep builds deterministic on one machine.
  outputFileTracingRoot: __dirname,
  async rewrites() {
    // Optional same-origin API proxy. Set API_PROXY_TARGET (e.g.
    // http://127.0.0.1:4000) and NEXT_PUBLIC_API_SAME_ORIGIN=1 to serve the API
    // under /api on the web origin, which keeps the session cookie first-party
    // in every deployment topology. Unset in the default local setup.
    const target = process.env.API_PROXY_TARGET?.trim();
    if (!target) return [];
    return [{ source: "/api/:path*", destination: `${target.replace(/\/+$/, "")}/:path*` }];
  },
};

export default nextConfig;

import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  transpilePackages: ["@creit.tech/stellar-wallets-kit"],
  experimental: {
    agentUpgrade: "security",
  },
  turbopack: {
    root: path.resolve(__dirname),
  },
  async redirects() {
    return [
      // A real HTTP redirect: a redirect() inside app/demo/page.tsx streams
      // (the root loading.tsx) and becomes a slower client-side hop.
      { source: "/demo", destination: "/demo/welcome", permanent: false },
      // Browsers still ask for /favicon.ico; the icon is app/icon.svg.
      { source: "/favicon.ico", destination: "/icon.svg", permanent: true },
    ];
  },
  async headers() {
    return [
      // The embeddable proof card (WP-4.8, DOQ-72) is made to be framed by any
      // site: a README site, Notion, a blog. This says so explicitly, for this
      // route only; no other route's headers change. It reads no session and
      // the proxy skips it, so a framing page can make it do nothing.
      {
        source: "/embed/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors *" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default nextConfig;

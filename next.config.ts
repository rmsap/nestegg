import type { NextConfig } from "next";

// Next writes its page data as inline scripts and React sets style attributes, so both need unsafe-inline.
const scripts = "script-src 'self' 'unsafe-inline' https://cdn.plaid.com" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "");

const policy = [
  "default-src 'self'",
  scripts,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self' https://*.plaid.com",
  "frame-src https://cdn.plaid.com",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const config: NextConfig = {
  poweredByHeader: false,
  // Only the container image wants the standalone server; npm start does not run with it.
  output: process.env.NESTEGG_STANDALONE === "1" ? "standalone" : undefined,
  // An imported file of 10 MB arrives in one server action, with its form around it.
  experimental: { serverActions: { bodySizeLimit: "11mb" }, proxyClientMaxBodySize: "11mb" },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: policy },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    }];
  },
};

export default config;

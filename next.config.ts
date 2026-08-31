import type { NextConfig } from "next";

// Response headers applied to every route.
//
// Deliberately no Content-Security-Policy. A CSP is the header that matters
// most here and also the one that breaks an app silently: react-pdf loads a
// worker from /pdf.worker.min.mjs, the Supabase client opens its own
// connections, and Tailwind injects styles. Shipping a policy nobody has
// exercised in a real browser would either be so loose it means nothing or
// tight enough to break the document viewer in a way no build step catches.
// It belongs in a change that can be verified against a running page.
//
// What is here needs no such verification: each one refuses something the app
// never does.
const securityHeaders = [
  // The app serves user-uploaded PDFs through a signed-URL redirect. Sniffing
  // would let a file whose bytes look like something else be treated as that
  // something else.
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Nothing here is meant to be framed. The PDF viewer draws to a canvas
  // through pdf.js rather than embedding an iframe, so this costs nothing.
  { key: "X-Frame-Options", value: "DENY" },
  // Full URLs carry document ids and quiz ids. Same-origin keeps the path;
  // cross-origin gets the origin alone.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The app asks for none of these, so denying them turns a future
  // dependency's attempt into a no-op rather than a permission prompt.
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
];

const nextConfig: NextConfig = {
  experimental: {
    proxyClientMaxBodySize: "20mb",
    serverActions: {
      bodySizeLimit: "20mb",
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;

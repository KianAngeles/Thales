import type { NextConfig } from "next";

// Response headers applied to every route.
//
// The request-specific nonce policy is applied by proxy.ts. These static
// headers complement it and also cover API/static responses that do not need
// a document CSP.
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
      // Next 16.3 exposes one global Server Action limit, not a per-action
      // override. Completed PDF upload actions need this allowance; auth
      // actions enforce their much smaller credential limits in their schema
      // before reaching persistence or an external provider.
      bodySizeLimit: "20mb",
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;

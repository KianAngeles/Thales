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
  // The Graphite navigation renamed four sections. Bookmarks, emailed links
  // and old `next=` values still point at the old addresses, so each one
  // answers with a permanent redirect; Next carries the query string over.
  //
  // Only the index pages moved. `/documents/[id]`, `/flashcards/review` and
  // `/quizzes/weak-spots` still live where they did, and so does a deck,
  // quiz or attempt opened by `?set=` — the `missing` guard keeps those on
  // their own page instead of sending them to a Study page that lists both
  // kinds and could not tell a deck id from a quiz id.
  async redirects() {
    const unlessOpening = [{ type: "query" as const, key: "set" }];

    return [
      { source: "/dashboard", destination: "/home", permanent: true },
      { source: "/documents", destination: "/library", permanent: true },
      {
        source: "/flashcards",
        missing: unlessOpening,
        destination: "/study",
        permanent: true,
      },
      {
        source: "/quizzes",
        missing: unlessOpening,
        destination: "/study",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;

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
  // The dev server prints what each server action is sent, which can be
  // students' emails or a password.
  logging: { serverFunctions: false },
  experimental: {
    // PDFs don't pass through the app: the browser sends them straight to
    // storage. The host refuses requests over 4.5 MB, so a larger limit here
    // would only work on a developer's computer.
    proxyClientMaxBodySize: "4mb",
    serverActions: {
      // One limit for every action, because Next has none per action. Auth
      // actions enforce their much smaller credential limits in their schema.
      bodySizeLimit: "4mb",
    },
  },
  // The server reads these while it runs, so they must be deployed too.
  outputFileTracingIncludes: {
    // Every page and route can open a database connection.
    "/*": ["./certs/supabase-ca.crt"],
    "/privacy": ["./docs/legal/privacy.md"],
    "/terms": ["./docs/legal/terms.md"],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // A new film gets a new file name, so a saved copy never goes stale. Only
      // the real files are named: any other address under /film draws the
      // not-found page, which can show a student's own chats.
      {
        source: "/film/:file(thales-film-v1\\.(?:mp4|jpg))",
        // This ignores capitals, so another spelling would cache the not-found
        // page. Only a page load says `document`, so none of those is kept.
        missing: [{ type: "header" as const, key: "sec-fetch-dest", value: "document" }],
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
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
  //
  // `/about` is older: the home page at `/` now says what it used to.
  async redirects() {
    const unlessOpening = [{ type: "query" as const, key: "set" }];

    return [
      { source: "/about", destination: "/", permanent: true },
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

export type CspMode = "enforce" | "report-only";

export function getCspMode(): CspMode {
  return process.env.NODE_ENV === "development" || process.env.CSP_REPORT_ONLY === "true"
    ? "report-only"
    : "enforce";
}

export function getCspHeaderName(mode: CspMode) {
  return mode === "report-only"
    ? "Content-Security-Policy-Report-Only"
    : "Content-Security-Policy";
}

export function buildContentSecurityPolicy(input: {
  nonce: string;
  supabaseOrigin: string;
  development: boolean;
}) {
  const scriptSources = [
    "'self'",
    `'nonce-${input.nonce}'`,
    "'strict-dynamic'",
    ...(input.development ? ["'unsafe-eval'"] : []),
  ];
  const connectSources = [
    "'self'",
    input.supabaseOrigin,
    ...(input.development ? ["ws:", "wss:"] : []),
  ];

  return [
    "default-src 'self'",
    `script-src ${scriptSources.join(" ")}`,
    `style-src 'self' 'nonce-${input.nonce}'`,
    // The app uses React style props for dynamic progress widths and streak
    // geometry. This does not permit injected <style> elements or scripts.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src ${connectSources.join(" ")}`,
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    "report-uri /api/csp-report",
    ...(input.development ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

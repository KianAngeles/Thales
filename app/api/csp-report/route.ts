const maxReportBytes = 16_384;

function safeText(value: unknown, maxLength: number) {
  return typeof value === "string" && value.length <= maxLength ? value : null;
}

function urlWithoutQuery(value: unknown) {
  const text = safeText(value, 2_000);

  if (!text || text === "inline" || text === "eval") {
    return text;
  }

  try {
    const url = new URL(text);
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get("content-length") ?? 0);

  if (contentLength > maxReportBytes) {
    return new Response(null, { status: 413 });
  }

  const text = await request.text();

  if (new TextEncoder().encode(text).byteLength > maxReportBytes) {
    return new Response(null, { status: 413 });
  }

  let envelope: Record<string, unknown>;

  try {
    envelope = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }

  const rawReport = envelope["csp-report"] ?? envelope;

  if (!rawReport || typeof rawReport !== "object" || Array.isArray(rawReport)) {
    return new Response(null, { status: 400 });
  }

  const report = rawReport as Record<string, unknown>;
  const effectiveDirective = safeText(
    report["effective-directive"] ?? report.effectiveDirective,
    100,
  );

  if (!effectiveDirective) {
    return new Response(null, { status: 400 });
  }

  // Do not log the browser's original-policy or script-sample fields. They can
  // contain page content. URLs are stripped of query strings and fragments.
  console.warn("[csp-violation]", {
    effectiveDirective,
    violatedDirective: safeText(
      report["violated-directive"] ?? report.violatedDirective,
      200,
    ),
    blockedUrl: urlWithoutQuery(report["blocked-uri"] ?? report.blockedURL),
    documentUrl: urlWithoutQuery(report["document-uri"] ?? report.documentURL),
    sourceFile: urlWithoutQuery(report["source-file"] ?? report.sourceFile),
    lineNumber:
      typeof report["line-number"] === "number" ? report["line-number"] : null,
  });

  return new Response(null, { status: 204 });
}

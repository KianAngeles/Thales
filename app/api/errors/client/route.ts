const maxReportBytes = 2_048;
const allowedBoundaries = new Set(["app", "workspace", "global"]);

function safeString(value: unknown, maxLength: number) {
  return typeof value === "string" && value.length <= maxLength ? value : null;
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

  let body: Record<string, unknown>;

  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }
  const boundary = safeString(body.boundary, 20);
  const correlationId = safeString(body.correlationId, 100);
  const digest = body.digest === null ? null : safeString(body.digest, 100);
  const path = safeString(body.path, 500);

  if (
    !boundary ||
    !allowedBoundaries.has(boundary) ||
    !correlationId ||
    !path?.startsWith("/")
  ) {
    return new Response(null, { status: 400 });
  }

  console.error("[route-boundary]", {
    boundary,
    correlationId,
    digest,
    path,
  });

  return new Response(null, { status: 204 });
}

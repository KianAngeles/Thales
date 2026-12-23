import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/src/lib/config/public-env", () => ({
  supabaseAnonKey: "test-anon-key",
  supabaseUrl: "https://example.supabase.co",
}));

import { applyResponseCookies } from "@/src/lib/supabase/route-handler";

function carrier() {
  const response = NextResponse.next();
  response.headers.append(
    "set-cookie",
    "sb-access-token=access; Path=/; HttpOnly; SameSite=Lax",
  );
  response.headers.append(
    "set-cookie",
    "sb-refresh-token=refresh; Path=/; HttpOnly; SameSite=Lax",
  );
  return response;
}

function setCookies(response: Response) {
  return (
    response.headers as Headers & { getSetCookie: () => string[] }
  ).getSetCookie();
}

describe("authenticated response cookie finalization", () => {
  it("preserves multiple refreshed cookies on JSON responses", () => {
    const response = applyResponseCookies(
      carrier(),
      NextResponse.json({ ok: true }),
    );

    expect(setCookies(response)).toEqual([
      "sb-access-token=access; Path=/; HttpOnly; SameSite=Lax",
      "sb-refresh-token=refresh; Path=/; HttpOnly; SameSite=Lax",
    ]);
  });

  it("preserves multiple refreshed cookies on redirects", () => {
    const response = applyResponseCookies(
      carrier(),
      NextResponse.redirect("https://example.test/documents"),
    );

    expect(response.status).toBe(307);
    expect(setCookies(response)).toHaveLength(2);
  });

  it("adds cookies to a native streaming response without consuming its body", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"type":"done"}\n'));
        controller.close();
      },
    });
    const target = new Response(stream, {
      headers: { "content-type": "application/x-ndjson" },
    });
    const originalBody = target.body;

    const response = applyResponseCookies(carrier(), target);

    expect(response).toBe(target);
    expect(response.body).toBe(originalBody);
    expect(setCookies(response)).toHaveLength(2);
    await expect(response.text()).resolves.toBe('{"type":"done"}\n');
  });
});

describe("requireApiUser callers", () => {
  const authenticatedRoutes = [
    "app/api/usage/route.ts",
    "app/api/export/route.ts",
    "app/api/documents/[documentId]/export/route.ts",
    "app/api/study-partner/widget/route.ts",
    "app/api/study-partner/messages/route.ts",
    "app/api/uploads/documents/[documentId]/file/route.ts",
    "app/api/uploads/close/route.ts",
    "app/api/research/messages/route.ts",
  ];

  it.each(authenticatedRoutes)("finalizes successful responses in %s", (file) => {
    const source = readFileSync(join(process.cwd(), file), "utf8");

    expect(source).toContain("requireApiUser(");
    expect(source).toContain("finalizeResponse");
  });
});

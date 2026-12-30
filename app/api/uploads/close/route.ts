import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { closeUploads } from "@/src/features/documents/server/pending-uploads";
import { MAX_SOURCE_UPLOAD_BATCH } from "@/src/features/research/domain/limits";
import { requireApiUser } from "@/src/server/guards/require-api-user";

export const maxDuration = 300;

const inputSchema = z.object({
  uploadIds: z.array(z.string().min(1).max(80)).min(1).max(MAX_SOURCE_UPLOAD_BATCH),
});

/**
 * Close uploads the browser gave up on. A route and not a server action, so that
 * it can be called while the page closes. The answer never says which ids were
 * real, or whose.
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });
  if (!auth.ok) return auth.response;
  const { appUser, finalizeResponse } = auth;

  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return finalizeResponse(NextResponse.json({ message: "Send a JSON request." }, { status: 415 }));
  }
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return finalizeResponse(NextResponse.json({ message: "Malformed request." }, { status: 400 }));
  }

  await closeUploads(appUser.id, input.data.uploadIds);
  return finalizeResponse(new NextResponse(null, { status: 204 }));
}

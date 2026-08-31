import { type NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { applyResponseCookies } from "@/src/lib/supabase/route-handler";
import { readUsageSnapshot, sweepExpiredReservations } from "@/src/features/usage/server/period";

/**
 * The signed-in user's own AI allowance for today.
 *
 * Authenticates itself rather than leaning on proxy.ts, whose matcher excludes
 * /api entirely. The check is `requireApiUser` rather than a hand-written
 * preamble, which is what it used to be here and in five other routes.
 *
 * Orphaned holds are swept on the way through, which is what stops a crashed
 * turn from tying up part of the day until midnight.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });

  if (!auth.ok) {
    return auth.response;
  }

  const { appUser } = auth;

  await sweepExpiredReservations(appUser.id);

  const usage = await readUsageSnapshot({
    userId: appUser.id,
    timeZone: appUser.timeZone,
  });

  return applyResponseCookies(
    auth.response,
    NextResponse.json(usage, {
      // A cached allowance is a wrong allowance.
      headers: { "cache-control": "no-store" },
    }),
  );
}

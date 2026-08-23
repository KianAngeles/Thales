import { NextResponse } from "next/server";
import { getAppUserByAuthId } from "@/app/_lib/auth/users";
import { readUsageSnapshot, sweepExpiredReservations } from "@/app/_lib/usage/period";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";

/**
 * The signed-in user's own AI allowance for today.
 *
 * Authenticates itself rather than leaning on proxy.ts, whose matcher
 * excludes /api entirely — the same reason the study-partner routes do their
 * own check. Orphaned holds are swept on the way through, which is what
 * stops a crashed turn from tying up part of the day until midnight.
 */
export async function GET() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ message: "Not authenticated." }, { status: 401 });
  }

  const appUser = await getAppUserByAuthId(user.id);

  if (!appUser || !appUser.onboardingCompleted) {
    return NextResponse.json(
      { message: "Account setup is not complete." },
      { status: 403 },
    );
  }

  await sweepExpiredReservations(appUser.id);

  const usage = await readUsageSnapshot({
    userId: appUser.id,
    timeZone: appUser.timeZone,
  });

  return NextResponse.json(usage, {
    // A cached allowance is a wrong allowance.
    headers: { "cache-control": "no-store" },
  });
}

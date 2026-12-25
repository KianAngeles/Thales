import "server-only";

import { createClient } from "@supabase/supabase-js";
import { env } from "@/src/lib/config/env";
import { supabaseUrl } from "@/src/lib/config/public-env";

// The service role key bypasses RLS and can act on any user, so this client is
// kept apart from the two that carry a session and is never constructed on a
// path that does not need it. Two uses today: deleting the Supabase auth user,
// which `auth.admin` is the only API for, and students' PDFs: one-time upload
// addresses, and adding or removing any file, which their own sessions can't do.
//
// The key is optional in `config/env.ts` for the same reason it is checked
// rather than asserted here: without it, uploads and account deletion are
// refused, and other deletions succeed but leave their files in storage. Every
// other feature is session-scoped, so failing startup would be the wrong trade.

const serviceRoleKey = env.supabaseServiceRoleKey;

/** Whether account deletion can work at all, for the UI to read before offering it. */
export function isSupabaseAdminConfigured() {
  return Boolean(serviceRoleKey);
}

/**
 * An admin client, or null when no service role key is configured.
 *
 * Returns null rather than throwing so the caller has to decide what to tell
 * the user, which is the only place that knows what they were trying to do.
 */
export function createSupabaseAdminClient() {
  if (!serviceRoleKey) {
    return null;
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      // No cookies, no refresh loop: this client exists for the length of one
      // server call and must never be mistaken for the user's own session.
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

import { z } from "zod";

// Configuration that is safe in a browser bundle, and only that.
//
// Split from `env.ts` rather than flagged inside it, because the split is the
// safety property: `env.ts` is `server-only` and cannot be imported here, so
// there is no arrangement of imports that leaks a secret into a client bundle
// through this file. A single module with a "public" section would rely on
// nobody reading the wrong export.
//
// Every value is read through a literal `process.env.NEXT_PUBLIC_*` reference.
// Next inlines those at build time by matching the text, so a computed lookup
// like `process.env[key]` would silently become undefined in the browser.

const requiredUrl = z.string().min(1).url();
const requiredKey = z.string().min(1);

const parsed = z
  .object({
    supabaseUrl: requiredUrl,
    supabaseAnonKey: requiredKey,
    siteUrl: z.string().url().optional(),
    googleAuthFlag: z.boolean(),
  })
  .safeParse({
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL || undefined,
    googleAuthFlag: process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH === "true",
  });

if (!parsed.success) {
  // Thrown at import, exactly as the module this replaced did. Failing at
  // startup is the point: a missing Supabase URL discovered at the first
  // sign-in attempt is a much worse way to learn about it.
  throw new Error(
    "Supabase environment variables are missing or malformed. Check NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.",
  );
}

export const publicEnv = parsed.data;

// Named exports kept for the call sites that read them directly.
export const supabaseUrl = parsed.data.supabaseUrl;
export const supabaseAnonKey = parsed.data.supabaseAnonKey;

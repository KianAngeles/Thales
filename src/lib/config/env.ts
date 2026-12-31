import "server-only";

import { z } from "zod";

// Every server-side environment variable, read and checked in one place.
//
// Before this module they were read from nine scattered files, mostly without
// validation, so a missing key surfaced at the call site — a failed generation
// or a broken upload — rather than at startup.
//
// The required/optional split is deliberate and mirrors what the app already
// does rather than tightening it. `DATABASE_URL` throws because nothing works
// without it. Every provider key is optional because the app is designed to run
// with some of them missing: the AI chain skips a provider it has no key for,
// and Google sign-in hides itself. Making those required here would break a
// working local setup for no reason.
//
// `server-only` is what makes the split with `public-env.ts` meaningful:
// importing this from a client component is a build error, not a code review
// note.

const optionalString = z.string().trim().min(1).optional();

const GEMINI_DAILY_REQUESTS = 450;
const GEMINI_SCANNED_RESERVE = 30;

/** A whole number. A wrong value must not stop the app, so it is logged and the default used. */
const wholeNumber = (name: string, fallback: number, minimum: number) =>
  z.string().trim().optional().transform((value) => {
    if (!value) return fallback;
    // Nine digits at most, which still fits a database integer.
    if (/^\d{1,9}$/.test(value) && Number(value) >= minimum) return Number(value);

    console.error(`[env] ${name} must be a whole number of ${minimum} or more. Using ${fallback}.`);
    return fallback;
  });

const schema = z.object({
  databaseUrl: z.string().min(1, "DATABASE_URL is not set."),

  supabaseServiceRoleKey: optionalString,
  supabaseStorageBucket: z.string().trim().min(1).default("documents"),
  rateLimitHmacKey: optionalString,

  geminiApiKey: optionalString,
  geminiSummaryModel: optionalString,
  geminiFlashcardModel: optionalString,
  geminiQuizModel: optionalString,
  geminiChatModel: optionalString,
  geminiResearchModel: optionalString,
  // Google's free AI allows 500 requests a day for all of Thales (and 15, or
  // 250,000 tokens, a minute): how many to use, how many one student may use,
  // and how many of the day's last ones are only for PDFs no other AI can read.
  geminiDailyRequests: wholeNumber("GEMINI_DAILY_REQUESTS", GEMINI_DAILY_REQUESTS, 1),
  geminiStudentRequests: wholeNumber("GEMINI_STUDENT_REQUESTS", 40, 1),
  geminiScannedReserve: wholeNumber("GEMINI_SCANNED_RESERVE", GEMINI_SCANNED_RESERVE, 0),

  groqApiKey: optionalString,
  groqChatModel: optionalString,
  groqStructuredModel: optionalString,
  // The largest single request Groq accepts. The free tier refuses anything
  // above its tokens-per-minute cap; a paid tier raises it.
  groqMaxRequestTokens: z.coerce.number().int().positive().optional(),

  openrouterApiKey: optionalString,
  openrouterChatModel: optionalString,
  openrouterStructuredModel: optionalString,

  openAlexApiKey: optionalString,
  semanticScholarApiKey: optionalString,
  scholarContactEmail: z.string().trim().pipe(z.email()).optional(),

  googleClientId: optionalString,
  googleClientSecret: optionalString,

  // Who may use Thales. Any text passes, so a bad value can't stop the app.
  inviteOnly: z.string().trim().toLowerCase().optional(),
  ownerEmail: z.string().trim().toLowerCase().optional(),

  // Where problem reports are emailed. Without all four, they are only saved.
  // Any text passes here too.
  cloudflareAccountId: z.string().trim().optional(),
  cloudflareEmailToken: z.string().trim().optional(),
  reportFromEmail: z.string().trim().optional(),
  reportToEmail: z.string().trim().optional(),
}).transform((values) => {
  if (values.geminiScannedReserve < values.geminiDailyRequests) return values;

  // Nothing would be left for ordinary work. The day's number stands, so a day
  // set low by hand can't turn into the much higher default.
  const geminiScannedReserve = GEMINI_SCANNED_RESERVE < values.geminiDailyRequests ? GEMINI_SCANNED_RESERVE : 0;

  console.error(
    `[env] GEMINI_SCANNED_RESERVE must be lower than GEMINI_DAILY_REQUESTS (${values.geminiDailyRequests}). Using ${geminiScannedReserve}.`,
  );
  return { ...values, geminiScannedReserve };
});

const parsed = schema.safeParse({
  databaseUrl: process.env.DATABASE_URL,

  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  supabaseStorageBucket: process.env.SUPABASE_STORAGE_BUCKET,
  rateLimitHmacKey: process.env.RATE_LIMIT_HMAC_KEY,

  geminiApiKey: process.env.GEMINI_API_KEY,
  geminiSummaryModel: process.env.GEMINI_SUMMARY_MODEL,
  geminiFlashcardModel: process.env.GEMINI_FLASHCARD_MODEL,
  geminiQuizModel: process.env.GEMINI_QUIZ_MODEL,
  geminiChatModel: process.env.GEMINI_CHAT_MODEL,
  geminiResearchModel: process.env.GEMINI_RESEARCH_MODEL,
  geminiDailyRequests: process.env.GEMINI_DAILY_REQUESTS,
  geminiStudentRequests: process.env.GEMINI_STUDENT_REQUESTS,
  geminiScannedReserve: process.env.GEMINI_SCANNED_RESERVE,

  groqApiKey: process.env.GROQ_API_KEY,
  groqChatModel: process.env.GROQ_CHAT_MODEL,
  groqStructuredModel: process.env.GROQ_STRUCTURED_MODEL,
  groqMaxRequestTokens: process.env.GROQ_MAX_REQUEST_TOKENS?.trim() || undefined,

  openrouterApiKey: process.env.OPENROUTER_API_KEY,
  openrouterChatModel: process.env.OPENROUTER_CHAT_MODEL,
  openrouterStructuredModel: process.env.OPENROUTER_STRUCTURED_MODEL,

  openAlexApiKey: process.env.OPENALEX_API_KEY,
  semanticScholarApiKey: process.env.SEMANTIC_SCHOLAR_API_KEY,
  scholarContactEmail: process.env.SCHOLAR_CONTACT_EMAIL,

  googleClientId: process.env.GOOGLE_CLIENT_ID,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,

  inviteOnly: process.env.INVITE_ONLY,
  ownerEmail: process.env.OWNER_EMAIL,

  cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  cloudflareEmailToken: process.env.CLOUDFLARE_EMAIL_TOKEN,
  reportFromEmail: process.env.REPORT_FROM_EMAIL,
  reportToEmail: process.env.REPORT_TO_EMAIL,
});

if (!parsed.success) {
  const missing = parsed.error.issues
    .map((issue) => issue.path.join("."))
    .join(", ");

  throw new Error(`Server environment is not configured: ${missing}`);
}

export const env = parsed.data;

/** Whether the app is running outside production, for dev-only branches. */
export const isProduction = process.env.NODE_ENV === "production";

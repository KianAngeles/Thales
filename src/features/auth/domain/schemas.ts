import { z } from "zod";

// The credential rules, as schemas rather than a hand-written cascade of ifs.
//
// The rules and every message are carried over exactly as they were. This
// changes where validation is declared, not what it accepts — a refactor that
// quietly tightened the sign-in form would lock out accounts whose passwords
// predate the new rule.
//
// Client-safe on purpose: these schemas describe a shape, not a secret, and
// keeping them in domain/ means the form could validate against the same
// definition the action enforces rather than a second copy that drifts.

/**
 * Deliberately not `z.string().email()`.
 *
 * Zod's email check is stricter than the pattern this app has been accepting,
 * and swapping one for the other would start rejecting addresses that already
 * have accounts. The original regex is kept verbatim; tightening it is a
 * product decision, not a side effect of introducing a validation library.
 */
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const MAX_EMAIL_CHARACTERS = 254;
export const MAX_EMAIL_BYTES = 512;
export const MAX_PASSWORD_CHARACTERS = 1_024;
export const MAX_PASSWORD_BYTES = 2_048;

const utf8 = new TextEncoder();

function isWithinUtf8ByteLimit(value: string, maxBytes: number) {
  // UTF-8 is never shorter than a JavaScript string's UTF-16 code-unit count.
  // This guard avoids allocating another attacker-sized buffer just to reject
  // an already oversized ASCII submission.
  return value.length <= maxBytes && utf8.encode(value).byteLength <= maxBytes;
}

function boundedCredential(
  field: "Email" | "Password",
  maxCharacters: number,
  maxBytes: number,
) {
  return z
    .string()
    .max(maxCharacters, `${field} is too long.`)
    .refine((value) => isWithinUtf8ByteLimit(value, maxBytes), {
      message: `${field} is too long.`,
    });
}

const email = boundedCredential(
  "Email",
  MAX_EMAIL_CHARACTERS,
  MAX_EMAIL_BYTES,
)
  // Bound the submitted value before normalizing it. Otherwise a request can
  // hide an arbitrarily large allocation in whitespace that `trim()` removes.
  .transform((value) => value.trim().toLowerCase())
  .pipe(
    z
      .string()
      .min(1, "Email is required.")
      .regex(emailPattern, "Enter a valid email address."),
  );

/** Matches the minimum the account settings dialog enforces. */
export const MIN_PASSWORD_LENGTH = 8;

export const signInSchema = z.object({
  email,
  // No length rule on sign-in. An existing password shorter than the current
  // minimum must still be able to get its owner in — the place to require the
  // longer one is signup and the change-password dialog, not the door.
  password: boundedCredential(
    "Password",
    MAX_PASSWORD_CHARACTERS,
    MAX_PASSWORD_BYTES,
  ).min(1, "Password is required."),
});

export const signUpSchema = z.object({
  email,
  password: boundedCredential(
    "Password",
    MAX_PASSWORD_CHARACTERS,
    MAX_PASSWORD_BYTES,
  )
    .min(1, "Password is required.")
    .min(
      MIN_PASSWORD_LENGTH,
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    ),
});

export type CredentialFieldErrors = {
  email?: string;
  password?: string;
};

/**
 * Flattens a Zod failure into the `fieldErrors` shape the auth forms already
 * render, keeping only the first message per field the way the hand-written
 * cascade did.
 */
export function toCredentialFieldErrors(
  error: z.ZodError<{ email: string; password: string }>,
): CredentialFieldErrors {
  const fieldErrors: CredentialFieldErrors = {};

  for (const issue of error.issues) {
    const field = issue.path[0];

    if ((field === "email" || field === "password") && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }

  return fieldErrors;
}

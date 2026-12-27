// The banner the auth pages show above the form.
//
// Split out of what is now `src/server/auth/google-config.ts`, which reads
// `GOOGLE_CLIENT_SECRET`. These two lived in one module because both were "the
// Google auth file", and the consequence was a client component —
// `auth-form-shell.tsx` — importing from a module that reads a secret. It was
// `import type`, so nothing ever leaked, but the module's shape was what forced
// the boundary crossing in the first place.
//
// Nothing here touches the environment, so a client component can import it
// without qualification, and `google-config.ts` can be `server-only`.

export type AuthNotice = {
  tone: "success" | "warning";
  message: string;
};

export const inviteOnlyMessage =
  "Thales is invite-only for now. Ask the person who shared it with you for an invite.";

/** For a signed-in student whose open page is older than the terms they must agree to. */
export const agreeFirstMessage =
  "Agree to the terms to keep using Thales. Reload this page.";

/**
 * Turns a `?notice=` value into something a person can read.
 *
 * Unknown values return undefined rather than a generic banner: the query
 * string is user-editable, and echoing an unrecognised value back as a message
 * is how a page starts rendering text an attacker chose.
 */
export function getAuthNotice(notice?: string): AuthNotice | undefined {
  switch (notice) {
    case "check-email":
      return {
        tone: "success",
        message:
          "Your account was created. If email confirmation is enabled, confirm your email first, then sign in.",
      };
    case "google-unavailable":
      return {
        tone: "warning",
        message: "Google sign-in is not enabled yet in this environment.",
      };
    case "google-failed":
      return {
        tone: "warning",
        message:
          "Google sign-in could not be completed. Try again after provider setup is finished.",
      };
    case "google-link-review":
      return {
        tone: "warning",
        message:
          "A user with this email already exists. Review provider linking before enabling automatic Google account linking for that account.",
      };
    case "invite-only":
      return { tone: "warning", message: inviteOnlyMessage };
    case "terms-changed":
      return {
        tone: "warning",
        message:
          "The terms changed after you opened this page. Please read them and tick the boxes again.",
      };
    case "file-unavailable":
      return {
        tone: "warning",
        message: "That PDF can't be opened right now. Try again in a moment.",
      };
    case "account-deleted":
      return {
        tone: "success",
        message:
          "Your account and everything in it have been deleted. Signing up again starts from nothing.",
      };
    default:
      return undefined;
  }
}

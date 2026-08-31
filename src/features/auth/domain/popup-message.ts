/**
 * The `postMessage` type the Google sign-in popup sends to the window that
 * opened it.
 *
 * A one-constant module on purpose. It is the only part of the popup flow both
 * sides need to agree on: the server renders a page that posts this type, and
 * `auth-form-shell.tsx` in the browser listens for it. Everything else about
 * that flow — building the response, escaping the payload — is server code and
 * stays in `src/server/auth/google-popup.ts`, which imports `next/server`.
 *
 * Split for the same reason as `notices.ts`: a client component was importing
 * from a server module to get one string.
 */
export const googleAuthPopupMessageType = "thales:google-auth:complete";

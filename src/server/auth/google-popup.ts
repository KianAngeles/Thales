import "server-only";

import { NextResponse } from "next/server";
import { applyResponseCookies } from "@/src/lib/supabase/route-handler";
import { googleAuthPopupMessageType } from "@/src/features/auth/domain/popup-message";

// Builds the page the OAuth popup lands on. The message type it posts is
// shared with the browser listener and lives in the feature's domain folder,
// because this module imports `next/server` and must never reach a client
// bundle to hand over one string.

type GoogleAuthPopupPayload = {
  redirectTo: string;
};

function escapeJsonForHtml(value: string) {
  return value
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export function isGooglePopupFlow(popup: string | null | undefined) {
  return popup === "1";
}

export function createGoogleAuthPopupResponse({
  response,
  redirectTo,
}: {
  response: NextResponse;
  redirectTo: string;
}) {
  const payload: GoogleAuthPopupPayload = {
    redirectTo,
  };

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Completing Google sign-in</title>
  </head>
  <body>
    <script>
      (() => {
        const payload = ${escapeJsonForHtml(JSON.stringify(payload))};
        const message = {
          type: "${googleAuthPopupMessageType}",
          ...payload,
        };

        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(message, window.location.origin);
          window.close();
        }

        window.location.replace(payload.redirectTo);
      })();
    </script>
  </body>
</html>`;

  return applyResponseCookies(
    response,
    new NextResponse(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    }),
  );
}

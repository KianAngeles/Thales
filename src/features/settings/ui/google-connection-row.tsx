"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { unlinkGoogleAction } from "@/src/features/settings/actions/account";
import { SettingsRow } from "@/src/features/settings/ui/settings-primitives";
import { Button } from "@/src/ui/button";
import { useToast } from "@/src/ui/toast-context";

// Connecting is a full navigation, not an action: linking bounces through
// Google and back, so it has to be a real page load rather than a fetch. That
// round trip is also why this row reads its own result out of the URL — the
// route handler that sends you to Google has no other way to say what happened
// by the time you land back here.

const NOTICES: Record<string, { tone: "success" | "error"; message: string }> = {
  "google-linked": {
    tone: "success",
    message: "Google is connected to your account.",
  },
  "google-unavailable": {
    tone: "error",
    message: "Google sign-in is not enabled in this environment.",
  },
  "google-link-unavailable": {
    tone: "error",
    message:
      "Google could not be connected. Manual account linking may be turned off for this project.",
  },
};

export function GoogleConnectionRow({
  googleEmail,
  identityCount,
  enabled,
}: {
  /** The address of the linked Google account, or null when none is linked. */
  googleEmail: string | null;
  /** How many ways into this account exist, Google included. */
  identityCount: number;
  /** Whether Google is configured for this deployment at all. */
  enabled: boolean;
}) {
  const { show } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const notice = searchParams.get("notice");
  // The toast is a side effect of arriving at a URL, so it has to fire once per
  // arrival rather than once per render.
  const announced = useRef<string | null>(null);

  useEffect(() => {
    if (!notice || announced.current === notice) {
      return;
    }

    announced.current = notice;

    const announcement = NOTICES[notice];

    if (announcement) {
      show(announcement);
    }

    // Leave the address clean, so a refresh or a shared link does not replay a
    // result from someone else's round trip.
    router.replace("/settings");
  }, [notice, router, show]);

  function disconnect() {
    startTransition(async () => {
      const result = await unlinkGoogleAction();

      if (result.message) {
        show({ tone: "error", message: result.message });
        return;
      }

      show({ tone: "success", message: "Google disconnected." });
    });
  }

  if (!enabled) {
    return (
      <SettingsRow
        label="Connected accounts"
        description="Google sign-in is not enabled in this environment, so there is nothing to connect yet."
        control={
          <Button variant="secondary" size="sm" disabled>
            Connect Google
          </Button>
        }
      />
    );
  }

  if (googleEmail) {
    const isOnlyWayIn = identityCount < 2;

    return (
      <SettingsRow
        label="Connected accounts"
        description={
          isOnlyWayIn
            ? `Connected as ${googleEmail}. It is the only way into this account, so it cannot be disconnected until you set a password.`
            : `Connected as ${googleEmail}. You can also sign in with your email and password.`
        }
        control={
          <Button
            variant="secondary"
            size="sm"
            disabled={pending || isOnlyWayIn}
            onClick={disconnect}
          >
            {pending ? "Disconnecting…" : "Disconnect"}
          </Button>
        }
      />
    );
  }

  return (
    <SettingsRow
      label="Connected accounts"
      description="Sign in with Google alongside your email and password. It has to be a Google account with this same email address."
      control={
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => {
            // Held from the click until the browser leaves, so the button does
            // not sit there looking unpressed during the redirect.
            setBusy(true);
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- OAuth must navigate the browser to the route handler, not fetch an RSC transition
            window.location.href = "/api/auth/google/link";
          }}
        >
          {busy ? "Opening Google…" : "Connect Google"}
        </Button>
      }
    />
  );
}

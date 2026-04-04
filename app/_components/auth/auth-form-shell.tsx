"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import type { AuthFormState } from "@/app/_actions/auth";
import type { AuthNotice } from "@/app/_lib/auth/google";
import { googleAuthPopupMessageType } from "@/app/_lib/auth/google-popup";
import { Badge } from "@/app/_components/ui/badge";
import { Button } from "@/app/_components/ui/button";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import { Input } from "@/app/_components/ui/input";

type GoogleAuthConfig = {
  enabled: boolean;
  popupHref: string;
  redirectHref: string;
  disabledReason?: string;
};

type AuthFormShellProps = {
  title: string;
  description: string;
  submitLabel: string;
  alternateHref: string;
  alternateLabel: string;
  alternateText: string;
  action: (
    state: AuthFormState,
    formData: FormData,
  ) => Promise<AuthFormState>;
  notice?: AuthNotice;
  next?: string;
  googleAuth?: GoogleAuthConfig;
};

const noticeToneClassNames: Record<NonNullable<AuthNotice["tone"]>, string> = {
  success: "border-success/15 bg-success/10 text-success",
  warning: "border-warning/15 bg-warning/10 text-warning",
};

export function AuthFormShell({
  title,
  description,
  submitLabel,
  alternateHref,
  alternateLabel,
  alternateText,
  action,
  notice,
  next,
  googleAuth,
}: AuthFormShellProps) {
  const [state, formAction, pending] = useActionState(action, {});
  const [googlePending, setGooglePending] = useState(false);
  const [googleMessage, setGoogleMessage] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) {
        return;
      }

      const data = event.data as
        | {
            type?: string;
            redirectTo?: string;
          }
        | undefined;

      if (
        data?.type !== googleAuthPopupMessageType ||
        typeof data.redirectTo !== "string"
      ) {
        return;
      }

      setGooglePending(false);
      setGoogleMessage(null);

      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }

      popupRef.current = null;
      window.location.assign(data.redirectTo);
    }

    window.addEventListener("message", handleMessage);

    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, []);

  useEffect(() => {
    if (!googlePending) {
      return;
    }

    const intervalId = window.setInterval(() => {
      if (popupRef.current && !popupRef.current.closed) {
        return;
      }

      popupRef.current = null;
      setGooglePending(false);
      setGoogleMessage("Google sign-in was closed before completion.");
    }, 400);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [googlePending]);

  function openGooglePopup() {
    if (!googleAuth?.enabled) {
      return;
    }

    setGoogleMessage(null);

    const width = 560;
    const height = 720;
    const left = Math.max(window.screenX + (window.outerWidth - width) / 2, 0);
    const top = Math.max(window.screenY + (window.outerHeight - height) / 2, 0);
    const features = [
      "popup=yes",
      `width=${width}`,
      `height=${height}`,
      `left=${Math.round(left)}`,
      `top=${Math.round(top)}`,
      "resizable=yes",
      "scrollbars=yes",
    ].join(",");
    const popup = window.open(
      googleAuth.popupHref,
      "thales-google-auth",
      features,
    );

    if (!popup) {
      window.location.assign(googleAuth.redirectHref);
      return;
    }

    popupRef.current = popup;
    popup.focus();
    setGooglePending(true);
  }

  return (
    <Card className="w-full max-w-xl rounded-[32px] p-8 sm:p-10">
      <Badge tone="primary">Workspace access</Badge>
      <CardTitle className="mt-6 text-4xl">{title}</CardTitle>
      <CardDescription className="mt-3 max-w-lg text-base">
        {description}
      </CardDescription>
      <div className="mt-6 flex flex-wrap gap-2">
        <Badge tone="neutral">Private documents</Badge>
        <Badge tone="neutral">Saved outputs</Badge>
        <Badge tone="neutral">Persistent chat</Badge>
      </div>

      {notice ? (
        <div
          className={[
            "mt-6 rounded-2xl border px-4 py-3 text-sm",
            noticeToneClassNames[notice.tone],
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {notice.message}
        </div>
      ) : null}

      {state?.message ? (
        <div className="mt-6 rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      {googleMessage ? (
        <div className="mt-6 rounded-2xl border border-warning/15 bg-warning/10 px-4 py-3 text-sm text-warning">
          {googleMessage}
        </div>
      ) : null}

      {googleAuth ? (
        <div className="mt-8">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="w-full gap-3 rounded-[18px]"
            disabled={pending || googlePending || !googleAuth.enabled}
            onClick={openGooglePopup}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full border border-primary/15 bg-primary/10 text-xs font-semibold text-primary">
              G
            </span>
            {googlePending ? "Waiting for Google..." : "Continue with Google"}
          </Button>
          <p className="mt-3 text-sm leading-7 text-muted">
            {googleAuth.enabled
              ? "Google OAuth opens in a separate window and returns to this page when the session is ready."
              : googleAuth.disabledReason}
          </p>
          <div className="mt-6 flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            <span className="h-px flex-1 bg-border" />
            Or continue with email
            <span className="h-px flex-1 bg-border" />
          </div>
        </div>
      ) : null}

      <form action={formAction} className="mt-8 space-y-4">
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <label className="block space-y-2">
          <span className="text-sm font-semibold text-foreground">Email</span>
          <Input type="email" name="email" placeholder="name@university.edu" />
          {state?.fieldErrors?.email ? (
            <span className="text-sm text-error">{state.fieldErrors.email}</span>
          ) : null}
        </label>
        <label className="block space-y-2">
          <span className="text-sm font-semibold text-foreground">Password</span>
          <Input
            type="password"
            name="password"
            placeholder="Enter your password"
          />
          {state?.fieldErrors?.password ? (
            <span className="text-sm text-error">
              {state.fieldErrors.password}
            </span>
          ) : null}
        </label>
        <Button className="mt-2 w-full" size="lg" type="submit" disabled={pending}>
          {pending ? "Working..." : submitLabel}
        </Button>
      </form>

      <div className="mt-5 rounded-2xl border border-primary/15 bg-primary/8 px-4 py-3 text-sm text-muted">
        Email and password submit through App Router server actions, while OAuth
        returns through the same protected workspace flow. Authentication stays
        separate from document and study data ownership.
      </div>

      <p className="mt-6 text-sm text-muted">
        {alternateText}{" "}
        <Link href={alternateHref} className="font-semibold text-primary">
          {alternateLabel}
        </Link>
      </p>
    </Card>
  );
}

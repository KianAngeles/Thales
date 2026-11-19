"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { AuthFormState } from "@/src/features/auth/actions/auth";
import type { AuthNotice } from "@/src/features/auth/domain/notices";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { Badge } from "@/src/ui/badge";
import { Button, buttonVariants } from "@/src/ui/button";
import { Card, CardDescription, CardTitle } from "@/src/ui/card";
import { Input } from "@/src/ui/input";

type GoogleAuthConfig = {
  enabled: boolean;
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

      <NoticeToast notice={notice} />

      {state?.message ? (
        <div className="mt-6 rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      {googleAuth ? (
        <div className="mt-8">
          <a
            href={googleAuth.enabled && !pending ? googleAuth.redirectHref : undefined}
            role="link"
            aria-disabled={pending || !googleAuth.enabled}
            tabIndex={pending || !googleAuth.enabled ? -1 : undefined}
            className={buttonVariants({
              variant: "secondary",
              size: "lg",
              className: "w-full gap-3 rounded-[18px] aria-disabled:cursor-not-allowed aria-disabled:opacity-55",
            })}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full border border-primary/15 bg-primary/10 text-xs font-semibold text-primary">
              G
            </span>
            Continue with Google
          </a>
          <p className="mt-3 text-sm leading-7 text-muted">
            {googleAuth.enabled
              ? "Continue to Google in this tab, then return to your workspace after signing in."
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

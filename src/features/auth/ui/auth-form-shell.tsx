"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { AuthFormState } from "@/src/features/auth/actions/auth";
import type { AuthNotice } from "@/src/features/auth/domain/notices";
import { LegalLinks } from "@/src/features/legal/ui/legal-links";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { Button, buttonVariants } from "@/src/ui/button";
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
  /** No email form, and no way to make an account by email. */
  googleOnly?: boolean;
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
  googleOnly = false,
}: AuthFormShellProps) {
  const [state, formAction, pending] = useActionState(action, {});

  return (
    <div className="w-full max-w-[380px]">
      <h1 className="text-title font-semibold text-foreground">{title}</h1>
      <p className="mt-1.5 text-ui text-muted">{description}</p>

      <NoticeToast notice={notice} />

      {state?.message ? (
        <p role="alert" className="mt-5 rounded-panel border border-warning/45 px-3.5 py-2.5 text-ui text-warning">
          {state.message}
        </p>
      ) : null}

      {googleAuth ? (
        <div className="mt-6">
          <a
            href={googleAuth.enabled && !pending ? googleAuth.redirectHref : undefined}
            role="link"
            aria-disabled={pending || !googleAuth.enabled}
            tabIndex={pending || !googleAuth.enabled ? -1 : undefined}
            className={buttonVariants({
              variant: "secondary",
              size: "lg",
              className: "w-full gap-2.5 aria-disabled:cursor-not-allowed aria-disabled:opacity-55",
            })}
          >
            <span aria-hidden="true" className="flex size-5 items-center justify-center rounded-full border border-border-stronger text-label font-semibold text-foreground">
              G
            </span>
            Continue with Google
          </a>
          {googleAuth.enabled ? null : (
            <p className="mt-2 text-meta text-faint">{googleAuth.disabledReason}</p>
          )}
          {googleOnly ? null : (
            <div className="mt-5 flex items-center gap-3 text-meta text-faint">
              <span aria-hidden="true" className="h-px flex-1 bg-border" />
              or with email
              <span aria-hidden="true" className="h-px flex-1 bg-border" />
            </div>
          )}
        </div>
      ) : null}

      {googleOnly ? null : (
        <>
          <form action={formAction} className={googleAuth ? "mt-5 space-y-3.5" : "mt-6 space-y-3.5"}>
            {next ? <input type="hidden" name="next" value={next} /> : null}
            <label className="block space-y-1.5">
              <span className="text-meta font-medium text-foreground">Email</span>
              <Input type="email" name="email" autoComplete="email" placeholder="name@university.edu" />
              {state?.fieldErrors?.email ? (
                <span className="text-meta text-warning">{state.fieldErrors.email}</span>
              ) : null}
            </label>
            <label className="block space-y-1.5">
              <span className="text-meta font-medium text-foreground">Password</span>
              <Input
                type="password"
                name="password"
                autoComplete={submitLabel === "Sign in" ? "current-password" : "new-password"}
                placeholder="Enter your password"
              />
              {state?.fieldErrors?.password ? (
                <span className="text-meta text-warning">
                  {state.fieldErrors.password}
                </span>
              ) : null}
            </label>
            <Button className="mt-1 w-full" size="lg" type="submit" disabled={pending}>
              {pending ? "Working…" : submitLabel}
            </Button>
          </form>

          <p className="mt-6 text-ui text-muted">
            {alternateText}{" "}
            <Link href={alternateHref} className="font-medium text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground">
              {alternateLabel}
            </Link>
          </p>
        </>
      )}

      <p className="mt-6 text-meta text-faint">
        <LegalLinks />
      </p>
    </div>
  );
}

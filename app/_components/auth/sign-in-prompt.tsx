"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Dialog } from "@/app/_components/ui/dialog";

// The app shell is browsable signed out, so anything that would write asks for
// a sign-in here instead of failing.
//
// This is a courtesy, never the security boundary: every server action already
// refuses anonymous callers on its own, and the chat routes return 401. If this
// prompt were bypassed entirely the server would still say no.

type SignInPromptContextValue = {
  signedIn: boolean;
  /**
   * Runs `action` when signed in; otherwise opens the prompt and returns false,
   * so callers can skip their own optimistic updates.
   */
  requireAuth: (action?: () => void) => boolean;
  promptSignIn: (reason?: string) => void;
};

const SignInPromptContext = createContext<SignInPromptContextValue | null>(null);

export function useSignInPrompt() {
  const value = useContext(SignInPromptContext);

  if (!value) {
    throw new Error("useSignInPrompt must be used inside SignInPromptProvider");
  }

  return value;
}

export function SignInPromptProvider({
  signedIn,
  children,
}: {
  signedIn: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [reason, setReason] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const promptSignIn = useCallback((nextReason?: string) => {
    setReason(nextReason ?? null);
    setOpen(true);
  }, []);

  const requireAuth = useCallback(
    (action?: () => void) => {
      if (!signedIn) {
        promptSignIn();
        return false;
      }

      action?.();
      return true;
    },
    [signedIn, promptSignIn],
  );

  const value = useMemo(
    () => ({ signedIn, requireAuth, promptSignIn }),
    [signedIn, requireAuth, promptSignIn],
  );

  // Both links navigate rather than signing in on the spot. An inline sign-in
  // that stayed put would leave the reader looking at the same empty page,
  // since the data it needs is fetched on the server.
  const next = encodeURIComponent(pathname);

  return (
    <SignInPromptContext.Provider value={value}>
      {children}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Sign in to continue"
        description={
          reason ??
          "You can look around without an account. Saving documents, decks and quizzes needs one."
        }
      >
        <div className="grid gap-3">
          <Link
            href={`/login?next=${next}`}
            className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
          >
            Sign in
          </Link>
          <Link
            href={`/signup?next=${next}`}
            className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
          >
            Create an account
          </Link>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-sm font-semibold text-muted hover:text-foreground"
          >
            Keep looking around
          </button>
        </div>
      </Dialog>
    </SignInPromptContext.Provider>
  );
}

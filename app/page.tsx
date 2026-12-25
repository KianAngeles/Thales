import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";
import { LandingPage } from "@/src/features/landing/ui/landing-page";
import { createLogger } from "@/src/lib/logger";
import { getCurrentUserState } from "@/src/server/auth/session";

const log = createLogger("home");
const title = "Thales: watch a PDF become a study session";
const description = "Thales turns your own reading into flashcards, quizzes, answers and a cited draft.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  openGraph: { title, description, type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

// With Supabase down, an expired sign-in is tried again for most of a minute.
const CHECK_LIMIT_MS = 3_000;

/** Fails when the check takes too long. One that fails later is ignored. */
async function isSignedInStudent() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The sign-in check took too long.")), CHECK_LIMIT_MS);
  });

  try {
    return Boolean((await Promise.race([getCurrentUserState(), limit]))?.appUser);
  } finally {
    clearTimeout(timer);
  }
}

// The public home page. A signed-in student goes straight into the app; a
// refused one stays here, so this and the sign-in page can't bounce them
// between each other.
//
// Reading the sign-in reads cookies, which keeps this page dynamic, so what a
// visitor got is never served to a student.
//
// Deliberately outside the (app) route group: the app shell has no place here.
export default async function RootPage() {
  let signedIn = false;

  try {
    signedIn = await isSignedInStudent();
  } catch (error) {
    unstable_rethrow(error);
    // The error can name the person, so it stays out of the log.
    log.error("Could not check who is signed in, so the public page is showing.");
  }

  if (signedIn) {
    redirect("/home");
  }

  return <LandingPage />;
}

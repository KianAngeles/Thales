import type { Metadata } from "next";
import { ToastProvider } from "@/app/_components/ui/toast-context";
import { readAppearanceCookie } from "@/app/_lib/preferences/appearance-cookie";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://thales.study"),
  title: {
    default: "Thales AI Study Assistant",
    template: "%s | Thales AI Study Assistant",
  },
  description:
    "Document-centered study workspace for summaries, flashcards, quizzes, and structured academic review.",
  applicationName: "Thales AI Study Assistant",
  keywords: [
    "study assistant",
    "document ai",
    "flashcards",
    "quiz generation",
    "student productivity",
  ],
  openGraph: {
    title: "Thales AI Study Assistant",
    description:
      "Turn PDFs and study notes into structured summaries, flashcards, and quizzes.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Thales AI Study Assistant",
    description:
      "A calm, document-first study workspace for serious learners.",
  },
};

// Appearance is stamped here, on the server, from a cookie. That is what makes
// a chosen theme survive a hard reload with no flash and no blocking script in
// <head> — the first byte of HTML already carries the answer.
//
// The cost is that `cookies()` is a request-time API, so every route including
// the marketing pages renders dynamically. They fetch no data, so the render is
// cheap; a flash of the wrong theme is not.
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const appearance = await readAppearanceCookie();

  return (
    <html
      lang="en"
      className="h-full"
      // Absent for System, on purpose: globals.css guards the
      // prefers-color-scheme query with :not([data-theme]), so the attribute
      // being missing is what hands the decision back to the OS.
      data-theme={appearance.theme === "system" ? undefined : appearance.theme}
      data-density={appearance.density}
      data-reduce-motion={appearance.reduceMotion ? "true" : undefined}
    >
      <body className="min-h-full bg-background text-foreground antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}

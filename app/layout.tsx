import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ToastProvider } from "@/src/ui/toast-context";
import { readAppearanceCookie } from "@/src/features/settings/server/appearance-cookie";
import { publicEnv } from "@/src/lib/config/public-env";
import "./globals.css";

// Self-hosted by next/font at build time, so no request goes to Google from
// the browser. Exposed as CSS variables rather than a className so globals.css
// owns the stacks and their system fallbacks.
const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

// On a phone the on-screen keyboard shrinks the layout viewport rather than
// sliding over it, so the chat composer and other bottom-pinned controls in
// dvh layouts stay above the keyboard (Chrome on Android; Safari on iOS keeps
// the focused field in view on its own and ignores this).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  metadataBase: new URL(publicEnv.siteUrl ?? "http://localhost:3000"),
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
// the public home page renders dynamically. That render is cheap; a flash of the wrong theme is not.
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const appearance = await readAppearanceCookie();

  return (
    <html
      lang="en"
      className={`h-full ${geist.variable} ${geistMono.variable}`}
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

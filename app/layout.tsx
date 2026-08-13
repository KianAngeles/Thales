import type { Metadata } from "next";
import { ToastProvider } from "@/app/_components/ui/toast-context";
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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full bg-background text-foreground antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}

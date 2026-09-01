"use client";

import Link from "next/link";
import { useErrorReport } from "@/src/ui/errors/use-error-report";

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const reportId = useErrorReport(error, "global");

  return (
    <html lang="en">
      <head>
        <title>Something went wrong | Thales</title>
      </head>
      <body style={{ margin: 0, background: "#f6f3ee", color: "#142132" }}>
        <main
          role="alert"
          aria-labelledby="global-error-title"
          style={{
            minHeight: "100vh",
            display: "grid",
            placeItems: "center",
            padding: "24px",
            fontFamily: '"Segoe UI", Arial, sans-serif',
          }}
        >
          <div
            style={{
              width: "min(100%, 560px)",
              boxSizing: "border-box",
              border: "1px solid rgba(24, 38, 58, 0.14)",
              borderRadius: "28px",
              padding: "48px 32px",
              background: "#fffdf9",
              textAlign: "center",
              boxShadow: "0 24px 80px rgba(18, 28, 45, 0.08)",
            }}
          >
            <p style={{ margin: 0, color: "#1d4f86", fontWeight: 700 }}>THALES</p>
            <h1
              id="global-error-title"
              style={{ margin: "16px 0 0", fontFamily: "Georgia, serif", fontSize: 34 }}
            >
              The app could not start
            </h1>
            <p style={{ margin: "14px auto 0", maxWidth: 440, lineHeight: 1.6 }}>
              Retry the app. If the problem continues, return home and start a fresh session.
            </p>
            <div
              style={{
                marginTop: 28,
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "center",
                gap: 12,
              }}
            >
              <button
                type="button"
                onClick={retry}
                style={{
                  minHeight: 44,
                  border: 0,
                  borderRadius: 999,
                  padding: "0 22px",
                  background: "#1d4f86",
                  color: "white",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Try again
              </button>
              <Link
                href="/"
                style={{
                  minHeight: 42,
                  display: "inline-flex",
                  alignItems: "center",
                  border: "1px solid rgba(24, 38, 58, 0.16)",
                  borderRadius: 999,
                  padding: "0 22px",
                  color: "#142132",
                  fontWeight: 700,
                  textDecoration: "none",
                }}
              >
                Return home
              </Link>
            </div>
            {reportId ? (
              <p style={{ margin: "24px 0 0", color: "#5c6a7b", fontSize: 12 }}>
                Reference: {reportId}
              </p>
            ) : null}
          </div>
        </main>
      </body>
    </html>
  );
}

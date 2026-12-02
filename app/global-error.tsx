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
      <body style={{ margin: 0, background: "#ffffff", color: "#171717" }}>
        <main
          role="alert"
          aria-labelledby="global-error-title"
          style={{
            minHeight: "100vh",
            display: "grid",
            placeItems: "center",
            padding: "24px",
            fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
            fontSize: 13,
          }}
        >
          <div
            style={{
              width: "min(100%, 560px)",
              boxSizing: "border-box",
              border: "1px solid #eaeaea",
              borderRadius: "12px",
              padding: "48px 32px",
              background: "#ffffff",
              textAlign: "center",
            }}
          >
            <p style={{ margin: 0, color: "#6b6b6b", fontSize: 12, fontWeight: 500 }}>Thales</p>
            <h1
              id="global-error-title"
              style={{ margin: "8px 0 0", fontSize: 18, fontWeight: 600 }}
            >
              The app could not start
            </h1>
            <p style={{ margin: "6px auto 0", maxWidth: 440, lineHeight: 1.6, color: "#525252" }}>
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
                  minHeight: 36,
                  border: 0,
                  borderRadius: 8,
                  padding: "0 16px",
                  background: "#171717",
                  color: "#ffffff",
                  font: "inherit",
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                Try again
              </button>
              <Link
                href="/"
                style={{
                  minHeight: 34,
                  display: "inline-flex",
                  alignItems: "center",
                  border: "1px solid #e2e2e2",
                  borderRadius: 8,
                  padding: "0 16px",
                  color: "#171717",
                  fontWeight: 500,
                  textDecoration: "none",
                }}
              >
                Return home
              </Link>
            </div>
            {reportId ? (
              <p style={{ margin: "24px 0 0", color: "#6b6b6b", fontSize: 12, fontFamily: "ui-monospace, monospace" }}>
                Reference: {reportId}
              </p>
            ) : null}
          </div>
        </main>
      </body>
    </html>
  );
}

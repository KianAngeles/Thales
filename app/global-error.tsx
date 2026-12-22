"use client";

import Link from "next/link";
import { useErrorReport } from "@/src/ui/errors/use-error-report";
import { BrandSymbol } from "@/src/ui/layout/brand-symbol";

// This file replaces the root layout when it fails, so globals.css and the
// theme cookie are not available. The few Graphite values it needs are
// repeated here, light by default and dark from the system setting.
const styles = `
  .ge {
    --bg: #ffffff; --fg: #171717; --muted: #525252; --faint: #666666;
    --border: #eaeaea; --border-strong: #e2e2e2; --surface: #fafafa;
    --primary: #171717; --primary-strong: #000000; --on-primary: #ffffff;
    --ring: #737373; --brand-ribbon: #b9823a;
    color-scheme: light;
  }
  @media (prefers-color-scheme: dark) {
    .ge {
      --bg: #0a0a0a; --fg: #ededed; --muted: #a1a1a1; --faint: #8f8f8f;
      --border: #1f1f1f; --border-strong: #262626; --surface: #111111;
      --primary: #ededed; --primary-strong: #ffffff; --on-primary: #0a0a0a;
      --ring: #8f8f8f; --brand-ribbon: #d6a96a;
      color-scheme: dark;
    }
  }
  .ge { margin: 0; background: var(--bg); color: var(--fg);
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; font-size: 13px; }
  .ge-main { min-height: 100dvh; display: grid; place-items: center; padding: 24px; box-sizing: border-box; }
  .ge-box { width: min(100%, 520px); display: flex; flex-direction: column; gap: 10px; }
  .ge-mark { display: inline-flex; align-items: center; gap: 8px; margin: 0 0 14px; font-weight: 600; font-size: 13px; }
  .ge-mark svg { flex-shrink: 0; }
  .ge-title { margin: 0; font-size: 18px; line-height: 1.3; font-weight: 600; }
  .ge-text { margin: 0; max-width: 440px; font-size: 14px; line-height: 1.6; color: var(--muted); }
  .ge-actions { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 8px; }
  .ge-btn { position: relative; display: inline-flex; align-items: center; justify-content: center; height: 32px;
    box-sizing: border-box; border-radius: 8px; padding: 0 12px; font: inherit; font-weight: 500;
    text-decoration: none; cursor: pointer; transition: background-color 150ms ease-out, border-color 150ms ease-out; }
  .ge-btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  .ge-primary { border: 1px solid transparent; background: var(--primary); color: var(--on-primary); }
  .ge-primary:hover { background: var(--primary-strong); }
  .ge-secondary { border: 1px solid var(--border-strong); background: transparent; color: var(--fg); }
  .ge-secondary:hover { background: var(--surface); }
  .ge-ref { margin: 14px 0 0; color: var(--faint); font-size: 12px; font-family: ui-monospace, monospace; }
  @media (pointer: coarse) {
    .ge-btn::after { content: ""; position: absolute; left: 50%; top: 50%;
      width: max(100%, 44px); height: max(100%, 44px); transform: translate(-50%, -50%); }
  }
  @media (prefers-reduced-motion: reduce) { .ge-btn { transition: none; } }
`;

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
        <style>{styles}</style>
      </head>
      <body className="ge">
        <main role="alert" aria-labelledby="global-error-title" className="ge-main">
          <div className="ge-box">
            <p className="ge-mark">
              <BrandSymbol />
              Thales
            </p>
            <h1 id="global-error-title" className="ge-title">
              The app could not start
            </h1>
            <p className="ge-text">
              Try again. If the problem continues, go to Home and start a fresh session.
            </p>
            <div className="ge-actions">
              <button type="button" onClick={retry} className="ge-btn ge-primary">
                Try again
              </button>
              <Link href="/" className="ge-btn ge-secondary">
                Go to Home
              </Link>
            </div>
            {reportId ? <p className="ge-ref">Reference: {reportId}</p> : null}
          </div>
        </main>
      </body>
    </html>
  );
}

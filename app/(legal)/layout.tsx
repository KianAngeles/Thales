import Link from "next/link";
import type { ReactNode } from "react";
import landing from "@/src/features/landing/ui/landing.module.css";
import styles from "@/src/features/legal/ui/legal.module.css";
import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";
import { BrandSymbol } from "@/src/ui/layout/brand-symbol";

// Privacy and Terms, in the home page's look. Anyone may read them, so nothing
// here checks who is signed in.
export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${landing.page} ${styles.page}`}>
      <a href="#main" className={landing.skip}>
        Skip to content
      </a>
      <header className={`${landing.header} ${styles.header}`}>
        <Link href="/" prefetch={false} className={landing.logo}>
          <BrandSymbol className={landing.logoSymbol} />
          Thales
        </Link>
        <Link href="/home" prefetch={false} className={`${landing.open} ${styles.screenOnly}`}>
          Open Thales
        </Link>
      </header>
      <main id="main" tabIndex={-1} className={`${landing.main} ${styles.main}`}>
        {children}
      </main>
      <footer className={`${landing.signature} ${styles.screenOnly}`}>
        <div className={landing.signatureRow}>
          <nav aria-label="Footer" className={landing.nav}>
            <Link href="/privacy" prefetch={false} className={landing.navLink}>
              Privacy
            </Link>
            <Link href="/terms" prefetch={false} className={landing.navLink}>
              Terms
            </Link>
            <ReportProblemLink
              className={landing.navLink}
              address={{ box: landing.report, line: landing.reportLine, copy: landing.copy }}
            />
          </nav>
          <span>Made by a student, for students.</span>
        </div>
      </footer>
    </div>
  );
}

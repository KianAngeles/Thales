import Link from "next/link";
import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";
import { BrandSymbol } from "@/src/ui/layout/brand-symbol";
import { Colonnade } from "./colonnade";
import styles from "./landing.module.css";

const groups = [
  {
    name: "Explore",
    links: [
      { name: "Features", href: "#features" },
      { name: "The film", href: "#film" },
      { name: "Questions", href: "#questions" },
    ],
  },
  {
    name: "Thales",
    links: [
      { name: "Open Thales", href: "/home" },
      { name: "Sign in", href: "/login" },
    ],
  },
  {
    name: "The fine print",
    links: [
      { name: "Privacy", href: "/privacy" },
      { name: "Terms", href: "/terms" },
    ],
  },
];

export function LandingFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.footerTop}>
        <div className={styles.closing}>
          <h2 className={styles.closingTitle}>
            From first page
            <br />
            to final draft.
          </h2>
          <Link href="/home" prefetch={false} className={`${styles.open} ${styles.openLarge}`}>
            Open Thales
          </Link>
          <span className={styles.note}>Free, by invite. 18 and over.</span>
        </div>
        <nav aria-label="Footer" className={styles.groups}>
          {groups.map((group) => (
            <div key={group.name} className={styles.group}>
              <p className={styles.groupName}>{group.name}</p>
              {group.links.map((link) => (
                <Link key={link.href} href={link.href} prefetch={false} className={styles.footerLink}>
                  {link.name}
                </Link>
              ))}
            </div>
          ))}
          <ReportProblemLink
            className={styles.footerLink}
            address={{ box: `${styles.report} ${styles.reportRow}`, line: styles.reportLine, copy: styles.copy }}
          />
        </nav>
      </div>
      <div className={styles.sceneArea}>
        <Colonnade />
      </div>
      <div className={styles.signature}>
        <div className={styles.signatureRow}>
          <span className={styles.signatureName}>
            <BrandSymbol className={styles.signatureSymbol} />
            Thales
          </span>
          <span>Made by a student, for students.</span>
        </div>
      </div>
    </footer>
  );
}

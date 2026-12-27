import Link from "next/link";

export const legalLinkClassName =
  "font-medium text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground";

/** On the sign-in and sign-up forms, and in Settings. */
export function LegalLinks() {
  return (
    <>
      Read the{" "}
      <Link href="/privacy" className={legalLinkClassName}>
        Privacy page
      </Link>{" "}
      and the{" "}
      <Link href="/terms" className={legalLinkClassName}>
        Terms
      </Link>
      .
    </>
  );
}

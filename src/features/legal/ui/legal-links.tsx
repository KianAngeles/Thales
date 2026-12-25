import Link from "next/link";

const link =
  "font-medium text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground";

/** On the sign-in and sign-up forms, and in Settings. */
export function LegalLinks() {
  return (
    <>
      Read the{" "}
      <Link href="/privacy" className={link}>
        Privacy page
      </Link>{" "}
      and the{" "}
      <Link href="/terms" className={link}>
        Terms
      </Link>
      .
    </>
  );
}

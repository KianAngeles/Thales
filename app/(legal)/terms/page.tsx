import type { Metadata } from "next";
import { readLegalText } from "@/src/features/legal/server/read-legal-text";
import { LegalText } from "@/src/features/legal/ui/legal-text";

export const metadata: Metadata = { title: "Terms" };

export default async function TermsPage() {
  return <LegalText>{await readLegalText("terms")}</LegalText>;
}

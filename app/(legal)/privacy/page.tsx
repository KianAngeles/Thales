import type { Metadata } from "next";
import { readLegalText } from "@/src/features/legal/server/read-legal-text";
import { LegalText } from "@/src/features/legal/ui/legal-text";

export const metadata: Metadata = { title: "Privacy" };

export default async function PrivacyPage() {
  return <LegalText>{await readLegalText("privacy")}</LegalText>;
}

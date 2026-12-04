import type { Metadata } from "next";
import { SettingsContent } from "@/src/features/settings/ui/settings-content";

export const metadata: Metadata = { title: "Settings" };

// Settings is a full page inside the app shell. Each section is an anchor
// (/settings#appearance). An older link that named one as `?section=` still
// lands on it: the shell scrolls there and rewrites the address to the anchor.
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ section?: string | string[] }> }) {
  const { section } = await searchParams;
  return <SettingsContent initialSection={typeof section === "string" ? section : undefined} />;
}

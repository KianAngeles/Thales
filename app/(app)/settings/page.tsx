import { PageIntro } from "@/src/ui/app/page-intro";
import { SettingsContent } from "@/src/features/settings/ui/settings-content";

// The full-page form of settings, reached by a pasted link, a refresh, or a
// post-login redirect. Every navigation from inside the app shell is
// intercepted by app/(app)/@modal/(.)settings and opens the overlay instead,
// so this route exists to keep /settings a real, shareable, gated URL rather
// than to be the usual way in.
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ section?: string }> }) {
  const { section } = await searchParams;
  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Settings"
        title="Your account and today's AI allowance."
        description="Who you are signed in as, how you signed in, and how much of the daily generation allowance is left. The allowance resets at midnight in the time zone below."
      />

      <SettingsContent initialSection={section} />
    </div>
  );
}

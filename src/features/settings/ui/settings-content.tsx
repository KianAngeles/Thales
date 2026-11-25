import { AccountSection } from "@/src/features/settings/ui/sections/account";
import { AppearanceSection } from "@/src/features/settings/ui/sections/appearance";
import { DataPrivacySection } from "@/src/features/settings/ui/sections/data-privacy";
import { GeneralSection } from "@/src/features/settings/ui/sections/general";
import { NotificationsSection } from "@/src/features/settings/ui/sections/notifications";
import { PlanSection } from "@/src/features/settings/ui/sections/plan";
import { ResearchSection } from "@/src/features/settings/ui/sections/research";
import { StreaksSection } from "@/src/features/settings/ui/sections/streaks";
import { StudyPartnerSection } from "@/src/features/settings/ui/sections/study-partner";
import { StudyReviewSection } from "@/src/features/settings/ui/sections/study-review";
import { UsageSection } from "@/src/features/settings/ui/sections/usage";
import { SettingsShell } from "@/src/features/settings/ui/settings-shell";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import { isSupabaseAdminConfigured } from "@/src/lib/supabase/admin";
import {
  getCurrentUserState,
  requireOnboardedAppUser,
} from "@/src/server/auth/session";
import { getFlashcardCountForCurrentUser } from "@/src/features/flashcards/server/flashcards";
import { readPreferences } from "@/src/features/settings/server/read";
import { resolveTimeZone } from "@/src/lib/time/zone";
import { getUsageSnapshotForUser } from "@/src/features/usage/server/period";

// The body of settings, rendered in two places: the /settings page and the
// overlay that intercepts it.
//
// It stays a server component and hands finished panels to the client shell,
// rather than letting the shell render them. UsagePanel imports the
// UsageFeature enum from @prisma/client, which cannot cross into a client
// bundle — and the placeholder sections are disabled markup with no handlers,
// so there is nothing for them to gain by shipping either.
//
// Activating a section does not change that. General renders live controls, but
// the client boundary sits on the individual controls in settings-controls.tsx,
// not on the panel: the section stays server-rendered and reads its values
// here.

function getProviderLabel(provider: unknown) {
  if (typeof provider !== "string" || provider.length === 0) {
    return "Email and password";
  }

  if (provider === "email") {
    return "Email and password";
  }

  if (provider === "google") {
    return "Google OAuth";
  }

  return provider;
}

export async function SettingsContent({
  variant = "page",
  initialSection,
}: {
  variant?: "dialog" | "page";
  initialSection?: string;
}) {
  const appUser = await requireOnboardedAppUser();
  // Only for the auth method: the provider lives on the Supabase user, not on
  // the Prisma record the rest of this reads.
  const currentUser = await getCurrentUserState();
  const usage = await getUsageSnapshotForUser(appUser.id, appUser.timeZone);
  const preferences = await readPreferences(appUser.id);
  // Only for the reset row's confirmation, which has to name what it is about
  // to touch rather than say "all cards" over an unknown number.
  const flashcardCount = await getFlashcardCountForCurrentUser();

  const providerLabel = getProviderLabel(
    currentUser?.authUser.app_metadata?.provider,
  );
  // Every way into this account, which is what the password and Google rows
  // are really about. `app_metadata.provider` names only the one this session
  // came in through, so it cannot answer either question.
  const identities = currentUser?.authUser.identities ?? [];
  const googleIdentity = identities.find(
    (identity) => identity.provider === "google",
  );
  const timeZone = resolveTimeZone(appUser.timeZone);

  return (
    <SettingsShell
      variant={variant}
      initialSection={initialSection}
      panels={{
        general: (
          <GeneralSection
            timeZone={timeZone}
            timeZoneAuto={preferences.timeZoneAuto}
            language={preferences.language}
            startPage={preferences.startPage}
            weekStartsOn={preferences.weekStartsOn}
          />
        ),
        appearance: (
          <AppearanceSection
            theme={preferences.theme}
            density={preferences.density}
            reduceMotion={preferences.reduceMotion}
          />
        ),
        notifications: (
          <NotificationsSection
            dailyReviewReminder={preferences.dailyReviewReminder}
            reminderHour={preferences.reminderHour}
            streakAtRisk={preferences.streakAtRisk}
            weeklySummary={preferences.weeklySummary}
            productUpdates={preferences.productUpdates}
          />
        ),
        "study-review": (
          <StudyReviewSection
            dailyReviewTarget={preferences.dailyReviewTarget}
            newCardsPerDay={preferences.newCardsPerDay}
            defaultQuizMode={preferences.defaultQuizMode}
            defaultQuizLength={preferences.defaultQuizLength}
            shuffleQuestions={preferences.shuffleQuestions}
            revealAnswers={preferences.revealAnswers}
            flashcardCount={flashcardCount}
          />
        ),
        streaks: (
          <StreaksSection
            timeZone={timeZone}
            weeklyGoalDays={preferences.weeklyGoalDays}
            streakCountsAs={preferences.streakCountsAs}
          />
        ),
        "study-partner": (
          <StudyPartnerSection
            preferredProvider={preferences.preferredProvider}
            floatingAskWidget={preferences.floatingAskWidget}
            askAboutSelection={preferences.askAboutSelection}
            grounding={preferences.grounding}
          />
        ),
        research: (
          <ResearchSection researchDraftMode={preferences.researchDraftMode} />
        ),
        account: (
          <AccountSection
            email={appUser.email}
            displayName={appUser.displayName}
            providerLabel={providerLabel}
            hasPassword={identities.some(
              (identity) => identity.provider === "email",
            )}
            googleEmail={
              typeof googleIdentity?.identity_data?.email === "string"
                ? googleIdentity.identity_data.email
                : (googleIdentity ? appUser.email : null)
            }
            identityCount={identities.length}
            googleEnabled={getGoogleAuthState().enabled}
          />
        ),
        usage: <UsageSection usage={usage} timeZone={timeZone} />,
        plan: <PlanSection usage={usage} timeZone={timeZone} />,
        data: (
          <DataPrivacySection
            accountDeletionEnabled={isSupabaseAdminConfigured()}
          />
        ),
      }}
    />
  );
}

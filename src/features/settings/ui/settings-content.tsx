import { usedStorageBytes } from "@/src/features/documents/server/pending-uploads";
import { AccountSection } from "@/src/features/settings/ui/sections/account";
import { AppearanceSection } from "@/src/features/settings/ui/sections/appearance";
import { DataPrivacySection } from "@/src/features/settings/ui/sections/data-privacy";
import { GeneralSection } from "@/src/features/settings/ui/sections/general";
import { InvitesSection } from "@/src/features/settings/ui/sections/invites";
import { NotificationsSection } from "@/src/features/settings/ui/sections/notifications";
import { PlanSection } from "@/src/features/settings/ui/sections/plan";
import { ReportsSection } from "@/src/features/settings/ui/sections/reports";
import { ResearchSection } from "@/src/features/settings/ui/sections/research";
import { StreaksSection } from "@/src/features/settings/ui/sections/streaks";
import { StudyPartnerSection } from "@/src/features/settings/ui/sections/study-partner";
import { StudyReviewSection } from "@/src/features/settings/ui/sections/study-review";
import { UsageSection } from "@/src/features/settings/ui/sections/usage";
import { OWNER_SETTINGS_GROUP } from "@/src/features/settings/ui/settings-sections";
import { SettingsShell } from "@/src/features/settings/ui/settings-shell";
import { isInviteOnly, isOwnerEmail, needsInvite } from "@/src/server/auth/access";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import { isSupabaseAdminConfigured } from "@/src/lib/supabase/admin";
import {
  getCurrentUserState,
  requireOnboardedAppUser,
} from "@/src/server/auth/session";
import { getFlashcardCountForCurrentUser } from "@/src/features/flashcards/server/flashcards";
import { listInvites } from "@/src/features/settings/server/invites";
import { readPreferences } from "@/src/features/settings/server/read";
import { listReports } from "@/src/features/support/server/reports";
import { resolveTimeZone } from "@/src/lib/time/zone";
import { openRouterModels } from "@/src/lib/ai/providers/openrouter-models";
import { nextProviderLabel } from "@/src/lib/ai/turn-attempts";
import { getUsageSnapshotForUser, readWeeklyUsage } from "@/src/features/usage/server/period";
import { toMessage } from "@/src/lib/errors";
import { createLogger } from "@/src/lib/logger";

const log = createLogger("settings.content");

// The body of the /settings page: every section, in page order.
//
// It stays a server component and hands finished sections to the client shell,
// rather than letting the shell render them. UsagePanel imports the
// UsageFeature enum from @prisma/client, which cannot cross into a client
// bundle — and the placeholder sections are disabled markup with no handlers,
// so there is nothing for them to gain by shipping either.
//
// Activating a section does not change that. General renders live controls, but
// the client boundary sits on the individual controls in settings-controls.tsx,
// not on the panel: the section stays server-rendered and reads its values
// here.

/** Saved PDFs and uploads in progress, which is what the limit counts. Null if unreadable. */
async function readStorageUsed(userId: string) {
  try {
    const { saved, pending } = await usedStorageBytes(userId);
    return saved + pending;
  } catch (error) {
    log.warn(`could not read the space used: ${toMessage(error)}`);
    return null;
  }
}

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
  initialSection,
}: {
  initialSection?: string;
}) {
  const appUser = await requireOnboardedAppUser();
  // Only for the auth method: the provider lives on the Supabase user, not on
  // the Prisma record the rest of this reads.
  const currentUser = await getCurrentUserState();
  const timeZone = resolveTimeZone(appUser.timeZone);
  const [usage, weekly, storageUsedBytes] = await Promise.all([
    getUsageSnapshotForUser(appUser.id, appUser.timeZone),
    readWeeklyUsage(appUser.id, timeZone),
    readStorageUsed(appUser.id),
  ]);
  const preferences = await readPreferences(appUser.id);
  // Only for the reset row's confirmation, which has to name what it is about
  // to touch rather than say "all cards" over an unknown number.
  const flashcardCount = await getFlashcardCountForCurrentUser();
  // Null for a student, whose page then has no trace of these sections.
  const owner = isOwnerEmail(appUser.email) ? { invites: await listInvites(), reports: await listReports() } : null;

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

  return (
    <SettingsShell
      initialSection={initialSection}
      {...(owner ? { ownerGroup: OWNER_SETTINGS_GROUP } : {})}
    >
      {/* Page order. It matches SETTINGS_GROUPS, which the section nav is
          drawn from. */}
      <GeneralSection
        timeZone={timeZone}
        timeZoneAuto={preferences.timeZoneAuto}
        language={preferences.language}
        startPage={preferences.startPage}
        weekStartsOn={preferences.weekStartsOn}
      />
      <AppearanceSection
        theme={preferences.theme}
        density={preferences.density}
        reduceMotion={preferences.reduceMotion}
      />
      <NotificationsSection
        dailyReviewReminder={preferences.dailyReviewReminder}
        reminderHour={preferences.reminderHour}
        streakAtRisk={preferences.streakAtRisk}
        weeklySummary={preferences.weeklySummary}
        productUpdates={preferences.productUpdates}
      />
      <StudyReviewSection
        dailyReviewTarget={preferences.dailyReviewTarget}
        newCardsPerDay={preferences.newCardsPerDay}
        defaultQuizMode={preferences.defaultQuizMode}
        defaultQuizLength={preferences.defaultQuizLength}
        shuffleQuestions={preferences.shuffleQuestions}
        revealAnswers={preferences.revealAnswers}
        flashcardCount={flashcardCount}
      />
      <StreaksSection
        timeZone={timeZone}
        weeklyGoalDays={preferences.weeklyGoalDays}
        streakCountsAs={preferences.streakCountsAs}
      />
      <StudyPartnerSection
        preferredProvider={preferences.preferredProvider}
        openRouterOn={openRouterModels() !== null}
        floatingAskWidget={preferences.floatingAskWidget}
        askAboutSelection={preferences.askAboutSelection}
        grounding={preferences.grounding}
      />
      <ResearchSection researchDraftMode={preferences.researchDraftMode} />
      <AccountSection
        email={appUser.email}
        displayName={appUser.displayName}
        providerLabel={providerLabel}
        hasPassword={identities.some((identity) => identity.provider === "email")}
        googleEmail={
          typeof googleIdentity?.identity_data?.email === "string"
            ? googleIdentity.identity_data.email
            : (googleIdentity ? appUser.email : null)
        }
        identityCount={identities.length}
        googleEnabled={getGoogleAuthState().enabled}
      />
      <UsageSection
        usage={usage}
        timeZone={timeZone}
        weekly={weekly}
        nextProvider={nextProviderLabel(preferences.preferredProvider)}
      />
      <PlanSection usage={usage} timeZone={timeZone} />
      <DataPrivacySection
        accountDeletionEnabled={isSupabaseAdminConfigured()}
        needsNewInvite={needsInvite(appUser.email)}
        storageUsedBytes={storageUsedBytes}
      />
      {owner ? <InvitesSection invites={owner.invites} inviteOnly={isInviteOnly()} /> : null}
      {owner ? <ReportsSection reports={owner.reports} timeZone={timeZone} /> : null}
    </SettingsShell>
  );
}

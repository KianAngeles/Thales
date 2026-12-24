import { ChatSessionMode } from "@prisma/client";
import { Suspense } from "react";
import { researchChatHref } from "@/src/features/research/domain/chats";
import { notFound, redirect } from "next/navigation";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import { StudyPartnerWorkspace } from "@/src/features/study-partner/ui/study-partner-workspace";
import { chatMessageProvider } from "@/src/features/usage/domain/estimates";
import {
  listDocumentAttachmentOptionsForCurrentUser,
  listStudyPartnerSessionSnapshotsForCurrentUser,
} from "@/src/features/study-partner/server/sessions";

type StudyPartnerSearchParams = {
  session?: string;
  documentId?: string;
};

export default async function StudyPartnerPage(props: {
  searchParams: Promise<StudyPartnerSearchParams>;
}) {
  const searchParams = await props.searchParams;
  const requestedSessionId = searchParams.session?.trim();
  const [appUser, sessions, attachmentOptions, preferences] = await Promise.all([
    getOptionalOnboardedAppUser(),
    listStudyPartnerSessionSnapshotsForCurrentUser(requestedSessionId),
    listDocumentAttachmentOptionsForCurrentUser(),
    readPreferencesForCurrentUser(),
  ]);

  if (requestedSessionId && !sessions.some((session) => session.id === requestedSessionId)) {
    // Same reasoning as /quizzes: signed out there are never any sessions, so
    // a shared link must ask for a sign-in rather than 404.
    if (!appUser) {
      redirect(
        `/login?next=/study-partner?session=${encodeURIComponent(requestedSessionId)}`,
      );
    }

    notFound();
  }

  const selected = sessions.find((session) => session.id === requestedSessionId);
  if (selected?.mode === ChatSessionMode.RESEARCH) {
    if (!selected.researchProjectId) notFound();
    redirect(researchChatHref(selected.researchProjectId, selected.id));
  }

  return (
    // Below lg the sidebar is a 61px bar above <main> (8px padding, a 44px
    // button, a 1px rule), so a full-screen column would push the composer
    // off the bottom of a phone.
    <div className="-mx-6 -mt-8 -mb-24 flex h-[calc(100dvh-61px)] flex-col lg:-mx-8 lg:-mb-8 lg:h-screen">
      <section className="study-partner-shell flex min-h-0 flex-1 flex-col">
        <Suspense fallback={null}>
          <StudyPartnerWorkspace
            sessions={sessions}
            attachmentOptions={attachmentOptions}
            askAboutSelection={preferences.askAboutSelection}
            preferredProvider={preferences.preferredProvider}
            messageProvider={appUser ? chatMessageProvider() : null}
          />
        </Suspense>
      </section>
    </div>
  );
}

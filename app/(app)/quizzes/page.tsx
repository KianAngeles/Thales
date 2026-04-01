import { PageIntro } from "@/app/_components/app/page-intro";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

export default async function QuizzesPage() {
  await requireOnboardedAppUser();

  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Quizzes"
        title="Quiz-taking has a reserved route and layout."
        description="Scoring, answer review, and result summaries can attach to this page during the quiz phase without additional shell work."
      />
      <PlaceholderPanel
        meta="Future surface"
        title="Generated quizzes will run here."
        description="The route is prepared for multiple-choice flows, result summaries, and document-linked quiz history."
      />
    </div>
  );
}

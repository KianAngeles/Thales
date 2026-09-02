import { ResearchLibrary } from "@/src/features/research/ui/research-library";
import { listProjects } from "@/src/features/research/server/projects";
import { readPreferences } from "@/src/features/settings/server/read";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import { PageIntro } from "@/src/ui/app/page-intro";

// Signed-in only, unlike the documents library. A research project is a piece
// of work in progress rather than material to browse, so there is nothing
// here to show an anonymous visitor.

const notices = {
  deleted: { tone: "success", message: "Project deleted." },
} as const;

export default async function ResearchPage(props: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const [searchParams, appUser] = await Promise.all([
    props.searchParams,
    requireOnboardedAppUser(),
  ]);

  // Archived projects come back in the same query and are split client-side:
  // the archived count decides whether the filter is worth rendering, and a
  // second round trip to learn "zero" would be a wasted one.
  const [projects, preferences] = await Promise.all([
    listProjects(appUser.id, { includeArchived: true }),
    readPreferences(appUser.id),
  ]);

  const notice =
    searchParams.notice === "deleted" ? notices.deleted : undefined;

  return (
    <div className="space-y-8">
      <NoticeToast notice={notice} />

      <PageIntro
        eyebrow="Research"
        title="Your research projects"
        description="One project per paper. Each carries its own question, sources and drafts, and every claim it helps you write stays tied to a source you added."
      />

      {/* Already normalized by readPreferences, which is the only reader of
          that column — normalizing again here would be a second opinion. */}
      <ResearchLibrary
        projects={projects}
        defaultCitationStyle={preferences.researchCitationStyle}
      />
    </div>
  );
}

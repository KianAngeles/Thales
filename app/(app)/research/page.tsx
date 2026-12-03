import { ResearchLibrary } from "@/src/features/research/ui/research-library";
import { listProjects } from "@/src/features/research/server/projects";
import { readPreferences } from "@/src/features/settings/server/read";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import Link from "next/link";
import { getPhase } from "@/src/features/research/domain/phases";
import { researchChatHref } from "@/src/features/research/domain/chats";
import { listRecentResearchChats } from "@/src/features/research/server/chats";
import { readLandingProjects } from "@/src/features/research/server/landing";
import { ResearchLandingComposer } from "@/src/features/research/ui/research-landing-composer";
import { ScholarSearch } from "@/src/features/research/ui/scholar-search";

// Signed-in only, unlike the documents library. A research project is a piece
// of work in progress rather than material to browse, so there is nothing
// here to show an anonymous visitor.

const notices = {
  deleted: { tone: "success", message: "Project deleted." },
} as const;

export default async function ResearchPage(props: {
  searchParams: Promise<{ notice?: string; scholarIntent?: string; lookup?: string }>;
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
  const active = projects.filter((project) => !project.archivedAt);
  const [counts, chats] = await Promise.all([
    readLandingProjects(appUser.id, active.map((project) => project.id)),
    listRecentResearchChats(appUser.id),
  ]);
  const composerProjects = active.map((project, index) => ({
    ...counts[index],
    title: project.title,
    phaseLabel: getPhase(project.phase).label,
  }));
  const nextSteps = composerProjects.flatMap((project) => project.nextStep
    ? [{ ...project.nextStep, id: project.id, title: project.title, phaseLabel: project.phaseLabel }]
    : []).slice(0, 2);
  const scholarToken = typeof searchParams.scholarIntent === "string" ? searchParams.scholarIntent : "";
  const lookup = searchParams.lookup === "1";
  const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: appUser.timeZone ?? "UTC" });

  const notice =
    searchParams.notice === "deleted" ? notices.deleted : undefined;

  const sourceCounts = Object.fromEntries(composerProjects.map((project) => [project.id, project.sourceCount]));

  return (
    <div className="mx-auto w-full max-w-[760px] pb-16">
      <NoticeToast notice={notice} />
      <header className="flex items-center justify-between gap-4 pt-2">
        <h1 className="text-title font-semibold text-foreground">Research</h1>
        <a href="#project-library" className="touch-target rounded-row text-meta text-muted underline-offset-4 hover:text-foreground hover:underline">
          All projects
        </a>
      </header>

      <div className="mt-6">
        <ResearchLandingComposer projects={composerProjects} />

        {scholarToken ? (
          <div className="mt-6">
            <ScholarSearch key={scholarToken} intent={{ token: scholarToken, identifier: lookup }} />
          </div>
        ) : null}

        <div className="mt-10 grid gap-8 sm:grid-cols-2">
          <section aria-labelledby="research-continue" className="min-w-0">
            <h2 id="research-continue" className="pb-2 text-label font-medium text-faint">Continue</h2>
            {chats.length ? (
              <ul className="divide-y divide-border border-y border-border">
                {chats.flatMap((chat) => chat.researchProject ? [(
                  <li key={chat.id}>
                    <Link href={researchChatHref(chat.researchProject.id, chat.id)}
                      className="flex min-h-11 items-center justify-between gap-3 py-2 text-ui text-foreground transition-colors hover:text-muted">
                      <span className="min-w-0">
                        <span className="block truncate">{chat.title}</span>
                        <span className="block truncate text-meta text-faint">{chat.researchProject.title}</span>
                      </span>
                      <time dateTime={chat.updatedAt.toISOString()} className="shrink-0 text-meta text-faint">{date.format(chat.updatedAt)}</time>
                    </Link>
                  </li>
                )] : [])}
              </ul>
            ) : <p className="text-ui text-muted">Recent project chats will appear here.</p>}
          </section>
          {nextSteps.length > 0 && <section aria-labelledby="research-next-step" className="min-w-0">
            <h2 id="research-next-step" className="pb-2 text-label font-medium text-faint">Next step</h2>
            <ul className="space-y-2">
              {nextSteps.map((step) => (
                <li key={step.id} className="space-y-1 rounded-panel border border-border px-3 py-2.5">
                  <p className="break-words text-meta text-faint">{step.title} · {step.phaseLabel}</p>
                  <Link href={step.href} className="block rounded-row text-ui text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground pointer-coarse:-my-3 pointer-coarse:py-3">{step.message}</Link>
                </li>
              ))}
            </ul>
          </section>}
        </div>
      </div>

      <section id="project-library" aria-labelledby="project-library-title" className="mt-14 scroll-mt-6 space-y-4">
        <h2 id="project-library-title" className="text-reading font-semibold text-foreground">Projects</h2>
        <ResearchLibrary projects={projects} sourceCounts={sourceCounts}
          defaultCitationStyle={preferences.researchCitationStyle} />
      </section>
    </div>
  );
}

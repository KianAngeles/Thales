import { ResearchLibrary } from "@/src/features/research/ui/research-library";
import { listProjects } from "@/src/features/research/server/projects";
import { readPreferences } from "@/src/features/settings/server/read";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { NoticeToast } from "@/src/ui/app/notice-toast";
import Link from "next/link";
import { getNextStep, getPhase, toPhaseParam } from "@/src/features/research/domain/phases";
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
  const scholarToken = typeof searchParams.scholarIntent === "string" ? searchParams.scholarIntent : "";
  const lookup = searchParams.lookup === "1";
  const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: appUser.timeZone ?? "UTC" });

  const notice =
    searchParams.notice === "deleted" ? notices.deleted : undefined;

  return (
    <div>
      <NoticeToast notice={notice} />
      <header className="mx-auto flex max-w-5xl items-center justify-between text-sm">
        <span className="text-muted">Research</span>
        <a href="#project-library" className="font-medium text-primary underline-offset-4 hover:underline">
          Project library
        </a>
      </header>

      <div className="mx-auto max-w-[45rem] pt-14 sm:pt-[clamp(4rem,16vh,9rem)]">
        <ResearchLandingComposer projects={composerProjects} />

        {scholarToken ? (
          <div className="mt-6">
            <ScholarSearch key={scholarToken} intent={{ token: scholarToken, identifier: lookup }} />
          </div>
        ) : null}

        <div className="mt-10 grid gap-7 sm:grid-cols-2 sm:gap-10">
          <section aria-labelledby="research-continue">
            <h2 id="research-continue" className="font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted">Continue</h2>
            {chats.length ? (
              <ul className="divide-y divide-border border-b border-border">
                {chats.flatMap((chat) => chat.researchProject ? [(
                  <li key={chat.id}>
                    <Link href={researchChatHref(chat.researchProject.id, chat.id)}
                      className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm hover:text-primary">
                      <span className="min-w-0">
                        <span className="block truncate">{chat.title}</span>
                        <span className="block truncate text-xs text-muted">{chat.researchProject.title}</span>
                      </span>
                      <time dateTime={chat.updatedAt.toISOString()} className="shrink-0 text-xs text-muted">{date.format(chat.updatedAt)}</time>
                    </Link>
                  </li>
                )] : [])}
              </ul>
            ) : <p className="mt-3 text-sm text-muted">Recent project chats will appear here.</p>}
          </section>
          <section aria-labelledby="research-next-step">
            <h2 id="research-next-step" className="font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted">Next step</h2>
            {active.length ? (
              <ul className="divide-y divide-border border-b border-border">
                {active.slice(0, 2).map((project) => (
                  <li key={project.id} className="space-y-1 py-2.5">
                    <p className="break-words text-xs text-muted">{project.title} · {getPhase(project.phase).label}</p>
                    <Link href={"/research/" + project.id + "?tab=" + toPhaseParam(project.phase)}
                      className="text-sm font-medium text-primary underline-offset-4 hover:underline">{getNextStep(project)}</Link>
                  </li>
                ))}
              </ul>
            ) : <a href="#project-library" className="mt-3 inline-block text-sm text-primary underline-offset-4 hover:underline">Start a research project</a>}
          </section>
        </div>
      </div>

      <section id="project-library" aria-labelledby="project-library-title"
        className="mx-auto mt-16 max-w-5xl scroll-mt-6 space-y-5 border-t border-border pt-8 sm:mt-20">
        <h2 id="project-library-title" className="text-2xl">Project library</h2>
        <ResearchLibrary projects={projects} defaultCitationStyle={preferences.researchCitationStyle} />
      </section>
    </div>
  );
}

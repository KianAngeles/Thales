import { MAX_ACTIVE_RESEARCH_PROJECTS } from "@/src/features/research/domain/limits";
import type { ResearchProjectListItem } from "@/src/features/research/domain/types";

// The two rules the library page needs and the server also applies. They live
// here rather than inside the component so the disabled button and the action
// that would reject the submit can never disagree about where the line is.

/**
 * What the student types before a project is destroyed.
 *
 * Lower case and unpunctuated for the reason the settings phrases are: a
 * phrase you have to reproduce exactly is a confirmation, and one you have to
 * reproduce exactly with shift held is a puzzle. Compared with
 * `phraseMatches`, the same function the destructive settings rows use, rather
 * than a second comparison that could drift from it.
 */
export const DELETE_PROJECT_PHRASE = "delete project";

/**
 * Whether another project may be started.
 *
 * `>=` rather than `===` so lowering the cap later disables creation for
 * someone already over it instead of silently letting them keep going.
 */
export function canCreateProject(activeCount: number) {
  return activeCount < MAX_ACTIVE_RESEARCH_PROJECTS;
}

/**
 * Split one owner-scoped query into the two lists the page shows.
 *
 * The page asks for everything and divides it here rather than issuing two
 * queries: the archived count is needed to decide whether the filter is worth
 * showing at all, and a second round trip to learn "zero" is a wasted one.
 * Input order is the query's order — most recently touched first — and both
 * halves keep it.
 */
export function partitionProjects(projects: ResearchProjectListItem[]) {
  const active: ResearchProjectListItem[] = [];
  const archived: ResearchProjectListItem[] = [];

  for (const project of projects) {
    (project.archivedAt ? archived : active).push(project);
  }

  return { active, archived };
}

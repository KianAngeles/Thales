import { NextResponse, type NextRequest } from "next/server";
import { buildAiUseAppendix } from "@/src/features/research/domain/ai-use-appendix";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { listSources } from "@/src/features/research/server/sources";
import { listDraftSections } from "@/src/features/research/server/section-draft";
import { buildProjectReferences } from "@/src/features/research/server/references";
import { buildProjectMarkdown, projectExportSlug } from "@/src/features/research/server/export";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";
import { inPieces } from "@/src/server/downloads/pieces";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";

export const maxDuration = 300;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await params;
  const auth = await requireApiUser(request, {
    mode: "redirect",
    next: "/research/" + encodeURIComponent(projectId) + "?panel=review",
  });
  if (!auth.ok) return auth.response;
  const { appUser, finalizeResponse } = auth;

  const format = request.nextUrl.searchParams.get("format") ?? "markdown";
  if (format !== "markdown" && format !== "bibtex") {
    return finalizeResponse(NextResponse.json(
      { message: "Project downloads are available in Markdown and BibTeX." },
      { status: 400 },
    ));
  }
  const limit = await checkRateLimit(rateLimits.export, appUser.id);
  if (!limit.ok) {
    return finalizeResponse(NextResponse.json(
      { message: "Too many exports. Try again later." },
      { status: 429, headers: { "retry-after": String(retryAfterSeconds(limit)) } },
    ));
  }
  const project = await readOwnedProject(appUser.id, projectId);
  if (!project) {
    return finalizeResponse(NextResponse.json({ message: "Project not found." }, { status: 404 }));
  }
  const [sections, sources] = await Promise.all([
    listDraftSections(appUser.id, project.id),
    listSources(appUser.id, project.id),
  ]);
  const references = buildProjectReferences(project.citationStyle, sources, sections);
  const day = getZonedDayKey(new Date(), resolveTimeZone(appUser.timeZone));
  const filename = projectExportSlug(project.title) + "-" + day + (format === "bibtex" ? ".bib" : ".md");
  const body = format === "bibtex" ? references.bibtex() : buildProjectMarkdown({
    project,
    sections,
    references: references.entries,
    appendix: request.nextUrl.searchParams.get("appendix") === "1"
      ? buildAiUseAppendix(sections, appUser.timeZone) : undefined,
  });
  return finalizeResponse(new NextResponse(inPieces("project export", () => [body]), {
    headers: {
      "content-type": format === "bibtex" ? "application/x-bibtex; charset=utf-8" : "text/markdown; charset=utf-8",
      "content-disposition": 'attachment; filename="' + filename + '"',
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
    },
  }));
}

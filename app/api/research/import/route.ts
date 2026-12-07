import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { readScholarTicket } from "@/src/features/research/server/scholar/import-token";
import { attachOpenAccessPdf, importScholarSource } from "@/src/features/research/server/scholar/import-source";
import { findOpenAccessPdfLinks } from "@/src/features/research/server/scholar/pdf-links";

const inputSchema = z.object({
  projectId: z.string().min(1).max(80),
  ticket: z.string().min(1).max(64_000),
  fetchPdf: z.boolean().default(false),
  acceptSimilar: z.boolean().default(false),
});

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });
  if (!auth.ok) return auth.response;
  const json = (data: object, status = 200, headers: Record<string, string> = {}) =>
    auth.finalizeResponse(NextResponse.json(data, {
      status, headers: { "cache-control": "no-store, private", ...headers },
    }));
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ message: "Send a JSON import request." }, 415);
  }
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return json({ message: "Choose a result to import." }, 400);
  const userId = auth.appUser.id;
  const project = await readOwnedProject(userId, input.data.projectId);
  if (!project) return json({ message: "Project not found." }, 404);
  if (project.archivedAt) return json({ message: "Restore this project before adding sources." }, 409);

  const result = readScholarTicket(input.data.ticket, userId, project.id);
  if (!result) return json({ message: "This search result has expired. Search again to import it." }, 400);
  const limit = await checkRateLimit(rateLimits.researchImport, userId);
  if (!limit.ok) return json({ message: "Too many imports. Try again later." }, 429, { "retry-after": String(retryAfterSeconds(limit)) });

  const imported = await importScholarSource(userId, project.id, result, input.data.acceptSimilar);
  if (imported.status === "cap") return json({ status: "cap", message: "This project has reached its source limit." }, 409);
  if (imported.status !== "added") return json({
    status: imported.status, sourceId: imported.source.id, sourceTitle: imported.source.title,
    message: imported.status === "similar" ? "A source with a similar title is already in this project." : "This source is already in your project.",
  }, 409);

  let warning: string | null = null;
  if (input.data.fetchPdf) {
    const { links } = await findOpenAccessPdfLinks(result);
    if (links.length === 0) {
      warning = "This result does not offer a PDF that Thales can store automatically. You can upload a copy.";
    } else {
      const pdfLimit = await checkRateLimit(rateLimits.researchPdfFetch, userId);
      warning = pdfLimit.ok
        ? await attachOpenAccessPdf(userId, project.id, imported.source.id, result, links)
            .then((saved) => saved.message)
            .catch(() => "The PDF could not be saved. You can still upload a copy.")
        : "The PDF fetch limit was reached. The source was saved and you can still upload a copy.";
    }
  }
  revalidatePath("/research/" + project.id);
  return json({ status: "added", sourceId: imported.source.id, warning }, 201);
}

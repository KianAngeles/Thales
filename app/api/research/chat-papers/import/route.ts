import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { readOwnedChatCard } from "@/src/features/research/server/chat-card-message";
import { addLibrarySource } from "@/src/features/research/server/add-library-source";
import { importScholarSource } from "@/src/features/research/server/scholar/import-source";
import { saveOpenAccessCopy } from "@/src/features/research/server/scholar/open-access-copy";
import type { PaperCardRow } from "@/src/features/research/domain/chat-reply";

export const maxDuration = 300;

// Imports ticked rows from a stored chat card. The rows come from the saved
// message, never from the request, so an old card imports as well as a new one.
// Each added row then gets a readable copy the same way the Sources panel does:
// Europe PMC full text for an open access PMCID paper, otherwise its open-access
// PDF where a link's licence allows (up to four links, repository copies first).
// A copy that can't be saved never undoes the add.

const inputSchema = z.object({
  projectId: z.string().min(1).max(80),
  sessionId: z.string().min(1).max(80),
  messageId: z.string().min(1).max(80),
  keys: z.array(z.string().min(1).max(600)).min(1).max(25),
  acceptSimilar: z.array(z.string().max(600)).max(25).default([]),
});

type KeyStatus = "added" | "merged" | "still-reading" | "already" | "similar" | "cap" | "unknown" | "not-tried" | "failed";
type PdfOutcome = "saved" | "text" | "not-allowed" | "none" | "failed" | "limit";
type KeyResult = { key: string; status: KeyStatus; sourceId?: string; title?: string; pdf?: PdfOutcome; noText?: true };

const LIBRARY_KEY = "library:";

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

  const owned = await readOwnedChatCard(userId, project.id, input.data.sessionId, input.data.messageId, ["papers", "no-sources"]);
  if (!owned) return json({ message: "That result could not be found." }, 404);
  const { card } = owned;

  const limit = await checkRateLimit(rateLimits.researchImport, userId);
  if (!limit.ok) return json({ message: "Too many imports. Try again later." }, 429, { "retry-after": String(retryAfterSeconds(limit)) });

  const rows = new Map(card.kind === "papers" ? card.results.map((row) => [row.key, row]) : []);
  const libraryTitles = new Map((card.libraryMatches ?? []).map((match) => [match.documentId, match.title]));
  const accept = new Set(input.data.acceptSimilar);
  const results: KeyResult[] = [];
  let capped = false;
  let pdfLimited = false;
  const projectId = project.id;
  // One paper at a time: each paper takes one slot of the PDF fetch limit, and
  // once that runs out the rest are marked "limit" without asking again.
  async function takeSlot() {
    if (pdfLimited) return false;
    pdfLimited = !(await checkRateLimit(rateLimits.researchPdfFetch, userId)).ok;
    return !pdfLimited;
  }
  async function savePdf(row: PaperCardRow, sourceId: string): Promise<Pick<KeyResult, "pdf" | "noText">> {
    try {
      const copy = await saveOpenAccessCopy(userId, projectId, sourceId, row, takeSlot, () => pdfLimited);
      // A scanned PDF is stored; it simply has no text to read, and says so.
      if (copy.kind === "pdf") return copy.message ? { pdf: "saved", noText: true } : { pdf: "saved" };
      return { pdf: copy.kind };
    } catch {
      return { pdf: "failed" };
    }
  }
  for (const key of new Set(input.data.keys)) {
    if (key.startsWith(LIBRARY_KEY)) {
      // Only a document the stored card offered, and no PDF is fetched for it.
      const documentId = key.slice(LIBRARY_KEY.length);
      const title = libraryTitles.get(documentId);
      if (title === undefined) { results.push({ key, status: "unknown" }); continue; }
      if (capped) { results.push({ key, status: "not-tried" }); continue; }
      try {
        const added = await addLibrarySource(userId, project.id, documentId);
        if (added.status === "cap") capped = true;
        results.push("sourceId" in added ? { key, status: added.status, sourceId: added.sourceId, title } : { key, status: added.status });
      } catch {
        results.push({ key, status: "failed" });
      }
      continue;
    }
    const row = rows.get(key);
    if (!row) { results.push({ key, status: "unknown" }); continue; }
    if (capped) { results.push({ key, status: "not-tried" }); continue; }
    let imported: Awaited<ReturnType<typeof importScholarSource>>;
    try {
      imported = await importScholarSource(userId, project.id, row, accept.has(key));
    } catch {
      results.push({ key, status: "failed" });
      continue;
    }
    if (imported.status === "cap") {
      capped = true;
      results.push({ key, status: "cap" });
      continue;
    }
    const result: KeyResult = {
      key,
      status: imported.status === "duplicate" ? "already" : imported.status,
      sourceId: imported.source.id,
      title: "title" in imported.source ? imported.source.title : row.title,
    };
    if (imported.status === "added") Object.assign(result, await savePdf(row, imported.source.id));
    results.push(result);
  }
  revalidatePath("/research/" + project.id);
  return json({ results });
}

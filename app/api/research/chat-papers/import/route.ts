import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { ChatMessageRole } from "@prisma/client";
import { z } from "zod";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";
import { prisma } from "@/src/lib/db/client";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { projectChatScope } from "@/src/features/research/server/chats";
import { readResearchCard } from "@/src/features/research/domain/chat-reply";
import { attachOpenAccessPdf, importScholarSource } from "@/src/features/research/server/scholar/import-source";
import { findOpenAccessPdfLinks } from "@/src/features/research/server/scholar/pdf-links";
import type { PaperCardRow } from "@/src/features/research/domain/chat-reply";

// Imports ticked rows from a stored chat card. The rows come from the saved
// message, never from the request, so an old card imports as well as a new one.
// Each added row then gets its open-access PDF where a link's licence allows,
// the same way the Sources panel does: up to four links, repository copies
// first, stopping at the first that saves. A PDF that can't be saved never
// undoes the add.

const inputSchema = z.object({
  projectId: z.string().min(1).max(80),
  sessionId: z.string().min(1).max(80),
  messageId: z.string().min(1).max(80),
  keys: z.array(z.string().min(1).max(600)).min(1).max(25),
  acceptSimilar: z.array(z.string().max(600)).max(25).default([]),
});

type KeyStatus = "added" | "already" | "similar" | "cap" | "unknown" | "not-tried" | "failed";
type PdfOutcome = "saved" | "not-allowed" | "none" | "failed" | "limit";
type KeyResult = { key: string; status: KeyStatus; sourceId?: string; title?: string; pdf?: PdfOutcome };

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

  const message = await prisma.chatMessage.findFirst({
    where: {
      id: input.data.messageId,
      sessionId: input.data.sessionId,
      role: ChatMessageRole.ASSISTANT,
      session: { ...projectChatScope(userId, project.id), id: input.data.sessionId },
    },
    select: { content: true },
  });
  const card = message ? readResearchCard(message.content) : null;
  if (!card || card.kind !== "papers") return json({ message: "That result could not be found." }, 404);

  const limit = await checkRateLimit(rateLimits.researchImport, userId);
  if (!limit.ok) return json({ message: "Too many imports. Try again later." }, 429, { "retry-after": String(retryAfterSeconds(limit)) });

  const rows = new Map(card.results.map((row) => [row.key, row]));
  const accept = new Set(input.data.acceptSimilar);
  const results: KeyResult[] = [];
  let capped = false;
  let pdfLimited = false;
  const projectId = project.id;
  // One paper at a time: each paper's links take one slot of the PDF fetch
  // limit, and once that runs out the rest are marked "limit" without asking again.
  async function savePdf(row: PaperCardRow, sourceId: string): Promise<PdfOutcome> {
    const { links, found } = await findOpenAccessPdfLinks(row);
    if (found === 0) return "none";
    if (links.length === 0) return "not-allowed";
    if (pdfLimited) return "limit";
    const pdfLimit = await checkRateLimit(rateLimits.researchPdfFetch, userId);
    if (!pdfLimit.ok) {
      pdfLimited = true;
      return "limit";
    }
    try {
      // A scanned PDF is stored; it simply has no text to read.
      return (await attachOpenAccessPdf(userId, projectId, sourceId, row, links)).saved ? "saved" : "failed";
    } catch {
      return "failed";
    }
  }
  for (const key of new Set(input.data.keys)) {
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
    if (imported.status === "added") result.pdf = await savePdf(row, imported.source.id);
    results.push(result);
  }
  revalidatePath("/research/" + project.id);
  return json({ results });
}

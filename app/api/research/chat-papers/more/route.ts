import { NextResponse, type NextRequest } from "next/server";
import { ChatMessageRole } from "@prisma/client";
import { z } from "zod";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { prisma } from "@/src/lib/db/client";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { projectChatScope } from "@/src/features/research/server/chats";
import { annotateResearchCards, readLibraryMatchDois } from "@/src/features/research/server/chat-search";
import { normalizeDoi } from "@/src/features/research/server/scholar/normalize";
import { searchScholarForProject } from "@/src/features/research/server/scholar/search-for-project";
import { readResearchCard, storeResearchCard } from "@/src/features/research/domain/chat-reply";

export const maxDuration = 300;

// "Show more" for a stored papers card: the same query, continued from the
// saved cursors. No model call; appends new results and saves the card back.

const MAX_ROWS = 25;
const inputSchema = z.object({
  projectId: z.string().min(1).max(80),
  sessionId: z.string().min(1).max(80),
  messageId: z.string().min(1).max(80),
});

// Rewrite cursor limits so together they ask for at most `room` more rows.
function fitCursors(pages: unknown[], room: number) {
  const fitted: unknown[] = [];
  let left = room;
  for (const page of pages) {
    if (!page || typeof page !== "object" || left < 1) continue;
    const limit = Math.min(Math.max(1, Math.floor(Number((page as { limit?: unknown }).limit) || 1)), left);
    fitted.push({ ...(page as object), limit });
    left -= limit;
  }
  return fitted;
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });
  if (!auth.ok) return auth.response;
  const json = (data: object, status = 200, headers: Record<string, string> = {}) =>
    auth.finalizeResponse(NextResponse.json(data, {
      status, headers: { "cache-control": "no-store, private", ...headers },
    }));
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ message: "Send a JSON request." }, 415);
  }
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return json({ message: "That result could not be found." }, 400);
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

  const annotate = async (value: typeof card) => (await annotateResearchCards(userId, project.id, [value]))[0];
  const room = MAX_ROWS - card.results.length;
  const pages = fitCursors(card.pages, room);
  if (room < 1 || pages.length === 0) return json({ card: await annotate(card) });

  let search;
  try {
    search = await searchScholarForProject({
      userId, project: { id: project.id, field: project.field ?? null }, query: card.query,
      fromYear: card.filters.fromYear, openAccessOnly: card.filters.openAccessOnly, pages, limit: room,
    });
  } catch {
    search = { ok: false as const, reason: "unavailable" as const };
  }
  if (!search.ok) {
    if (search.reason === "rate-limited") {
      return json({ message: "Too many searches. Try again shortly." }, 429, { "retry-after": String(search.retryAfterSeconds ?? 60) });
    }
    return json({ message: "The paper search is unavailable right now. Try again in a minute." }, 503);
  }

  const keys = new Set(card.results.map((row) => row.key));
  // The same normalised form the Library DOIs use; a value that is not a
  // well-formed DOI still dedupes against itself.
  const doiKey = (doi: string | null) => (doi ? normalizeDoi(doi) ?? doi.toLowerCase() : null);
  // A paper already shown in the Library group shows once, there.
  const dois = new Set([
    ...card.results.flatMap((row) => { const doi = doiKey(row.doi); return doi ? [doi] : []; }),
    ...await readLibraryMatchDois(userId, card.libraryMatches ?? []),
  ]);
  const fresh = search.results.filter((row) => {
    const doi = doiKey(row.doi);
    if (keys.has(row.key) || (doi && dois.has(doi))) return false;
    keys.add(row.key);
    if (doi) dois.add(doi);
    return true;
  });
  const updated = {
    ...card,
    results: [...card.results, ...fresh].slice(0, MAX_ROWS),
    pages: search.pages,
    failedProviders: search.failed,
  };
  await prisma.chatMessage.update({
    where: { id: input.data.messageId },
    data: { content: storeResearchCard(updated) },
  });
  return json({ card: await annotate(updated) });
}

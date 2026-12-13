import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import {
  AiProvider,
  ChatMessageRole,
  ChatSessionMode,
  ChatSessionSurface,
  Prisma,
  UsageFeature,
} from "@prisma/client";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import {
  checkRateLimit,
  rateLimits,
  retryAfterSeconds,
} from "@/src/server/guards/rate-limit";
import {
  isAnyChatProviderConfigured,
  streamStudyPartnerReply,
} from "@/src/features/study-partner/server/chain";
import { readPreferences } from "@/src/features/settings/server/read";
import { prisma } from "@/src/lib/db/client";
import { buildSessionTitle } from "@/src/features/study-partner/domain/session-title";
import { projectChatScope } from "@/src/features/research/server/chats";
import {
  buildNoSourcesCard,
  countProjectSources,
  historyTextForCard,
  readAnnotatedCard,
  runChatPaperSearch,
  saveChatExchange,
} from "@/src/features/research/server/chat-search";
import { PAPER_SEARCH_INTENT, parsePaperSearchRequest } from "@/src/features/research/domain/paper-search-intent";
import { scholarSearchLengths } from "@/src/features/research/domain/scholar";
import { historyFindingCitations, storeFindingCitations } from "@/src/features/research/domain/chat-citations";
import { readResearchCard, readResearchReply, SECTION_CARD_MAX_CANDIDATES, researchReplyFailure, storeResearchCard, storeResearchReply, trimInterruptedResearchReply } from "@/src/features/research/domain/chat-reply";
import { maxResearchChatMessageCharacters } from "@/src/features/research/domain/limits";
import { suggestSearchQuery } from "@/src/features/research/domain/suggest-query";
import { detectDraftRequest, looksLikeDraftRequest, WRITE_HANDOFF_INTENT, WRITE_HANDOFF_REPLY } from "@/src/features/research/domain/write-handoff";
import { formatFromRequest } from "@/src/features/research/domain/format-request";
import { annotateSectionCards, pickSourcesForSectionCard } from "@/src/features/research/server/chat-section-card";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { buildResearchChatContext } from "@/src/features/research/server/research-chat";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";
import {
  beginMeteredTurn,
  isUsageLimitError,
} from "@/src/features/usage/server/meter";

// The project chat: a sibling of the study-partner route, grounded on the
// source pack instead of one document.
//
// It reuses that route's shape deliberately, including the thing that is easy
// to get wrong — `beginMeteredTurn` runs **before** the `ReadableStream` is
// constructed, so a student out of allowance gets a 429 with a message rather
// than a 200 carrying an error inside a stream the client has already started
// rendering.
//
// Charged to `UsageFeature.CHAT`, not to a research bucket. Chat is chat: a
// project chat turn costs what a study-partner turn costs, and filing it
// elsewhere would misreport the /settings breakdown that D7 split the features
// to make honest.

const HISTORY_WINDOW = 12;

function ndjsonResponse(events: Record<string, unknown>[]) {
  return new NextResponse(events.map((event) => JSON.stringify(event) + "\n").join(""), {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache, no-transform" },
  });
}

// A saved reply stores [@source#finding]; the model is shown this pack's
// [S2.3] instead, since the citation rule forbids source ids.
function historyText(content: string, pack: { sourceIds: string[]; findingIdsBySource?: Record<string, string[]> }) {
  const card = readResearchCard(content);
  return card
    ? historyTextForCard(card)
    : historyFindingCitations(readResearchReply(content).text, pack.sourceIds, pack.findingIdsBySource ?? {});
}

function encodeLine(payload: Record<string, unknown>) {
  return new TextEncoder().encode(`${JSON.stringify(payload)}\n`);
}

// The card the client puts straight into the turn: papers and no-sources cards
// are annotated by the search module, section cards by their own.
async function readLiveCard(userId: string, projectId: string, content: string) {
  const card = readResearchCard(content);
  if (card?.kind !== "section") return readAnnotatedCard(userId, projectId, content);
  return (await annotateSectionCards(userId, projectId, [card]))[0] ?? null;
}

// Saves a student message and an app-authored assistant reply together, then
// answers in the same NDJSON shape as the write handoff, plus one `card` event.
async function replyWithoutModel(input: {
  userId: string;
  projectId: string;
  scope: ReturnType<typeof projectChatScope>;
  sessionId: string | null;
  newSessionData: Prisma.ChatSessionUncheckedCreateInput;
  message: string;
  assistantContent: string;
}) {
  const session = await saveChatExchange({
    scope: input.scope,
    existingSessionId: input.sessionId,
    newSessionData: input.newSessionData,
    userText: input.message,
    assistantContent: input.assistantContent,
  });
  if (!session) return NextResponse.json({ message: "Conversation not found." }, { status: 404 });
  revalidatePath("/research");
  revalidatePath(`/research/${input.projectId}`);
  // The exchange is saved, so a failed live annotation must not fail the
  // response: a retry would save it twice. Fall back to the card as stored.
  const card = await readLiveCard(input.userId, input.projectId, input.assistantContent)
    .catch(() => readResearchCard(input.assistantContent));
  const reply = card ? { type: "card", card, messageId: session.assistantMessageId } : { type: "chunk", text: readResearchReply(input.assistantContent).text };
  return ndjsonResponse([
    {
      type: "session", sessionId: session.id,
      ...(session.isNew ? { title: session.title } : {}),
      updatedAt: session.updatedAt, messageCount: session.messageCount,
    },
    reply,
    { type: "saved" },
  ]);
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });

  if (!auth.ok) {
    return auth.response;
  }

  const { appUser, finalizeResponse } = auth;

  // The same rate limit as chat, for the same reason: the credit allowance
  // caps what a day costs, and this caps how fast it can be spent.
  const limit = await checkRateLimit(rateLimits.chat, appUser.id);

  if (!limit.ok) {
    return finalizeResponse(
      NextResponse.json(
        { message: "You are sending messages too quickly. Wait a moment." },
        {
          status: 429,
          headers: { "retry-after": String(retryAfterSeconds(limit)) },
        },
      ),
    );
  }

  let body: { projectId?: unknown; message?: unknown; sessionId?: unknown; intent?: unknown };

  try {
    body = await request.json();
  } catch {
    return finalizeResponse(
      NextResponse.json({ message: "Malformed request." }, { status: 400 }),
    );
  }

  const projectId = String(body.projectId ?? "").trim();
  const message = String(body.message ?? "").trim();
  const sessionId = String(body.sessionId ?? "").trim() || null;

  if (!projectId || !message) {
    return finalizeResponse(
      NextResponse.json(
        { message: "A project and a message are both required." },
        { status: 400 },
      ),
    );
  }

  if (message.length > maxResearchChatMessageCharacters) {
    return finalizeResponse(
      NextResponse.json(
        { message: "That message is too long. Break it into a few questions." },
        { status: 400 },
      ),
    );
  }

  // Resolved owner-scoped **before any context is assembled**, per §6's
  // security note. A project id from a request body is a claim, not a fact.
  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return finalizeResponse(
      NextResponse.json(
        { message: "That project could not be found." },
        { status: 404 },
      ),
    );
  }

  const firstMessage = { role: ChatMessageRole.USER, content: message };
  const newSessionData = {
    userId: appUser.id,
    researchProjectId: projectId,
    mode: ChatSessionMode.RESEARCH,
    surface: ChatSessionSurface.WORKSPACE,
    title: buildSessionTitle(message) || project.title,
  };
  const selectSession = { id: true, title: true, updatedAt: true } as const;

  const scope = projectChatScope(appUser.id, projectId);

  // Paper search: free, no model, no credits. The search runs before anything
  // is saved so a rate limit leaves no trace in the chat.
  const explicitSearch = body.intent === PAPER_SEARCH_INTENT;
  const implicitSearch = explicitSearch || body.intent === WRITE_HANDOFF_INTENT ? null : parsePaperSearchRequest(message);
  if (explicitSearch || implicitSearch) {
    const { min, max } = scholarSearchLengths.query;
    if (explicitSearch && (message.length < min || message.length > max)) {
      return finalizeResponse(NextResponse.json({ message: `Enter ${min} to ${max} characters to search.` }, { status: 400 }));
    }
    if (project.archivedAt) {
      return finalizeResponse(NextResponse.json({ message: "Restore this project before searching for sources." }, { status: 409 }));
    }
    if (sessionId && !(await prisma.chatSession.findFirst({ where: { ...scope, id: sessionId }, select: { id: true } }))) {
      return finalizeResponse(NextResponse.json({ message: "Conversation not found." }, { status: 404 }));
    }
    const request = implicitSearch ?? { query: message };
    const outcome = await runChatPaperSearch({
      userId: appUser.id,
      project: { id: project.id, field: project.field },
      ...request,
    });
    if (outcome.kind === "rate-limited") {
      return finalizeResponse(NextResponse.json(
        { message: "You are searching too quickly. Wait a moment." },
        { status: 429, headers: { "retry-after": String(outcome.retryAfterSeconds ?? 60) } },
      ));
    }
    return finalizeResponse(await replyWithoutModel({
      userId: appUser.id, projectId, scope, sessionId, newSessionData, message,
      assistantContent: outcome.kind === "card" ? outcome.content : outcome.text,
    }));
  }

  // Section requests: a card, no model, no credits. Requests with nothing
  // usable (no part, no candidates, no missing part) keep the model path. The
  // outline is read only for a message that opens like a request.
  if (body.intent !== WRITE_HANDOFF_INTENT && looksLikeDraftRequest(message)) {
    const sections = await prisma.researchSection.findMany({
      where: { userId: appUser.id, projectId },
      select: { id: true, title: true, parentId: true, slot: true },
    });
    const draft = detectDraftRequest(message, sections, project.template);
    if (draft.kind === "section") {
      const part = draft.section && draft.section.parentId ? draft.section : null;
      const candidateIds = (draft.candidates ?? []).filter(({ parentId }) => parentId).map(({ id }) => id).slice(0, SECTION_CARD_MAX_CANDIDATES);
      const missingPart = draft.missingPart ?? null;
      if (part || candidateIds.length > 0 || missingPart) {
        if (project.archivedAt) {
          return finalizeResponse(NextResponse.json({ message: "Restore this project before writing." }, { status: 409 }));
        }
        // A brand-new chat has no earlier papers card to pick from.
        const pickedSourceIds = sessionId ? await pickSourcesForSectionCard(appUser.id, projectId, sessionId, new Date()) : [];
        return finalizeResponse(await replyWithoutModel({
          userId: appUser.id, projectId, scope, sessionId, newSessionData, message,
          assistantContent: storeResearchCard({
            kind: "section",
            sectionId: part?.id ?? null,
            candidateIds: part ? [] : candidateIds,
            missingPart: part ? null : missingPart,
            pickedSourceIds,
            format: part?.slot ? formatFromRequest(message, part.slot) : null,
            outcome: null,
          }),
        }));
      }
    }
  }

  // Landing Write creates a navigation-only conversation. The assistant text
  // is app-authored and the nested write saves both turns together.
  if (body.intent === WRITE_HANDOFF_INTENT) {
    if (sessionId || detectDraftRequest(message).kind !== "whole-paper") {
      return finalizeResponse(NextResponse.json({ message: "Choose a section to write." }, { status: 400 }));
    }
    const repliedAt = new Date();
    const session = await prisma.chatSession.create({
      data: {
        ...newSessionData,
        messages: { create: [
          { ...firstMessage, createdAt: new Date(repliedAt.getTime() - 1) },
          { role: ChatMessageRole.ASSISTANT, content: WRITE_HANDOFF_REPLY, createdAt: repliedAt },
        ] },
      },
      select: selectSession,
    });
    revalidatePath("/research");
    revalidatePath(`/research/${projectId}`);
    const events = [
      { type: "session", sessionId: session.id, title: session.title, updatedAt: session.updatedAt, messageCount: 2 },
      { type: "chunk", text: WRITE_HANDOFF_REPLY },
      { type: "saved" },
    ];
    return finalizeResponse(new NextResponse(events.map((event) => JSON.stringify(event) + "\n").join(""), {
      headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache, no-transform" },
    }));
  }

  const existingSession = sessionId
    ? await prisma.chatSession.findFirst({
        where: { ...scope, id: sessionId },
        select: {
          id: true,
          messages: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: HISTORY_WINDOW,
            select: { role: true, content: true },
          },
        },
      })
    : null;

  if (sessionId && !existingSession) {
    return finalizeResponse(NextResponse.json(
      { message: "Conversation not found." },
      { status: 404 },
    ));
  }

  // Decided before the provider check, so a project with nothing to read gets
  // its answer even when no AI key is set. The context is built once.
  const context = await buildResearchChatContext(
    appUser.id,
    projectId,
    project.title,
  );

  if (!context) {
    if (project.archivedAt) {
      return finalizeResponse(NextResponse.json({ message: "Restore this project to keep chatting." }, { status: 409 }));
    }
    const [sourceCount, noSourcesCard] = await Promise.all([
      countProjectSources(appUser.id, projectId),
      buildNoSourcesCard(appUser.id, { suggestQuery: suggestSearchQuery(message, project) }),
    ]);
    return finalizeResponse(await replyWithoutModel({
      userId: appUser.id, projectId, scope, sessionId, newSessionData, message,
      assistantContent: storeResearchCard({ ...noSourcesCard, sourceCount }),
    }));
  }

  if (!isAnyChatProviderConfigured()) {
    return finalizeResponse(
      NextResponse.json(
        {
          message:
            "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY to use the project chat.",
        },
        { status: 503 },
      ),
    );
  }

  const history = existingSession
    ? [...existingSession.messages].reverse().map((entry) => ({
        role:
          entry.role === ChatMessageRole.USER
            ? ("USER" as const)
            : ("ASSISTANT" as const),
        content: entry.role === ChatMessageRole.USER
          ? entry.content
          : historyText(entry.content, context),
      }))
    : [];

  const preferences = await readPreferences(appUser.id);

  const estimate = estimateChatTurn({
    message,
    history,
    document: context.document,
  });

  let turn;

  try {
    // Before the stream opens, and that ordering is the whole point: a 429
    // has to be a status code the client can read, not an error object
    // arriving inside a response it already committed to rendering.
    turn = await beginMeteredTurn({
      userId: appUser.id,
      timeZone: appUser.timeZone,
      feature: UsageFeature.CHAT,
      estimate,
    });
  } catch (error) {
    if (isUsageLimitError(error)) {
      return finalizeResponse(
        NextResponse.json(
          { message: error.message, usage: error.snapshot },
          { status: 429 },
        ),
      );
    }

    throw error;
  }

  let session: { id: string; title: string; updatedAt: Date };
  try {
    session = existingSession
      ? await prisma.chatSession.update({
          where: { ...scope, id: existingSession.id },
          data: { updatedAt: new Date(), messages: { create: firstMessage } },
          select: selectSession,
        })
      : await prisma.chatSession.create({
          data: {
            ...newSessionData,
            messages: { create: firstMessage },
          },
          select: selectSession,
        });
  } catch (error) {
    await turn.settle().catch((settleError: unknown) => {
      console.error("[research.chat] could not release usage after a write failure:", settleError);
    });
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2025" || error.code === "P2003")) {
      return finalizeResponse(NextResponse.json({ message: "Conversation not found." }, { status: 404 }));
    }
    throw error;
  }

  let connected = true;
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      connected = false;
    },
    async start(controller) {
      function emit(event: Record<string, unknown>) {
        if (connected) controller.enqueue(encodeLine(event));
      }
      // The whole turn runs inside the metering context, so every provider
      // call the chain makes is charged to this message rather than going
      // unmetered.
      await turn.run(async () => {
        let fullText = "";
        let interrupted = false;
        let replyProvider: AiProvider | null = null;
        let replyModel: string | null = null;

        emit({
          type: "session", sessionId: session.id,
          ...(existingSession ? {} : { title: session.title, updatedAt: session.updatedAt }),
          sourceIds: context.sourceIds,
          // The finding numbers this pack gave the model, so a streamed [S2.3]
          // names the finding the save will store, not the page's card order.
          findingIdsBySource: context.findingIdsBySource ?? {},
        });

        try {
          for await (const event of streamStudyPartnerReply({
            message,
            history,
            document: context.document,
            preferredProvider: preferences.preferredProvider,
            // Forced, whatever the student's setting. A project chat that
            // drew on general knowledge would answer questions about their
            // literature with things no paper in it says.
            grounding: "strict",
            checkCompletion: true,
            displayName: appUser.displayName ?? undefined,
          })) {
            if (event.type === "meta") {
              replyProvider = event.provider;
              replyModel = event.model;
              emit({
                type: "meta",
                provider: event.provider,
                model: event.model,
                sourceCount: context.sourceCount,
              });
              continue;
            }

            fullText += event.text;
            emit({ type: "chunk", text: event.text });
          }
        } catch (error) {
          console.error("[research.chat] provider reply interrupted:", replyProvider, error);
          fullText = trimInterruptedResearchReply(fullText);
          interrupted = true;
        }

        try {
          if (!fullText.trim()) {
            emit({ type: "error", message: researchReplyFailure, clearReply: true });
          } else {
            // [S2.3] becomes a stable [@source#finding] before it is stored, so
            // a card edited later cannot retarget an old chip.
            const storedText = storeFindingCitations(fullText, context.sourceIds, context.findingIdsBySource ?? {});
            await prisma.chatMessage.create({
              data: {
                sessionId: session.id,
                role: ChatMessageRole.ASSISTANT,
                content: storeResearchReply(storedText, interrupted),
                researchSourceIds: context.sourceIds,
                provider: replyProvider,
                model: replyModel,
              },
            });
            emit(interrupted ? { type: "interrupted", text: storedText } : { type: "saved", text: storedText });
          }
        } catch (error) {
          console.error("[research.chat] could not save reply:", error);
          emit({ type: "error", message: researchReplyFailure, clearReply: interrupted });
        } finally {
          try {
            const usage = await turn.settle();

            emit({ type: "usage", usage });
          } catch (error) {
            console.error("[research.chat] could not report usage:", error);
          }

          revalidatePath("/research");
          revalidatePath(`/research/${projectId}`);
          if (connected) controller.close();
        }
      });
    },
  });

  // Cookie headers are finalized before the stream starts; its body remains
  // untouched and is not buffered.
  return finalizeResponse(
    new NextResponse(stream, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-cache, no-transform",
      },
    }),
  );
}

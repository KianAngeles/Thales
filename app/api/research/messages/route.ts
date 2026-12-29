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
import { isOutOfTime } from "@/src/lib/ai/job-deadline";
import { parseQuotedCredits } from "@/src/features/documents/domain/study-set-size";
import { prisma } from "@/src/lib/db/client";
import { buildSessionTitle } from "@/src/features/study-partner/domain/session-title";
import { projectChatScope } from "@/src/features/research/server/chats";
import { buildResearchHistory } from "@/src/features/research/server/chat-history";
import { historyChars } from "@/src/features/research/domain/trim-history";
import {
  buildNoSourcesCard,
  countProjectSources,
  readAnnotatedCard,
  runChatPaperSearch,
  saveChatExchange,
} from "@/src/features/research/server/chat-search";
import { PAPER_SEARCH_INTENT, parsePaperSearchRequest } from "@/src/features/research/domain/paper-search-intent";
import { scholarSearchLengths } from "@/src/features/research/domain/scholar";
import { storeFindingCitations } from "@/src/features/research/domain/chat-citations";
import { continueResearchReply, findRealQuestion, readResearchCard, readResearchReply, recentCitedSourceIds, SECTION_CARD_MAX_CANDIDATES, researchReplyFailure, researchReplyTooLarge, storeResearchCard, storeResearchReply, trimInterruptedResearchReply } from "@/src/features/research/domain/chat-reply";
import { maxResearchChatMessageCharacters } from "@/src/features/research/domain/limits";
import { suggestSearchQuery } from "@/src/features/research/domain/suggest-query";
import { detectDraftRequest, looksLikeDraftRequest, WRITE_HANDOFF_INTENT, WRITE_HANDOFF_REPLY } from "@/src/features/research/domain/write-handoff";
import { formatFromRequest } from "@/src/features/research/domain/format-request";
import { annotateSectionCards, pickSourcesForSectionCard } from "@/src/features/research/server/chat-section-card";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { buildResearchChatContext } from "@/src/features/research/server/research-chat";
import { planResearchChat, RESEARCH_CHAT_GROUNDING, type ResearchChatPlan, type ResearchChatRequest } from "@/src/features/research/server/chat-request";
import { AI_BUSY, aiNotSetUp, ProviderChainError } from "@/src/lib/ai/provider-errors";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";
import { needsGemini } from "@/src/lib/ai/turn-attempts";
import type { UsageEstimate } from "@/src/features/usage/domain/credits";
import { ASK_AGAIN_INTENT, ASK_ALL_INTENT } from "@/src/features/research/domain/reply-flags";
import { HISTORY_WINDOW, nothingMoreMessage, prepareAskAgain } from "@/src/features/research/server/ask-again";
import {
  beginMeteredTurn,
  isUsageLimitError,
} from "@/src/features/usage/server/meter";

export const maxDuration = 300;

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

/** The papers the latest reply was given: what a Continue picks up from. */
function interruptedReplySourceIds(messages: readonly { role: string; researchSourceIds?: string[] | null }[]): string[] {
  return messages.findLast((message) => message.role === "ASSISTANT")?.researchSourceIds ?? [];
}

function ndjsonResponse(events: Record<string, unknown>[]) {
  return new NextResponse(events.map((event) => JSON.stringify(event) + "\n").join(""), {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache, no-transform" },
  });
}

function noProviderResponse() {
  return NextResponse.json(
    { message: aiNotSetUp("research-chat").message },
    { status: 503 },
  );
}

// Before anything is saved or metered, so the question goes back to the composer.
function tooLargeResponse() {
  return NextResponse.json({ message: researchReplyTooLarge }, { status: 413 });
}

// Google's count couldn't be read, so whether its AI could take the request isn't known.
function busyResponse() {
  return NextResponse.json({ message: AI_BUSY }, { status: 503 });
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

/**
 * Whether this student's chat is gone, deleted itself or with its project. If
 * that can't be read, the answer is no, which keeps the turn free.
 */
async function isChatDeleted(scope: ReplyInput["scope"], sessionId: string) {
  try {
    return !(await prisma.chatSession.findFirst({ where: { ...scope, id: sessionId }, select: { id: true } }));
  } catch (error) {
    console.error("[research.chat] could not check whether the chat still exists:", error);
    return false;
  }
}

// A reply that followed "Continue" can be asked again only if a real question
// stands behind it. The reply is already saved, so a failed lookup hides the
// button rather than failing the turn.
async function hasRealQuestion(sessionId: string, replyId: string) {
  try {
    const messages = await prisma.chatMessage.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, role: true, content: true },
    });
    return findRealQuestion(messages, replyId) !== null;
  } catch {
    return false;
  }
}

type ReplyInput = {
  /** When the request began. */
  startedAt: number;
  appUser: { id: string; timeZone: string | null };
  finalizeResponse: (response: NextResponse) => NextResponse;
  projectId: string;
  scope: ReturnType<typeof projectChatScope>;
  plan: ResearchChatPlan & { sent: ResearchChatRequest };
  /** What the model is asked this turn, which is not always what is stored. */
  modelMessage: string;
  /** The student message as stored. */
  userContent: string;
  estimate: UsageEstimate;
  existingSessionId: string | null;
  newSessionData: Prisma.ChatSessionUncheckedCreateInput;
  /** Either re-ask: after a flag, or with every paper. */
  askAgain: boolean;
  /** What the student confirmed, for an ask-again turn: it runs only if it costs no more. */
  quotedCredits?: number;
};

// Everything after the turn is composed: the quote check, metering, the saves
// and the stream. A normal turn and an ask-again turn both come through here.
async function runMeteredReply(input: ReplyInput) {
  const selectSession = { id: true, title: true, updatedAt: true } as const;
  const { appUser, finalizeResponse, projectId, scope, plan, modelMessage, userContent, estimate, existingSessionId, newSessionData, askAgain, quotedCredits } = input;
  // Changes when other papers are sent than planned: the providers with room
  // for more all failed, or Gemini's day reset in between.
  let { context, history } = plan.sent;
  // The quote check comes before anything is metered or saved: an estimate
  // above what the student confirmed means nothing runs and the new price goes
  // back to them. An ordinary message has no price to confirm.
  if (askAgain && estimate.credits > parseQuotedCredits(String(quotedCredits))) {
    return finalizeResponse(NextResponse.json(
      { message: "The price changed. Review it and confirm again.", quote: estimate.credits },
      { status: 409 },
    ));
  }

  const preferences = await readPreferences(appUser.id);

  const meterInput = {
    userId: appUser.id,
    timeZone: appUser.timeZone,
    startedAt: input.startedAt,
    feature: UsageFeature.CHAT,
    estimate,
    storeChargedCredits: true,
    // Project chats read source cards, never a PDF file.
    needsGemini: needsGemini(),
  };
  let turn;

  try {
    // Before the stream opens, and that ordering is the whole point: a 429
    // has to be a status code the client can read, not an error object
    // arriving inside a response it already committed to rendering.
    turn = await beginMeteredTurn(meterInput);
  } catch (error) {
    if (isUsageLimitError(error)) {
      return finalizeResponse(
        NextResponse.json(
          { message: error.message, usage: error.snapshot },
          { status: 429 },
        ),
      );
    }

    if (isOutOfTime(error)) {
      return finalizeResponse(NextResponse.json({ message: error.message }, { status: 503 }));
    }

    throw error;
  }

  // One line per metered turn, to check what relevant-paper selection saves.
  // Counts only: no ids, nothing about the student.
  console.info(`[research.chat] papers given=${context.sourceIds.length} available=${context.availableCount} mode=${context.selection.mode} reason=${context.selection.reason} historyChars=${historyChars(history)}`);

  let session: { id: string; title: string; updatedAt: Date };
  try {
    session = existingSessionId
      ? await prisma.chatSession.update({
          where: { ...scope, id: existingSessionId },
          data: { updatedAt: new Date(), messages: { create: { role: ChatMessageRole.USER, content: userContent } } },
          select: selectSession,
        })
      : await prisma.chatSession.create({
          data: {
            ...newSessionData,
            messages: { create: { role: ChatMessageRole.USER, content: userContent } },
          },
          select: selectSession,
        });
  } catch (error) {
    await turn.settle({ waive: true }).catch((settleError: unknown) => {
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
        let failure: string = researchReplyFailure;
        let kept = false;
        let chatDeleted = false;

        emit({
          type: "session", sessionId: session.id,
          ...(existingSessionId ? {} : { title: session.title, updatedAt: session.updatedAt }),
          sourceIds: context.sourceIds,
          // The finding numbers this pack gave the model, so a streamed [S2.3]
          // names the finding the save will store, not the page's card order.
          findingIdsBySource: context.findingIdsBySource ?? {},
        });

        try {
          for await (const event of streamStudyPartnerReply({
            message: modelMessage,
            history: plan.full.history,
            document: plan.full.document,
            // Papers go whole or not at all: a card cut part way leaves
            // findings under another paper's label.
            smaller: plan.smaller,
            preferredProvider: preferences.preferredProvider,
            // Forced, whatever the student's setting. A project chat that
            // drew on general knowledge would answer questions about their
            // literature with things no paper in it says.
            grounding: RESEARCH_CHAT_GROUNDING,
            checkCompletion: true,
            skipReformat: true,
          })) {
            if (event.type === "meta") {
              replyProvider = event.provider;
              replyModel = event.model;
              const sent = event.sent ?? plan.full;
              const changed = sent.context !== context;
              if (changed) {
                ({ context, history } = sent);
                console.info(`[research.chat] sent other papers than planned: given=${context.sourceIds.length} available=${context.availableCount} historyChars=${historyChars(history)}`);
              }
              emit({
                type: "meta",
                provider: event.provider,
                model: event.model,
                sourceCount: context.sourceCount,
                ...(changed ? { sourceIds: context.sourceIds, findingIdsBySource: context.findingIdsBySource } : {}),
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
          if (error instanceof ProviderChainError) {
            // Fewer papers may work right now, even if waiting would work too.
            // The question was saved before any AI was asked; only the reply is missing.
            failure = error.tooLarge
              ? researchReplyTooLarge
              : error.message.replace("Nothing was saved.", "Your question is saved.");
          } else if (isUsageLimitError(error) || isOutOfTime(error)) {
            // Google's requests ran out after the turn began, and only its AI could
            // answer. Or the job's time is up. Shown only when no text is kept,
            // which is free.
            failure = error.message;
          }
        }

        try {
          if (!fullText.trim()) {
            emit({ type: "error", message: failure, clearReply: true });
          } else {
            // [S2.3] becomes a stable [@source#finding] before it is stored, so
            // a card edited later cannot retarget an old chip.
            const storedText = storeFindingCitations(fullText, context.sourceIds, context.findingIdsBySource ?? {});
            const savedReply = await prisma.chatMessage.create({
              data: {
                sessionId: session.id,
                role: ChatMessageRole.ASSISTANT,
                content: storeResearchReply(storedText, interrupted),
                researchSourceIds: context.sourceIds,
                provider: replyProvider,
                model: replyModel,
              },
            });
            kept = true;
            // The id lets the client flag this reply without a reload; whether
            // it can be asked again depends on a real question standing behind it.
            const canAskAgain = askAgain || userContent !== continueResearchReply
              ? true
              : await hasRealQuestion(session.id, savedReply.id);
            // The counts let the client say "Answered from N of M papers" without a reload.
            emit({
              type: interrupted ? "interrupted" : "saved", text: storedText, messageId: savedReply.id, canAskAgain,
              givenCount: context.sourceIds.length, availableCount: context.availableCount,
            });
          }
        } catch (error) {
          console.error("[research.chat] could not save reply:", error);
          emit({ type: "error", message: researchReplyFailure, clearReply: interrupted });
          if (!kept) chatDeleted = await isChatDeleted(input.scope, session.id);
        } finally {
          try {
            // Only an error reached the student: no usable text, or a reply
            // that could not be saved. That costs them nothing. Closing the page
            // is not an error, since the reply was still saved, and deleting the
            // chat while it streamed is the student's own action: both are charged.
            const usage = await turn.settle({ waive: !kept && !chatDeleted });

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

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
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

  let body: { projectId?: unknown; message?: unknown; sessionId?: unknown; intent?: unknown; messageId?: unknown; quotedCredits?: unknown };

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
  const askAll = body.intent === ASK_ALL_INTENT;
  const askAgain = askAll || body.intent === ASK_AGAIN_INTENT;
  const askAgainMessageId = String(body.messageId ?? "").trim();
  const quotedCredits = body.quotedCredits;

  // An ask-again turn derives its question on the server from the reply (the
  // flagged one, or any for ask-all), so it carries no message and the client
  // cannot choose the question.
  if (askAgain) {
    if (!projectId || !sessionId || !askAgainMessageId || typeof quotedCredits !== "number" || !Number.isInteger(quotedCredits) || quotedCredits < 0) {
      return finalizeResponse(NextResponse.json({ message: "A project, chat, reply and quoted price are all required." }, { status: 400 }));
    }
  } else if (!projectId || !message) {
    return finalizeResponse(
      NextResponse.json(
        { message: "A project and a message are both required." },
        { status: 400 },
      ),
    );
  }

  if (!askAgain && message.length > maxResearchChatMessageCharacters) {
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

  if (askAgain) {
    // Every read first (the papers are chosen for the re-asked question), then
    // the answers in their order: no readable sources, no provider, no reply.
    const prepared = await prepareAskAgain({
      userId: appUser.id, projectId, projectTitle: project.title, sessionId: sessionId!, messageId: askAgainMessageId,
      mode: askAll ? "all" : "flag",
    });
    if (prepared.status === "no-sources") {
      return finalizeResponse(NextResponse.json({ message: "Add a source this project can read before asking again." }, { status: 409 }));
    }
    if (!isAnyChatProviderConfigured()) return finalizeResponse(noProviderResponse());
    if (prepared.status === "no-reply") {
      return finalizeResponse(NextResponse.json({ message: "That reply could not be found." }, { status: 404 }));
    }
    if (prepared.status === "too-large") return finalizeResponse(tooLargeResponse());
    if (prepared.status === "busy") return finalizeResponse(busyResponse());
    // Message only: a 409 carrying `quote` reads to the client as a new price.
    if (prepared.status === "nothing-more") {
      return finalizeResponse(NextResponse.json({ message: nothingMoreMessage(prepared.given, prepared.available) }, { status: 409 }));
    }
    return runMeteredReply({
      startedAt, appUser, finalizeResponse, projectId, scope,
      plan: prepared.plan,
      modelMessage: prepared.message,
      userContent: prepared.userContent,
      estimate: prepared.estimate,
      existingSessionId: sessionId,
      newSessionData,
      askAgain: true,
      quotedCredits: quotedCredits as number,
    });
  }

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
            select: { id: true, role: true, content: true, researchSourceIds: true },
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

  const earlierMessages = existingSession ? [...existingSession.messages].reverse() : [];

  // Decided before the provider check, so a project with nothing to read gets
  // its answer even when no AI key is set. The context is built once, from the
  // papers this question needs: the ones it names, the ones the last two
  // replies cited when it follows up, and the ones its topic matches.
  // If some must be dropped to fit, a Continue keeps the ones its question named.
  const continuing = message === continueResearchReply;
  const cutOffReplyId = earlierMessages.findLast(({ role }) => role === ChatMessageRole.ASSISTANT)?.id ?? "";
  const context = await buildResearchChatContext(appUser.id, projectId, project.title, {
    question: continuing ? findRealQuestion(earlierMessages, cutOffReplyId)?.content ?? message : message,
    recentCitedIds: recentCitedSourceIds(earlierMessages),
    // A Continue carries a follow-up cue but no question: it goes on from the
    // papers the cut-off reply was given, not from the ones it had cited.
    ...(continuing ? { reuseSourceIds: interruptedReplySourceIds(earlierMessages) } : {}),
  });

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

  if (!isAnyChatProviderConfigured()) return finalizeResponse(noProviderResponse());

  const plan = await planResearchChat({
    userId: appUser.id, message, context,
    historyFor: await buildResearchHistory(appUser.id, earlierMessages),
  });
  const { sent } = plan;
  if (!sent) return finalizeResponse(plan.countUnread ? busyResponse() : tooLargeResponse());

  return runMeteredReply({
    startedAt, appUser, finalizeResponse, projectId, scope, plan: { ...plan, sent },
    modelMessage: message,
    userContent: message,
    estimate: estimateChatTurn({ message, history: sent.history, document: sent.document }),
    existingSessionId: existingSession?.id ?? null,
    newSessionData,
    askAgain: false,
  });
}


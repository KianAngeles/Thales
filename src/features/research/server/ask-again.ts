import "server-only";

import { ChatMessageRole, type ChatReplyFlagReason } from "@prisma/client";
import {
  findRealQuestion,
  recentCitedSourceIds,
  storeAskAgainQuestion,
  type AskAgainReason,
} from "@/src/features/research/domain/chat-reply";
import { REPLY_FLAG_LABELS } from "@/src/features/research/domain/reply-flags";
import { buildResearchHistory, type HistoryMessage, type ResearchHistory } from "@/src/features/research/server/chat-history";
import { planResearchChat, type ResearchChatPlan, type ResearchChatRequest } from "@/src/features/research/server/chat-request";
import { projectChatScope } from "@/src/features/research/server/chats";
import {
  buildResearchChatContext,
  type ResearchChatContext,
} from "@/src/features/research/server/research-chat";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";
import type { UsageEstimate } from "@/src/features/usage/domain/credits";
import { prisma } from "@/src/lib/db/client";

/** How many earlier messages a research turn sends the model. */
export const HISTORY_WINDOW = 12;

/**
 * `flag`: re-ask a reply this student flagged, with the papers chosen afresh
 * for its question. `all`: "Ask again using all" — no flag, every paper.
 */
export type AskAgainMode = "flag" | "all";

export type AskAgainInput = {
  userId: string;
  /** What the student asked to be called: it is part of the prompt. */
  displayName: string | null | undefined;
  projectId: string;
  projectTitle: string;
  sessionId: string;
  messageId: string;
  mode: AskAgainMode;
};

export type AskAgainTurn = {
  question: string;
  reason: AskAgainReason;
  /** The window before the question, numbered for the papers it is sent with. */
  historyFor: (context: ResearchChatContext) => ResearchHistory;
  /** What the model is told besides the question; none for `all`. */
  instruction: string | null;
  /** The papers the reply being re-asked was given. */
  givenIds: string[];
};

function askAgainInstruction(reason: ChatReplyFlagReason, note: string | null) {
  return `The student flagged the previous answer to this question as: ${REPLY_FLAG_LABELS[reason]}.${note ? ` Their note: "${note}"` : ""} Answer again using only what the source notes say, and cite every claim.`;
}

type FoundQuestion = {
  question: string;
  reason: AskAgainReason;
  instruction: string | null;
  /** The history window before the question, oldest first. */
  before: HistoryMessage[];
  /** The papers the two replies before the question cited, most recent first. */
  recentCitedIds: string[];
  /** The papers the reply was given; none for one saved before that was recorded. */
  givenIds: string[];
};

// Owner-scoped; null unless the message is a reply in this chat, flagged by
// this student when the mode needs a flag, with a real question behind it.
async function findAskAgainQuestion(input: AskAgainInput): Promise<FoundQuestion | null> {
  const session = await prisma.chatSession.findFirst({
    where: { ...projectChatScope(input.userId, input.projectId), id: input.sessionId },
    select: {
      messages: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, role: true, content: true, researchSourceIds: true },
      },
    },
  });
  const reply = session?.messages.find((message) => message.id === input.messageId);
  if (!session || !reply || reply.role !== ChatMessageRole.ASSISTANT) return null;

  let reason: AskAgainReason = "ALL";
  let instruction: string | null = null;
  if (input.mode === "flag") {
    const flag = await prisma.chatReplyFlag.findFirst({
      where: { messageId: input.messageId, userId: input.userId },
      select: { reason: true, note: true },
    });
    if (!flag) return null;
    reason = flag.reason;
    instruction = askAgainInstruction(flag.reason, flag.note);
  }

  const question = findRealQuestion(session.messages, input.messageId);
  if (!question) return null;
  const earlier = session.messages.slice(0, session.messages.findIndex((message) => message.id === question.id));

  return {
    question: question.content,
    reason,
    instruction,
    before: earlier.slice(-HISTORY_WINDOW),
    recentCitedIds: recentCitedSourceIds(earlier),
    givenIds: reply.researchSourceIds ?? [],
  };
}

/**
 * What re-asking sends, with the context it is grounded on. Every read happens
 * here, so a caller can answer in its own order. `context` is null when the
 * project has nothing readable; `turn` is null when there is no such reply to
 * re-ask (then the context is the all-papers one, only to tell the two apart).
 * The history is the window before the question, built by the same rules as
 * any turn (the student's note never reaches it).
 */
export async function buildAskAgainTurn(
  input: AskAgainInput,
): Promise<{ context: ResearchChatContext | null; turn: AskAgainTurn | null }> {
  const found = await findAskAgainQuestion(input);
  const options = !found
    ? {}
    : input.mode === "all"
      ? { all: true, question: found.question }
      : { question: found.question, recentCitedIds: found.recentCitedIds };
  const context = await buildResearchChatContext(input.userId, input.projectId, input.projectTitle, options);
  if (!context || !found) return { context, turn: null };

  return {
    context,
    turn: {
      question: found.question,
      reason: found.reason,
      historyFor: await buildResearchHistory(input.userId, found.before),
      instruction: found.instruction,
      givenIds: found.givenIds,
    },
  };
}

export type PreparedAskAgain =
  | { status: "no-sources" }
  | { status: "no-reply" }
  /** No provider open to this student can take even its fewest papers. */
  | { status: "too-large" }
  /** "All" would send no more papers than the reply already got: not worth a price. */
  | { status: "nothing-more"; given: number; available: number }
  | {
    status: "ready";
    plan: ResearchChatPlan & { sent: ResearchChatRequest };
    turn: AskAgainTurn;
    /** What the model is asked. */
    message: string;
    /** The student message as stored: the question with its `Asked again` marker. */
    userContent: string;
    estimate: UsageEstimate;
  };

export function nothingMoreMessage(given: number, available: number) {
  // Every paper was already used: there is nothing to wait for.
  if (given >= available) {
    return available === 1 ? "This reply already used the only paper." : `This reply already used all ${available} papers.`;
  }
  return `This reply already used every paper that fits right now (${given} of ${available}). Try again later, when all ${available} can be sent.`;
}

/**
 * The one place a re-ask is composed and priced, per mode, so the quote the
 * student confirms and the hold the messages route takes cannot drift apart.
 */
export async function prepareAskAgain(input: AskAgainInput): Promise<PreparedAskAgain> {
  const { context, turn } = await buildAskAgainTurn(input);
  if (!context) return { status: "no-sources" };
  if (!turn) return { status: "no-reply" };
  const message = turn.instruction ? `${turn.question}\n\n${turn.instruction}` : turn.question;
  const plan = await planResearchChat({
    userId: input.userId, displayName: input.displayName, message, context, historyFor: turn.historyFor,
  });
  const { sent } = plan;
  if (!sent) return { status: "too-large" };
  // Only papers the reply already had would be the same answer, paid for twice.
  // "given" counts the reply's papers the project still has, so a deleted one
  // never makes it read more than "available".
  if (input.mode === "all") {
    const given = new Set(turn.givenIds);
    if (sent.context.sourceIds.every((id) => given.has(id))) {
      const available = [...sent.context.sourceIds, ...sent.context.notSent.map((paper) => paper.id)];
      return {
        status: "nothing-more",
        given: available.filter((id) => given.has(id)).length,
        available: sent.context.availableCount,
      };
    }
  }
  const estimate = estimateChatTurn({ message, history: sent.history, document: sent.document });
  return {
    status: "ready",
    plan: { ...plan, sent },
    turn,
    message,
    userContent: storeAskAgainQuestion(turn.question, turn.reason),
    estimate,
  };
}

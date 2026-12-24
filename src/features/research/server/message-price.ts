import "server-only";

import { chatSourceCite } from "@/src/features/research/domain/chat-source-labels";
import { readAuthors } from "@/src/features/research/domain/source-fields";
import { HISTORY_MAX_CHARS, historyChars } from "@/src/features/research/domain/trim-history";
import { HISTORY_WINDOW } from "@/src/features/research/server/ask-again";
import { buildResearchHistory } from "@/src/features/research/server/chat-history";
import { planResearchChat } from "@/src/features/research/server/chat-request";
import { projectChatScope } from "@/src/features/research/server/chats";
import { buildResearchChatContext } from "@/src/features/research/server/research-chat";
import { loadProjectSourceRows } from "@/src/features/research/server/source-pack";
import { chatMessagePrice, PRICED_MESSAGE_CHARS } from "@/src/features/usage/domain/chat-message-price";
import { chatDocumentSize, chatMessageProvider } from "@/src/features/usage/domain/estimates";
import { getGroqProvider, getOpenRouterProvider } from "@/src/lib/ai/providers/index";
import { promptCharBudget } from "@/src/lib/ai/token-budget";
import { prisma } from "@/src/lib/db/client";

/**
 * The line under a project chat's box: the request that carries every paper
 * that fits. Null when no message would cost anything, because no AI is set up
 * or the project has no paper it can read.
 */
export async function readResearchMessagePrice(input: {
  user: { id: string; displayName: string | null };
  project: { id: string; title: string };
  sessionId: string | null;
}): Promise<number | null> {
  const { user, project, sessionId } = input;
  const provider = chatMessageProvider();
  if (!provider) return null;

  const [context, rows, session] = await Promise.all([
    buildResearchChatContext(user.id, project.id, project.title, { all: true }),
    loadProjectSourceRows(user.id, project.id),
    sessionId
      ? prisma.chatSession.findFirst({
          where: { ...projectChatScope(user.id, project.id), id: sessionId },
          select: {
            messages: {
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: HISTORY_WINDOW,
              select: { id: true, role: true, content: true, researchSourceIds: true },
            },
          },
        })
      : null,
  ]);
  if (!context) return null;

  const messages = session ? [...session.messages].reverse() : [];
  const historyFor = await buildResearchHistory(user.id, messages);

  // A reply's citations are written for the papers sent beside it: a label for
  // one that is, a name for one that isn't. So the history is measured with
  // every paper and with none, and one that had to be cut counts as full, since
  // other papers would have cut it elsewhere.
  const histories = [
    historyFor(context),
    historyFor({
      sourceIds: [],
      notSent: rows.map((row) => ({
        id: row.id,
        cite: chatSourceCite({ title: row.title, year: row.year, firstAuthorFamily: readAuthors(row.authors)[0]?.family ?? null }),
      })),
    }),
  ];
  const history = Math.max(
    ...histories.map(historyChars),
    histories.some((entries) => entries.length < messages.length) ? HISTORY_MAX_CHARS : 0,
  );
  const document = chatDocumentSize(context.document);

  // Planned for an empty message, which leaves the most room for papers.
  const plan = await planResearchChat({
    userId: user.id, displayName: user.displayName, message: "", context, historyFor,
  });
  if (plan.sent === plan.full) return chatMessagePrice({ provider, historyChars: history, document });

  // Some papers must stay out, and the question decides which. Whichever they
  // are, the message, the history and the papers share one request's room.
  const room = Math.max(...[getGroqProvider(), getOpenRouterProvider()].map((entry) =>
    entry?.maxRequestTokens ? promptCharBudget(entry.maxRequestTokens) : 0));

  return chatMessagePrice({
    provider,
    historyChars: 0,
    document: { ...document, chars: Math.min(history + document.chars, Math.max(0, room - PRICED_MESSAGE_CHARS)) },
  });
}

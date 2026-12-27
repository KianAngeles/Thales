import { NextResponse, type NextRequest } from "next/server";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";
import { nothingMoreMessage, prepareAskAgain, type AskAgainMode } from "@/src/features/research/server/ask-again";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { researchReplyTooLarge } from "@/src/features/research/domain/chat-reply";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { AI_BUSY, aiNotSetUp } from "@/src/lib/ai/provider-errors";

const QUOTE_MODES: readonly AskAgainMode[] = ["flag", "all"];

// The price of asking a question again — after a flag (`mode: "flag"`, the
// default) or with every paper (`mode: "all"`) — shown before the student
// confirms. Free: it reads, estimates and answers. It never meters and never
// writes, and it shares its composition with the messages route so the two
// cannot disagree.
export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });
  if (!auth.ok) return auth.response;
  const { appUser, finalizeResponse } = auth;

  const limit = await checkRateLimit(rateLimits.chat, appUser.id);
  if (!limit.ok) {
    return finalizeResponse(NextResponse.json(
      { message: "You are sending messages too quickly. Wait a moment." },
      { status: 429, headers: { "retry-after": String(retryAfterSeconds(limit)) } },
    ));
  }

  let body: { projectId?: unknown; sessionId?: unknown; messageId?: unknown; mode?: unknown };
  try {
    body = await request.json();
  } catch {
    return finalizeResponse(NextResponse.json({ message: "Malformed request." }, { status: 400 }));
  }
  const projectId = String(body.projectId ?? "").trim();
  const sessionId = String(body.sessionId ?? "").trim();
  const messageId = String(body.messageId ?? "").trim();
  if (!projectId || !sessionId || !messageId) {
    return finalizeResponse(NextResponse.json({ message: "A project, chat and reply are all required." }, { status: 400 }));
  }
  const mode = body.mode ?? "flag";
  if (!QUOTE_MODES.includes(mode as AskAgainMode)) {
    return finalizeResponse(NextResponse.json({ message: "Unknown quote mode." }, { status: 400 }));
  }

  const project = await readOwnedProject(appUser.id, projectId);
  if (!project) {
    return finalizeResponse(NextResponse.json({ message: "That project could not be found." }, { status: 404 }));
  }
  const prepared = await prepareAskAgain({
    userId: appUser.id, projectId, projectTitle: project.title, sessionId, messageId, mode: mode as AskAgainMode,
  });
  if (prepared.status === "no-sources") {
    return finalizeResponse(NextResponse.json({ message: "Add a source this project can read before asking again." }, { status: 409 }));
  }

  if (!isAnyChatProviderConfigured()) {
    return finalizeResponse(NextResponse.json(
      { message: aiNotSetUp("research-chat").message },
      { status: 503 },
    ));
  }

  if (prepared.status === "no-reply") {
    return finalizeResponse(NextResponse.json({ message: "That reply could not be found." }, { status: 404 }));
  }
  if (prepared.status === "too-large") {
    return finalizeResponse(NextResponse.json({ message: researchReplyTooLarge }, { status: 413 }));
  }
  if (prepared.status === "busy") {
    return finalizeResponse(NextResponse.json({ message: AI_BUSY }, { status: 503 }));
  }
  if (prepared.status === "nothing-more") {
    return finalizeResponse(NextResponse.json({ message: nothingMoreMessage(prepared.given, prepared.available) }, { status: 409 }));
  }
  return finalizeResponse(NextResponse.json({
    credits: prepared.estimate.credits, question: prepared.turn.question,
    // Fewer than all when no provider open to this student can take them all.
    givenCount: prepared.plan.sent.context.sourceIds.length, availableCount: prepared.plan.sent.context.availableCount,
  }));
}

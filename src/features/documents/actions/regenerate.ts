"use server";

import { DocumentExtractionStatus, UsageFeature } from "@prisma/client";
import { needsGemini } from "@/src/lib/ai/turn-attempts";
import { prisma } from "@/src/lib/db/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/src/features/documents/server/grounding";
import { revalidateDocumentRoutes } from "@/src/features/documents/actions/revalidate";
import { generateAndSaveDocumentSummary } from "@/src/features/documents/server/summary-generation";
import {
  generateAndSaveDocumentFlashcards,
  revalidateFlashcardRoutes,
} from "@/src/features/flashcards/server/generation";
import {
  generateAndSaveDocumentQuiz,
  revalidateQuizRoutes,
} from "@/src/features/quizzes/server/generation";
import {
  REGENERATE_PARTS,
  type RegenerateCheck,
  type RegeneratePart,
  type RegeneratePartResult,
  type RegeneratePrices,
} from "@/src/features/documents/domain/regenerate";
import {
  keptStudySetCount,
  parseQuotedCredits,
} from "@/src/features/documents/domain/study-set-size";
import {
  regenerateAllEstimates,
  regeneratePrices,
  storedSourceSize,
  studySourceSize,
} from "@/src/features/usage/domain/estimates";
import { isUsageLimitError, runMetered } from "@/src/features/usage/server/meter";
import { getErrorMessage } from "@/src/lib/errors";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

// "Regenerate everything": the summary, the deck and the quiz rewritten from
// what the document holds now, one server action each. The open page calls them
// one after another (ui/detail/use-regenerate-all.ts).
//
// 1. Only what already exists is rewritten. A student who never made a quiz did
//    not ask for one here.
// 2. Every call reads the document again, so a change between two parts counts.
//    Each set keeps the size it has.
// 3. The student agreed to one price, the sum of the parts'. A part never runs
//    above its own, is free if it fails, and never costs more than it holds.

const regenerateSelect = {
  ...documentGroundingSelect,
  fileSizeBytes: true,
  ingestionStatus: true,
  flashcardSet: {
    select: {
      id: true,
      _count: { select: { cards: true } },
    },
  },
  quizSet: {
    select: {
      id: true,
      _count: { select: { questions: true } },
    },
  },
} as const;

const FEATURES: Record<RegeneratePart, UsageFeature> = {
  summary: UsageFeature.SUMMARY,
  flashcards: UsageFeature.FLASHCARDS,
  quiz: UsageFeature.QUIZ,
};

const NOT_FOUND = "Document not found.";
const TRY_AGAIN = "Try again in a moment.";

/** The student's document and what it has now, or why nothing can be made from it. */
async function readDocument(userId: string, documentId: unknown) {
  if (typeof documentId !== "string" || !documentId) {
    return { message: "Document reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("regenerate").message };
  }

  const document = await prisma.document.findFirst({
    where: { id: documentId, userId },
    select: regenerateSelect,
  });

  if (!document) {
    return { message: NOT_FOUND };
  }

  if (!document.content.trim() && !document.storagePath) {
    return { message: "Add source content or upload a PDF before regenerating study material." };
  }

  return {
    document,
    // Counted rather than looked up: a deck or quiz emptied by hand is not one
    // the student was told would be rewritten.
    parts: {
      summary: Boolean(document.summary),
      flashcards: document.flashcardSet?._count.cards ?? 0,
      quiz: document.quizSet?._count.questions ?? 0,
    },
  };
}

type FoundDocument = NonNullable<Awaited<ReturnType<typeof readDocument>>["document"]>;

/**
 * What the parts will be priced from. A PDF that was read and has its pages
 * counted needn't be downloaded for it, only for making something from it.
 */
async function sizeOf(document: FoundDocument) {
  const hasPdf = Boolean(document.storageBucket && document.storagePath);
  const known = document.extractionStatus !== DocumentExtractionStatus.PENDING && document.pageCount;

  return !hasPdf || known
    ? storedSourceSize({ ...document, summary: document.summary?.content ?? null, hasPdf })
    : studySourceSize([await buildDocumentGroundingContext(document, await createServerSupabaseClient())]);
}

/** Whether the document or the set was deleted while the part was being made. */
async function isGone(userId: string, documentId: string, part: RegeneratePart) {
  const found = await readDocument(userId, documentId).catch(() => null);

  return found?.message === NOT_FOUND || (found?.parts !== undefined && !found.parts[part]);
}

/**
 * Runs before the first part, and starts nothing: if any part the student was
 * shown costs more now, they are asked again with today's prices.
 */
export async function checkRegenerateAction(input: {
  documentId: string;
  prices: RegeneratePrices;
}): Promise<RegenerateCheck> {
  const appUser = await requireOnboardedAppUser();

  try {
    const found = await readDocument(appUser.id, input?.documentId);

    if (found.message !== undefined) {
      return { status: "failed", message: found.message };
    }

    const { document, parts } = found;
    const shown = REGENERATE_PARTS.filter((part) => input.prices?.[part] !== undefined && parts[part]);

    if (shown.length === 0) {
      return { status: "gone" };
    }

    const all = regeneratePrices(await sizeOf(document), parts);
    const prices = Object.fromEntries(shown.map((part) => [part, all[part]!])) as RegeneratePrices;

    return shown.some((part) => prices[part]! > parseQuotedCredits(String(input.prices[part])))
      ? { status: "price", prices }
      : { status: "ready" };
  } catch (error) {
    return { status: "failed", message: getErrorMessage(error, `Nothing was started. ${TRY_AGAIN}`, "regenerate check") };
  }
}

/** Makes one part, at no more than the price the student agreed to for it. */
export async function regeneratePartAction(input: {
  documentId: string;
  part: RegeneratePart;
  quotedCredits: number;
}): Promise<RegeneratePartResult> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const part = REGENERATE_PARTS.find((known) => known === input?.part);

  if (!part) {
    return { status: "failed", message: TRY_AGAIN };
  }

  let documentId: string;

  try {
    const found = await readDocument(appUser.id, input.documentId);

    if (found.message !== undefined) {
      // Deleted since the last part, and its sets with it.
      return found.message === NOT_FOUND ? { status: "gone" } : { status: "failed", message: found.message };
    }

    const { document, parts } = found;

    if (!parts[part]) {
      return { status: "gone" };
    }

    documentId = document.id;
    const supabase = await createServerSupabaseClient();
    const source = await buildDocumentGroundingContext(document, supabase);
    const estimate = regenerateAllEstimates(studySourceSize([source]), parts)[part]!;

    if (estimate.credits > parseQuotedCredits(String(input.quotedCredits))) {
      return { status: "price", credits: estimate.credits };
    }

    const work = { userId: appUser.id, document, supabase, source };

    await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        startedAt,
        feature: FEATURES[part],
        estimate,
        storeChargedCredits: true,
        waiveOnFailure: true,
        // A saved summary is no reading of the PDF, so not for writing a new one.
        needsGemini: needsGemini(part === "summary" ? { ...source, summary: null } : source),
      },
      async () => {
        if (part === "summary") {
          await generateAndSaveDocumentSummary(work);
        } else if (part === "flashcards") {
          await generateAndSaveDocumentFlashcards({ ...work, count: keptStudySetCount(parts.flashcards) });
        } else {
          await generateAndSaveDocumentQuiz({ ...work, count: keptStudySetCount(parts.quiz) });
        }
      },
    );
  } catch (error) {
    // A hold that another turn still has is gone in a moment. The others aren't,
    // and would refuse the next part too.
    if (isUsageLimitError(error) && error.reason !== "reserved") {
      return { status: "limit", message: error.message };
    }

    const message = getErrorMessage(error, TRY_AGAIN, `regenerate ${part}`);

    // A failure is told with "your old one is still here", so that must be true.
    return (await isGone(appUser.id, input.documentId, part)) ? { status: "gone" } : { status: "failed", message };
  }

  revalidateDocumentRoutes(documentId);
  if (part === "flashcards") revalidateFlashcardRoutes(documentId);
  if (part === "quiz") revalidateQuizRoutes(documentId);

  return { status: "done" };
}

"use server";

import { UsageFeature } from "@prisma/client";
import { redirect } from "next/navigation";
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
  keptStudySetCount,
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import type { UsageEstimate } from "@/src/features/usage/domain/credits";
import {
  regenerateAllEstimates,
  regenerateAllPrice,
  studySourceSize,
} from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { getErrorMessage } from "@/src/lib/errors";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

// "Regenerate everything" — the summary, the deck and the quiz rewritten from
// the current source in one request.
//
// Three deliberate constraints:
//
// 1. It only rewrites what already exists. A student who never made a quiz did
//    not ask for one here, and silently spending a third of their allowance on
//    it would be a surprise.
// 2. The generators run in sequence, not in parallel. Each one is metered
//    against the same daily allowance, and each hits a provider; running them
//    together races the hold and turns one refusal into three.
// 3. The grounding is built once and handed to all three, so an attached PDF is
//    downloaded and base64-ed a single time rather than three.
//
// Each set keeps the size it has now, and the price shown is the sum of the
// steps' holds. Every step is capped at its own and free if it fails, so the
// total can never pass that price.

const regenerateSelect = {
  ...documentGroundingSelect,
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

export type RegenerateAllFormState = {
  message?: string;
  /** The new price, set only when it is above the one the student was shown. */
  quote?: number;
};

export async function regenerateAllAction(
  _prevState: RegenerateAllFormState,
  formData: FormData,
): Promise<RegenerateAllFormState> {
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    return {
      message: "Document reference is missing.",
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("regenerate").message };
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: regenerateSelect,
  });

  if (!document) {
    return {
      message: "Document not found.",
    };
  }

  if (!document.content.trim() && !document.storagePath) {
    return {
      message: "Add source content or upload a PDF before regenerating study material.",
    };
  }

  // Counted rather than looked up: a deck or quiz emptied by hand is not one
  // the student was told would be rewritten.
  const parts = {
    summary: Boolean(document.summary),
    flashcards: document.flashcardSet?._count.cards ?? 0,
    quiz: document.quizSet?._count.questions ?? 0,
  };

  if (!parts.summary && parts.flashcards === 0 && parts.quiz === 0) {
    return {
      message: "Nothing has been generated for this document yet.",
    };
  }

  const supabase = await createServerSupabaseClient();
  const source = await buildDocumentGroundingContext(document, supabase);
  const size = studySourceSize([source]);
  const price = regenerateAllPrice(size, parts);

  if (price > parseQuotedCredits(formData.get("quotedCredits"))) {
    return { message: PRICE_CHANGED_MESSAGE, quote: price };
  }

  const estimates = regenerateAllEstimates(size, parts);
  const failures: string[] = [];
  let succeeded = 0;

  async function step(
    label: string,
    feature: UsageFeature,
    estimate: UsageEstimate,
    work: () => Promise<unknown>,
  ) {
    try {
      await runMetered(
        {
          userId: appUser.id,
          timeZone: appUser.timeZone,
          feature,
          estimate,
          capChargeAtHold: true,
          storeChargedCredits: true,
          waiveOnFailure: true,
          // A saved summary is no reading of the PDF, so not for writing a new one.
          needsGemini: needsGemini(feature === UsageFeature.SUMMARY ? { ...source, summary: null } : source),
        },
        work,
      );
      succeeded += 1;
    } catch (error) {
      // One failure must not abandon the artifacts after it: a summary that
      // regenerated fine should still be saved when the quiz runs out of
      // allowance.
      failures.push(
        `${label}: ${getErrorMessage(error, "generation failed", `regenerate ${label}`)}`,
      );
    }
  }

  if (estimates.summary) {
    await step("Summary", UsageFeature.SUMMARY, estimates.summary, () =>
      generateAndSaveDocumentSummary({
        userId: appUser.id,
        document,
        supabase,
        source,
      }),
    );
  }

  if (estimates.flashcards) {
    await step("Flashcards", UsageFeature.FLASHCARDS, estimates.flashcards, () =>
      generateAndSaveDocumentFlashcards({
        userId: appUser.id,
        document,
        supabase,
        count: keptStudySetCount(parts.flashcards),
        source,
      }),
    );
  }

  if (estimates.quiz) {
    await step("Quiz", UsageFeature.QUIZ, estimates.quiz, () =>
      generateAndSaveDocumentQuiz({
        userId: appUser.id,
        document,
        supabase,
        count: keptStudySetCount(parts.quiz),
        source,
      }),
    );
  }

  revalidateDocumentRoutes(document.id);
  revalidateFlashcardRoutes(document.id);
  revalidateQuizRoutes(document.id);

  // Nothing survived, so there is no new page to send them to — report it in
  // the form the way a single failed generation would.
  if (succeeded === 0) {
    return {
      message: `Regeneration failed. ${failures.join(" · ")}`,
    };
  }

  redirect(
    `/documents/${document.id}?notice=${failures.length > 0 ? "regenerated-all-partial" : "regenerated-all"}`,
  );
}

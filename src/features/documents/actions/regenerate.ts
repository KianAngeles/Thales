"use server";

import { UsageFeature } from "@prisma/client";
import { redirect } from "next/navigation";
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
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { getErrorMessage } from "@/src/lib/errors";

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

const regenerateSelect = {
  ...documentGroundingSelect,
  ingestionStatus: true,
  flashcardSet: {
    select: {
      id: true,
    },
  },
  quizSet: {
    select: {
      id: true,
    },
  },
} as const;

export type RegenerateAllFormState = {
  message?: string;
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
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before regenerating study material.",
    };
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

  if (!document.summary && !document.flashcardSet && !document.quizSet) {
    return {
      message: "Nothing has been generated for this document yet.",
    };
  }

  const supabase = await createServerSupabaseClient();
  const source = await buildDocumentGroundingContext(document, supabase);
  const failures: string[] = [];
  let succeeded = 0;

  async function step(
    label: string,
    feature: UsageFeature,
    structured: boolean,
    work: () => Promise<unknown>,
  ) {
    try {
      await runMetered(
        {
          userId: appUser.id,
          timeZone: appUser.timeZone,
          feature,
          estimate: estimateGeneration({ documents: [source], structured }),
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

  if (document.summary) {
    await step("Summary", UsageFeature.SUMMARY, false, () =>
      generateAndSaveDocumentSummary({
        userId: appUser.id,
        document,
        supabase,
        source,
      }),
    );
  }

  if (document.flashcardSet) {
    await step("Flashcards", UsageFeature.FLASHCARDS, true, () =>
      generateAndSaveDocumentFlashcards({
        userId: appUser.id,
        document,
        supabase,
        source,
      }),
    );
  }

  if (document.quizSet) {
    await step("Quiz", UsageFeature.QUIZ, true, () =>
      generateAndSaveDocumentQuiz({
        userId: appUser.id,
        document,
        supabase,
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

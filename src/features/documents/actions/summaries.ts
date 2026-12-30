"use server";

import { UsageFeature } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { needsGemini } from "@/src/lib/ai/turn-attempts";
import { prisma } from "@/src/lib/db/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import {
  generateAndSaveDocumentSummary,
  getSummarySourceBlocker,
  summaryGenerationDocumentSelect,
} from "@/src/features/documents/server/summary-generation";
import {
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { estimateSummary, studySourceSize } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { getErrorMessage } from "@/src/lib/errors";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

export type SummaryFormState = {
  message?: string;
  /** The new price, set only when it is above the one the student was shown. */
  quote?: number;
};

function revalidateSummaryRoutes(documentId: string) {
  revalidatePath("/home");
  revalidatePath("/library");
  revalidatePath(`/documents/${documentId}`);
}

export async function generateSummaryAction(
  _prevState: SummaryFormState,
  formData: FormData,
): Promise<SummaryFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    return {
      message: "Document reference is missing.",
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("summary").message };
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: summaryGenerationDocumentSelect,
  });

  if (!document) {
    return {
      message: "Document not found.",
    };
  }

  const blocker = getSummarySourceBlocker(document);

  if (blocker) {
    return {
      message: blocker,
    };
  }

  const hadSummary = Boolean(document.summary);

  try {
    const supabase = await createServerSupabaseClient();
    const source = await buildDocumentGroundingContext(document, supabase);

    const estimate = estimateSummary(studySourceSize([source]));

    if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
      return { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
    }

    // Gated here rather than deeper down so the refusal is the same
    // { message } the form already renders, and so nothing is generated
    // before the allowance is checked. The button said "up to" this price,
    // and a failure is free.
    await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        startedAt,
        feature: UsageFeature.SUMMARY,
        estimate,
        storeChargedCredits: true,
        waiveOnFailure: true,
        // The saved summary is no reading of the PDF.
        needsGemini: needsGemini({ ...source, summary: null }),
      },
      () =>
        generateAndSaveDocumentSummary({
          userId: appUser.id,
          document,
          supabase,
          source,
        }),
    );
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Summary generation failed. Try again in a moment.",
        "summary generation",
      ),
    };
  }

  revalidateSummaryRoutes(document.id);
  redirect(
    `/documents/${document.id}?view=summary&notice=${hadSummary ? "summary-regenerated" : "summary-generated"}`,
  );
}

// --- Hand-editing a saved summary ----------------------------------------
//
// A summary is the one saved output a student reads straight through, so a
// wrong sentence in it is read every time. Regenerating rewrites the whole
// thing and costs a provider request; this rewrites the part that is wrong.

const MAX_SUMMARY_LENGTH = 40000;

export type SummaryEditFormState = {
  message?: string;
  /** Set only on a completed write, so the form knows to close itself.
   *  A bare `{}` cannot say that: it is also the initial state. */
  saved?: boolean;
  fieldErrors?: {
    content?: string;
  };
};

export async function updateSummaryAction(
  _prevState: SummaryEditFormState,
  formData: FormData,
): Promise<SummaryEditFormState> {
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    return { message: "Document reference is missing." };
  }

  const content = String(formData.get("content") ?? "").trim();

  if (!content) {
    return {
      fieldErrors: {
        content: "A summary cannot be empty. Delete the document instead if that is the intent.",
      },
    };
  }

  if (content.length > MAX_SUMMARY_LENGTH) {
    return {
      fieldErrors: {
        content: `Keep the summary under ${MAX_SUMMARY_LENGTH} characters.`,
      },
    };
  }

  // Scoped by owner rather than by document id alone: a Server Action is
  // reachable by direct POST, not only through the form that renders it.
  const summary = await prisma.summary.findFirst({
    where: {
      documentId,
      userId: appUser.id,
    },
    select: {
      id: true,
    },
  });

  if (!summary) {
    return { message: "Summary not found." };
  }

  // `generationCount` is deliberately left alone — it counts model runs, and
  // this was not one.
  await prisma.summary.update({
    where: {
      id: summary.id,
    },
    data: {
      content,
      editedAt: new Date(),
    },
  });

  revalidateSummaryRoutes(documentId);

  return { saved: true };
}

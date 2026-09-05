"use server";

import { revalidatePath } from "next/cache";
import { DocumentExtractionStatus, UsageFeature } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { readPreferences } from "@/src/features/settings/server/read";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  listSourcesNeedingCards,
  readOwnedSource,
  saveSourceCard,
  updateSourceCard,
} from "@/src/features/research/server/sources";
import {
  generateSourceCardFromPdf,
  generateSourceCardFromText,
} from "@/src/features/research/server/source-cards";
import { getUsageSnapshotForUser } from "@/src/features/usage/server/period";
import { readSourceCard } from "@/src/features/research/domain/source-card";
import { getErrorMessage } from "@/src/lib/errors";

// Generating one source card, on either path.
//
// Both actions resolve the source owner-scoped first, refuse everything they
// can refuse before touching the allowance, and put the generation inside
// `runMetered` rather than beside it. A refusal that still spent a request
// would be a bug the error message hides.
//
// The two differ in one respect that matters, and it is the whole of
// `architecture.md` §3 property 4: the default path is free of Gemini, and the
// direct read spends one of eighteen daily requests — so it says so first and
// waits to be told to continue.

export type SourceCardFormState = {
  message?: string;
  /**
   * The action stopped to state a cost and is waiting to be asked again.
   * Distinct from `message` alone, which the form renders as a failure.
   */
  confirmationRequired?: boolean;
  /** Set only on a completed write, so the panel knows to close. */
  saved?: boolean;
};

/**
 * The cost of a card, for the hold placed before it is generated.
 *
 * One structured generation over one paper's text. `documents: []` because
 * the estimator's document shape describes a study document, and the paper is
 * already inside the prompt this builds.
 */
function cardEstimate() {
  return estimateGeneration({ documents: [], structured: true });
}

export async function generateSourceCardAction(
  _prevState: SourceCardFormState,
  formData: FormData,
): Promise<SourceCardFormState> {
  const appUser = await requireOnboardedAppUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();

  if (!sourceId) {
    return { message: "Source reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GROQ_API_KEY or OPENROUTER_API_KEY before generating source cards.",
    };
  }

  const source = await readOwnedSource(appUser.id, sourceId);

  if (!source) {
    return { message: "That source could not be found." };
  }

  // "Cards are cached forever and never regenerated implicitly." A second
  // press that quietly rewrote the card would also quietly spend a second
  // generation and discard any correction the student had made to it.
  if (source.sourceCard && formData.get("regenerate") !== "true") {
    return {
      message:
        "This source already has a card. Regenerating replaces it, including any edits you have made, and spends another generation.",
    };
  }

  if (
    !source.document ||
    source.document.extractionStatus !== DocumentExtractionStatus.READY
  ) {
    // Known before anything is generated, so the allowance is never touched
    // to discover it.
    return {
      message:
        "No text could be read from this source, so there is nothing to build a card from. Gemini can read the PDF directly — that option is on this source, and it states what it costs.",
    };
  }

  const project = await readOwnedProject(appUser.id, source.projectId);

  try {
    const metered = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.RESEARCH_SOURCE_CARD,
        estimate: cardEstimate(),
      },
      async () =>
        generateSourceCardFromText(
          {
            title: source.title,
            extractedText: source.document?.extractedText ?? "",
            extractionStatus: DocumentExtractionStatus.READY,
            researchQuestion: project?.researchQuestion ?? null,
            field: project?.field ?? null,
          },
          (await readPreferences(appUser.id)).preferredProvider,
        ),
    );

    await saveSourceCard(appUser.id, source.id, metered.value);
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "That source card could not be generated. Nothing was saved — try again in a moment.",
      ),
    };
  }

  revalidatePath(`/research/${source.projectId}`);
  revalidatePath(`/research/${source.projectId}/sources/${source.id}`);

  return { saved: true };
}

/**
 * The opt-in: Gemini reads the PDF itself.
 *
 * Two passes by design. The first states the cost and returns; the second,
 * carrying `confirmed`, spends it. Property 4 permits this to reach Gemini —
 * the student asked for it — but "asked for it" has to mean they knew what
 * they were asking for.
 */
export async function generateSourceCardFromPdfAction(
  _prevState: SourceCardFormState,
  formData: FormData,
): Promise<SourceCardFormState> {
  const appUser = await requireOnboardedAppUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();

  if (!sourceId) {
    return { message: "Source reference is missing." };
  }

  if (!isGeminiConfigured()) {
    // Checked before the confirmation, so the student is never asked to
    // approve a cost that could not have been paid.
    return {
      message:
        "Gemini is the only model here that can read a PDF directly, and it is not configured. Add GEMINI_API_KEY to use this.",
    };
  }

  const source = await readOwnedSource(appUser.id, sourceId);

  if (!source) {
    return { message: "That source could not be found." };
  }

  if (!source.documentId || !source.document) {
    return { message: "This source has no PDF behind it to read." };
  }

  if (source.document.extractionStatus === DocumentExtractionStatus.READY) {
    return {
      message:
        "This PDF extracted cleanly, so its card can be built from text without spending a Gemini request. Use the ordinary card action.",
    };
  }

  if (formData.get("confirmed") !== "true") {
    return {
      confirmationRequired: true,
      message:
        "This will spend one of your Gemini requests for today — they are limited and shared with chat, summaries, flashcards and quizzes. It is the only way to read a scanned PDF.",
    };
  }

  const project = await readOwnedProject(appUser.id, source.projectId);

  try {
    const supabase = await createServerSupabaseClient();
    const grounding = await buildDocumentGroundingContext(
      source.document,
      supabase,
    );

    // Bound to a const rather than read off `grounding` inside the metered
    // callback: the narrowing from this check does not survive the closure,
    // and the file is the only reason this path costs what it costs.
    const file = grounding.file;

    if (!file) {
      return {
        message:
          "The PDF for this source could not be read back from storage, so nothing was sent and nothing was spent.",
      };
    }

    const metered = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.RESEARCH_SOURCE_CARD,
        estimate: cardEstimate(),
      },
      async () =>
        generateSourceCardFromPdf({
          title: source.title,
          extractedText: "",
          extractionStatus: source.document?.extractionStatus ?? DocumentExtractionStatus.INSUFFICIENT,
          researchQuestion: project?.researchQuestion ?? null,
          field: project?.field ?? null,
          file,
        }),
    );

    await saveSourceCard(appUser.id, source.id, metered.value);
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Gemini could not read this PDF. Nothing was saved.",
      ),
    };
  }

  revalidatePath(`/research/${source.projectId}`);
  revalidatePath(`/research/${source.projectId}/sources/${source.id}`);

  return { saved: true };
}

// --- The batch, and its cost --------------------------------------------

export type BatchCardFormState = {
  message?: string;
  /** What the confirmation says before anything runs. Null until asked. */
  plan?: {
    /** How many cards will actually be generated, not attempted. */
    count: number;
    /** Credits left in the current period, read live rather than estimated. */
    remainingCredits: number;
    allowanceCredits: number;
  };
  /** Cards written before a limit or a failure stopped the run. */
  completed?: number;
  saved?: boolean;
};

/**
 * "Generate all missing", with the cost stated first.
 *
 * Two passes, like the Gemini opt-in: the first returns a `plan` and spends
 * nothing, the second runs. The numbers in the plan come from
 * `getUsageSnapshotForUser` — the live period — rather than from an estimate,
 * because the whole point of showing them is that the student can tell whether
 * this will use up their afternoon.
 *
 * Each card is metered separately. That is what lets a limit reached halfway
 * through stop cleanly with the finished cards kept, which a single hold over
 * the whole batch could not do.
 */
export async function generateMissingCardsAction(
  _prevState: BatchCardFormState,
  formData: FormData,
): Promise<BatchCardFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GROQ_API_KEY or OPENROUTER_API_KEY before generating source cards.",
    };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  const pending = await listSourcesNeedingCards(appUser.id, projectId);

  if (pending.length === 0) {
    return { message: "Every source that can have a card already has one." };
  }

  if (formData.get("confirmed") !== "true") {
    const usage = await getUsageSnapshotForUser(appUser.id, appUser.timeZone);

    return {
      plan: {
        count: pending.length,
        remainingCredits: usage.remainingCredits,
        allowanceCredits: usage.allowanceCredits,
      },
    };
  }

  const preferredProvider = (await readPreferences(appUser.id)).preferredProvider;
  let completed = 0;

  for (const source of pending) {
    try {
      const metered = await runMetered(
        {
          userId: appUser.id,
          timeZone: appUser.timeZone,
          feature: UsageFeature.RESEARCH_SOURCE_CARD,
          estimate: cardEstimate(),
        },
        async () =>
          generateSourceCardFromText(
            {
              title: source.title,
              extractedText: source.document?.extractedText ?? "",
              extractionStatus: DocumentExtractionStatus.READY,
              researchQuestion: project.researchQuestion ?? null,
              field: project.field ?? null,
            },
            preferredProvider,
          ),
      );

      await saveSourceCard(appUser.id, source.id, metered.value);
      completed += 1;
    } catch (error) {
      // Stop at the first failure rather than pressing on. A usage limit will
      // fail every remaining source identically, and a student watching a
      // batch does not want ten copies of the same message — they want to
      // know how far it got and why it stopped.
      revalidatePath(`/research/${projectId}`);

      return {
        completed,
        message: `${getErrorMessage(error, "The batch stopped early.")} ${
          completed > 0
            ? `${completed} card${completed === 1 ? "" : "s"} finished before it stopped, and ${completed === 1 ? "it is" : "they are"} saved.`
            : "No cards were saved."
        }`,
      };
    }
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true, completed };
}

// --- Correcting a card by hand ------------------------------------------

export type EditCardFormState = {
  message?: string;
  saved?: boolean;
};

/**
 * The student fixing what the model got wrong.
 *
 * Free: no provider, no meter. Regenerating rewrites the whole card and spends
 * a generation; this fixes the sentence that is wrong, which is the same trade
 * `updateSummaryAction` makes next door.
 *
 * The payload is parsed through `readSourceCard` rather than trusted, so a
 * hand-edited card is the same shape as a generated one — the reduce step in
 * R3 cannot tell them apart, and must not have to.
 */
export async function updateSourceCardAction(
  _prevState: EditCardFormState,
  formData: FormData,
): Promise<EditCardFormState> {
  const appUser = await requireOnboardedAppUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();

  if (!sourceId) {
    return { message: "Source reference is missing." };
  }

  let payload: unknown;

  try {
    payload = JSON.parse(String(formData.get("card") ?? ""));
  } catch {
    return { message: "That card could not be read. Nothing was changed." };
  }

  const card = readSourceCard(payload);

  if (!card) {
    return {
      message:
        "A card needs an objective or at least one finding. Add one before saving.",
    };
  }

  const source = await readOwnedSource(appUser.id, sourceId);

  if (!source) {
    return { message: "That source could not be found." };
  }

  if (!(await updateSourceCard(appUser.id, sourceId, card))) {
    return { message: "That source could not be found." };
  }

  revalidatePath(`/research/${source.projectId}`);
  revalidatePath(`/research/${source.projectId}/sources/${sourceId}`);

  return { saved: true };
}

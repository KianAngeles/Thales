"use server";

import { revalidatePath } from "next/cache";
import { DocumentExtractionStatus, UsageFeature } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { readPreferences } from "@/src/features/settings/server/read";
import type { UsageEstimate } from "@/src/features/usage/domain/credits";
import { sourceCardEstimate } from "@/src/features/research/server/source-card-cost";
import { runMetered } from "@/src/features/usage/server/meter";
import {
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  listOwnedSourceCardState,
  listSourceIdsNeedingCards,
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
import {
  cardVersion,
  mergeEditedCard,
  readEditedCard,
  type CardTimes,
} from "@/src/features/research/domain/source-card";
import { MAX_BATCH_WAIT_SECONDS } from "@/src/features/research/domain/limits";
import { formatAssistCost } from "@/src/features/research/domain/assist-mode";
import { getErrorMessage, PublicError } from "@/src/lib/errors";
import { aiNotSetUp, ProviderChainError } from "@/src/lib/ai/provider-errors";
import { isUsageLimitError } from "@/src/features/usage/server/meter";

// Generating one source card, on either path.
//
// Both actions resolve the source owner-scoped first, refuse everything they
// can refuse before touching the allowance, and put the generation inside
// `runMetered` rather than beside it. A refusal that still spent a request
// would be a bug the error message hides.
//
// The two differ in one respect that matters, and it is the whole of
// `architecture.md` §3 property 4: the default path is free of Gemini, and the
// direct read spends one of the day's Gemini requests — so it says so first and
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
  /** Today's price: with the confirmation, or when it is above the one shown. */
  quote?: number;
};

/**
 * The cost of a card, for the hold placed before it is generated.
 *
 * One structured generation over one paper's text, or over its whole PDF.
 */
const cardEstimate = sourceCardEstimate;

/** Every card is held at its price, never charged more, and free when it fails. */
function cardMeter(appUser: { id: string; timeZone: string | null }, estimate: UsageEstimate, startedAt: number) {
  return {
    userId: appUser.id,
    timeZone: appUser.timeZone,
    startedAt,
    feature: UsageFeature.RESEARCH_SOURCE_CARD,
    estimate,
    storeChargedCredits: true,
    waiveOnFailure: true,
  };
}

/** Called inside the metered work, so a card that can't be kept costs nothing. */
async function keepCard(
  userId: string,
  /** As it was before the reading started. */
  source: CardTimes & { id: string },
  card: Parameters<typeof saveSourceCard>[2],
) {
  const written = await saveSourceCard(userId, source.id, card, source);

  if (written === "changed") {
    throw new PublicError(
      "This card changed while the AI was reading the paper, so the new reading wasn't saved. You weren't charged. Reload the page to see the latest card.",
      "CONFLICT",
    );
  }

  if (written === "missing") {
    throw new PublicError("That source could not be found.", "NOT_FOUND");
  }
}

/** Whether the page a form came from was showing the card as it is now. */
function showsCurrentCard(formData: FormData, source: CardTimes) {
  return formData.get("cardVersion") === cardVersion(source);
}

const OLD_PAGE_MESSAGE =
  "This card changed since you opened this page. Nothing was read and you weren't charged. Reload the page, then try again.";

export async function generateSourceCardAction(
  _prevState: SourceCardFormState,
  formData: FormData,
): Promise<SourceCardFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();

  if (!sourceId) {
    return { message: "Source reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("source-cards").message };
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

  if (source.sourceCard && !showsCurrentCard(formData, source)) {
    return { message: OLD_PAGE_MESSAGE };
  }

  if (
    !source.document ||
    source.document.extractionStatus !== DocumentExtractionStatus.READY
  ) {
    // Known before anything is generated, so the allowance is never touched
    // to discover it.
    return {
      message:
        "No text could be read from this source, so there is nothing to build a card from. Google AI can read the PDF directly — that option is on this source, and it states what it costs.",
    };
  }

  const estimate = cardEstimate();

  if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
    return { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
  }

  const project = await readOwnedProject(appUser.id, source.projectId);

  try {
    await runMetered(cardMeter(appUser, estimate, startedAt), async () =>
      keepCard(
        appUser.id,
        source,
        await generateSourceCardFromText(
          {
            title: source.title,
            extractedText: source.document?.extractedText ?? "",
            extractionStatus: DocumentExtractionStatus.READY,
            researchQuestion: project?.researchQuestion ?? null,
            field: project?.field ?? null,
          },
          (await readPreferences(appUser.id)).preferredProvider,
        ),
      ),
    );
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
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();

  if (!sourceId) {
    return { message: "Source reference is missing." };
  }

  if (!isGeminiConfigured()) {
    // Checked before the confirmation, so the student is never asked to
    // approve a cost that could not have been paid.
    return { message: aiNotSetUp("source-cards", "GEMINI_API_KEY").message };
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
        "This PDF extracted cleanly, so its card can be built from text without spending a Google AI request. Use the ordinary card action.",
    };
  }

  if (source.sourceCard && !showsCurrentCard(formData, source)) {
    return { message: OLD_PAGE_MESSAGE };
  }

  const { document } = source;
  const priceFor = (pageCount: number | null) =>
    cardEstimate({
      hasPdf: Boolean(document.storageBucket && document.storagePath),
      pageCount,
      fileSizeBytes: document.fileSizeBytes,
    });

  if (formData.get("confirmed") !== "true") {
    const estimate = priceFor(document.pageCount);

    return {
      confirmationRequired: true,
      quote: estimate.credits,
      message:
        `This will spend one of your Google AI requests for today — they are limited and shared with chat, summaries, flashcards and quizzes. It is the only way to read a scanned PDF. It also uses ${formatAssistCost(estimate.credits)}.`,
    };
  }

  const project = await readOwnedProject(appUser.id, source.projectId);

  try {
    const supabase = await createServerSupabaseClient();
    const grounding = await buildDocumentGroundingContext(document, supabase);
    // Fetching the PDF can be what counts its pages.
    const estimate = priceFor(grounding.pageCount ?? document.pageCount);

    if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
      return { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
    }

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

    await runMetered({ ...cardMeter(appUser, estimate, startedAt), needsGemini: { scannedPdf: true } }, async () =>
      keepCard(
        appUser.id,
        source,
        await generateSourceCardFromPdf({
          title: source.title,
          extractedText: "",
          extractionStatus: source.document?.extractionStatus ?? DocumentExtractionStatus.INSUFFICIENT,
          researchQuestion: project?.researchQuestion ?? null,
          field: project?.field ?? null,
          file,
        }),
      ),
    );
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Google AI could not read this PDF. Nothing was saved.",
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
    /** The sources the batch will read, so the page can show them as reading. */
    sourceIds: string[];
    /** What one card may use, from the same hold a generation reserves. */
    cardCredits: number;
    /** Credits left in the current period, read live rather than estimated. */
    remainingCredits: number;
    allowanceCredits: number;
    /** ISO time the allowance renews. */
    resetsAt: string;
  };
};

/**
 * "Generate all missing", with the cost stated first.
 *
 * Spends nothing: it counts what would run and reads the live allowance, so
 * the confirmation can say what the batch will cost before it starts. The
 * batch itself is `generateNextMissingCardAction`, called once per card by the
 * page.
 */
export async function planMissingCardsAction(
  _prevState: BatchCardFormState,
  formData: FormData,
): Promise<BatchCardFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("source-cards").message };
  }

  // Together, not in turn: a student is looking at "Checking what reading
  // costs…" while these run, and each is its own round trip to the database.
  const [project, needing, usage] = await Promise.all([
    readOwnedProject(appUser.id, projectId),
    listSourceIdsNeedingCards(appUser.id, projectId),
    getUsageSnapshotForUser(appUser.id, appUser.timeZone),
  ]);

  if (!project) {
    return { message: "That project could not be found." };
  }

  const onlySourceIds = readOnlySourceIds(formData.getAll("onlySourceIds"));
  const pending = needing.filter((id) => !onlySourceIds || onlySourceIds.has(id));

  if (pending.length === 0) {
    if (!onlySourceIds) {
      return { message: "Every source that can have a card already has one." };
    }

    const chosen = await listOwnedSourceCardState(appUser.id, projectId, [...onlySourceIds]);

    return {
      message:
        chosen.length > 0 && chosen.every((source) => source.hasCard)
          ? "These papers are already read."
          : "There is no full text to read for these papers yet. Add their PDFs in Sources to read them.",
    };
  }

  return {
    plan: {
      count: pending.length,
      sourceIds: pending,
      cardCredits: cardEstimate().credits,
      remainingCredits: usage.remainingCredits,
      allowanceCredits: usage.allowanceCredits,
      resetsAt: usage.resetsAt,
    },
  };
}

/** When a busy provider gave no retry time. */
const DEFAULT_BATCH_WAIT_SECONDS = 30;

/** Most source ids a page may ask the batch to skip. The project cap is 50. */
const MAX_SKIPPED_SOURCES = 50;

/**
 * Ids a caller wants reading limited to. Untrusted: strings only, at most 50.
 * Null when absent or empty, which means no limit.
 */
function readOnlySourceIds(value: unknown): Set<string> | null {
  const ids = (Array.isArray(value) ? value : [])
    .filter((id): id is string => typeof id === "string" && id.length > 0)
    .slice(0, MAX_SKIPPED_SOURCES);

  return ids.length > 0 ? new Set(ids) : null;
}

export type NextCardResult =
  /** One card written. */
  | {
      status: "saved";
      sourceId: string;
      title: string;
      partialRead: boolean;
      /** Cards still to write after this one, not counting skipped sources. */
      remaining: number;
    }
  /** Nothing left to do. */
  | { status: "done" }
  /** The providers are at a limit that reopens soon. Ask again after the wait. */
  | {
      status: "wait";
      sourceId: string;
      title: string;
      retryAfterSeconds: number;
      message: string;
      remaining: number;
    }
  /** This source cannot get a card now; move past it and carry on. */
  | {
      status: "skipped";
      sourceId: string;
      title: string;
      message: string;
      remaining: number;
    }
  /** Every remaining source would fail the same way. Stop the batch. */
  | { status: "stopped"; message: string; reason?: "out-of-credits" }
  /** One card now costs more than the student was shown. They decide again. */
  | { status: "stopped"; message: string; reason: "price-changed"; quote: number };

/**
 * One card of a batch: the next source still missing one.
 *
 * The batch is a loop in the page rather than on the server because of the
 * free tier's pace. Groq accepts roughly one paper-sized request a minute, so
 * eleven cards on it alone take ten minutes or more — far longer than one
 * request should stay open, and long enough that a student needs to watch it
 * progress and be able to stop it. Each call writes at most one card and says
 * what the page should do next; a limit that reopens in seconds is a wait, not
 * a failure.
 *
 * Each call is metered on its own, exactly as the batch always was, so a limit
 * reached halfway keeps every card already written.
 *
 * `quotedCredits` is the price of one card the student was shown. It is checked
 * before every card and can only stop the batch: the hold is today's price.
 */
export async function generateNextMissingCardAction(
  projectId: string,
  skipSourceIds: string[] = [],
  onlySourceIds?: string[],
  quotedCredits?: number,
): Promise<NextCardResult> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();

  // Arguments from a client are untrusted whatever the types say.
  if (typeof projectId !== "string" || !projectId.trim()) {
    return { status: "stopped", message: "Project reference is missing." };
  }

  const skip = new Set(
    (Array.isArray(skipSourceIds) ? skipSourceIds : [])
      .filter((id): id is string => typeof id === "string")
      .slice(0, MAX_SKIPPED_SOURCES),
  );

  const only = readOnlySourceIds(onlySourceIds);

  if (!isAnyChatProviderConfigured()) {
    return {
      status: "stopped",
      message: aiNotSetUp("source-cards").message,
    };
  }

  const project = await readOwnedProject(appUser.id, projectId.trim());

  if (!project) {
    return { status: "stopped", message: "That project could not be found." };
  }

  // Owner-scoped, so a skip list naming another user's source changes nothing:
  // it can only remove ids from a list that was already the caller's own.
  const pending = (await listSourcesNeedingCards(appUser.id, project.id)).filter(
    (source) => !skip.has(source.id) && (!only || only.has(source.id)),
  );

  const source = pending[0];

  if (!source) {
    return { status: "done" };
  }

  const estimate = cardEstimate();
  const shown = typeof quotedCredits === "number" ? parseQuotedCredits(String(quotedCredits)) : 0;

  if (estimate.credits > shown) {
    return {
      status: "stopped",
      reason: "price-changed",
      message: PRICE_CHANGED_MESSAGE,
      quote: estimate.credits,
    };
  }

  let partialRead: boolean;

  try {
    const metered = await runMetered(cardMeter(appUser, estimate, startedAt), async () => {
      const card = await generateSourceCardFromText(
        {
          title: source.title,
          extractedText: source.document?.extractedText ?? "",
          extractionStatus: DocumentExtractionStatus.READY,
          researchQuestion: project.researchQuestion ?? null,
          field: project.field ?? null,
        },
        (await readPreferences(appUser.id)).preferredProvider,
      );

      await keepCard(appUser.id, source, card);

      return card.partialRead;
    });

    partialRead = metered.value;
  } catch (error) {
    // The allowance is the student's, not the source's: every remaining card
    // would be refused the same way.
    if (isUsageLimitError(error)) {
      return { status: "stopped", message: error.message, reason: "out-of-credits" };
    }

    if (error instanceof ProviderChainError) {
      if (error.transient) {
        const retryAfterSeconds =
          error.retryAfterSeconds ?? DEFAULT_BATCH_WAIT_SECONDS;

        return retryAfterSeconds > MAX_BATCH_WAIT_SECONDS
          ? { status: "stopped", message: error.message }
          : {
              status: "wait",
              sourceId: source.id,
              title: source.title,
              retryAfterSeconds,
              message: error.message,
              remaining: pending.length,
            };
      }

      // A retired model or a rejected key fails every source identically.
      if (error.misconfigured) {
        return { status: "stopped", message: error.message };
      }
    }

    // Too large for every provider, a citation that survived the retry, or an
    // answer unreadable twice: all about this paper, so the rest may still
    // work.
    return {
      status: "skipped",
      sourceId: source.id,
      title: source.title,
      message: getErrorMessage(
        error,
        "This source's card could not be generated. Nothing was saved.",
      ),
      remaining: pending.length - 1,
    };
  }

  revalidatePath(`/research/${project.id}`);

  return {
    status: "saved",
    sourceId: source.id,
    title: source.title,
    partialRead,
    remaining: pending.length - 1,
  };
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
 * The payload is parsed through `readEditedCard` rather than trusted, so a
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

  const card = readEditedCard(payload);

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

  // An editor opened before versions were sent has none, so it is refused too.
  const written = showsCurrentCard(formData, source)
    ? await updateSourceCard(
        appUser.id,
        sourceId,
        mergeEditedCard(source.sourceCard, card, source.cardEditedAt),
        source,
      )
    : "changed";

  if (written === "missing") {
    return { message: "That source could not be found." };
  }

  if (written === "changed") {
    return {
      message: "This card changed since you opened it. Copy what you need, then reload the page.",
    };
  }

  revalidatePath(`/research/${source.projectId}`);
  revalidatePath(`/research/${source.projectId}/sources/${sourceId}`);

  return { saved: true };
}

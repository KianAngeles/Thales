import {
  MIN_FITTED_GROUNDING_CHARS,
  resolveFallbackGrounding,
  type AiDocumentContext,
  type FallbackGrounding,
} from "@/src/lib/ai/grounding/fallback";
import { ProviderRequestError } from "@/src/lib/ai/provider-errors";
import type {
  ChatCompletionMessage,
  OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import { promptCharBudget } from "@/src/lib/ai/token-budget";

// Fitting a text-only provider's grounding to what one request to it can
// carry. Kept apart from `fallback.ts` because it raises a provider error, and
// that module is also read by the usage estimator, which must stay pure.

function messagesChars(messages: ChatCompletionMessage[]) {
  return messages.reduce((total, message) => total + message.content.length, 0);
}

/** Whether one request of at most `maxRequestTokens` can carry these messages whole. */
export function requestFits(maxRequestTokens: number, messages: ChatCompletionMessage[]) {
  return messagesChars(messages) <= promptCharBudget(maxRequestTokens);
}

/**
 * The refusal for a request `provider` is known to be too small for, raised
 * instead of sending one that could only fail.
 */
export function tooLargeFor(
  provider: Pick<OpenAiCompatibleProvider, "label" | "maxRequestTokens">,
  what: string,
) {
  return new ProviderRequestError(
    provider.label,
    `${provider.label} accepts too little in one request to read ${what}.`,
    {
      kind: "too_large",
      status: null,
      retryAfterSeconds: null,
      tokenLimit: provider.maxRequestTokens ?? null,
      requestedTokens: null,
    },
  );
}

/**
 * The grounding one request to `provider` can carry, beside everything else
 * `build` puts in the prompt (#95).
 *
 * Measured rather than guessed: the prompt is built once with no grounding,
 * and a structured request's schema is counted too, since it travels in the
 * same request. A provider without a cap gets the grounding unchanged. One
 * whose whole grounding does not fit and that cannot carry even
 * `MIN_FITTED_GROUNDING_CHARS` of it is refused here as too
 * large — before a request that could only fail, and without spending.
 */
export function groundingFor(
  provider: Pick<OpenAiCompatibleProvider, "label" | "maxRequestTokens">,
  document: AiDocumentContext,
  grounding: FallbackGrounding,
  build: (grounding: FallbackGrounding) => ChatCompletionMessage[],
  schema?: object,
): FallbackGrounding {
  if (!provider.maxRequestTokens || grounding.kind !== "text") {
    return grounding;
  }

  const overhead =
    messagesChars(
      build({ kind: "text", text: "", degraded: false, partial: false }),
    ) + (schema ? JSON.stringify(schema).length : 0);
  const room = promptCharBudget(provider.maxRequestTokens) - overhead;

  // Whole and within the room: send it as it is, however little room that
  // is. The minimum below is about how much of a document is worth sending
  // once it has to be cut, not about short documents.
  if (grounding.text.length <= room) {
    return grounding;
  }

  if (room < MIN_FITTED_GROUNDING_CHARS) {
    throw tooLargeFor(provider, "this document");
  }

  const fitted = resolveFallbackGrounding(document, { maxChars: room });

  if (fitted.kind === "text" && fitted.partial) {
    console.warn(
      `[grounding] ${provider.label} is working from part of "${document.title}" to fit its request limit.`,
    );
  }

  return fitted;
}

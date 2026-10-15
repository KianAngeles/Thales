import "server-only";

import { AiProvider } from "@prisma/client";
import {
  completeStructured,
  getGroqProvider,
  getOpenRouterProvider,
  type OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import { geminiResearchModel, isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";
import {
  providerChainError,
  type ProviderFailure,
} from "@/src/lib/ai/provider-errors";
import { BareCitationError } from "@/src/features/research/server/citation-validation";
import {
  checkPackFits,
  packTooLargeChainError,
  packTooLargeError,
  type PackTooLarge,
} from "@/src/features/research/server/source-pack";
import { PublicError, toMessage } from "@/src/lib/errors";

// The provider chain and retry loop the R5 section calls share — drafting
// (R5-4) and critique (R5-6). One copy, so the two cannot drift apart in how
// they refuse an oversized pack, retry a bad answer, or fail honestly.

export type Attempt = {
  provider: AiProvider;
  label: string;
  model: string;
  maxRequestTokens: number | null;
  run: (prompt: string) => Promise<unknown>;
};

/** The chain, Gemini included: asked-for work over cards, like a brief. */
export function buildAttempts(
  schema: Record<string, unknown>,
  schemaName: string,
  maxOutputTokens: number,
): Attempt[] {
  const attempts: Attempt[] = [];

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiResearchModel,
      maxRequestTokens: null,
      run: (prompt) =>
        generateGeminiResearchJson({
          prompt,
          schema,
          temperature: 0.4,
          maxOutputTokens,
        }),
    });
  }

  for (const provider of [getGroqProvider(), getOpenRouterProvider()].filter(
    (entry): entry is OpenAiCompatibleProvider => Boolean(entry),
  )) {
    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.structuredModel,
      maxRequestTokens: provider.maxRequestTokens ?? null,
      run: (prompt) =>
        completeStructured(provider, [{ role: "user", content: prompt }], {
          schemaName,
          schema,
          temperature: 0.4,
          maxTokens: maxOutputTokens,
        }),
    });
  }

  return attempts;
}

export type Judgement<T> = { accept: T } | { retry: string };

/**
 * The retry loop briefs and synthesis use: a bad answer is a prompt problem,
 * not a provider problem, so the same chain is asked once more firmly rather
 * than rotated. `judge` throws `BareCitationError` for rule 5, returns a retry
 * for anything else worth one more attempt, and may throw for a failure no
 * retry can fix.
 */
export async function runWithRetry<T>(input: {
  prompt: (strict: boolean) => string;
  /** The same prompt with every card emptied — everything that is not a card. */
  overhead: (strict: boolean) => string;
  sourceCount: number;
  attempts: Attempt[];
  judge: (raw: unknown, strict: boolean) => Judgement<T>;
  subject: string;
  unreadable: string;
  /** Prefix for log lines, e.g. `research.draft`. */
  logTag: string;
}): Promise<{ value: T; provider: AiProvider; model: string }> {
  if (input.attempts.length === 0) {
    throw new Error(
      "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY first.",
    );
  }

  let bareCitation: BareCitationError | null = null;

  for (const strict of [false, true]) {
    const prompt = input.prompt(strict);
    const overheadChars = input.overhead(strict).length;
    const failures: ProviderFailure[] = [];
    let tooLarge: PackTooLarge | null = null;
    let sizeRefusals = 0;
    let retry = false;

    for (const attempt of input.attempts) {
      const fit = checkPackFits({
        promptChars: prompt.length,
        overheadChars,
        sourceCount: input.sourceCount,
        maxRequestTokens: attempt.maxRequestTokens,
      });

      if (fit) {
        tooLarge = fit;
        sizeRefusals += 1;
        failures.push({ label: attempt.label, error: packTooLargeError(attempt.label, fit) });
        continue;
      }

      let raw: unknown;

      try {
        raw = await attempt.run(prompt);
      } catch (error) {
        failures.push({ label: attempt.label, error });
        continue;
      }

      let judgement: Judgement<T>;

      try {
        judgement = input.judge(raw, strict);
      } catch (error) {
        if (error instanceof BareCitationError) {
          bareCitation = error;
          retry = true;
          break;
        }

        throw error;
      }

      if ("retry" in judgement) {
        console.warn(`[${input.logTag}] ${attempt.label}: ${judgement.retry}`);
        retry = true;
        break;
      }

      return { value: judgement.accept, provider: attempt.provider, model: attempt.model };
    }

    if (!retry && failures.length === input.attempts.length) {
      console.error(
        `[${input.logTag}] provider failures:`,
        failures.map(({ label, error }) => `${label}: ${toMessage(error)}`).join(" | "),
      );

      if (tooLarge && sizeRefusals === input.attempts.length) {
        throw packTooLargeChainError(tooLarge, input.subject);
      }

      throw providerChainError(failures, input.subject);
    }
  }

  if (bareCitation) {
    throw bareCitation;
  }

  // A PublicError, so getErrorMessage shows the student this sentence rather
  // than a generic fallback: what failed, and that nothing was written.
  throw new PublicError(input.unreadable, "UNAVAILABLE");
}

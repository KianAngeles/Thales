import "server-only";

import {
  geminiApiKey,
  geminiResearchModel,
  reportGeminiUsage,
  type GeminiUsageMetadata,
} from "@/src/lib/ai/gemini/client";
import {
  classifyProviderFailure,
  ProviderRequestError,
} from "@/src/lib/ai/provider-errors";

// Structured JSON from Gemini for the Research workspace.
//
// Unlike its neighbours here, this one takes the prompt and the schema as
// arguments instead of building them. The reason is where the prompt belongs:
// summary, quiz and flashcard prompts are about a document and are the same
// wherever they run, while a Research prompt encodes a grounding level and a
// set of rules that `docs/research/grounding-and-citations.md` owns. Keeping
// those in `features/research/server/` means the level and its rules live in
// one place rather than being restated per provider.
//
// A file part is optional and rare. Every Research generation through R1 reads
// no document — that is what ADVICE level means — and R2 added exactly one
// caller that does: the direct PDF read for a source whose extraction came back
// INSUFFICIENT. That path is per-source, opt-in, and states its cost first
// (architecture.md §3, properties 2 and 4), so attaching a file here is a
// decision the student made rather than a default this module offers.

export async function generateGeminiResearchJson(input: {
  prompt: string;
  /** JSON schema, in the `responseJsonSchema` dialect Gemini accepts. */
  schema: Record<string, unknown>;
  temperature?: number;
  /**
   * The answer's token ceiling. A caller whose usage hold priced a ceiling
   * passes it here, or Gemini answers up to the model default and settles past
   * the hold. Omitted, the model default applies.
   */
  maxOutputTokens?: number;
  /**
   * Raw PDF bytes, when the caller has explicitly chosen to spend a
   * PDF-capable request. Omitted for every text-only generation.
   */
  file?: { mimeType: string; dataBase64: string } | undefined;
}): Promise<unknown> {
  if (!geminiApiKey) {
    throw new Error(
      "Gemini is not configured. Add GEMINI_API_KEY before running research generations.",
    );
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiResearchModel}:generateContent?key=${geminiApiKey}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: input.file
              ? [
                  {
                    inlineData: {
                      mimeType: input.file.mimeType,
                      data: input.file.dataBase64,
                    },
                  },
                  { text: input.prompt },
                ]
              : [{ text: input.prompt }],
          },
        ],
        generationConfig: {
          temperature: input.temperature ?? 0.4,
          ...(input.maxOutputTokens
            ? { maxOutputTokens: input.maxOutputTokens }
            : {}),
          // Off, as on every other Gemini call here (`client.ts` counts
          // thoughts on that assumption). Thinking tokens come out of
          // `maxOutputTokens`: left on, a capped research answer could spend
          // its ceiling thinking, arrive truncated, fail to parse, and still
          // be charged — twice, with the stricter retry.
          thinkingConfig: { thinkingBudget: 0 },
          responseMimeType: "application/json",
          responseJsonSchema: input.schema,
        },
      }),
      signal: AbortSignal.timeout(60_000),
    },
  );

  const payload = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: GeminiUsageMetadata;
    error?: { message?: string };
  };

  if (!response.ok) {
    const message =
      payload.error?.message || "Gemini failed to answer the research prompt.";

    // Kept typed so a synthesis chain can say "Gemini is at its limit" rather
    // than folding a quota refusal into a generic failure.
    throw new ProviderRequestError(
      "Gemini",
      message,
      classifyProviderFailure({
        status: response.status,
        message,
        retryAfter: response.headers.get("retry-after"),
      }),
    );
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  // Reported before the empty check, so a call that produced nothing usable is
  // still counted. It cost a request against the daily cap either way.
  reportGeminiUsage(geminiResearchModel, payload.usageMetadata, {
    inputChars: input.prompt.length,
    outputChars: text?.length ?? 0,
  });

  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }

  // Returned as parsed JSON rather than a string: the caller's reader takes
  // `unknown` and is the one place that decides what a malformed shape means.
  // A syntax error here is a provider failure, so it belongs to the chain.
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Gemini returned malformed JSON.");
  }
}

import "server-only";

import { ChatStreamInterrupted } from "@/src/lib/ai/chat-stream-interruption";
import { env } from "@/src/lib/config/env";
import { publicEnv } from "@/src/lib/config/public-env";

import { AiProvider } from "@prisma/client";
import { recordProviderUsage } from "@/src/features/usage/server/meter";
import {
  classifyProviderFailure,
  ProviderRequestError,
} from "@/src/lib/ai/provider-errors";

// Gemini is the primary provider and is called through src/lib/ai/gemini/
// because it uses Google's own request shape. Everything below is the
// OpenAI-compatible /chat/completions shape, which both Groq and
// OpenRouter speak, so one client covers both fallbacks.

const groqApiKey = env.groqApiKey?.trim();
const openRouterApiKey = env.openrouterApiKey?.trim();

// Both defaults below are free-tier models, and free-tier slugs get retired
// without notice: `llama-3.3-70b-versatile` and `openai/gpt-oss-20b:free` both
// started answering 404 in September 2026. Every model here was checked against
// the live model list and a real request when it was chosen. A retired default
// fails as "model unavailable" rather than as a rate limit (provider-errors.ts),
// and each one can be overridden from the environment without a deploy.
//
// The robust fix, if this keeps breaking, is a paid slug. On OpenRouter,
// `openai/gpt-oss-20b` (no `:free`) costs well under a tenth of a cent per
// source card, reads a whole paper in its 131k context, and does not disappear
// the way free variants do — but it needs credit on the key, which is why it is
// not the default.

// `openai/gpt-oss-120b` streams its reasoning in a separate field, so the
// visible reply carries none of it.
export const groqChatModel =
  env.groqChatModel?.trim() || "openai/gpt-oss-120b";
// NVIDIA's Nemotron 3 Super: a 262k context, schema-enforced output, and the
// one free OpenRouter model that returned a valid source card in testing
// (September 2026) — once reasoning was switched off, below. With it on, the
// same card took 101 seconds, past `requestTimeoutMs`.
export const openRouterChatModel =
  env.openrouterChatModel?.trim() || "nvidia/nemotron-3-super-120b-a12b:free";

// Flashcards and quizzes need a guaranteed shape, not merely valid JSON.
// These are the models on each provider that enforce a JSON schema server
// side — notably not the same ones used for prose.
export const groqStructuredModel =
  env.groqStructuredModel?.trim() || "openai/gpt-oss-120b";
export const openRouterStructuredModel =
  env.openrouterStructuredModel?.trim() ||
  "nvidia/nemotron-3-super-120b-a12b:free";

/**
 * The largest request Groq will accept at all.
 *
 * On the free (`on_demand`) tier a single request above the model's
 * tokens-per-minute cap is refused with a 413, whatever the minute's usage —
 * and every schema-enforcing Groq model is capped at 8,000. Counted over the
 * prompt only: `max_tokens` is not included, which was checked directly.
 */
export const groqMaxRequestTokens = env.groqMaxRequestTokens ?? 8_000;

const requestTimeoutMs = 60_000;

export type OpenAiCompatibleProvider = {
  id: AiProvider;
  label: string;
  endpoint: string;
  apiKey: string;
  model: string;
  /** Model on this provider that enforces a JSON schema server side. */
  structuredModel: string;
  /**
   * Prompt tokens one request may carry, or null when the model's context
   * window is the only limit. Callers that can shorten what they send — a
   * source card can; a synthesis cannot — budget to this.
   */
  maxRequestTokens?: number | null;
  headers: Record<string, string>;
  extraBody: Record<string, unknown>;
};

// Every OpenAI-compatible response carries this, and it is what the usage
// bar is actually made of. Streaming needs stream_options.include_usage
// below to get it; without that the final chunk carries no counts at all.
type OpenAiUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
};

function reportUsage(
  provider: OpenAiCompatibleProvider,
  model: string,
  usage: OpenAiUsage | undefined,
  fallback: { inputTokens: number; outputTokens: number },
) {
  const inputTokens = usage?.prompt_tokens;
  const outputTokens = usage?.completion_tokens;
  const measured =
    typeof inputTokens === "number" && typeof outputTokens === "number";

  recordProviderUsage({
    provider: provider.id,
    model,
    inputTokens: measured ? inputTokens : fallback.inputTokens,
    outputTokens: measured ? outputTokens : fallback.outputTokens,
    measured,
  });
}

/** Rough stand-in for when a provider reports nothing. See usage/limits.ts. */
function approximateTokens(chars: number) {
  return Math.ceil(chars / 4);
}

function messagesLength(messages: ChatCompletionMessage[]) {
  return messages.reduce((total, message) => total + message.content.length, 0);
}

export type ChatCompletionMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export function getGroqProvider(): OpenAiCompatibleProvider | null {
  if (!groqApiKey) {
    return null;
  }

  return {
    id: AiProvider.GROQ,
    label: "Groq",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    apiKey: groqApiKey,
    model: groqChatModel,
    structuredModel: groqStructuredModel,
    maxRequestTokens: groqMaxRequestTokens,
    headers: {},
    extraBody: {},
  };
}

export function getOpenRouterProvider(): OpenAiCompatibleProvider | null {
  if (!openRouterApiKey) {
    return null;
  }

  return {
    id: AiProvider.OPENROUTER,
    label: "OpenRouter",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    apiKey: openRouterApiKey,
    model: openRouterChatModel,
    structuredModel: openRouterStructuredModel,
    // The free models' context windows are far beyond what any caller sends.
    maxRequestTokens: null,
    headers: {
      "http-referer":
        publicEnv.siteUrl?.trim() || "http://localhost:3000",
      "x-title": "Thales Study AI",
    },
    // Several free OpenRouter models are reasoning models. `exclude` keeps the
    // scratchpad out of the visible answer; `enabled: false` stops it being
    // generated at all, which is what brought a Nemotron source card from 101
    // seconds down to 14.
    extraBody: { reasoning: { enabled: false, exclude: true } },
  };
}

type ProviderErrorPayload = {
  error?:
    | { message?: string; code?: string | number; failed_generation?: unknown }
    | string;
  message?: string;
  usage?: OpenAiUsage;
};

/** A body can be read only once, so whoever needs it reads it through here. */
async function readErrorPayload(response: Response) {
  try {
    return (await response.json()) as ProviderErrorPayload | null;
  } catch {
    return null;
  }
}

/**
 * The refusal, with its status kept.
 *
 * The message is unchanged from before, so anything logging it reads the same;
 * what is new is that a chain can now tell a 413 from a 429 from a retired
 * model instead of guessing from the wording.
 */
async function providerError(
  provider: OpenAiCompatibleProvider,
  response: Response,
  body?: ProviderErrorPayload | null,
) {
  const payload = body === undefined ? await readErrorPayload(response) : body;
  const fallback = `${provider.label} returned ${response.status}.`;
  let message = fallback;
  let code: string | number | null = null;

  // An unreadable body still has a status, which is what classifies it.
  if (typeof payload?.error === "string") {
    message = payload.error;
  } else {
    message = payload?.error?.message || payload?.message || fallback;
    code = payload?.error?.code ?? null;
  }

  return new ProviderRequestError(
    provider.label,
    message,
    classifyProviderFailure({
      status: response.status,
      message,
      code,
      retryAfter: response.headers.get("retry-after"),
    }),
  );
}

function buildRequestBody(
  provider: OpenAiCompatibleProvider,
  messages: ChatCompletionMessage[],
  options: { temperature: number; maxTokens: number; stream: boolean },
) {
  return JSON.stringify({
    model: provider.model,
    messages,
    temperature: options.temperature,
    max_tokens: options.maxTokens,
    stream: options.stream,
    // A streamed response reports no token counts unless asked. The
    // provider then sends one final chunk carrying usage and no choices,
    // which the reader below already tolerates.
    ...(options.stream ? { stream_options: { include_usage: true } } : {}),
    ...provider.extraBody,
  });
}

function buildHeaders(provider: OpenAiCompatibleProvider) {
  return {
    "content-type": "application/json",
    authorization: `Bearer ${provider.apiKey}`,
    ...provider.headers,
  };
}

export async function completeChat(
  provider: OpenAiCompatibleProvider,
  messages: ChatCompletionMessage[],
  options: { temperature?: number; maxTokens?: number; onFinish?: (reason: string) => void } = {},
) {
  const response = await fetch(provider.endpoint, {
    method: "POST",
    headers: buildHeaders(provider),
    body: buildRequestBody(provider, messages, {
      temperature: options.temperature ?? 0.5,
      maxTokens: options.maxTokens ?? 2048,
      stream: false,
    }),
    signal: AbortSignal.timeout(requestTimeoutMs),
  });

  if (!response.ok) {
    throw await providerError(provider, response);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
    usage?: OpenAiUsage;
    error?: { message?: string };
  };

  if (payload.error?.message) {
    throw new Error(payload.error.message);
  }

  const text = stripReasoningTags(payload.choices?.[0]?.message?.content ?? "").trim();

  reportUsage(provider, provider.model, payload.usage, {
    inputTokens: approximateTokens(messagesLength(messages)),
    outputTokens: approximateTokens(text.length),
  });

  if (!text) {
    throw new Error(`${provider.label} returned an empty reply.`);
  }

  const finishReason = payload.choices?.[0]?.finish_reason;
  if (finishReason) options.onFinish?.(finishReason);
  return text;
}

/**
 * Asks for JSON matching a schema the provider enforces server side, so a
 * flashcard set or quiz comes back in the right shape rather than being
 * hoped for and validated afterwards. Uses the provider's structured model,
 * which is not the one used for prose.
 */
// response_format: json_schema isn't reliably honored by every free-tier
// model behind OpenRouter — some still wrap the object in a markdown code
// fence the way they would for a plain chat reply.
function stripJsonCodeFence(text: string) {
  const match = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match ? match[1] : text;
}

function parseStructured(provider: OpenAiCompatibleProvider, text: string): unknown {
  try {
    return JSON.parse(stripJsonCodeFence(text));
  } catch {
    // Not the parser's message, which quotes what the model wrote.
    throw new Error(`${provider.label} returned invalid JSON.`);
  }
}

/**
 * Groq checks the shape after writing, so one bad item rejects the whole reply.
 * It sends what was written back with the refusal, and those tokens were spent:
 * count them, and return the text so it can be read like any other reply.
 * Empty when there is nothing to read.
 */
function recoverRejectedReply(
  provider: OpenAiCompatibleProvider,
  messages: ChatCompletionMessage[],
  status: number,
  payload: ProviderErrorPayload | null,
) {
  const error = payload?.error;

  if (
    provider.id !== AiProvider.GROQ ||
    status !== 400 ||
    typeof error !== "object" ||
    error?.code !== "json_validate_failed"
  ) {
    return "";
  }

  const written = typeof error.failed_generation === "string" ? error.failed_generation : "";
  const usage = payload?.usage;

  if (
    written ||
    (typeof usage?.prompt_tokens === "number" && typeof usage.completion_tokens === "number")
  ) {
    reportUsage(provider, provider.structuredModel, usage, {
      inputTokens: approximateTokens(messagesLength(messages)),
      outputTokens: approximateTokens(written.length),
    });
  }

  return stripReasoningTags(written).trim();
}

export async function completeStructured(
  provider: OpenAiCompatibleProvider,
  messages: ChatCompletionMessage[],
  options: {
    schemaName: string;
    schema: Record<string, unknown>;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    /** Read the reply Groq sends back when it rejects one. Cards and questions only. */
    recoverRejected?: boolean;
  },
): Promise<unknown> {
  const response = await fetch(provider.endpoint, {
    method: "POST",
    headers: buildHeaders(provider),
    body: JSON.stringify({
      model: provider.structuredModel,
      messages,
      temperature: options.temperature ?? 0.4,
      max_tokens: options.maxTokens ?? 4096,
      stream: false,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: options.schemaName,
          schema: options.schema,
          strict: true,
        },
      },
      ...provider.extraBody,
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? requestTimeoutMs),
  });

  if (!response.ok) {
    const body = await readErrorPayload(response);
    const recovered = options.recoverRejected
      ? recoverRejectedReply(provider, messages, response.status, body)
      : "";

    if (recovered) {
      return parseStructured(provider, recovered);
    }

    throw await providerError(provider, response, body);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: OpenAiUsage;
    error?: { message?: string };
  };

  if (payload.error?.message) {
    throw new Error(payload.error.message);
  }

  const text = stripReasoningTags(payload.choices?.[0]?.message?.content ?? "").trim();

  // Structured output runs on a different model than prose, so the count
  // is attributed to that one.
  reportUsage(provider, provider.structuredModel, payload.usage, {
    inputTokens: approximateTokens(messagesLength(messages)),
    outputTokens: approximateTokens(text.length),
  });

  if (!text) {
    throw new Error(`${provider.label} returned an empty response.`);
  }

  return parseStructured(provider, text);
}

export async function* streamChat(
  provider: OpenAiCompatibleProvider,
  messages: ChatCompletionMessage[],
  options: { temperature?: number; maxTokens?: number; checkCompletion?: boolean } = {},
): AsyncGenerator<string, void, void> {
  const response = await fetch(provider.endpoint, {
    method: "POST",
    headers: buildHeaders(provider),
    body: buildRequestBody(provider, messages, {
      temperature: options.temperature ?? 0.5,
      maxTokens: options.maxTokens ?? 2048,
      stream: true,
    }),
    signal: AbortSignal.timeout(requestTimeoutMs),
  });

  if (!response.ok) {
    throw await providerError(provider, response);
  }

  if (!response.body) {
    throw new Error(`${provider.label} returned no response body.`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const filter = createReasoningTagFilter();
  let buffer = "";
  let streamedChars = 0;
  let usage: OpenAiUsage | undefined;
  let finishReason: string | undefined;
  let sawDone = false;
  let answered = false;

  const report = () => reportUsage(provider, provider.model, usage, {
    inputTokens: approximateTokens(messagesLength(messages)),
    outputTokens: approximateTokens(streamedChars),
  });
  // A caller that checks completion keeps the text of a reply that breaks off,
  // so that call is charged. One that fails before any text is retried elsewhere.
  const breakOff = (error: unknown): never => {
    if (options.checkCompletion && answered) report();
    throw error;
  };

  while (true) {
    const { done, value } = await reader.read().catch(breakOff);

    buffer += done ? decoder.decode() + "\n" : decoder.decode(value, { stream: true });

    let newlineIndex = buffer.indexOf("\n");

    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      newlineIndex = buffer.indexOf("\n");

      if (!line.startsWith("data:")) {
        continue;
      }

      const jsonText = line.slice(5).trim();

      if (!jsonText) continue;
      if (jsonText === "[DONE]") {
        sawDone = true;
        continue;
      }

      let chunk: {
        choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>;
        usage?: OpenAiUsage;
        error?: { message?: string };
      };

      try {
        chunk = JSON.parse(jsonText);
      } catch {
        continue;
      }

      if (chunk.error?.message) {
        breakOff(new Error(chunk.error.message));
      }

      // Arrives on its own at the end, in a chunk with no choices at all.
      if (chunk.usage) {
        usage = chunk.usage;
      }

      const choice = chunk.choices?.[0];
      finishReason = choice?.finish_reason ?? finishReason;
      const text = filter.push(choice?.delta?.content ?? "");

      if (text) {
        streamedChars += text.length;
        answered ||= text.trim().length > 0;
        yield text;
      }
    }
    if (done) break;
  }

  const trailing = filter.flush();

  if (trailing) {
    streamedChars += trailing.length;
    yield trailing;
  }

  // Reported after the loop rather than per chunk, so one streamed reply
  // is one charge. A reader that stops early leaves this unreached, which
  // is why the turn is settled from a finally rather than from here.
  report();
  if (options.checkCompletion && finishReason === "length") throw new ChatStreamInterrupted("output-limit");
  if (options.checkCompletion && !finishReason && !sawDone) throw new ChatStreamInterrupted("missing-finish");
}

const reasoningOpenTag = "<think>";
const reasoningCloseTag = "</think>";

export function stripReasoningTags(text: string) {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^\s*<\/?think>\s*/g, "");
}

// Some free models emit a <think> block before the answer. Streamed deltas
// can split that tag across chunks, so emitting text requires holding back
// anything that could still turn out to be the start of a tag.
function createReasoningTagFilter() {
  let pending = "";
  let insideReasoning = false;

  function longestPartialTagSuffix(value: string) {
    const tag = insideReasoning ? reasoningCloseTag : reasoningOpenTag;
    const maxLength = Math.min(tag.length - 1, value.length);

    for (let length = maxLength; length > 0; length -= 1) {
      if (tag.startsWith(value.slice(value.length - length))) {
        return length;
      }
    }

    return 0;
  }

  return {
    push(delta: string) {
      if (!delta) {
        return "";
      }

      pending += delta;
      let output = "";

      while (true) {
        if (insideReasoning) {
          const closeIndex = pending.indexOf(reasoningCloseTag);

          if (closeIndex === -1) {
            break;
          }

          pending = pending.slice(closeIndex + reasoningCloseTag.length);
          insideReasoning = false;
          continue;
        }

        const openIndex = pending.indexOf(reasoningOpenTag);

        if (openIndex === -1) {
          break;
        }

        output += pending.slice(0, openIndex);
        pending = pending.slice(openIndex + reasoningOpenTag.length);
        insideReasoning = true;
      }

      if (insideReasoning) {
        return output;
      }

      const holdBack = longestPartialTagSuffix(pending);

      output += pending.slice(0, pending.length - holdBack);
      pending = pending.slice(pending.length - holdBack);

      return output;
    },
    flush() {
      if (insideReasoning) {
        pending = "";
        return "";
      }

      const remaining = pending;
      pending = "";

      return remaining;
    },
  };
}

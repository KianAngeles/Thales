import "server-only";

import { env } from "@/src/lib/config/env";
import { publicEnv } from "@/src/lib/config/public-env";

import { AiProvider } from "@prisma/client";
import { recordProviderUsage } from "@/src/features/usage/server/meter";

// Gemini is the primary provider and is called through app/_lib/gemini.ts
// because it uses Google's own request shape. Everything below is the
// OpenAI-compatible /chat/completions shape, which both Groq and
// OpenRouter speak, so one client covers both fallbacks.

const groqApiKey = env.groqApiKey?.trim();
const openRouterApiKey = env.openrouterApiKey?.trim();

export const groqChatModel =
  env.groqChatModel?.trim() || "llama-3.3-70b-versatile";
export const openRouterChatModel =
  env.openrouterChatModel?.trim() || "openai/gpt-oss-20b:free";

// Flashcards and quizzes need a guaranteed shape, not merely valid JSON.
// These are the models on each provider that enforce a JSON schema server
// side — notably not the same ones used for prose.
export const groqStructuredModel =
  env.groqStructuredModel?.trim() || "openai/gpt-oss-120b";
export const openRouterStructuredModel =
  env.openrouterStructuredModel?.trim() || "openai/gpt-oss-20b:free";

const requestTimeoutMs = 60_000;

export type OpenAiCompatibleProvider = {
  id: AiProvider;
  label: string;
  endpoint: string;
  apiKey: string;
  model: string;
  /** Model on this provider that enforces a JSON schema server side. */
  structuredModel: string;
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
    headers: {
      "http-referer":
        publicEnv.siteUrl?.trim() || "http://localhost:3000",
      "x-title": "Thales Study AI",
    },
    // Several free OpenRouter models are reasoning models that otherwise
    // stream their scratchpad into the visible answer.
    extraBody: { reasoning: { exclude: true } },
  };
}

async function readErrorMessage(response: Response, fallback: string) {
  try {
    const payload = (await response.json()) as {
      error?: { message?: string } | string;
      message?: string;
    };

    if (typeof payload.error === "string") {
      return payload.error;
    }

    return payload.error?.message || payload.message || fallback;
  } catch {
    return fallback;
  }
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
  options: { temperature?: number; maxTokens?: number } = {},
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
    throw new Error(
      await readErrorMessage(
        response,
        `${provider.label} returned ${response.status}.`,
      ),
    );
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

  reportUsage(provider, provider.model, payload.usage, {
    inputTokens: approximateTokens(messagesLength(messages)),
    outputTokens: approximateTokens(text.length),
  });

  if (!text) {
    throw new Error(`${provider.label} returned an empty reply.`);
  }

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

export async function completeStructured(
  provider: OpenAiCompatibleProvider,
  messages: ChatCompletionMessage[],
  options: {
    schemaName: string;
    schema: Record<string, unknown>;
    temperature?: number;
    maxTokens?: number;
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
    signal: AbortSignal.timeout(requestTimeoutMs),
  });

  if (!response.ok) {
    throw new Error(
      await readErrorMessage(
        response,
        `${provider.label} returned ${response.status}.`,
      ),
    );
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

  try {
    return JSON.parse(stripJsonCodeFence(text)) as unknown;
  } catch {
    throw new Error(`${provider.label} returned invalid JSON.`);
  }
}

export async function* streamChat(
  provider: OpenAiCompatibleProvider,
  messages: ChatCompletionMessage[],
  options: { temperature?: number; maxTokens?: number } = {},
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

  if (!response.ok || !response.body) {
    throw new Error(
      await readErrorMessage(
        response,
        `${provider.label} returned ${response.status}.`,
      ),
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const filter = createReasoningTagFilter();
  let buffer = "";
  let streamedChars = 0;
  let usage: OpenAiUsage | undefined;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });

    let newlineIndex = buffer.indexOf("\n");

    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      newlineIndex = buffer.indexOf("\n");

      if (!line.startsWith("data:")) {
        continue;
      }

      const jsonText = line.slice(5).trim();

      if (!jsonText || jsonText === "[DONE]") {
        continue;
      }

      let chunk: {
        choices?: Array<{ delta?: { content?: string } }>;
        usage?: OpenAiUsage;
        error?: { message?: string };
      };

      try {
        chunk = JSON.parse(jsonText);
      } catch {
        continue;
      }

      if (chunk.error?.message) {
        throw new Error(chunk.error.message);
      }

      // Arrives on its own at the end, in a chunk with no choices at all.
      if (chunk.usage) {
        usage = chunk.usage;
      }

      const text = filter.push(chunk.choices?.[0]?.delta?.content ?? "");

      if (text) {
        streamedChars += text.length;
        yield text;
      }
    }
  }

  const trailing = filter.flush();

  if (trailing) {
    streamedChars += trailing.length;
    yield trailing;
  }

  // Reported after the loop rather than per chunk, so one streamed reply
  // is one charge. A reader that stops early leaves this unreached, which
  // is why the turn is settled from a finally rather than from here.
  reportUsage(provider, provider.model, usage, {
    inputTokens: approximateTokens(messagesLength(messages)),
    outputTokens: approximateTokens(streamedChars),
  });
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

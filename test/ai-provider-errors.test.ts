import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Telling a provider refusal that waiting fixes from one it never will.
//
// Every fixture below is a real response body, captured from Groq and
// OpenRouter in September 2026 — the 413 is the one that failed every source
// card on a normal journal article, and the 404 is the retired free slug that
// left the fallback with nothing. A classifier tested against invented bodies
// would pass while misreading the real ones.

vi.mock("@/src/lib/config/env", () => ({
  env: { groqApiKey: "gsk_test", openrouterApiKey: "sk-or-test" },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/features/usage/server/meter", () => ({
  recordProviderUsage: vi.fn(),
  isUsageLimitError: () => false,
}));

import {
  classifyProviderFailure,
  parseRetryAfter,
  providerChainError,
  ProviderChainError,
  ProviderRequestError,
} from "@/src/lib/ai/provider-errors";
import {
  completeStructured,
  getGroqProvider,
  getOpenRouterProvider,
  groqChatModel,
  groqMaxRequestTokens,
  openRouterChatModel,
  openRouterStructuredModel,
} from "@/src/lib/ai/providers/index";
import { getErrorMessage } from "@/src/lib/errors";

const GROQ_TOO_LARGE = {
  status: 413,
  retryAfter: "6",
  body: {
    error: {
      message:
        "Request too large for model `openai/gpt-oss-120b` in organization `org_x` service tier `on_demand` on tokens per minute (TPM): Limit 8000, Requested 9332, please reduce your message size and try again. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing",
      type: "tokens",
      code: "rate_limit_exceeded",
    },
  },
};

const GROQ_RATE_LIMITED = {
  status: 429,
  retryAfter: "38",
  body: {
    error: {
      message:
        "Rate limit reached for model `openai/gpt-oss-120b` in organization `org_x` service tier `on_demand` on tokens per minute (TPM): Limit 8000, Used 6120, Requested 5300. Please try again in 37.5s.",
      type: "tokens",
      code: "rate_limit_exceeded",
    },
  },
};

const OPENROUTER_RETIRED_FREE_SLUG = {
  status: 404,
  retryAfter: null,
  body: {
    error: {
      message:
        "This model is unavailable for free. The paid version is available now - use this slug instead: openai/gpt-oss-20b",
      code: 404,
    },
  },
};

const GROQ_MODEL_NOT_FOUND = {
  status: 404,
  retryAfter: null,
  body: {
    error: {
      message:
        "The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.",
      type: "invalid_request_error",
      code: "model_not_found",
    },
  },
};

function classify(fixture: {
  status: number;
  retryAfter: string | null;
  body: { error: { message: string; code?: string | number } };
}) {
  return classifyProviderFailure({
    status: fixture.status,
    message: fixture.body.error.message,
    code: fixture.body.error.code,
    retryAfter: fixture.retryAfter,
  });
}

function refusal(label: string, fixture: Parameters<typeof classify>[0]) {
  return {
    label,
    error: new ProviderRequestError(label, fixture.body.error.message, classify(fixture)),
  };
}

describe("classifying a refusal", () => {
  it("reads Groq's 413 as too large, whatever its code and retry-after say", () => {
    // Groq labels it rate_limit_exceeded and sends retry-after: 6. Both are
    // misleading for a request that is over the limit on its own.
    expect(classify(GROQ_TOO_LARGE)).toEqual({
      kind: "too_large",
      status: 413,
      retryAfterSeconds: null,
      tokenLimit: 8000,
      requestedTokens: 9332,
    });
  });

  it("reads a 429 as rate limited, with the wait", () => {
    expect(classify(GROQ_RATE_LIMITED)).toMatchObject({
      kind: "rate_limited",
      retryAfterSeconds: 38,
      tokenLimit: 8000,
      requestedTokens: 5300,
    });
  });

  it("reads OpenRouter's retired free slug as an unavailable model", () => {
    expect(classify(OPENROUTER_RETIRED_FREE_SLUG).kind).toBe("model_unavailable");
  });

  it("reads Groq's model_not_found as an unavailable model", () => {
    expect(classify(GROQ_MODEL_NOT_FOUND).kind).toBe("model_unavailable");
  });

  it("reads 402 as unavailable — a paid model on a key without credit", () => {
    expect(
      classifyProviderFailure({ status: 402, message: "Insufficient credits" }).kind,
    ).toBe("model_unavailable");
  });

  it("reads 401 and 403 as a key problem", () => {
    expect(classifyProviderFailure({ status: 401, message: "Invalid API Key" }).kind).toBe("auth");
    expect(classifyProviderFailure({ status: 403, message: "Forbidden" }).kind).toBe("auth");
  });

  it("leaves a server error as a plain failure worth retrying", () => {
    expect(classifyProviderFailure({ status: 503, message: "Service Unavailable" }).kind).toBe("other");
  });
});

describe("reading how long to wait", () => {
  it("prefers the header, rounded up", () => {
    expect(parseRetryAfter("7.2", "Please try again in 99s.")).toBe(8);
  });

  it("falls back to the sentence in the message", () => {
    expect(parseRetryAfter(null, "Please try again in 7.66s.")).toBe(8);
    expect(parseRetryAfter(null, "Please try again in 1m2.5s.")).toBe(63);
    expect(parseRetryAfter(null, "Please try again in 2h3m.")).toBe(7380);
  });

  it("returns null when nobody said", () => {
    expect(parseRetryAfter(null, "temporarily rate-limited upstream")).toBeNull();
  });
});

describe("the message when every provider refused", () => {
  it("never tells the student to wait for a request that can never fit", () => {
    // The exact pair from the R3-19 failure: Groq too large, OpenRouter retired.
    const error = providerChainError(
      [refusal("Groq", GROQ_TOO_LARGE), refusal("OpenRouter", OPENROUTER_RETIRED_FREE_SLUG)],
      "build a card for this source",
    );

    expect(error.transient).toBe(false);
    expect(error.tooLarge).toBe(true);
    expect(error.message).toMatch(/waiting will not change this/i);
    expect(error.message).not.toMatch(/try again/i);
    expect(error.message).toContain("9,332 tokens against a 8,000-token limit");
    expect(error.message).toMatch(/OpenRouter's configured model is no longer available/);
  });

  it("says when to retry when a provider is only busy", () => {
    const error = providerChainError(
      [refusal("Groq", GROQ_RATE_LIMITED), refusal("OpenRouter", OPENROUTER_RETIRED_FREE_SLUG)],
      "build a card for this source",
    );

    expect(error.transient).toBe(true);
    expect(error.retryAfterSeconds).toBe(38);
    expect(error.message).toMatch(/try again in about 38 seconds/i);
  });

  it("takes the soonest wait when several providers are busy", () => {
    const error = providerChainError(
      [
        refusal("Groq", GROQ_RATE_LIMITED),
        {
          label: "OpenRouter",
          error: new ProviderRequestError(
            "OpenRouter",
            "busy",
            classifyProviderFailure({ status: 429, message: "busy", retryAfter: "12" }),
          ),
        },
      ],
      "synthesise these sources",
    );

    expect(error.retryAfterSeconds).toBe(12);
  });

  it("treats a timeout or an unreadable answer as worth a retry", () => {
    const error = providerChainError(
      [{ label: "OpenRouter", error: new Error("The operation was aborted due to timeout") }],
      "build a card for this source",
    );

    expect(error.transient).toBe(true);
    expect(error.message).toMatch(/try again in a moment/i);
  });

  it("marks a chain that failed only on configuration", () => {
    const error = providerChainError(
      [refusal("Groq", GROQ_MODEL_NOT_FOUND), refusal("OpenRouter", OPENROUTER_RETIRED_FREE_SLUG)],
      "build a card for this source",
    );

    expect(error.misconfigured).toBe(true);
    expect(error.transient).toBe(false);
  });

  it("reaches the student, rather than being replaced by a generic fallback", () => {
    // getErrorMessage hides every plain Error. The old chain messages never
    // reached anyone for that reason; these have to.
    const error = providerChainError(
      [refusal("Groq", GROQ_TOO_LARGE)],
      "build a card for this source",
    );

    expect(error).toBeInstanceOf(ProviderChainError);
    expect(getErrorMessage(error, "generic fallback")).toBe(error.message);
  });
});

describe("the transport keeps the status", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  function respond(fixture: {
    status: number;
    retryAfter: string | null;
    body: unknown;
  }) {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(fixture.body), {
        status: fixture.status,
        headers: fixture.retryAfter ? { "retry-after": fixture.retryAfter } : {},
      }),
    );
  }

  const schema = { type: "object", properties: {}, additionalProperties: false };

  it("throws a classified 413 from Groq", async () => {
    respond(GROQ_TOO_LARGE);

    const error = await completeStructured(getGroqProvider()!, [{ role: "user", content: "x" }], {
      schemaName: "t",
      schema,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderRequestError);
    expect((error as ProviderRequestError).details).toMatchObject({
      kind: "too_large",
      status: 413,
      requestedTokens: 9332,
    });
    // The wording is unchanged, so anything logging it reads the same.
    expect((error as Error).message).toContain("Request too large");
  });

  it("throws a classified 404 from OpenRouter", async () => {
    respond(OPENROUTER_RETIRED_FREE_SLUG);

    const error = await completeStructured(
      getOpenRouterProvider()!,
      [{ role: "user", content: "x" }],
      { schemaName: "t", schema },
    ).catch((caught: unknown) => caught);

    expect((error as ProviderRequestError).details.kind).toBe("model_unavailable");
  });

  it("classifies by status even when the body is unreadable", async () => {
    fetchMock.mockResolvedValue(new Response("<html>busy</html>", { status: 429 }));

    const error = await completeStructured(getGroqProvider()!, [{ role: "user", content: "x" }], {
      schemaName: "t",
      schema,
    }).catch((caught: unknown) => caught);

    expect((error as ProviderRequestError).details.kind).toBe("rate_limited");
  });
});

describe("the configured models", () => {
  it("no longer point at the slugs that were retired", () => {
    // Both answered 404 in September 2026. Chat and structured output alike.
    expect(groqChatModel).not.toBe("llama-3.3-70b-versatile");
    expect(openRouterChatModel).not.toMatch(/gpt-oss-20b:free/);
    expect(openRouterStructuredModel).not.toMatch(/gpt-oss-20b:free/);
  });

  it("caps a Groq request at the free tier's 8,000 tokens by default", () => {
    expect(groqMaxRequestTokens).toBe(8_000);
    expect(getGroqProvider()!.maxRequestTokens).toBe(8_000);
    expect(getOpenRouterProvider()!.maxRequestTokens).toBeNull();
  });

  it("switches reasoning off on OpenRouter rather than only hiding it", () => {
    // With it on, a free Nemotron card took 101 seconds — past the timeout.
    expect(getOpenRouterProvider()!.extraBody).toEqual({
      reasoning: { enabled: false, exclude: true },
    });
  });
});

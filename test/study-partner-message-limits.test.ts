import { describe, expect, it } from "vitest";
import {
  maxStudyPartnerMessageBytes,
  maxStudyPartnerMessageCharacters,
  validateStudyPartnerMessage,
} from "@/src/features/study-partner/domain/message";
import {
  maxStudyPartnerRequestBytes,
  readStudyPartnerRequestBody,
} from "@/src/features/study-partner/server/message-request";

describe("Study Partner message limits", () => {
  it("accepts the exact character boundary and rejects the next character", () => {
    const boundary = "a".repeat(maxStudyPartnerMessageCharacters);

    expect(validateStudyPartnerMessage(boundary)).toEqual({
      ok: true,
      message: boundary,
    });
    expect(validateStudyPartnerMessage(`${boundary}a`)).toMatchObject({
      ok: false,
      reason: "too-large",
    });
  });

  it("measures Unicode characters separately from their UTF-8 bytes", () => {
    const bytesPerEmoji = new TextEncoder().encode("😀").byteLength;
    const exactByteBoundary = "😀".repeat(
      maxStudyPartnerMessageBytes / bytesPerEmoji,
    );
    const overByteBoundary = `${exactByteBoundary}😀`;

    expect(Array.from(exactByteBoundary)).toHaveLength(6_000);
    expect(validateStudyPartnerMessage(exactByteBoundary).ok).toBe(true);
    expect(validateStudyPartnerMessage(overByteBoundary)).toMatchObject({
      ok: false,
      reason: "too-large",
    });
  });

  it("rejects missing and whitespace-only forged values", () => {
    expect(validateStudyPartnerMessage(undefined)).toMatchObject({
      ok: false,
      reason: "empty",
    });
    expect(validateStudyPartnerMessage(" \n\t ")).toMatchObject({
      ok: false,
      reason: "empty",
    });
  });
});

describe("Study Partner request body limit", () => {
  it("rejects a forged Content-Length before reading the body", async () => {
    const request = new Request("https://thales.test/api/study-partner/messages", {
      method: "POST",
      headers: { "content-length": String(maxStudyPartnerRequestBytes + 1) },
      body: "{}",
    });

    await expect(readStudyPartnerRequestBody(request)).resolves.toEqual({
      tooLarge: true,
      value: null,
    });
  });

  it("counts streamed bytes when Content-Length is absent or forged smaller", async () => {
    const request = new Request("https://thales.test/api/study-partner/messages", {
      method: "POST",
      headers: { "content-length": "2" },
      body: "x".repeat(maxStudyPartnerRequestBytes + 1),
    });

    await expect(readStudyPartnerRequestBody(request)).resolves.toEqual({
      tooLarge: true,
      value: null,
    });
  });

  it("parses a normal JSON request", async () => {
    const request = new Request("https://thales.test/api/study-partner/messages", {
      method: "POST",
      body: JSON.stringify({ message: "Explain Bayes' theorem" }),
    });

    await expect(readStudyPartnerRequestBody(request)).resolves.toEqual({
      tooLarge: false,
      value: { message: "Explain Bayes' theorem" },
    });
  });
});

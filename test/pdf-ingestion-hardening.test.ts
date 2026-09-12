import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDocumentProxy: vi.fn() }));

vi.mock("unpdf", () => ({ getDocumentProxy: mocks.getDocumentProxy }));
vi.mock("@/src/lib/config/env", () => ({
  env: { supabaseStorageBucket: "documents" },
}));

import {
  extractPdfMarkdown,
  maxPdfExtractionMs,
  maxPdfExtractionPages,
  maxPdfExtractionRawChars,
  maxPdfExtractionTextItems,
} from "@/src/lib/pdf/extraction";
import { hasPdfSignature } from "@/src/lib/storage/documents";

function pdfProxy(input?: {
  numPages?: number;
  items?: Iterable<unknown>;
  getPage?: () => Promise<unknown>;
}) {
  const destroy = vi.fn().mockResolvedValue(undefined);
  const getTextContent = vi.fn().mockResolvedValue({ items: input?.items ?? [] });
  const getPage =
    input?.getPage ?? vi.fn().mockResolvedValue({ getTextContent });

  return {
    proxy: {
      numPages: input?.numPages ?? 1,
      getPage,
      loadingTask: { destroy },
    },
    destroy,
    getPage,
  };
}

describe("PDF content validation", () => {
  it("accepts a PDF header with a permitted preamble", () => {
    const bytes = new Uint8Array(64);
    bytes.set(new TextEncoder().encode("%PDF-1.7"), 24);

    expect(hasPdfSignature(bytes)).toBe(true);
  });

  it("rejects renamed files and signatures beyond the first 1,024 bytes", () => {
    expect(hasPdfSignature(new TextEncoder().encode("not really a PDF"))).toBe(
      false,
    );

    const bytes = new Uint8Array(1_040);
    bytes.set(new TextEncoder().encode("%PDF-1.7"), 1_024);
    expect(hasPdfSignature(bytes)).toBe(false);
  });
});

describe("bounded PDF extraction", () => {
  beforeEach(() => {
    vi.useRealTimers();
    mocks.getDocumentProxy.mockReset();
  });

  it("keeps an ordinary text PDF working within the budgets", async () => {
    const text =
      "A normal lecture note has enough readable text to remain useful for study, review, explanation, and later practice.";
    const { proxy, destroy } = pdfProxy({
      items: [
        {
          str: text,
          transform: [1, 0, 0, 1, 24, 700],
          height: 10,
          width: 300,
          fontName: "body",
        },
      ],
    });
    mocks.getDocumentProxy.mockResolvedValue(proxy);

    await expect(extractPdfMarkdown(new Uint8Array())).resolves.toMatchObject({
      status: "READY",
      pageCount: 1,
      markdown: expect.stringContaining(text),
    });
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("classifies malformed parser input as invalid", async () => {
    mocks.getDocumentProxy.mockRejectedValue(new Error("invalid xref"));

    await expect(extractPdfMarkdown(new Uint8Array())).resolves.toMatchObject({
      status: "FAILED",
      failureReason: "invalid",
    });
  });

  it("stops excessive page counts before loading a page and cleans up", async () => {
    const { proxy, destroy, getPage } = pdfProxy({
      numPages: maxPdfExtractionPages + 1,
    });
    mocks.getDocumentProxy.mockResolvedValue(proxy);

    await expect(extractPdfMarkdown(new Uint8Array())).resolves.toMatchObject({
      status: "FAILED",
      failureReason: "page-limit",
    });
    expect(getPage).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("stops text-item expansion and cleans up parser resources", async () => {
    function* hostileItems() {
      for (let index = 0; index <= maxPdfExtractionTextItems; index += 1) {
        yield { str: "" };
      }
    }

    const { proxy, destroy } = pdfProxy({ items: hostileItems() });
    mocks.getDocumentProxy.mockResolvedValue(proxy);

    await expect(extractPdfMarkdown(new Uint8Array())).resolves.toMatchObject({
      status: "FAILED",
      failureReason: "item-limit",
    });
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("stops raw text expansion before retaining it", async () => {
    const { proxy } = pdfProxy({
      items: [
        {
          str: "a".repeat(maxPdfExtractionRawChars + 1),
          transform: [1, 0, 0, 1, 0, 0],
          height: 10,
          width: 10,
          fontName: "body",
        },
      ],
    });
    mocks.getDocumentProxy.mockResolvedValue(proxy);

    await expect(extractPdfMarkdown(new Uint8Array())).resolves.toMatchObject({
      status: "FAILED",
      failureReason: "character-limit",
    });
  });

  it("returns at the time budget when a page operation stalls", async () => {
    vi.useFakeTimers();
    const { proxy, destroy } = pdfProxy({
      getPage: () => new Promise(() => undefined),
    });
    mocks.getDocumentProxy.mockResolvedValue(proxy);

    const result = extractPdfMarkdown(new Uint8Array());
    await vi.advanceTimersByTimeAsync(maxPdfExtractionMs);

    await expect(result).resolves.toMatchObject({
      status: "FAILED",
      failureReason: "time-limit",
    });
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("destroys a parser that resolves only after its request timed out", async () => {
    vi.useFakeTimers();
    const { proxy, destroy } = pdfProxy();
    let resolveParser: ((value: typeof proxy) => void) | undefined;
    mocks.getDocumentProxy.mockReturnValue(
      new Promise((resolve) => {
        resolveParser = resolve;
      }),
    );

    const result = extractPdfMarkdown(new Uint8Array());
    await vi.advanceTimersByTimeAsync(maxPdfExtractionMs);
    await expect(result).resolves.toMatchObject({
      status: "FAILED",
      failureReason: "time-limit",
    });

    resolveParser?.(proxy);
    await vi.runAllTimersAsync();
    expect(destroy).toHaveBeenCalledOnce();
  });
});

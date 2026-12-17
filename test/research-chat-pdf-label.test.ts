import { expect, it } from "vitest";
import { canStoreScholarPdf, PDF_SAVED_WITHOUT_TEXT } from "@/src/features/research/domain/scholar-pdf";
import { chatCardAccessLabel } from "@/src/features/research/domain/scholar-access";

const result = (pdfUrl: string | null, extra: { pdfReuseLicense?: string; abstract?: string | null } = {}) => ({
  pdfUrl, isOpenAccess: Boolean(pdfUrl), abstract: "An abstract.", ...extra,
});

it("can store a PDF when any known link's own licence allows it", () => {
  expect(canStoreScholarPdf({ ...result("https://arxiv.org/pdf/2101.00001"),
    pdfLinks: [{ url: "https://arxiv.org/pdf/2101.00001", license: null, repository: true },
      { url: "https://europepmc.org/x.pdf", license: "cc-by", repository: true }] })).toBe(true);
  expect(canStoreScholarPdf({ ...result(null),
    pdfLinks: [{ url: "https://arxiv.org/pdf/2101.00001", license: null, repository: true }] })).toBe(false);
});

it("can store a PDF only when there is a link its licence allows", () => {
  expect(canStoreScholarPdf(result("https://journals.example.org/a.pdf"))).toBe(false);
  expect(canStoreScholarPdf(result("https://journals.example.org/a.pdf", { pdfReuseLicense: "cc-by" }))).toBe(true);
  expect(canStoreScholarPdf(result("https://journals.example.org/a.pdf", { pdfReuseLicense: "cc-by-nc" }))).toBe(false);
  expect(canStoreScholarPdf(result(null))).toBe(false);
  expect(canStoreScholarPdf(result("https://arxiv.org/pdf/2101.00001"))).toBe(false);
  expect(canStoreScholarPdf(result("https://arxiv.org/pdf/2101.00001", { pdfReuseLicense: "cc-by-4.0" }))).toBe(true);
});

it("treats a malformed PDF link as one it cannot store, without throwing", () => {
  expect(canStoreScholarPdf(result("not a url"))).toBe(false);
});

it("labels a row by what adding it will really store", () => {
  expect(chatCardAccessLabel(result("https://journals.example.org/a.pdf", { pdfReuseLicense: "cc-by" }))).toBe("Open PDF · we'll try to save it");
  expect(chatCardAccessLabel({ ...result(null), pdfLinks: [{ url: "https://europepmc.org/x.pdf", license: "cc-by", repository: true }] }))
    .toBe("Open PDF · we'll try to save it");
  expect(chatCardAccessLabel(result("https://arxiv.org/pdf/2101.00001"))).toBe("Free to read · add the PDF yourself");
  expect(chatCardAccessLabel(result(null))).toBe("Abstract only");
  expect(chatCardAccessLabel(result(null, { abstract: null }))).toBe("Metadata only");
});

it("names the message a scanned PDF leaves behind", () => {
  expect(PDF_SAVED_WITHOUT_TEXT).toBe("The PDF was saved, but its text could not be extracted.");
});

it("says a PDF the licence does not let Thales keep is free to read, whatever the licence or host", () => {
  const free = "Free to read · add the PDF yourself";
  const pub = "https://journals.example.org/a.pdf";
  expect(chatCardAccessLabel(result(pub, { pdfReuseLicense: "cc-by" }))).toBe("Open PDF · we'll try to save it");
  expect(chatCardAccessLabel(result(pub, { pdfReuseLicense: "cc-by-nc" }))).toBe(free);
  expect(chatCardAccessLabel(result(pub, { pdfReuseLicense: "cc-by-sa" }))).toBe(free);
  expect(chatCardAccessLabel(result(pub))).toBe(free);
  // Review Focus 1: an arXiv paper under CC BY-SA was saved before; now it is free to read only.
  expect(chatCardAccessLabel(result("https://arxiv.org/pdf/2101.00001", { pdfReuseLicense: "cc-by-sa-4.0" }))).toBe(free);
  expect(chatCardAccessLabel({ ...result(null), pdfLinks: [{ url: pub, license: "cc-by-nc", repository: false }] })).toBe(free);
  expect(chatCardAccessLabel(result(null))).toBe("Abstract only");
  expect(chatCardAccessLabel(result(null, { abstract: null }))).toBe("Metadata only");
});

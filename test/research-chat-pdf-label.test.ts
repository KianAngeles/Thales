import { expect, it } from "vitest";
import { canStoreScholarPdf, PDF_SAVED_WITHOUT_TEXT } from "@/src/features/research/domain/scholar-pdf";
import { chatCardAccessLabel } from "@/src/features/research/domain/scholar-access";

const result = (pdfUrl: string | null, extra: { pdfReuseLicense?: string; abstract?: string | null } = {}) => ({
  pdfUrl, isOpenAccess: Boolean(pdfUrl), abstract: "An abstract.", ...extra,
});

it("can store a PDF only when there is a link its licence allows", () => {
  expect(canStoreScholarPdf(result("https://journals.example.org/a.pdf"))).toBe(true);
  expect(canStoreScholarPdf(result(null))).toBe(false);
  expect(canStoreScholarPdf(result("https://arxiv.org/pdf/2101.00001"))).toBe(false);
  expect(canStoreScholarPdf(result("https://arxiv.org/pdf/2101.00001", { pdfReuseLicense: "cc-by-4.0" }))).toBe(true);
});

it("treats a malformed PDF link as one it cannot store, without throwing", () => {
  expect(canStoreScholarPdf(result("not a url"))).toBe(false);
});

it("labels a row by what adding it will really store", () => {
  expect(chatCardAccessLabel(result("https://journals.example.org/a.pdf"))).toBe("PDF will be saved");
  expect(chatCardAccessLabel(result("https://arxiv.org/pdf/2101.00001"))).toBe("Full text available · abstract only");
  expect(chatCardAccessLabel(result(null))).toBe("Abstract only");
  expect(chatCardAccessLabel(result(null, { abstract: null }))).toBe("Metadata only");
});

it("names the message a scanned PDF leaves behind", () => {
  expect(PDF_SAVED_WITHOUT_TEXT).toBe("The PDF was saved, but its text could not be extracted.");
});

import { expect, it } from "vitest";
import { formatFromRequest } from "@/src/features/research/domain/format-request";

it.each([
  ["make the significance of the study per beneficiary", "significance", "per-beneficiary"],
  ["make the significance of the study in paragraphs", "significance", "paragraphs"],
  ["make the significance of the study per-beneficiary", "significance", "per-beneficiary"],
  ["make the scope and delimitations as two lists", "scope-delimitations", "two-lists"],
])("reads the format in %j", (message, slot, key) => {
  expect(formatFromRequest(message, slot)).toBe(key);
});

it("ignores a format that belongs to another part", () => {
  expect(formatFromRequest("make the significance of the study as a funnel", "significance")).toBeNull();
  expect(formatFromRequest("make the significance of the study in two lists", "significance")).toBeNull();
});

it("is null without format words or for a part with no formats", () => {
  expect(formatFromRequest("make the significance of the study", "significance")).toBeNull();
  expect(formatFromRequest("make the locale per beneficiary", "locale")).toBeNull();
});

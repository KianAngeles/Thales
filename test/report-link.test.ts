import { describe, expect, it } from "vitest";
import { CONTACT_ADDRESS, reportLink } from "@/src/features/support/domain/report-link";

const time = new Date("2026-12-31T07:40:00Z");
const link = (input: Partial<Parameters<typeof reportLink>[0]> = {}) =>
  reportLink({ path: "/documents/abc", time, timeZone: "Asia/Manila", ...input });

// decodeURIComponent leaves "+" alone, as email apps do.
const field = (address: string, name: "subject" | "body") =>
  decodeURIComponent(new RegExp(`[?&]${name}=([^&]*)`).exec(address)![1]);
const body = (address: string) => field(address, "body").split("\r\n");
const line = (address: string, start: string) => body(address).find((text) => text.startsWith(start));

describe("the report email", () => {
  it("is addressed to the one contact address", () => {
    expect(CONTACT_ADDRESS).toBe("thales@kianangeles.dev");
    expect(link().startsWith("mailto:thales@kianangeles.dev?subject=")).toBe(true);
  });

  it("has the exact subject and body", () => {
    expect(field(link(), "subject")).toBe("Problem in Thales");
    expect(body(link())).toEqual([
      "What happened:",
      "",
      "What you expected:",
      "",
      "",
      "---",
      "Page: /documents/abc",
      "Time: 31 Dec 2026, 3:40 PM (Asia/Manila)",
    ]);
  });

  it("encodes line breaks as %0D%0A and spaces as %20", () => {
    expect(link()).toContain("?subject=Problem%20in%20Thales&body=What%20happened%3A%0D%0A%0D%0AWhat");
    expect(link()).not.toContain("+");
    expect(link().replaceAll("%0D%0A", "")).not.toMatch(/%0D|%0A|\s/);
  });

  it.each([
    ["/documents/abc?token=secret", "/documents/abc"],
    ["/documents/abc#private", "/documents/abc"],
    ["/documents/abc#private?token=secret", "/documents/abc"],
    ["/documents/abc?q=a#private", "/documents/abc"],
  ])("cuts %s before the ? or #", (path, page) => {
    const address = link({ path });

    expect(line(address, "Page: ")).toBe(`Page: ${page}`);
    expect(address).not.toMatch(/secret|private/);
  });

  it.each([
    "/a b/c",
    "/aralin/pagsusulit-ñ/学习/до",
    "/a&b=c&body=x",
    "/100%",
    "/%zz/%E0%A4%A/%",
    "/a%20b%3Fc%23d",
    "/a+b;c,d",
  ])("keeps %s exactly, in a valid address", (path) => {
    const address = link({ path });

    expect(line(address, "Page: ")).toBe(`Page: ${path}`);
    expect(address).toMatch(/^mailto:thales@kianangeles\.dev\?subject=[\w.!~*'()%-]+&body=[\w.!~*'()%-]+$/);
    expect(() => new URL(address)).not.toThrow();
  });

  it("adds a reference and a message id only when given", () => {
    expect(link()).not.toMatch(/Reference|Reply/);
    expect(body(link({ reference: "7f3a" })).slice(-1)).toEqual(["Reference: 7f3a"]);
    expect(body(link({ messageId: "cm123" })).slice(-1)).toEqual(["Reply: cm123"]);
    expect(body(link({ reference: "7f3a", messageId: "cm123" })).slice(-2)).toEqual([
      "Reference: 7f3a",
      "Reply: cm123",
    ]);
    expect(link({ reference: "", messageId: "" })).not.toMatch(/Reference|Reply/);
  });

  it.each([
    ["Asia/Manila", "31 Dec 2026, 3:40 PM (Asia/Manila)"],
    ["America/New_York", "31 Dec 2026, 2:40 AM (America/New_York)"],
    ["UTC", "31 Dec 2026, 7:40 AM (UTC)"],
    ["", "31 Dec 2026, 7:40 AM (UTC)"],
    ["Not/AZone", "31 Dec 2026, 7:40 AM (UTC)"],
  ])("gives the time for the zone %j", (timeZone, expected) => {
    expect(line(link({ timeZone }), "Time: ")).toBe(`Time: ${expected}`);
  });

  it("gives midnight and a short September as written", () => {
    const address = link({ time: new Date("2026-09-05T00:05:00Z"), timeZone: "UTC" });

    expect(line(address, "Time: ")).toBe("Time: 5 Sep 2026, 12:05 AM (UTC)");
  });
});

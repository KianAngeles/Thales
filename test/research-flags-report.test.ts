import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { REPLY_FLAG_LABELS } from "@/src/features/research/domain/reply-flags";
import {
  FLAG_REASON_LABELS,
  describeFailure,
  formatFlagsReport,
  hashUserId,
  parseDays,
} from "@/src/features/research/domain/flags-report.mjs";

const USER = "cuserabcdefghijklmnop1";
const flag = (over: Record<string, unknown> = {}) => ({
  id: "f1",
  userId: USER,
  reason: "WRONG_PAPER",
  note: "It cited the wrong study",
  question: "What did Smith find?",
  replyText: "Smith found things.",
  sourceIds: ["s1"],
  provider: "OPENAI",
  model: "gpt-x",
  createdAt: new Date("2026-12-10T09:00:00Z"),
  ...over,
});
const sources = [{ id: "s1", userId: USER, title: "Smith 2020" }];

describe("flags report formatter", () => {
  it("keeps the labels equal to the app's labels", () => {
    expect(FLAG_REASON_LABELS).toEqual(REPLY_FLAG_LABELS);
  });

  it("prints labels, counts, details and the short user hash", () => {
    const out = formatFlagsReport({
      flags: [flag(), flag({ id: "f2", reason: "UNCLEAR", createdAt: new Date("2026-12-11T09:00:00Z") })],
      sources,
      days: 30,
    });
    expect(out).toContain("Wrong paper cited");
    expect(out).toContain("Unclear or off-topic");
    expect(out).toContain("It cited the wrong study");
    expect(out).toContain("What did Smith find?");
    expect(out).toContain("Smith 2020");
    expect(out).toContain("OPENAI / gpt-x");
    expect(out).toContain(`user ${hashUserId(USER)}`);
    expect(out).toMatch(/By reason[\s\S]*Wrong paper cited: 1/);
    expect(out).toMatch(/By model[\s\S]*gpt-x: 2/);
    // newest first
    expect(out.indexOf("2026-12-11")).toBeLessThan(out.indexOf("2026-12-10"));
  });

  it("cuts the reply at 300 characters", () => {
    const out = formatFlagsReport({ flags: [flag({ replyText: "a".repeat(250) + "b".repeat(100) })], sources, days: 30 });
    expect(out).toContain("a".repeat(250) + "b".repeat(50));
    expect(out).not.toContain("b".repeat(51));
  });

  it("shows (removed source) for missing ids and never another user's source", () => {
    const out = formatFlagsReport({
      flags: [flag({ sourceIds: ["s1", "gone", "s2"] })],
      sources: [...sources, { id: "s2", userId: "someone-else", title: "Secret Title" }],
      days: 30,
    });
    expect(out).toContain("Smith 2020");
    expect(out).toContain("(removed source)");
    expect(out).not.toContain("Secret Title");
  });

  it("prints no email or raw user id", () => {
    const out = formatFlagsReport({ flags: [flag()], sources, days: 30 });
    expect(out).not.toContain("@");
    expect(out).not.toContain(USER);
  });

  it("hashes stably to 8 hex characters", () => {
    expect(hashUserId(USER)).toMatch(/^[0-9a-f]{8}$/);
    expect(hashUserId(USER)).toBe(hashUserId(USER));
    expect(hashUserId(USER)).not.toBe(hashUserId("other"));
  });

  it("says so when there are no flags", () => {
    expect(formatFlagsReport({ flags: [], sources: [], days: 7 })).toBe("No flags in the last 7 days.");
    expect(formatFlagsReport({ flags: [], sources: [], days: 1 })).toBe("No flags in the last 1 day.");
  });
});

describe("parseDays", () => {
  it("defaults to 30 and reads --days N", () => {
    expect(parseDays([])).toEqual({ days: 30 });
    expect(parseDays(["--days", "7"])).toEqual({ days: 7 });
  });
  const WHOLE = { error: "--days must be a whole number" };
  it("reads --days=N the same as --days N", () => {
    expect(parseDays(["--days=7"])).toEqual({ days: 7 });
    expect(parseDays(["--days=7"])).toEqual(parseDays(["--days", "7"]));
  });
  it.each([["0"], ["-3"], ["1.5"], ["2.5"], ["abc"], [""], ["1e3"]])("rejects --days %j", (value) => {
    expect(parseDays(["--days", value])).toEqual(WHOLE);
  });
  it.each([["--days=abc"], ["--days=0"], ["--days=1.5"], ["--days="], ["--days=-3"]])("rejects %j", (arg) => {
    expect(parseDays([arg])).toEqual(WHOLE);
  });
  it("rejects a missing value", () => {
    expect(parseDays(["--days"])).toEqual(WHOLE);
  });
  it("the script prints that message and exits 1", () => {
    const run = spawnSync(process.execPath, ["scripts/flags-report.mjs", "--days=abc"], {
      encoding: "utf8", timeout: 10_000,
      env: { ...process.env, DATABASE_URL: "postgresql://invalid.invalid/x" },
    });
    expect(run.status).toBe(1);
    expect(run.stderr.trim()).toBe("--days must be a whole number");
  });
});

describe("flags report safety", () => {
  it("strips control characters and flattens newlines in note, question and reply", () => {
    const out = formatFlagsReport({
      flags: [flag({ note: "a\u001b[31mred\u0007\nline2\r\nline3", question: "q1\nq2\u0000", replyText: "r1\n\nr2\u001b]0;x\u0007" })],
      sources,
      days: 30,
    });
    expect(out).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f]/);
    expect(out).toContain("Note: a[31mred line2 line3");
    expect(out).toContain("Question: q1 q2");
    expect(out).toContain("Reply: r1  r2]0;x");
    expect(out.split("\n").filter((line) => line.startsWith("  Note:"))).toHaveLength(1);
  });

  it("describes a failure without echoing the message or meta, so no id leaks", () => {
    const error = Object.assign(new Error(`Invalid findMany: userId: { in: ["${USER}"] }`), { code: "P2010", meta: { userId: USER } });
    const out = describeFailure(error);
    expect(out).toContain("P2010");
    expect(out).not.toContain(USER);
    const plain = describeFailure(new TypeError(`bad ${USER}`));
    expect(plain).toContain("TypeError");
    expect(plain).not.toContain(USER);
    expect(describeFailure(undefined)).toMatch(/failed/);
  });
});

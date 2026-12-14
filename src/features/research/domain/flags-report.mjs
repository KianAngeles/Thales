/**
 * Pure pieces of `npm run flags:report`: argument parsing and the text
 * report. Plain .mjs so the script can import it under bare node; no
 * database access here.
 */
import { createHash } from "node:crypto";

/** Kept in step with REPLY_FLAG_LABELS (reply-flags.ts) by a test. */
export const FLAG_REASON_LABELS = {
  NOT_WHAT_PAPER_SAYS: "Not what the paper says",
  NO_SOURCE: "No source for this claim",
  WRONG_PAPER: "Wrong paper cited",
  UNCLEAR: "Unclear or off-topic",
  OTHER: "Something else",
};

export const DEFAULT_DAYS = 30;
export const USAGE = "Usage: npm run flags:report -- [--days N]   (N is a positive whole number, default 30)";
const REPLY_PREVIEW = 300;

/** Returns { days } or { error }. */
export function parseDays(args) {
  const at = args.indexOf("--days");
  if (at === -1) return { days: DEFAULT_DAYS };
  const value = args[at + 1];
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return { error: USAGE };
  const days = Number(value);
  return Number.isSafeInteger(days) ? { days } : { error: USAGE };
}

/** First 8 hex characters of SHA-256 of the user id. */
export function hashUserId(userId) {
  return createHash("sha256").update(userId).digest("hex").slice(0, 8);
}

function tally(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}

/**
 * flags: ChatReplyFlag rows. sources: { id, userId, title } rows; a source
 * only resolves for the flag's own user.
 */
export function formatFlagsReport({ flags, sources, days }) {
  if (flags.length === 0) return `No flags in the last ${days} day${days === 1 ? "" : "s"}.`;
  const titles = new Map(sources.map((source) => [`${source.userId}:${source.id}`, source.title]));
  const label = (reason) => FLAG_REASON_LABELS[reason] ?? reason;
  const newestFirst = [...flags].sort((a, b) => b.createdAt - a.createdAt);

  const lines = [`${flags.length} flag${flags.length === 1 ? "" : "s"} in the last ${days} day${days === 1 ? "" : "s"}, newest first.`, ""];
  for (const flag of newestFirst) {
    const cited = flag.sourceIds.map((id) => titles.get(`${flag.userId}:${id}`) ?? "(removed source)");
    const reply = flag.replyText.length > REPLY_PREVIEW ? flag.replyText.slice(0, REPLY_PREVIEW) + "..." : flag.replyText;
    lines.push(
      `${flag.createdAt.toISOString().slice(0, 10)}  ${label(flag.reason)}`,
      `  Note: ${flag.note || "(none)"}`,
      `  Question: ${flag.question}`,
      `  Reply: ${reply}`,
      `  Sources: ${cited.length ? cited.join("; ") : "(none)"}`,
      `  Model: ${flag.provider ?? "unknown"} / ${flag.model ?? "unknown"}  |  user ${hashUserId(flag.userId)}`,
      "",
    );
  }
  lines.push("By reason", ...tally(flags.map((f) => label(f.reason))).map(([k, n]) => `  ${k}: ${n}`), "");
  lines.push("By model", ...tally(flags.map((f) => f.model ?? "unknown")).map(([k, n]) => `  ${k}: ${n}`));
  return lines.join("\n");
}

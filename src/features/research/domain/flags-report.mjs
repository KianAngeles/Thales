/**
 * Pure pieces of `npm run flags:report`: argument parsing and the text
 * report. Plain .mjs so the script can import it under bare node; no
 * database access here.
 */
import { createHash } from "node:crypto";
import { pagesInText, removeUncheckedPages } from "../../../lib/ai/unchecked-pages-core.mjs";

/** Kept in step with REPLY_FLAG_LABELS (reply-flags.ts) by a test. */
export const FLAG_REASON_LABELS = {
  NOT_WHAT_PAPER_SAYS: "Not what the paper says",
  NO_SOURCE: "No source for this claim",
  WRONG_PAPER: "Wrong paper cited",
  UNCLEAR: "Unclear or off-topic",
  OTHER: "Something else",
};

export const DEFAULT_DAYS = 30;
export const DAYS_ERROR = "--days must be a whole number";
const REPLY_PREVIEW = 300;

/** Returns { days } or { error }. Accepts `--days N` and `--days=N`. */
export function parseDays(args) {
  let value;
  let seen = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--days") { seen = true; value = args[i + 1]; break; }
    if (typeof args[i] === "string" && args[i].startsWith("--days=")) { seen = true; value = args[i].slice("--days=".length); break; }
  }
  if (!seen) return { days: DEFAULT_DAYS };
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return { error: DAYS_ERROR };
  const days = Number(value);
  return Number.isSafeInteger(days) ? { days } : { error: DAYS_ERROR };
}

/** First 8 hex characters of SHA-256 of the user id. */
export function hashUserId(userId) {
  return createHash("sha256").update(userId).digest("hex").slice(0, 8);
}

/** Student text on one line, with no control characters (tab and newline aside) that could drive a terminal. */
function oneLine(text) {
  return String(text ?? "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/[\n\t]/g, " ");
}

/**
 * What the script prints when it fails: a fixed message and the error's code or
 * name. Never the message or meta, which can echo query arguments such as ids.
 */
export function describeFailure(error) {
  return `The flags report failed (${error?.code ?? error?.name ?? "unknown error"}).`;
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
    const cited = flag.sourceIds.map((id) => oneLine(titles.get(`${flag.userId}:${id}`) ?? "(removed source)"));
    // As the student saw it: the stored text keeps its unchecked pages.
    const shown = removeUncheckedPages(flag.replyText, pagesInText(flag.question));
    const reply = oneLine(shown.length > REPLY_PREVIEW ? shown.slice(0, REPLY_PREVIEW) + "..." : shown);
    lines.push(
      `${flag.createdAt.toISOString().slice(0, 10)}  ${label(flag.reason)}`,
      `  Note: ${oneLine(flag.note) || "(none)"}`,
      `  Question: ${oneLine(flag.question)}`,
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

import { resolveTimeZone } from "@/src/lib/time/zone";

/** The address the terms give for problems. */
export const CONTACT_ADDRESS = "thales@kianangeles.dev";

function mailto(fields: Record<string, string>) {
  // Not URLSearchParams: it writes a space as "+", which email apps show as is.
  const query = Object.entries(fields).map(([name, value]) => `${name}=${encodeURIComponent(value)}`);
  return `mailto:${CONTACT_ADDRESS}?${query.join("&")}`;
}

const subject = "Problem in Thales";

/** The link before anyone clicks it, when nothing is known about the page yet. */
export const PLAIN_REPORT_LINK = mailto({ subject });

/** "31 Dec 2026, 3:40 PM (Asia/Manila)". */
export function formatTime(time: Date, zone: string | null) {
  const timeZone = resolveTimeZone(zone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(time);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((each) => each.type === type)!.value;

  return `${part("day")} ${part("month")} ${part("year")}, ${part("hour")}:${part("minute")} ${part("dayPeriod")} (${timeZone})`;
}

/** A query or hash can hold private words. */
export function withoutQuery(path: string) {
  return path.split(/[?#]/, 1)[0];
}

export function reportLink({
  path,
  time,
  timeZone,
  reference,
  messageId,
}: {
  path: string;
  time: Date;
  timeZone: string;
  reference?: string;
  messageId?: string;
}) {
  const body = [
    "What happened:",
    "",
    "What you expected:",
    "",
    "",
    "---",
    `Page: ${withoutQuery(path)}`,
    `Time: ${formatTime(time, timeZone)}`,
    ...(reference ? [`Reference: ${reference}`] : []),
    ...(messageId ? [`Reply: ${messageId}`] : []),
  ];

  return mailto({ subject, body: body.join("\r\n") });
}

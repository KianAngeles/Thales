import { getPeriodEnd, getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";

// Google's free AI allows a number of requests a day for the whole of Thales,
// not for each student. Its day starts at midnight in California. The count is
// kept in server/gemini-day.ts; the days, the rules and the words are here.

const GOOGLE_TIME_ZONE = "America/Los_Angeles";

/** Google's day at this moment, such as "2026-12-27". */
export function geminiDayKey(now: Date) {
  return getZonedDayKey(now, GOOGLE_TIME_ZONE);
}

/** When Google's next day starts. */
export function geminiDayOpensAt(now: Date) {
  return getPeriodEnd(now, GOOGLE_TIME_ZONE);
}

export type GeminiDayReading = {
  /** What this student has used of their share. */
  used: number;
  share: number;
  /**
   * What an ordinary request can still use, whoever sends it. The requests kept
   * for scanned PDFs aren't in it, so it never promises one that is refused.
   */
  left: number;
  /** The same for a PDF that only Google's AI can read. */
  leftForScans: number;
  opensAt: Date;
};

export type GeminiRefusal = {
  /** The student's own share is used, or the day everyone shares. */
  reason: "student" | "day";
  opensAt: Date;
};

/** Why a request would be refused, or null while it may be asked. */
export function refusalFor(reading: GeminiDayReading, scannedPdf: boolean): GeminiRefusal | null {
  const { opensAt } = reading;

  if (reading.used >= reading.share) {
    return { reason: "student", opensAt };
  }

  return (scannedPdf ? reading.leftForScans : reading.left) > 0 ? null : { reason: "day", opensAt };
}

/** "4:00 PM" for the student, or "4:00 PM on Monday" when that isn't today. */
export function formatOpening(opensAt: Date, timeZone: string | null | undefined, now = new Date()) {
  const zone = resolveTimeZone(timeZone);
  const format = (options: Intl.DateTimeFormatOptions) =>
    // Node writes a narrow space before AM and PM.
    new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options }).format(opensAt).replaceAll("\u202f", " ");
  const time = format({ hour: "numeric", minute: "2-digit" });

  return getZonedDayKey(opensAt, zone) === getZonedDayKey(now, zone)
    ? time
    : `${time} on ${format({ weekday: "long" })}`;
}

export function geminiRefusalMessage(input: GeminiRefusal & {
  scannedPdf: boolean;
  share: number;
  timeZone: string | null | undefined;
  now?: Date;
}) {
  const { reason, scannedPdf, share } = input;
  const again = `Try again after ${formatOpening(input.opensAt, input.timeZone, input.now)}.`;

  return [
    ...(reason === "student"
      ? [
          `You've used your ${share.toLocaleString("en-US")} Google AI ${share === 1 ? "request" : "requests"} for today.`,
          ...(scannedPdf ? ["Only Google's AI can read this scanned PDF."] : []),
        ]
      : [
          "Google's free AI is used up for today.",
          ...(scannedPdf ? ["Only it can read this scanned PDF."] : []),
        ]),
    again,
  ].join(" ");
}

/** What is left for a scanned PDF once the ordinary requests run out, for Settings. */
export function scannedPdfLine({ used, share, left, leftForScans }: Omit<GeminiDayReading, "opensAt">) {
  return used < share && leftForScans > left
    ? "A few requests are kept each day for scanned PDFs, because only Google's AI can read them."
    : "A scanned PDF has to wait, because only Google's AI can read it.";
}

/** The line in Settings and in the usage panel. */
export function googleAiLine({ used, share, left }: Pick<GeminiDayReading, "used" | "share" | "left">) {
  return `Google AI: ${used.toLocaleString("en-US")} of your ${share.toLocaleString("en-US")} used today. ` +
    `Thales has ${left.toLocaleString("en-US")} left for everyone.`;
}

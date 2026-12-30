// A day key is a plain calendar date ("2026-08-14") as seen from a specific
// time zone. Study activity is grouped and compared by these strings rather
// than by timestamps: two events belong to the same day if a person would say
// they happened on the same day, which is a question about where they were,
// not about UTC. Keys are ISO-ordered, so lexicographic comparison is also
// chronological comparison.
export type DayKey = string;

export const DEFAULT_TIME_ZONE = "UTC";

const dayKeyFormatters = new Map<string, Intl.DateTimeFormat>();

export function isSupportedTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// Anything unrecognized collapses to UTC instead of throwing. A stored zone
// can go stale when the IANA database drops a name, and a slightly wrong
// streak beats a dashboard that will not render.
export function resolveTimeZone(value: string | null | undefined) {
  if (!value) {
    return DEFAULT_TIME_ZONE;
  }

  return isSupportedTimeZone(value) ? value : DEFAULT_TIME_ZONE;
}

function getDayKeyFormatter(timeZone: string) {
  const cached = dayKeyFormatters.get(timeZone);

  if (cached) {
    return cached;
  }

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  dayKeyFormatters.set(timeZone, formatter);

  return formatter;
}

export function getZonedDayKey(date: Date, timeZone: string): DayKey {
  // Assembled from parts rather than from a formatted string so the output
  // does not depend on the locale's date order or separator.
  const parts = getDayKeyFormatter(timeZone).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return `${read("year")}-${read("month")}-${read("day")}`;
}

/**
 * The offset in force at a given instant, found by reading the wall clock in
 * the zone and reinterpreting those fields as if they were UTC.
 */
function getZoneOffsetMs(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");

  // Some ICU builds render midnight as hour 24 of the previous day.
  const hour = read("hour") % 24;

  const asIfUtc = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    hour,
    read("minute"),
    read("second"),
  );

  return asIfUtc - instant.getTime();
}

/** The UTC instant of the next local midnight. */
export function getPeriodEnd(now: Date, timeZone: string) {
  const [year, month, day] = getZonedDayKey(now, timeZone)
    .split("-")
    .map(Number) as [number, number, number];

  const wallClockMidnight = Date.UTC(year, month - 1, day + 1, 0, 0, 0);

  // Two passes: the first uses the offset at the wrong instant, the second
  // uses the offset at the answer the first produced. That settles the case
  // where a DST change falls between them.
  const first = new Date(
    wallClockMidnight - getZoneOffsetMs(new Date(wallClockMidnight), timeZone),
  );

  return new Date(wallClockMidnight - getZoneOffsetMs(first, timeZone));
}

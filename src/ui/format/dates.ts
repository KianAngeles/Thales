// One place for the date formats these surfaces share. The same
// Intl.DateTimeFormat + wrapper pair had been copied into five files, which is
// how /quizzes ended up showing a date one way and /flashcards another.

const dayFormatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

const dayAndTimeFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

const shortDayFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

function toDate(value: Date | string) {
  return typeof value === "string" ? new Date(value) : value;
}

/** "Aug 24, 2026" — list rows and meta lines. */
export function formatDisplayDate(value: Date | string) {
  return dayFormatter.format(toDate(value));
}

/** "Aug 24, 2026, 6:12 PM" — a specific attempt. */
export function formatDateTime(value: Date | string) {
  return dayAndTimeFormatter.format(toDate(value));
}

/** "Aug 24" — chart axis labels, where the year is noise. */
export function formatShortDate(value: Date | string) {
  return shortDayFormatter.format(toDate(value));
}

/** "8m 40s" / "43s". Takes milliseconds. */
export function formatDuration(milliseconds: number) {
  const totalSeconds = Math.round(milliseconds / 1000);

  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }

  return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
}

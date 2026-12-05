import { describe, expect, it } from "vitest";
import {
  buildQuizScoreTrend,
  buildWeeklyActivity,
  hasEnoughPoints,
  type ScoredAttemptInput,
} from "@/src/features/dashboard/domain/trends";
import { buildUpNextTasks, describeReviewQueue } from "@/src/features/dashboard/domain/up-next";
import {
  buildContinueItems,
  formatHomeDate,
  formatShortDate,
  type ContinueSources,
} from "@/src/features/dashboard/domain/continue";
import { buildStudyStreak, countActiveDaysThisYear } from "@/src/features/dashboard/domain/streak";
import { getZonedDayKey } from "@/src/lib/time/zone";

// Wednesday 2 December 2026.
const TODAY = "2026-12-02";

/** Day counts built the way the streak query builds them: each event in the user's zone. */
function countsFrom(events: Date[], timeZone: string) {
  const counts = new Map<string, number>();

  for (const event of events) {
    const day = getZonedDayKey(event, timeZone);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }

  return counts;
}

describe("study actions per week", () => {
  it("returns twelve weeks ending with the current one when there is older activity", () => {
    const counts = new Map([
      ["2026-01-05", 1], // long before the window
      ["2026-11-30", 2], // Monday of this week
      ["2026-12-02", 1], // today
      ["2026-11-29", 4], // Sunday, the last day of last week
    ]);

    const { points, total } = buildWeeklyActivity({ today: TODAY, counts, weekStartsOn: "mon" });

    expect(points).toHaveLength(12);
    expect(points[11]).toMatchObject({ label: "Nov 30", value: 3, detail: "Week of Nov 30" });
    expect(points[10]).toMatchObject({ label: "Nov 23", value: 4 });
    expect(points[0].label).toBe("Sep 14");
    expect(total).toBe(7);
  });

  it("cuts weeks on the weekday the student chose", () => {
    const counts = new Map([
      ["2026-11-29", 4], // Sunday
      ["2026-11-30", 2],
      ["2026-01-05", 1],
    ]);

    const sunday = buildWeeklyActivity({ today: TODAY, counts, weekStartsOn: "sun" });

    // With Sunday first, Sunday 29 Nov opens the current week.
    expect(sunday.points[11]).toMatchObject({ label: "Nov 29", value: 6 });
  });

  it("buckets an event by the day it was in the student's own zone", () => {
    // 23:30 UTC on Sunday 29 Nov is already Monday morning in Manila, but
    // still Sunday afternoon in Los Angeles.
    const late = new Date("2026-11-29T23:30:00Z");
    const older = new Date("2026-02-01T12:00:00Z");

    const manila = buildWeeklyActivity({
      today: TODAY,
      counts: countsFrom([late, older], "Asia/Manila"),
      weekStartsOn: "mon",
    });
    const losAngeles = buildWeeklyActivity({
      today: TODAY,
      counts: countsFrom([late, older], "America/Los_Angeles"),
      weekStartsOn: "mon",
    });

    expect(manila.points[11].value).toBe(1);
    expect(manila.points[10].value).toBe(0);
    expect(losAngeles.points[11].value).toBe(0);
    expect(losAngeles.points[10].value).toBe(1);
  });

  it("ignores counts dated after today", () => {
    const counts = new Map([
      ["2026-01-05", 1],
      ["2026-12-04", 9],
    ]);

    expect(buildWeeklyActivity({ today: TODAY, counts, weekStartsOn: "mon" }).points[11].value).toBe(0);
  });

  it("starts at a new student's first active week rather than drawing empty ones", () => {
    const counts = new Map([
      ["2026-11-24", 1],
      ["2026-12-01", 2],
    ]);

    const { points } = buildWeeklyActivity({ today: TODAY, counts, weekStartsOn: "mon" });

    expect(points.map((point) => point.label)).toEqual(["Nov 23", "Nov 30"]);
    expect(hasEnoughPoints(points)).toBe(true);
  });

  it("has too few points for a line when all the activity is this week", () => {
    const { points, total } = buildWeeklyActivity({
      today: TODAY,
      counts: new Map([["2026-12-01", 3]]),
      weekStartsOn: "mon",
    });

    expect(points).toHaveLength(1);
    expect(total).toBe(3);
    expect(hasEnoughPoints(points)).toBe(false);
  });

  it("has no points at all with no activity", () => {
    const { points, total } = buildWeeklyActivity({ today: TODAY, counts: new Map(), weekStartsOn: "mon" });

    expect(points).toEqual([]);
    expect(total).toBe(0);
    expect(hasEnoughPoints(points)).toBe(false);
  });

  it("words each week for the tooltip", () => {
    const { points } = buildWeeklyActivity({
      today: TODAY,
      counts: new Map([
        ["2026-11-24", 1],
        ["2026-12-01", 2],
      ]),
      weekStartsOn: "mon",
    });

    expect(points.map((point) => point.valueWords)).toEqual(["1 action", "2 actions"]);
  });
});

describe("quiz score by attempt", () => {
  const attempt = (id: string, iso: string, correct: number, total = 10): ScoredAttemptInput => ({
    id,
    correctAnswers: correct,
    totalQuestions: total,
    createdAt: new Date(iso),
    quizLabel: `Quiz ${id}`,
  });

  it("orders attempts oldest first, breaking timestamp ties by id", () => {
    const trend = buildQuizScoreTrend([
      attempt("c", "2026-11-03T10:00:00Z", 9),
      attempt("b", "2026-11-01T10:00:00Z", 7),
      attempt("a", "2026-11-01T10:00:00Z", 5),
    ]);

    expect(trend.points.map((point) => point.detail)).toEqual(["#1 · Quiz a", "#2 · Quiz b", "#3 · Quiz c"]);
    expect(trend.points.map((point) => point.value)).toEqual([50, 70, 90]);
  });

  it("keeps the ten most recent and numbers them within the window", () => {
    const attempts = Array.from({ length: 12 }, (_, index) =>
      attempt(`q${String(index).padStart(2, "0")}`, `2026-10-${String(index + 1).padStart(2, "0")}T09:00:00Z`, index % 10),
    );

    const trend = buildQuizScoreTrend(attempts);

    expect(trend.points).toHaveLength(10);
    expect(trend.points[0]).toMatchObject({ label: "#1", detail: "#1 · Quiz q02" });
    expect(trend.points[9]).toMatchObject({ label: "#10", detail: "#10 · Quiz q11" });
  });

  it("drops an attempt with no questions instead of drawing it as 0%", () => {
    const trend = buildQuizScoreTrend([
      attempt("a", "2026-11-01T10:00:00Z", 6),
      attempt("b", "2026-11-02T10:00:00Z", 0, 0),
      attempt("c", "2026-11-03T10:00:00Z", 8),
    ]);

    expect(trend.points.map((point) => point.value)).toEqual([60, 80]);
  });

  it("gives the latest score and the rounded average for the headline", () => {
    const trend = buildQuizScoreTrend([
      attempt("a", "2026-11-01T10:00:00Z", 2, 3),
      attempt("b", "2026-11-02T10:00:00Z", 8),
    ]);

    expect(trend.latest).toBe(80);
    expect(trend.average).toBe(74); // (67 + 80) / 2 = 73.5
    expect(trend.points[0]).toMatchObject({ valueText: "67%", valueWords: "67% correct" });
  });

  it("has too few points for a line after one attempt, and none after zero", () => {
    expect(hasEnoughPoints(buildQuizScoreTrend([attempt("a", "2026-11-01T10:00:00Z", 6)]).points)).toBe(false);
    expect(buildQuizScoreTrend([])).toEqual({ points: [], latest: null, average: null });
  });
});

describe("Up next", () => {
  const nothing = {
    weakSpotCount: 0,
    unsummarized: { count: 0, newest: [] },
    sourcesMissingYear: [],
  };

  it("shows no rows when there is nothing to do", () => {
    expect(buildUpNextTasks(nothing)).toEqual([]);
  });

  it("shows each row only when it has something to do, in a fixed order", () => {
    const tasks = buildUpNextTasks({
      weakSpotCount: 28,
      unsummarized: { count: 2, newest: [{ id: "d1", title: "OOP Part 1" }, { id: "d2", title: "OOP Part 2" }] },
      sourcesMissingYear: [{ projectId: "p1", projectTitle: "Screen Time", count: 3 }],
    });

    expect(tasks.map((task) => [task.key, task.count, task.action])).toEqual([
      ["weak-spots", 28, "Practice"],
      ["summaries", 2, "Generate"],
      ["sources", 3, "Fix"],
    ]);
    expect(tasks[0]).toMatchObject({ label: "Quiz questions you keep missing", href: "/quizzes/weak-spots" });
    expect(tasks[1]).toMatchObject({ detail: "OOP Part 1, OOP Part 2", href: "/documents/d1" });
    expect(tasks[2]).toMatchObject({ detail: "Screen Time", href: "/research/p1?panel=sources" });
  });

  it("skips a zero row between two that have work", () => {
    const tasks = buildUpNextTasks({
      ...nothing,
      weakSpotCount: 1,
      sourcesMissingYear: [{ projectId: "p1", projectTitle: "Screen Time", count: 1 }],
    });

    expect(tasks.map((task) => task.key)).toEqual(["weak-spots", "sources"]);
    expect(tasks[0].label).toBe("Quiz question you keep missing");
    expect(tasks[1].label).toBe("Source missing a publication year");
  });

  it("names two unsummarised documents and counts the rest", () => {
    const [task] = buildUpNextTasks({
      ...nothing,
      unsummarized: { count: 5, newest: [{ id: "d9", title: "Cells" }, { id: "d8", title: "Genes" }] },
    });

    expect(task.detail).toBe("Cells, Genes and 3 more");
  });

  it("sends missing years across several projects to the research list", () => {
    const [task] = buildUpNextTasks({
      ...nothing,
      sourcesMissingYear: [
        { projectId: "p1", projectTitle: "Screen Time", count: 2 },
        { projectId: "p2", projectTitle: "Sleep", count: 1 },
        { projectId: "p3", projectTitle: "Empty", count: 0 },
      ],
    });

    expect(task).toMatchObject({ count: 3, detail: "Screen Time, Sleep", href: "/research" });
  });

  it("headlines the capped review queue with the one primary action", () => {
    expect(
      describeReviewQueue({ signedIn: true, due: 10, queueDeckCount: 4, deckCount: 6, nextDueLabel: null }),
    ).toEqual({
      headline: "10 flashcards due today",
      detail: "From 4 decks",
      action: { label: "Review now", href: "/flashcards/review", primary: true },
    });
    expect(
      describeReviewQueue({ signedIn: true, due: 1, queueDeckCount: 1, deckCount: 1, nextDueLabel: null }).headline,
    ).toBe("1 flashcard due today");
  });

  it("says when the next card is due, without a primary button, once today is done", () => {
    const review = describeReviewQueue({
      signedIn: true,
      due: 0,
      queueDeckCount: 0,
      deckCount: 3,
      nextDueLabel: "Thu 3 Dec",
    });

    expect(review.headline).toBe("No flashcards due today");
    expect(review.detail).toBe("Next card comes due Thu 3 Dec");
    expect(review.action?.primary).toBe(false);
  });

  it("points a student with no decks to the Library, and a visitor to sign-up", () => {
    expect(
      describeReviewQueue({ signedIn: true, due: 0, queueDeckCount: 0, deckCount: 0, nextDueLabel: null }).action,
    ).toMatchObject({ href: "/library", primary: false });
    expect(
      describeReviewQueue({ signedIn: false, due: 0, queueDeckCount: 0, deckCount: 0, nextDueLabel: null }).action,
    ).toMatchObject({ href: "/signup", primary: true });
  });
});

describe("Continue", () => {
  const empty: ContinueSources = { projects: [], chats: [], documents: [], quizzes: [] };

  it("merges every kind, newest first, and keeps four", () => {
    const items = buildContinueItems({
      projects: [
        { id: "p1", title: "Screen Time", phase: "DRAFT", updatedAt: new Date("2026-11-30T10:00:00Z"), sourceCount: 12 },
      ],
      chats: [
        {
          id: "c1",
          title: "recommended hours?",
          mode: "RESEARCH",
          updatedAt: new Date("2026-11-27T10:00:00Z"),
          researchProject: { id: "p1", title: "Screen Time" },
          document: null,
        },
        {
          id: "c2",
          title: "old chat",
          mode: "GENERAL",
          updatedAt: new Date("2026-01-01T10:00:00Z"),
          researchProject: null,
          document: null,
        },
      ],
      documents: [
        {
          id: "d1",
          title: "PORAC-SDSS",
          updatedAt: new Date("2026-09-23T10:00:00Z"),
          hasSummary: true,
          hasFlashcards: false,
          hasQuiz: false,
        },
      ],
      quizzes: [
        {
          id: "q1",
          title: "Quiz on oop",
          updatedAt: new Date("2026-03-01T10:00:00Z"),
          source: { kind: "collection", id: "col1", label: "oop", href: "/library" },
          questionCount: 10,
          // Written in March, taken in August: August is when it was touched.
          latestAttempt: { correctAnswers: 7, totalQuestions: 10, createdAt: new Date("2026-08-17T10:00:00Z") },
        },
      ],
    });

    expect(items.map((item) => [item.kind, item.title, item.status])).toEqual([
      ["Research", "Screen Time", "12 sources · Draft in progress"],
      ["Chat", "recommended hours?", "Screen Time"],
      ["Document", "PORAC-SDSS", "Summary ready · no flashcards yet"],
      ["Quiz", "oop", "Collection quiz · last score 70%"],
    ]);
    expect(items[1].href).toBe("/research/p1?chat=c1#research-chat");
    expect(items[3].href).toBe("/quizzes?set=q1");
  });

  it("is empty when there is nothing yet", () => {
    expect(buildContinueItems(empty)).toEqual([]);
  });

  it("describes an untaken quiz and a plain chat", () => {
    const items = buildContinueItems({
      ...empty,
      chats: [
        {
          id: "c9",
          title: "What is polymorphism?",
          mode: "GENERAL",
          updatedAt: new Date("2026-11-02T10:00:00Z"),
          researchProject: null,
          document: null,
        },
      ],
      quizzes: [
        {
          id: "q2",
          title: "Cells quiz",
          updatedAt: new Date("2026-11-01T10:00:00Z"),
          source: { kind: "document", id: "d2", label: "Cells", href: "/documents/d2" },
          questionCount: 1,
          latestAttempt: null,
        },
      ],
    });

    expect(items.map((item) => item.status)).toEqual(["General chat", "1 question · not taken yet"]);
    expect(items[0].href).toBe("/study-partner?session=c9");
  });
});

describe("Home dates and the streak row", () => {
  it("prints the header date in the student's zone", () => {
    const instant = new Date("2026-11-30T20:00:00Z");

    expect(formatHomeDate(instant, "UTC")).toBe("Mon 30 Nov");
    expect(formatHomeDate(instant, "Asia/Manila")).toBe("Tue 1 Dec");
  });

  it("adds the year to a card date only when it is not this year", () => {
    const now = new Date("2026-12-02T10:00:00Z");

    expect(formatShortDate(new Date("2026-11-30T10:00:00Z"), "UTC", now)).toBe("Nov 30");
    expect(formatShortDate(new Date("2025-11-30T10:00:00Z"), "UTC", now)).toBe("Nov 30, 2025");
  });

  it("counts days studied in this calendar year only", () => {
    const streak = buildStudyStreak({
      today: TODAY,
      counts: new Map([
        ["2025-12-30", 2],
        ["2026-01-01", 1],
        ["2026-11-30", 3],
        ["2026-12-02", 1],
      ]),
      weekStartsOn: "mon",
    });

    expect(countActiveDaysThisYear(streak, TODAY)).toBe(3);
    expect(streak.activeDays).toBe(4);
  });
});

// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { buildWeeklyUsage } from "@/src/features/usage/domain/weekly-usage";
import { WeeklyUsageChart } from "@/src/features/usage/ui/weekly-usage-chart";

afterEach(cleanup);

// Wed 2026-12-09 .. Tue 2026-12-15, today last.
const TODAY = "2026-12-15";

function week(sums: Parameters<typeof buildWeeklyUsage>[1] = []) {
  return buildWeeklyUsage(TODAY, sums);
}

const busy = week([
  { dayKey: "2026-12-15", feature: "CHAT", credits: 60 },
  { dayKey: "2026-12-15", feature: "RESEARCH_WRITING", credits: 20 },
  { dayKey: "2026-12-14", feature: "CHAT", credits: 30 },
  { dayKey: "2026-12-13", feature: "SUMMARY", credits: 10 },
  { dayKey: "2026-12-13", feature: "RESEARCH_SOURCE_CARD", credits: 20 },
]);

describe("WeeklyUsageChart", () => {
  it("shows the heading and seven rows, the last one labelled today", () => {
    render(<WeeklyUsageChart weekly={busy} />);
    expect(screen.getByRole("heading", { name: "Last 7 days" })).toBeTruthy();
    const rows = within(screen.getByRole("list", { name: "Credits per day" })).getAllByRole("listitem");
    expect(rows).toHaveLength(7);
    expect(rows[0].textContent).toContain("Wed, Dec 9");
    expect(rows[6].textContent).toContain("Tue, Dec 15 (today)");
    expect(rows[5].textContent).not.toContain("(today)");
  });

  it("scales segment widths to the week's largest day", () => {
    render(<WeeklyUsageChart weekly={busy} />);
    const rows = within(screen.getByRole("list", { name: "Credits per day" })).getAllByRole("listitem");
    // Largest day is today: 80. Chat 60 -> 75%, research writing 20 -> 25%.
    const today = rows[6];
    expect((today.querySelector('[data-group="chat"]') as HTMLElement).style.width).toBe("75%");
    expect((today.querySelector('[data-group="research-writing"]') as HTMLElement).style.width).toBe("25%");
    // Two days back: 10 and 20 of 80.
    const older = rows[4];
    expect((older.querySelector('[data-group="study-material"]') as HTMLElement).style.width).toBe("12.5%");
    expect((older.querySelector('[data-group="sources"]') as HTMLElement).style.width).toBe("25%");
    // A zero day is an empty track and ends in 0.
    expect(rows[0].querySelectorAll("[data-group]")).toHaveLength(0);
    expect(rows[0].textContent).toMatch(/0$/);
    expect(today.textContent).toMatch(/80$/);
  });

  it("makes each bar focusable with all four numbers in its label", () => {
    render(<WeeklyUsageChart weekly={busy} />);
    const bar = screen.getByRole("img", { name: /Tue, Dec 15 \(today\)/ });
    expect(bar.getAttribute("tabindex")).toBe("0");
    const label = bar.getAttribute("aria-label") ?? "";
    expect(label).toContain("Research writing 20");
    expect(label).toContain("Chat replies 60");
    expect(label).toContain("Summaries, flashcards and quizzes 0");
    expect(label).toContain("Source cards, citations and synthesis 0");
  });

  it("names the group that used most of the week", () => {
    render(<WeeklyUsageChart weekly={busy} />);
    // Chat 90 of 140 credits.
    expect(screen.getByText("Most of this week: Chat replies (64%)")).toBeTruthy();
  });

  it("hides the summary when nothing was used", () => {
    render(<WeeklyUsageChart weekly={week()} />);
    expect(screen.queryByText(/Most of this week/)).toBeNull();
    expect(within(screen.getByRole("list", { name: "Credits per day" })).getAllByRole("listitem")).toHaveLength(7);
  });

  it("has a visually hidden table holding every number", () => {
    const { container } = render(<WeeklyUsageChart weekly={busy} />);
    // Hidden by a wrapper: a table ignores sr-only's width, and one hidden by
    // itself made the page wider than a phone.
    const table = container.querySelector("div.sr-only > table") as HTMLTableElement;
    expect(table).toBeTruthy();
    expect(table.classList.contains("sr-only")).toBe(false);
    expect(screen.getByRole("table", { name: "Credits used per day, by group" })).toBe(table);
    expect(table.querySelectorAll("tbody tr")).toHaveLength(7);
    const todayRow = within(table).getByRole("row", { name: /Tue, Dec 15 \(today\)/ });
    const cells = within(todayRow).getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells).toEqual(["20", "60", "0", "0", "80"]);
  });

  it("lists the four groups in a legend", () => {
    render(<WeeklyUsageChart weekly={busy} />);
    const legend = screen.getByRole("list", { name: "Groups" });
    expect(within(legend).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Research writing",
      "Chat replies",
      "Summaries, flashcards and quizzes",
      "Source cards, citations and synthesis",
    ]);
  });
});

describe("WeeklyUsageChart row layout", () => {
  it("gives every label one fixed width and lets the bar take the rest", () => {
    render(<WeeklyUsageChart weekly={week()} />);
    const rows = within(screen.getByRole("list", { name: "Credits per day" })).getAllByRole("listitem");
    for (const row of rows) {
      const label = row.children[0] as HTMLElement;
      expect(label.className).toContain("w-[7.5rem]");
      expect(label.className).toContain("shrink-0");
      expect(label.className).toContain("truncate");
      const bar = row.querySelector('[role="img"]') as HTMLElement;
      expect(bar.className).toContain("flex-1");
      expect(bar.className).toContain("min-w-[40%]");
    }
  });
});

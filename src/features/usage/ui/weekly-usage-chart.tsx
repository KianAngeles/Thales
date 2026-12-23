import type { CSSProperties } from "react";
import { groupLabels, type UsageGroup } from "@/src/features/usage/domain/usage-groups";
import type { WeeklyUsage, WeeklyUsageRow } from "@/src/features/usage/domain/weekly-usage";

// The "Last 7 days" part of the usage card. A server component with no client
// JS: the tooltip is CSS (hover or keyboard focus on the bar), and the same
// numbers are in the bar's aria-label and in a visually hidden table.

// Neutral Graphite tokens only. Three solid tones (foreground, muted, disabled)
// clear the surface-2 track in both themes; the fourth is a diagonal hatch of
// muted on surface-2, so no hued token is borrowed from the low-credit alert.
// Segments are separated by a 1px gap.
const hatch: CSSProperties = {
  backgroundImage: "repeating-linear-gradient(135deg, var(--muted) 0 2px, var(--surface-2) 2px 5px)",
};
const tones: Record<UsageGroup, string> = {
  "research-writing": "bg-foreground",
  chat: "bg-muted",
  "study-material": "bg-disabled",
  sources: "",
};

/** The day key is a calendar date, so it is formatted as one in UTC: the server's zone cannot shift it. */
function dayLabel(row: WeeklyUsageRow) {
  const text = new Date(`${row.dayKey}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return row.isToday ? `${text} (today)` : text;
}

function describe(row: WeeklyUsageRow) {
  return groupLabels.map(([group, label]) => `${label} ${row.groups[group].toLocaleString()}`).join(", ");
}

export function WeeklyUsageChart({ weekly }: { weekly: WeeklyUsage }) {
  const largest = Math.max(...weekly.rows.map((row) => row.total), 0);

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <h3 className="text-ui font-medium text-foreground">Last 7 days</h3>

      <ul aria-label="Credits per day" className="flex flex-col gap-1.5">
        {weekly.rows.map((row) => {
          const label = dayLabel(row);
          return (
            <li key={row.dayKey} className="flex items-center gap-3 text-label">
              <span className={"w-[7.5rem] shrink-0 truncate " + (row.isToday ? "text-foreground" : "text-muted")}>
                {label}
              </span>
              <div
                role="img"
                tabIndex={0}
                aria-label={`${label}: ${describe(row)}. Total ${row.total.toLocaleString()}`}
                className="group relative min-w-[40%] flex-1 rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex h-2 w-full gap-px overflow-hidden rounded-[4px] border border-border-strong bg-surface-2">
                  {largest > 0
                    ? groupLabels.map(([group]) => {
                        const value = row.groups[group];
                        if (value <= 0) return null;
                        return (
                          <span
                            key={group}
                            data-group={group}
                            className={"h-full " + tones[group]}
                            style={{ width: `${Math.round((value / largest) * 10000) / 100}%`, ...(group === "sources" ? hatch : null) }}
                          />
                        );
                      })
                    : null}
                </div>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-full right-0 z-10 mb-1 hidden w-max max-w-[16rem] rounded-row border border-border-strong bg-surface-2 px-2 py-1 text-label leading-normal text-foreground group-hover:block group-focus-visible:block"
                >
                  {groupLabels.map(([group, name]) => (
                    <span key={group} className="block">
                      {name} {row.groups[group].toLocaleString()}
                    </span>
                  ))}
                </span>
              </div>
              <span className="w-10 shrink-0 text-right font-mono tabular-nums text-foreground">
                {row.total.toLocaleString()}
              </span>
            </li>
          );
        })}
      </ul>

      <ul aria-label="Groups" className="flex flex-wrap gap-x-3 gap-y-1 text-label text-faint">
        {groupLabels.map(([group, name]) => (
          <li key={group} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={"size-2 shrink-0 rounded-[2px] " + tones[group]} style={group === "sources" ? hatch : undefined} />
            {name}
          </li>
        ))}
      </ul>

      {weekly.top ? (
        <p className="text-ui text-muted">
          {`Most of this week: ${weekly.top.label} (${weekly.top.percent}%)`}
        </p>
      ) : null}

      {/* On a wrapper, not the table: a table ignores the 1px width and widens the page. */}
      <div className="sr-only">
        <table>
          <caption>Credits used per day, by group</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              {groupLabels.map(([group, name]) => (
                <th key={group} scope="col">
                  {name}
                </th>
              ))}
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {weekly.rows.map((row) => (
              <tr key={row.dayKey}>
                <th scope="row">{dayLabel(row)}</th>
                {groupLabels.map(([group]) => (
                  <td key={group}>{row.groups[group].toLocaleString()}</td>
                ))}
                <td>{row.total.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

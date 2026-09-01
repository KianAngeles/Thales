import type { ReactNode } from "react";

// The metadata that used to be six StatTiles in a card. A definition list of
// label/value pairs holds the same facts in a quarter of the height, which is
// what a sidebar has.

export type DetailRow = {
  label: string;
  value: ReactNode;
  /** A value worth colouring — "Text extracted" reads green, a failure red. */
  tone?: "default" | "success" | "warning" | "error";
};

const toneClassNames = {
  default: "text-foreground",
  success: "text-success",
  warning: "text-warning",
  error: "text-error",
} as const;

export function DocumentDetailsList({ rows }: { rows: DetailRow[] }) {
  return (
    <section>
      <h2 className="text-[11px] font-sans font-semibold uppercase tracking-[0.18em] text-muted">
        Details
      </h2>

      <dl className="mt-3.5 grid">
        {rows.map((row, index) => (
          <div
            key={row.label}
            className={[
              "flex items-baseline justify-between gap-4 py-2.5",
              index < rows.length - 1 ? "border-b border-border/60" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <dt className="text-[13px] text-muted">{row.label}</dt>
            <dd
              className={[
                "m-0 text-right text-[13px] font-semibold",
                toneClassNames[row.tone ?? "default"],
              ].join(" ")}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

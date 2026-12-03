import type { CoverageWarning } from "@/src/features/research/domain/coverage";
import { Badge } from "@/src/ui/badge";

// Coverage warnings — the free half of the tab.
//
// Labelled as costing nothing on purpose. A student looking at a screen full
// of analysis has no way to tell which parts a model wrote and which are
// arithmetic over their own uploads, and the difference decides how much they
// should trust each. Everything here is the second kind.

export function CoverageWarnings({
  warnings,
}: {
  warnings: CoverageWarning[];
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-label font-medium text-faint">
          Coverage
        </h3>
        <Badge size="sm" tone="neutral">
          No AI — counted from your sources
        </Badge>
      </div>

      {warnings.length === 0 ? (
        <p className="text-ui leading-7 text-muted">
          Nothing stands out about the spread of your sources. That is not an
          all-clear — it means the years, methods and settings are not lopsided
          enough to remark on.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {warnings.map((warning) => (
            <li
              key={warning.id}
              className={[
                "rounded-panel border px-4 py-3",
                warning.severity === "caution"
                  ? "border-warning/45"
                  : "border-border bg-surface",
              ].join(" ")}
            >
              <p
                className={[
                  "text-ui font-semibold leading-6",
                  warning.severity === "caution" ? "text-warning" : "text-foreground",
                ].join(" ")}
              >
                {warning.title}
              </p>
              <p className="mt-1 text-ui leading-6 text-muted">{warning.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

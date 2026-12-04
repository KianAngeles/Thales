import type { ThemeMap } from "@/src/features/research/domain/synthesis";
import {
  ClaimList,
  ProseWithChips,
  type ClaimSourceLabel,
  type PackSourceIds,
} from "@/src/features/research/ui/claim-chip";
import { Badge } from "@/src/ui/badge";

// Themes across the sources, and the sources that fit under none.
//
// The unthemed list is not an omission being hidden. A source that fits
// nowhere is a finding about the review — it may be off-topic, or it may be
// the one paper that does not agree with the others — and a theme map that
// silently dropped it would make a collection look tidier than it is.

export function ThemeMapView({
  projectId,
  themeMap,
  sources,
  packSourceIds,
}: {
  projectId: string;
  themeMap: ThemeMap;
  sources: Map<string, ClaimSourceLabel>;
  packSourceIds: PackSourceIds;
}) {
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-label font-medium text-faint">
          Themes
        </h3>
        <Badge size="sm" tone="primary">
          {`${themeMap.themes.length} across your sources`}
        </Badge>
      </div>

      <ol className="space-y-5">
        {themeMap.themes.map((theme, index) => (
          <li key={theme.name} className="space-y-2.5">
            <h4 className="text-wrap-balance flex gap-2.5 text-reading leading-7 text-foreground">
              <span
                aria-hidden
                className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-meta font-semibold text-muted"
              >
                {index + 1}
              </span>
              <span>
                <ProseWithChips
                  projectId={projectId}
                  text={theme.name}
                  packSourceIds={packSourceIds}
                  sources={sources}
                />
              </span>
            </h4>
            <div className="pl-[2.25rem]">
              <ClaimList
                projectId={projectId}
                claims={theme.claims}
                sources={sources}
                packSourceIds={packSourceIds}
              />
            </div>
          </li>
        ))}
      </ol>

      {themeMap.unthemedSourceIds.length > 0 ? (
        <div className="rounded-panel border border-border bg-surface p-[18px]">
          <p className="text-label font-medium text-faint">
            Under no theme
          </p>
          <p className="mt-1.5 text-ui leading-6 text-muted">
            These did not group with the rest. That can mean off-topic, and it
            can mean the one paper that disagrees — worth a look either way.
          </p>
          <ul className="mt-2.5 flex flex-wrap gap-1.5">
            {themeMap.unthemedSourceIds.map((id) => (
              <li
                key={id}
                className="rounded-full border border-border px-2.5 py-0.5 text-label font-semibold text-muted"
              >
                {sources.get(id)?.label ?? "A source"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

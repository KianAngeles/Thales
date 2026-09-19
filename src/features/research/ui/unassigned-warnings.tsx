import Link from "next/link";

// The two halves of "your plan and your reading do not line up yet".
//
// **Flags, never blocking errors** (roadmap §7). Both of these are legitimate
// mid-project states: a section can reasonably have no sources yet, and a source
// can reasonably be background reading the paper never cites. So this names them
// and stops — nothing here disables a control or refuses a generation.
//
// Derived on the server from rows already fetched. No AI call and no second
// query, which is the same property the coverage warnings hold on the Synthesis
// tab.

export type UnsupportedSection = {
  id: string;
  title: string;
};

export type UnassignedSource = {
  id: string;
  label: string;
};

export function UnassignedWarnings({
  projectId,
  unsupportedSections,
  unassignedSources,
  totalSections,
}: {
  projectId: string;
  unsupportedSections: UnsupportedSection[];
  unassignedSources: UnassignedSource[];
  totalSections: number;
}) {
  if (totalSections === 0) {
    return null;
  }

  const clear =
    unsupportedSections.length === 0 && unassignedSources.length === 0;

  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
        Coverage
      </h3>

      {clear ? (
        <p className="text-sm leading-7 text-muted">
          Every section has at least one source behind it, and every source is
          assigned somewhere.
        </p>
      ) : null}

      {unsupportedSections.length > 0 ? (
        <div className="rounded-2xl border border-warning/20 bg-warning/10 px-4 py-3">
          <p className="text-sm font-semibold leading-6 text-warning">
            {unsupportedSections.length === totalSections
              ? "No section has a source assigned yet."
              : `${unsupportedSections.length} of ${totalSections} sections have no source assigned.`}
          </p>
          <p className="mt-1 text-xs leading-5 text-warning/90">
            A section with nothing behind it is a section you will be writing from
            memory. Assign at least one source, or delete the section.
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {unsupportedSections.map((section) => (
              <li
                key={section.id}
                className="text-xs font-semibold leading-5 text-warning"
              >
                {section.title}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {unassignedSources.length > 0 ? (
        <div className="rounded-2xl border border-border bg-surface/70 px-4 py-3">
          <p className="text-sm font-semibold leading-6 text-foreground">
            {`${unassignedSources.length} source${unassignedSources.length === 1 ? "" : "s"} not assigned to any section.`}
          </p>
          {/* Deliberately not phrased as a problem. Background reading is real,
              and a warning that treated every unassigned source as an omission
              would train a student to assign things to silence it. */}
          <p className="mt-1 text-xs leading-5 text-muted">
            That may be right — background reading does not have to appear in the
            paper. Worth a look if you expected to use them.
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {unassignedSources.map((source) => (
              <li key={source.id} className="text-xs leading-5">
                <Link
                  href={`/research/${projectId}/sources/${source.id}`}
                  className="font-semibold text-muted underline decoration-border underline-offset-2 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {source.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

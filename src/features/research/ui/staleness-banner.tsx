import type { Staleness } from "@/src/features/research/server/staleness";
import { describeStaleness } from "@/src/features/research/server/staleness";

// "Your sources changed since this was generated."
//
// The existing result stays readable underneath, per §5. A synthesis that
// vanished the moment a source was added would punish the student for adding
// one — and adding sources is the thing the whole phase wants them to keep
// doing. It says what changed and offers to regenerate; it never re-runs by
// itself, because that would spend a generation nobody asked for.

export function StalenessBanner({
  staleness,
  children,
}: {
  staleness: Staleness;
  /** The regenerate control, so the banner does not own an action. */
  children?: React.ReactNode;
}) {
  const description = describeStaleness(staleness);

  if (!description) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/20 bg-warning/10 px-4 py-3.5">
      <div className="min-w-[14rem] flex-1">
        <p className="text-sm font-semibold leading-6 text-warning">
          {description}
        </p>
        <p className="mt-0.5 text-sm leading-6 text-muted">
          What is below still reflects the sources it was built from. Regenerate
          when you want it to cover the new ones.
        </p>
      </div>
      {children}
    </div>
  );
}

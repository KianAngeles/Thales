// The class strings behind every settings control, in one module with no JSX.
//
// Two components render the same three controls: the server-safe previews in
// settings-primitives.tsx and the live client controls in settings-controls.tsx.
// A section that has been activated sits directly above sections that have not,
// so any drift between the two shows up as a visibly different toggle on the
// same screen. Sharing the strings is what makes that impossible.
//
// No "use client" and no imports: this is read from both sides of the boundary.

const disabledControl = "opacity-55 cursor-not-allowed";

/** Dims a live control while its write is in flight, without moving anything. */
const pendingControl = "opacity-70";

function classes(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(" ");
}

type ControlState = {
  disabled?: boolean;
  pending?: boolean;
};

export function toggleTrackClasses(
  checked: boolean,
  { disabled = false, pending = false }: ControlState = {},
) {
  // Off: a border-strong track with a faint knob. The track alone is too
  // close to the page to see in dark, so the knob carries the contrast — faint
  // is at least 4.4:1 against the track and the page in both themes, past the
  // 3:1 a control needs. On: the primary fill with an on-primary knob.
  return classes(
    "group/toggle inline-flex h-6 w-11 items-center rounded-full border p-0.5 transition-colors",
    checked
      ? "justify-end border-primary bg-primary"
      : "justify-start border-border-stronger bg-border-strong",
    disabled && disabledControl,
    pending && pendingControl,
  );
}

export const toggleKnobClasses =
  "size-4 rounded-full bg-faint group-aria-checked/toggle:bg-on-primary";

export function segmentedGroupClasses({
  disabled = false,
  pending = false,
}: ControlState = {}) {
  return classes(
    "inline-flex max-w-full flex-wrap gap-px rounded-control border border-border-strong p-0.5",
    disabled && disabledControl,
    pending && pendingControl,
  );
}

export function segmentedOptionClasses(
  selected: boolean,
  { disabled = false }: ControlState = {},
) {
  return classes(
    "h-[26px] whitespace-nowrap rounded-row px-2.5 text-meta font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
    selected
      ? "bg-active text-foreground"
      : "text-faint",
    disabled ? "cursor-not-allowed" : "hover:text-foreground",
  );
}

export function selectClasses({
  disabled = false,
  pending = false,
}: ControlState = {}) {
  return classes(
    "h-[30px] min-w-[140px] max-w-full rounded-control border border-border-strong bg-surface px-2.5 text-meta text-foreground outline-none focus-visible:border-border-stronger focus-visible:ring-2 focus-visible:ring-ring",
    disabled && disabledControl,
    pending && pendingControl,
  );
}

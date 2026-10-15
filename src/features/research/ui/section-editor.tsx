"use client";

import {
  Fragment,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useState,
  useTransition,
  type SVGProps,
} from "react";
import type { DraftAssistMode } from "@prisma/client";
import {
  saveSectionTextAction,
  type SaveSectionTextResult,
} from "@/src/features/research/actions/section-text";
import { MAX_SECTION_TEXT_LENGTH } from "@/src/features/research/domain/limits";
import {
  classifySectionCitations,
  countSectionWords,
  segmentSectionText,
} from "@/src/features/research/domain/section-text";
import { SourceChip, type ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { AlertTriangleIcon } from "@/src/ui/icons";
import { Segmented } from "@/src/ui/segmented";
import { Textarea } from "@/src/ui/textarea";

// One section's two texts, side by side and never mixed (R5-8).
//
// The database keeps `studentContent` and `aiContent` in separate columns
// (grounding-and-citations.md §7). This is where that becomes true for the
// student rather than only for the export: a student must never be unsure
// which words are theirs.
//
// - **Two columns, two treatments.** Their writing is an editable text on the
//   plain surface. The AI's is read-only, in its own tinted, dashed panel under
//   a "Written by AI" heading, with the mode that wrote it. Nothing here moves
//   text from one column to the other.
// - **Citations render by what they resolve to.** A `[@id]` naming one of this
//   project's sources is a chip linking to it; one that names nothing — a
//   deleted source, a typo, a stray `[S2]` — is a warning chip that says
//   "unresolved". Never dropped, never shown as if it resolved. Both columns
//   read citations through `domain/section-text.ts`, the rule critique uses.
// - **Their words are saved as typed.** The editor never trims, normalizes or
//   repairs the text: no `maxLength` that would cut a paste short, no tidying
//   of a citation. What they type is what the action receives.
// - **The word count is theirs.** It counts the student's column against the
//   section's target; the AI's words are counted beside the AI's text and
//   never toward the target, so the target cannot be met by generating.

type SectionEditorSection = {
  id: string;
  title: string;
  wordTarget: number | null;
  studentContent: string;
  aiContent: string;
  aiContentMode: DraftAssistMode | null;
  /** When AI first wrote here, formatted on the server in the student's zone. */
  aiFirstUsed: string | null;
};

type View = "write" | "read";

const VIEW_OPTIONS: { value: View; label: string }[] = [
  { value: "write", label: "Write" },
  { value: "read", label: "Read" },
];

/** Fixed rather than the browser's locale, so server and client render alike. */
const numberFormat = new Intl.NumberFormat("en-US");

/** What the current aiContent is, in the words §7 uses for it. */
const AI_MODE_LABELS: Partial<Record<DraftAssistMode, string>> = {
  STRUCTURE: "Scaffold",
  DRAFT: "Draft",
};

function SparkIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 3.5c.5 4.3 2.2 6 6.5 6.5-4.3.5-6 2.2-6.5 6.5-.5-4.3-2.2-6-6.5-6.5 4.3-.5 6-2.2 6.5-6.5ZM18.5 15.5c.2 1.6.9 2.3 2.5 2.5-1.6.2-2.3.9-2.5 2.5-.2-1.6-.9-2.3-2.5-2.5 1.6-.2 2.3-.9 2.5-2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A citation that names no source in this project, shown as exactly that. */
function UnresolvedChip({ marker, raw }: { marker: string; raw: string }) {
  const reason = marker.startsWith("@")
    ? "No source in this project has this id. It may have been deleted, or mistyped."
    : "This is a numbered marker from a generation, and doesn't name a source.";

  return (
    <span
      title={`Unresolved citation. ${reason}`}
      className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-warning/60 bg-warning/10 px-2 py-0.5 align-middle text-[11px] font-semibold leading-5 text-warning"
    >
      <AlertTriangleIcon className="size-3.5 shrink-0" />
      <span className="font-mono font-medium text-foreground">{raw}</span>
      <span>unresolved</span>
    </span>
  );
}

/**
 * A section's text as written, with each citation rendered by what it
 * resolves to. Every character of the text is shown; nothing is tidied away.
 */
function SectionText({
  projectId,
  text,
  sources,
  projectSourceIds,
}: {
  projectId: string;
  text: string;
  sources: Map<string, ClaimSourceLabel>;
  projectSourceIds: ReadonlySet<string>;
}) {
  return (
    <div className="whitespace-pre-wrap break-words text-sm leading-7 text-foreground">
      {segmentSectionText(text, projectSourceIds).map((segment, index) => {
        if (segment.kind === "text") {
          return <Fragment key={index}>{segment.text}</Fragment>;
        }

        const source =
          segment.kind === "citation" ? sources.get(segment.sourceId) : undefined;

        return source ? (
          // A tighter line inside the chip, so a citation does not open up the
          // spacing of the line it sits on.
          <span key={index} className="inline-block align-middle leading-5">
            <SourceChip projectId={projectId} source={source} />
          </span>
        ) : (
          <UnresolvedChip
            key={index}
            raw={segment.raw}
            marker={segment.kind === "unresolved" ? segment.marker : `@${segment.sourceId}`}
          />
        );
      })}
    </div>
  );
}

/** The citations in the student's text, at a glance while they write. */
function CitationSummary({
  projectId,
  text,
  sources,
  projectSourceIds,
}: {
  projectId: string;
  text: string;
  sources: Map<string, ClaimSourceLabel>;
  projectSourceIds: ReadonlySet<string>;
}) {
  const { resolved, unresolved } = classifySectionCitations(text, projectSourceIds);

  if (resolved.length === 0 && unresolved.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2">
      {resolved.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">Cites</span>
          {resolved.map((id) => {
            const source = sources.get(id);

            return source ? (
              <SourceChip key={id} projectId={projectId} source={source} />
            ) : null;
          })}
        </div>
      ) : null}

      {unresolved.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {unresolved.map((marker) => (
              <UnresolvedChip key={marker} marker={marker} raw={`[${marker}]`} />
            ))}
          </div>
          <p className="text-xs leading-5 text-muted">
            {unresolved.length === 1
              ? "This citation doesn't match a source in this project."
              : "These citations don't match a source in this project."}{" "}
            Your text keeps them exactly as you typed them, for you to fix or
            remove.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function WordCount({ words, target }: { words: number; target: number | null }) {
  if (target === null) {
    return (
      <p className="text-sm text-muted">
        <span className="font-semibold tabular-nums text-foreground">
          {numberFormat.format(words)}
        </span>{" "}
        {words === 1 ? "word" : "words"} · no target set
      </p>
    );
  }

  const reached = words >= target;
  const share = target > 0 ? Math.min(1, words / target) : 1;

  return (
    <div className="w-full max-w-[16rem] space-y-1.5 sm:w-56">
      <p className="text-sm text-muted">
        <span className="font-semibold tabular-nums text-foreground">
          {numberFormat.format(words)}
        </span>
        <span className="tabular-nums">{` / ${numberFormat.format(target)} words`}</span>
      </p>
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-surface-strong">
        <div
          className={[
            "h-full rounded-full transition-[width] duration-200 ease-out",
            reached ? "bg-success" : "bg-primary",
          ].join(" ")}
          style={{ width: `${share * 100}%` }}
        />
      </div>
      <p className="text-xs text-muted">
        {reached
          ? "Target reached · your words only"
          : `${numberFormat.format(target - words)} to go · your words only`}
      </p>
    </div>
  );
}

export function SectionEditor({
  projectId,
  section,
  sources,
}: {
  projectId: string;
  section: SectionEditorSection;
  /** Every source in this project: what a citation may resolve to. */
  sources: Map<string, ClaimSourceLabel>;
}) {
  const ids = useId();
  const projectSourceIds = useMemo(() => new Set(sources.keys()), [sources]);

  // `basis` is the stored text this editor last saw. Unsaved means the text
  // differs from it; a save sends it, so the server can refuse to write over a
  // newer save from another tab.
  const [text, setText] = useState(section.studentContent);
  const [basis, setBasis] = useState(section.studentContent);
  const [view, setView] = useState<View>(
    section.studentContent.length > 0 ? "read" : "write",
  );
  const [outcome, setOutcome] = useState<SaveSectionTextResult | null>(null);
  const [pending, startTransition] = useTransition();

  // Counting and classifying trail the keystrokes, so typing stays smooth in a
  // long section.
  const shownText = useDeferredValue(text);
  const words = countSectionWords(shownText);
  const aiWords = countSectionWords(section.aiContent);

  const dirty = text !== basis;
  const tooLong = text.length > MAX_SECTION_TEXT_LENGTH;
  const aiModeLabel = section.aiContentMode
    ? AI_MODE_LABELS[section.aiContentMode]
    : undefined;

  // Unsaved work is not lost to a stray click: leaving the page, or following
  // any link in the app, asks first.
  useEffect(() => {
    if (!dirty) {
      return;
    }

    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }

    function onClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const anchor =
        event.target instanceof Element ? event.target.closest("a[href]") : null;

      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.target === "_blank" ||
        anchor.hasAttribute("download")
      ) {
        return;
      }

      const destination = new URL(anchor.href, window.location.href);

      // Another site is a full navigation, which beforeunload already covers.
      if (destination.origin !== window.location.origin) {
        return;
      }

      if (
        !window.confirm(
          "This section has unsaved changes. Leave without saving them?",
        )
      ) {
        event.preventDefault();
      }
    }

    window.addEventListener("beforeunload", onBeforeUnload);
    // Capture, so this runs before a client-side link handles the click: a
    // prevented click is one Next's Link leaves alone.
    document.addEventListener("click", onClick, true);

    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  function save(over: string = basis) {
    if (pending || tooLong) {
      return;
    }

    const sent = text;

    startTransition(async () => {
      const result = await saveSectionTextAction({
        projectId,
        sectionId: section.id,
        text: sent,
        basis: over,
      });

      setOutcome(result);

      if (result.status === "saved") {
        setBasis(sent);
      }
    });
  }

  function discard() {
    if (window.confirm("Discard your unsaved changes to this section?")) {
      setText(basis);
      setOutcome(null);
    }
  }

  function loadSaved(current: string) {
    if (
      window.confirm(
        "Replace the text in this editor with the version saved elsewhere? Your text here will be lost.",
      )
    ) {
      setText(current);
      setBasis(current);
      setOutcome(null);
    }
  }

  const status = pending
    ? "Saving…"
    : dirty
      ? "Unsaved changes"
      : outcome?.status === "saved"
        ? "Saved"
        : text.length > 0
          ? "All changes saved"
          : "Nothing written yet";

  return (
    <article aria-labelledby={`${ids}-title`} className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <h2
          id={`${ids}-title`}
          className="min-w-0 text-wrap-balance text-2xl leading-tight"
        >
          {section.title}
        </h2>
        <WordCount words={words} target={section.wordTarget} />
      </header>

      <div className="@container">
        <div className="grid items-start gap-x-6 gap-y-8 @3xl:grid-cols-2">
          {/* The student's column: theirs to write, saved as typed. */}
          <section aria-labelledby={`${ids}-yours`} className="min-w-0 space-y-3">
            <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
              <h3 id={`${ids}-yours`} className="font-sans text-sm font-semibold tracking-normal text-foreground">
                Your writing
              </h3>
              <Segmented
                label="View your writing"
                options={VIEW_OPTIONS}
                value={view}
                onChange={setView}
              />
            </div>

            {view === "write" ? (
              <Textarea
                id={`${ids}-text`}
                aria-labelledby={`${ids}-yours`}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                    event.preventDefault();
                    save();
                  }
                }}
                rows={18}
                placeholder="Write this section in your own words."
              />
            ) : (
              <div className="min-h-[220px] rounded-[24px] border border-border bg-surface px-4 py-3">
                {text.length > 0 ? (
                  <SectionText
                    projectId={projectId}
                    text={shownText}
                    sources={sources}
                    projectSourceIds={projectSourceIds}
                  />
                ) : (
                  <p className="text-sm leading-7 text-muted">
                    Nothing written yet. Switch to Write to start.
                  </p>
                )}
              </div>
            )}

            {view === "write" ? (
              <CitationSummary
                projectId={projectId}
                text={shownText}
                sources={sources}
                projectSourceIds={projectSourceIds}
              />
            ) : null}

            {tooLong ? (
              <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
                {`This section is ${numberFormat.format(text.length)} characters, over the ${numberFormat.format(MAX_SECTION_TEXT_LENGTH)} one section can hold. Move part of it into another section to save.`}
              </p>
            ) : null}

            {outcome?.status === "error" ? (
              <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
                {outcome.message}
              </p>
            ) : null}

            {outcome?.status === "changed" ? (
              <div className="space-y-3 rounded-2xl border border-warning/25 bg-warning/10 px-4 py-3">
                <p className="text-sm leading-6 text-foreground">{outcome.message}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={pending}
                    onClick={() => save(outcome.current)}
                  >
                    Save this version over it
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => loadSaved(outcome.current)}
                  >
                    Load the saved version
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
              <p role="status" className="text-xs text-muted">
                {status}
              </p>
              <div className="flex flex-wrap gap-2">
                {dirty ? (
                  <Button size="sm" variant="ghost" disabled={pending} onClick={discard}>
                    Discard changes
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  title="Save (Ctrl+S)"
                  disabled={!dirty || pending || tooLong}
                  onClick={() => save()}
                >
                  {pending ? "Saving…" : "Save"}
                </Button>
              </div>
            </div>
          </section>

          {/* The AI's column: read-only, and marked as the AI's at every turn. */}
          <section aria-labelledby={`${ids}-ai`} className="min-w-0 space-y-3">
            <div className="flex min-h-10 flex-wrap items-center gap-2">
              <SparkIcon className="size-4 shrink-0 text-accent" />
              <h3 id={`${ids}-ai`} className="font-sans text-sm font-semibold tracking-normal text-foreground">
                Written by AI
              </h3>
              {aiModeLabel ? (
                <Badge size="sm" tone="neutral">
                  {aiModeLabel}
                </Badge>
              ) : null}
            </div>

            <div className="rounded-[24px] border border-dashed border-accent/50 bg-accent/[0.07] px-4 py-3">
              {section.aiContent.length > 0 ? (
                <SectionText
                  projectId={projectId}
                  text={section.aiContent}
                  sources={sources}
                  projectSourceIds={projectSourceIds}
                />
              ) : (
                <p className="text-sm leading-7 text-muted">
                  {section.aiFirstUsed
                    ? "No AI text is in this section now."
                    : "No AI text has been generated for this section."}
                </p>
              )}
            </div>

            <div className="space-y-1 text-xs leading-5 text-muted">
              {section.aiContent.length > 0 ? (
                <p>
                  <span className="tabular-nums">
                    {`${numberFormat.format(aiWords)} ${aiWords === 1 ? "word" : "words"}`}
                  </span>
                  , not counted toward your target. It stays here, apart from your
                  writing.
                </p>
              ) : null}
              {section.aiFirstUsed ? (
                <p>
                  {`AI first wrote in this section on ${section.aiFirstUsed}. That date stays on the section's record.`}
                </p>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </article>
  );
}

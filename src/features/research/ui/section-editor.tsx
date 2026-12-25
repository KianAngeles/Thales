"use client";

import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import type { AiProvider,  DraftAssistMode } from "@prisma/client";
import {
  saveSectionTextAction,
  type SaveSectionTextResult,
} from "@/src/features/research/actions/section-text";
import { MAX_SECTION_TEXT_LENGTH } from "@/src/features/research/domain/limits";
import {
  classifySectionCitations,
  countSectionWords,
} from "@/src/features/research/domain/section-text";
import type { SectionAssist } from "@/src/features/research/domain/assist-mode";
import { AiContentBlock } from "@/src/features/research/ui/ai-content-block";
import { AssistModePicker } from "@/src/features/research/ui/assist-mode-picker";
import { PartFormatControl } from "@/src/features/research/ui/part-format-control";
import { FrameworkDiagramView } from "@/src/features/research/ui/framework-diagram";
import { readFrameworkDiagram } from "@/src/features/research/domain/framework-diagram";
import {
  formatBlockedReason,
  formatsFor,
  isAiOutdated,
  outdatedNote,
  readFormatOptions,
  resolveFormat,
} from "@/src/features/research/domain/part-formats";
import { CritiquePanel } from "@/src/features/research/ui/critique-panel";
import { CitationPicker } from "@/src/features/research/ui/citation-picker";
import { SourceChip, type ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionProse, UnresolvedChip } from "@/src/features/research/ui/section-prose";
import { Button } from "@/src/ui/button";
import { Segmented } from "@/src/ui/segmented";
import { useRegisterOpenPart } from "@/src/features/research/ui/open-part-context";
import { Textarea } from "@/src/ui/textarea";
import { ProgressBar } from "@/src/ui/usage-meter";

// One section's two texts, side by side and never mixed (R5-8).
//
// The database keeps `studentContent` and `aiContent` in separate columns
// (grounding-and-citations.md §7). This is where that becomes true for the
// student rather than only for the export: a student must never be unsure
// which words are theirs.
//
// - **Two columns, two treatments.** Their writing is an editable text on the
//   plain surface. The AI's is read-only, in `ai-content-block.tsx`'s tinted,
//   dashed panel under a heading naming the AI, with the mode that wrote it.
//   Above it, `assist-mode-picker.tsx` chooses how much help this one section
//   gets (R5-9). Nothing here moves text from one column to the other.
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
  /** Who wrote the current AI text, when recorded. */
  aiProvider?: AiProvider | null;
  aiWasBackup?: boolean | null;
  /** When AI first wrote here, formatted on the server in the student's zone. */
  aiFirstUsed: string | null;
  /** What the part is; decides whether it has formats (piece 2b). */
  slot?: string;
  /** The stored format key, read through resolveFormat. */
  format?: string | null;
  /** The stored format options, read through readFormatOptions. */
  formatOptions?: unknown;
  /** Which format produced the current AI text. */
  aiContentFormat?: string | null;
  /** The Conceptual Framework diagram beside the AI text, as stored. */
  aiDiagram?: unknown;
};

type View = "write" | "read";

const VIEW_OPTIONS: { value: View; label: string }[] = [
  { value: "write", label: "Write" },
  { value: "read", label: "Preview" },
];

/** Fixed rather than the browser's locale, so server and client render alike. */
const numberFormat = new Intl.NumberFormat("en-US");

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
          <span className="mr-1 text-meta text-faint">Cites</span>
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
          <p className="text-meta text-faint">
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
      <p className="text-meta text-faint">
        <span className="font-mono text-foreground">
          {numberFormat.format(words)}
        </span>{" "}
        {words === 1 ? "word" : "words"} · no target set
      </p>
    );
  }

  const reached = words >= target;
  const percent = target > 0 ? (words / target) * 100 : 100;

  return (
    <div className="flex w-40 flex-col items-end gap-1">
      <p className="font-mono text-meta text-foreground">
        <span>{numberFormat.format(words)}</span>
        <span>{` / ${numberFormat.format(target)} words`}</span>
      </p>
      <ProgressBar
        percent={percent}
        label="Your words against this section's target"
        valueText={`${numberFormat.format(words)} of ${numberFormat.format(target)} words`}
        className="h-1 w-full"
        trackClassName="bg-border-strong"
        fillClassName="bg-foreground"
      />
      <p className="text-label text-faint">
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
  assist,
  initialMode,
  critiquePrice = null,
  remainingCredits,
  allowanceCredits,
  position,
}: {
  projectId: string;
  section: SectionEditorSection;
  /** Where this section sits in the paper, for the header's "Section 2 of 4". */
  position?: { index: number; count: number };
  /** Every source in this project: what a citation may resolve to. */
  sources: Map<string, ClaimSourceLabel>;
  /** The picker's view of this section, read on the server. */
  assist: SectionAssist | null;
  initialMode?: DraftAssistMode;
  /** The most a critique of the saved text can cost. Without it, critique can't run. */
  critiquePrice?: number | null;
  remainingCredits: number;
  allowanceCredits: number;
}) {
  const ids = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const insertionPoint = useRef<number | null>(null);
  const [insertedCitation, setInsertedCitation] = useState("");
  const projectSourceIds = useMemo(() => new Set(sources.keys()), [sources]);

  // `basis` is the stored text this editor last saw. Unsaved means the text
  // differs from it; a save sends it, so the server can refuse to write over a
  // newer save from another tab.
  const [text, setText] = useState(section.studentContent);
  const [basis, setBasis] = useState(section.studentContent);

  // The part's format (piece 2b), held here so the picker and the "Outdated"
  // note follow a change at once; the control saves it.
  const slot = section.slot ?? "";
  const formats = formatsFor(slot);
  const [formatChoice, setFormatChoice] = useState(() => ({
    format: section.format ?? null,
    beneficiaries: readFormatOptions(section.formatOptions).beneficiaries,
  }));
  const currentFormat = resolveFormat(slot, formatChoice.format);
  const formatBlock = formatBlockedReason(currentFormat, formatChoice.beneficiaries);
  // Read as the kind the AI text was written for, which may be a format the
  // student has since switched away from (it is then marked outdated too).
  const writtenFor = formats.find((entry) => entry.key === section.aiContentFormat);
  const diagram = section.aiContent && writtenFor?.diagram
    ? readFrameworkDiagram(section.aiDiagram, writtenFor.diagram)
    : null;
  const outdated = isAiOutdated({
    slot,
    format: formatChoice.format,
    aiContent: section.aiContent,
    aiContentFormat: section.aiContentFormat ?? null,
  });
  const [view, setView] = useState<View>(
    section.studentContent.length > 0 ? "read" : "write",
  );
  const [outcome, setOutcome] = useState<SaveSectionTextResult | null>(null);
  const [citing, setCiting] = useState(false);
  const [pending, startTransition] = useTransition();

  // Counting and classifying trail the keystrokes, so typing stays smooth in a
  // long section.
  const shownText = useDeferredValue(text);
  const words = countSectionWords(shownText);

  const dirty = text !== basis;
  const tooLong = text.length > MAX_SECTION_TEXT_LENGTH;

  function restoreWritingFocus(position = insertionPoint.current ?? text.length) {
    textarea.current?.focus();
    textarea.current?.setSelectionRange(position, position);
  }

  function insertCitation(sourceId: string) {
    const source = sources.get(sourceId);
    if (!source) return;

    // Insert after a selection: choosing a citation never deletes their words.
    const position = Math.min(insertionPoint.current ?? text.length, text.length);
    const before = text.slice(0, position);
    const after = text.slice(position);
    const marker = `${before && !/\s$/.test(before) ? " " : ""}[@${sourceId}]${after && !/^[\s,.;:!?)]/.test(after) ? " " : ""}`;
    const nextPosition = position + marker.length;
    setText(before + marker + after);
    insertionPoint.current = nextPosition;
    setInsertedCitation(`Inserted citation to ${source.label}. Save to keep it.`);
    requestAnimationFrame(() => restoreWritingFocus(nextPosition));
  }

  // The side panel's Cite reaches this part while it is open.
  useRegisterOpenPart(section.id, (sourceId) => {
    setView("write");
    setCiting(false);
    insertCitation(sourceId);
  });

  // Unsaved work is not lost to a stray click: leaving the page, or following
  // any link in the app, asks first. A link that keeps this part open on the
  // same page (another side-panel tab) does not leave it: the editor stays
  // mounted, text and all.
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

      const here = new URL(window.location.href);
      if (
        destination.pathname === here.pathname &&
        destination.searchParams.get("section") === here.searchParams.get("section")
      ) {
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
        setInsertedCitation("");
      }
    });
  }

  function discard() {
    if (window.confirm("Discard your unsaved changes to this section?")) {
      setText(basis);
      setOutcome(null);
      setInsertedCitation("");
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
      setInsertedCitation("");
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

  const citationCount = classifySectionCitations(shownText, projectSourceIds).resolved.length;

  return (
    // Leave enough scroll room to read the last critique line above the fixed study helper.
    <article aria-labelledby={`${ids}-title`} className="pb-20">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-border pb-3.5">
        <div className="min-w-0 space-y-1">
          <p className="text-meta text-faint">
            {position ? `Draft · Section ${position.index} of ${position.count}` : "Draft"}
          </p>
          <h2 id={`${ids}-title`} className="text-wrap-balance text-figure font-semibold text-foreground">
            {section.title}
          </h2>
        </div>
        <WordCount words={words} target={section.wordTarget} />
      </header>

      {/* Side by side only once the side panel is 720px wide; narrower, the
          student's column comes first and the AI's follows it (piece 3). */}
      <div data-editor-columns="" className="grid items-start @[720px]/panel:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] @5xl/panel:grid-cols-[minmax(0,1fr)_25rem]">
        {/* The student's column: theirs to write, saved as typed. */}
        <section aria-labelledby={`${ids}-yours`} className="min-w-0 space-y-3 py-[18px] @[720px]/panel:pr-6">
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
            <h3 id={`${ids}-yours`} className="text-meta font-medium text-faint">
              Your writing
            </h3>
            <div className="flex items-center gap-1.5">
              {view === "write" ? (
                <button type="button" aria-expanded={citing} aria-controls={`${ids}-cite-picker`}
                  onKeyDown={(event) => {
                    if (citing && event.key === "Escape") {
                      event.preventDefault();
                      setCiting(false);
                      restoreWritingFocus();
                    }
                  }}
                  onClick={() => {
                    if (citing) {
                      setCiting(false);
                      restoreWritingFocus();
                    } else {
                      setCiting(true);
                    }
                  }}
                  className="flex h-7 items-center gap-1.5 rounded-control border border-border-strong px-2.5 text-meta font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-ring">
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="size-3">
                    <path d="M10 7H6a2 2 0 0 0-2 2v4h4l-2 4M20 7h-4a2 2 0 0 0-2 2v4h4l-2 4" />
                  </svg>
                  Insert citation
                </button>
              ) : null}
              <Segmented
                label="View your writing"
                options={VIEW_OPTIONS}
                value={view}
                onChange={(next) => {
                  setView(next);
                  setCiting(false);
                }}
              />
            </div>
          </div>

          {view === "write" ? (
            <Textarea
              ref={textarea}
              id={`${ids}-text`}
              aria-labelledby={`${ids}-yours`}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                insertionPoint.current = event.target.selectionEnd;
                setInsertedCitation("");
              }}
              onSelect={(event) => { insertionPoint.current = event.currentTarget.selectionEnd; }}
              onBlur={(event) => { insertionPoint.current = event.currentTarget.selectionEnd; }}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault();
                  save();
                }
              }}
              rows={18}
              placeholder="Write this section in your own words."
              className="rounded-card! px-5! py-4! text-[15px]! leading-[1.8]! sm:px-6! sm:py-5!"
            />
          ) : (
            <div className="min-h-[240px] rounded-card border border-border-strong bg-surface px-5 py-4 sm:px-6 sm:py-5">
              {text.length > 0 ? (
                <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.8] text-foreground">
                  <SectionProse projectId={projectId} text={shownText} sources={sources} />
                </div>
              ) : (
                <p className="text-reading text-faint">
                  Nothing written yet. Switch to Write to start.
                </p>
              )}
            </div>
          )}

          {view === "write" ? (
            <CitationPicker
              projectId={projectId}
              sources={sources}
              onInsert={insertCitation}
              onClose={() => restoreWritingFocus()}
              open={citing}
              onOpenChange={setCiting}
              panelId={`${ids}-cite`}
            />
          ) : null}

          {insertedCitation ? <p role="status" className="text-meta text-faint">{insertedCitation}</p> : null}

          {view === "write" ? (
            <CitationSummary
              projectId={projectId}
              text={shownText}
              sources={sources}
              projectSourceIds={projectSourceIds}
            />
          ) : null}

          {tooLong ? (
            <p className="rounded-panel border border-warning/45 px-3.5 py-2.5 text-ui text-warning">
              {`This section is ${numberFormat.format(text.length)} characters, over the ${numberFormat.format(MAX_SECTION_TEXT_LENGTH)} one section can hold. Move part of it into another section to save.`}
            </p>
          ) : null}

          {outcome?.status === "error" ? (
            <p className="rounded-panel border border-warning/45 px-3.5 py-2.5 text-ui text-warning">
              {outcome.message}
            </p>
          ) : null}

          {outcome?.status === "changed" ? (
            <div className="space-y-3 rounded-panel border border-warning/45 px-3.5 py-3">
              <p className="text-ui text-foreground">{outcome.message}</p>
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

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <p role="status" className="flex items-center gap-1.5 text-meta text-faint">
              {/* Graphite status dots: hollow while there is unsaved writing, filled
                  once it is saved. Unsaved is a state, not a warning. */}
              <span aria-hidden="true" className={"size-1.5 rounded-full " + (dirty ? "border border-faint" : "bg-faint")} />
              {status}
            </p>
            <span className="text-meta text-faint">
              {"· "}
              {citationCount === 0
                ? "No citations yet"
                : `${citationCount} ${citationCount === 1 ? "citation" : "citations"}`}
            </span>
            <div className="ml-auto flex flex-wrap gap-2">
              {dirty ? (
                <Button size="sm" variant="ghost" disabled={pending} onClick={discard}>
                  Discard changes
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={dirty ? "primary" : "secondary"}
                title="Save (Ctrl+S)"
                disabled={!dirty || pending || tooLong}
                onClick={() => save()}
              >
                {pending ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </section>

        {/* The AI's column: how much help this section gets, and what the AI
            wrote — read-only, and marked as the AI's at every turn. */}
        <aside aria-label="AI help for this section" className="min-w-0 border-t border-border @[720px]/panel:border-l @[720px]/panel:border-t-0">
          {currentFormat && formats.length > 0 ? (
            <PartFormatControl
              projectId={projectId}
              sectionId={section.id}
              formats={formats}
              current={currentFormat}
              beneficiaries={formatChoice.beneficiaries}
              onChange={setFormatChoice}
            />
          ) : null}
          {assist ? (
            <AssistModePicker
              key={initialMode ?? "default"}
              projectId={projectId}
              sectionId={section.id}
              sectionTitle={section.title}
              assist={assist}
              initialMode={initialMode}
              hasAiText={section.aiContent.length > 0}
              unsavedText={dirty}
              remainingCredits={remainingCredits}
              allowanceCredits={allowanceCredits}
              sources={sources}
              blockedReason={formatBlock}
            />
          ) : null}
          {outdated ? (
            <p className="mx-5 mt-[18px] rounded-panel border border-warning/45 px-3 py-2.5 text-meta text-warning">
              {outdatedNote(outdated)}
            </p>
          ) : null}
          {diagram ? <FrameworkDiagramView diagram={diagram} /> : null}
          <AiContentBlock
            projectId={projectId}
            aiContent={section.aiContent}
            aiContentMode={section.aiContentMode}
            aiProvider={section.aiProvider}
            aiWasBackup={section.aiWasBackup}
            aiFirstUsed={section.aiFirstUsed}
            sources={sources}
          />
        </aside>
      </div>
      <CritiquePanel
        projectId={projectId}
        sectionId={section.id}
        text={text}
        savedText={basis}
        saving={pending}
        price={critiquePrice}
        sources={sources}
      />
    </article>
  );
}

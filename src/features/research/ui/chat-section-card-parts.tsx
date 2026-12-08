"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import type { DraftAssistMode } from "@prisma/client";
import type { GuidancePoint } from "@/src/features/research/domain/advice-mood";
import { ASSIST_MODE_DESCRIPTIONS, ASSIST_MODE_LABELS } from "@/src/features/research/domain/assist-mode";
import {
  isTickable,
  PICKED_STATE_NOTES,
  type CardModeOffer,
  type CardSourceRow,
  type SectionCardLive,
  type UnmarkedSourceRow,
} from "@/src/features/research/domain/chat-section-card";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionProse } from "@/src/features/research/ui/section-prose";
import { Button } from "@/src/ui/button";

// The section card's presentational pieces (research piece 5). State and
// posting live in chat-section-card.tsx. Every title is a React text node.

type Ready = Extract<SectionCardLive, { state: "ready" }>;

export const cardLinkClass =
  "inline-flex min-h-11 items-center font-medium text-foreground underline decoration-border-stronger underline-offset-4 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The card's frame: one titled region in the chat. */
export function CardShell({ title, subtitle, children }: { title?: string; subtitle?: string; children: ReactNode }) {
  const heading = useId();
  return (
    <section aria-labelledby={title ? heading : undefined}
      className="mt-1 min-w-0 space-y-3 rounded-panel border border-border bg-surface px-3.5 py-3">
      {title ? (
        <div className="min-w-0 space-y-0.5">
          <h3 id={heading} className="wrap-anywhere text-ui font-medium text-foreground">{title}</h3>
          {subtitle ? <p className="wrap-anywhere text-meta text-muted">{subtitle}</p> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** A list of parts to point the card at. */
export function PartChoices({ options, disabled, busyId, onPick }: {
  options: readonly { id: string; label: string }[];
  disabled: boolean;
  busyId: string | null;
  onPick: (id: string) => void;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {options.map(({ id, label }) => (
        <li key={id}>
          <Button variant="secondary" size="sm" disabled={disabled} aria-busy={busyId === id || undefined}
            onClick={() => onPick(id)}
            className="h-auto min-h-11 w-full justify-start whitespace-normal px-3 py-2 text-left">
            <span className="min-w-0 wrap-anywhere">{label}</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** What a row not marked read yet can do: open the source, or mark it read. */
export type UnmarkedActions = {
  /** The Sources tab with this source selected, the chat kept open. */
  openHref: (sourceId: string) => string;
  markRead: (row: UnmarkedSourceRow) => void;
  /** The row being marked, until the refreshed card shows it read. */
  markingId: string | null;
  /** A refused Mark read, shown under its own row. */
  refusal: { id: string; message: string } | null;
};

/**
 * The line under a row that is not ready to write from but that the student
 * can act on: why, then Open (the source in Sources), and for a paper not
 * marked read yet, Mark read.
 */
function ActionableRow({ row, noteId, actions, indent }: {
  row: UnmarkedSourceRow | CardSourceRow<"excluded">; noteId: string; actions: UnmarkedActions;
  /** Under a checkbox row: in line with the title. */
  indent: boolean;
}) {
  const refusal = actions.refusal?.id === row.id ? actions.refusal.message : null;
  return (
    <div className={"min-w-0 pb-1" + (indent ? " pl-7" : "")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3">
        <p id={noteId} className="text-meta text-muted">{PICKED_STATE_NOTES[row.state]}</p>
        <Link href={actions.openHref(row.id)} aria-label={`Open ${row.title}`}
          className={cardLinkClass + " min-w-11 justify-center text-meta"}>Open</Link>
        {row.state === "unmarked" ? (
          <Button variant="ghost" size="sm" className="min-h-11 min-w-11 px-2 text-meta"
            aria-label={`Mark read: ${row.title}`} aria-describedby={noteId} aria-busy={actions.markingId === row.id || undefined}
            disabled={actions.markingId !== null} onClick={() => actions.markRead(row)}>
            Mark read
          </Button>
        ) : null}
      </div>
      {refusal ? <p role="alert" className="text-meta text-warning">{refusal}</p> : null}
    </div>
  );
}

function isActionable(row: CardSourceRow): row is UnmarkedSourceRow | CardSourceRow<"excluded"> {
  return row.state === "unmarked" || row.state === "excluded";
}

/** `Using`: the picked papers with a checkbox each, then the part's own sources. */
export function UsingPapers({ picked, assigned, isTicked, onToggle, disabled, unmarked }: {
  picked: Ready["picked"];
  assigned: Ready["assigned"];
  isTicked: (id: string) => boolean;
  onToggle: (id: string, on: boolean) => void;
  disabled: boolean;
  unmarked: UnmarkedActions;
}) {
  const ids = useId();
  if (picked.length === 0 && assigned.length === 0) return null;
  return (
    <fieldset className="min-w-0 space-y-1" disabled={disabled}>
      <legend className="mb-1 text-meta font-medium text-faint">Using</legend>
      {picked.length > 0 ? (
        <ul className="divide-y divide-border">
          {picked.map((paper, index) => {
            const boxId = `${ids}-${index}`;
            const note = paper.state === "read" ? null : PICKED_STATE_NOTES[paper.state];
            return (
              <li key={paper.id} className="py-1">
                <label htmlFor={boxId} className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 py-1.5 has-disabled:cursor-default">
                  <input id={boxId} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary"
                    checked={isTicked(paper.id)} disabled={!isTickable(paper.state)}
                    aria-describedby={note ? boxId + "-note" : undefined}
                    onChange={(event) => onToggle(paper.id, event.target.checked)} />
                  <span className="min-w-0 wrap-anywhere text-ui text-foreground">{paper.title}</span>
                </label>
                {isActionable(paper) ? <ActionableRow indent row={paper} noteId={boxId + "-note"} actions={unmarked} />
                  : note ? <p id={boxId + "-note"} className="pb-1 pl-7 text-meta text-muted">{note}</p> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {assigned.length > 0 ? (
        <div className="space-y-1 pt-1">
          <p id={ids + "-assigned"} className="text-meta text-faint">Already assigned to this part</p>
          <ul aria-labelledby={ids + "-assigned"} className="space-y-1">
            {assigned.map((source, index) => (
              <li key={source.id}>
                <p className="wrap-anywhere text-ui text-muted">{source.title}</p>
                {isActionable(source) ? (
                  <ActionableRow indent={false} row={source} noteId={`${ids}-assigned-${index}`} actions={unmarked} />
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </fieldset>
  );
}

/** The three modes, as radios, each with its description and why it is off. */
export function ModeChoices({ offers, selected, onSelect, disabled }: {
  offers: readonly CardModeOffer[];
  selected: DraftAssistMode;
  onSelect: (mode: DraftAssistMode) => void;
  disabled: boolean;
}) {
  const ids = useId();
  return (
    <fieldset className="min-w-0 space-y-1.5" disabled={disabled}>
      <legend className="mb-1 text-meta font-medium text-faint">AI help for this part</legend>
      {offers.map(({ mode, available, reason }) => {
        const inputId = `${ids}-${mode}`;
        return (
          <label key={mode} htmlFor={inputId}
            className={[
              "flex min-h-11 gap-2.5 rounded-panel border px-3 py-2.5 transition-colors",
              mode === selected ? "border-faint bg-surface-2" : "border-border",
              available ? "cursor-pointer hover:border-border-stronger" : "cursor-not-allowed",
            ].join(" ")}>
            <input id={inputId} type="radio" name={ids + "-mode"} value={mode} checked={mode === selected}
              disabled={!available} onChange={() => onSelect(mode)}
              aria-labelledby={inputId + "-name"} aria-describedby={inputId + "-details"}
              className="mt-0.5 size-4 shrink-0 accent-[var(--foreground)]" />
            <span className="min-w-0 flex-1 space-y-0.5">
              <span id={inputId + "-name"} className={"block text-ui font-medium " + (available ? "text-foreground" : "text-faint")}>
                {ASSIST_MODE_LABELS[mode]}
              </span>
              <span id={inputId + "-details"} className="block space-y-0.5">
                <span className="block text-meta text-muted">{ASSIST_MODE_DESCRIPTIONS[mode]}</span>
                {reason ? <span className="block text-meta text-warning">{reason}</span> : null}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** Coach's questions. They are shown here and never written into the part. */
export function CoachPoints({ points, projectId, sources }: {
  points: readonly GuidancePoint[];
  projectId: string;
  sources?: Map<string, ClaimSourceLabel>;
}) {
  const text = (value: string) => (sources ? <SectionProse projectId={projectId} text={value} sources={sources} /> : value);
  if (points.length === 0) return <p className="text-ui text-muted">The coach had no questions this time.</p>;
  return (
    <ol className="space-y-3">
      {points.map((point, index) => (
        <li key={index} className="space-y-1 text-ui">
          <p className="font-medium text-foreground">{text(point.decision)}</p>
          {point.considerations.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-muted">
              {point.considerations.map((item, position) => <li key={position}>{text(item)}</li>)}
            </ul>
          ) : null}
          {point.justifyAgainst ? (
            <p className="text-muted"><span className="font-medium text-foreground">Be ready for: </span>{text(point.justifyAgainst)}</p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** `Open <Part>`: the Draft panel on the part, with the chat kept open. */
export function OpenPart({ href, partTitle }: { href: string; partTitle: string }) {
  return <Link href={href} className={cardLinkClass + " text-ui"}>{`Open ${partTitle}`}</Link>;
}

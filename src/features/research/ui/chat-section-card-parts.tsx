"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import type { DraftAssistMode } from "@prisma/client";
import type { GuidancePoint } from "@/src/features/research/domain/advice-mood";
import { ASSIST_MODE_LABELS, PART_MODE_DESCRIPTIONS } from "@/src/features/research/domain/assist-mode";
import {
  isTickable,
  PICKED_STATE_NOTES,
  READING_NOTE,
  readItLabel,
  type CardModeOffer,
  type CardSourceRow,
  type SectionCardLive,
  type UnmarkedSourceRow,
} from "@/src/features/research/domain/chat-section-card";
import { OpenPaperLink } from "@/src/features/research/ui/open-paper-link";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import { AddPdfButton, DROP_TARGET_CLASS, useRowPdfDrop, type RowUpload } from "@/src/features/research/ui/row-pdf-upload";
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

/**
 * What a `Using` row that is not ready to write from can do, by its state:
 * open the source (unmarked, excluded), mark it read (unmarked), read it with
 * Thales (unread), or open its page and give it a PDF (no full text). Each refusal shows under
 * its own row.
 */
export type RowActions = {
  /** The Sources tab with this source selected, the chat kept open. */
  openHref: (sourceId: string) => string;
  markRead: (row: UnmarkedSourceRow) => void;
  /** The row being marked, until the refreshed card shows it read. */
  markingId: string | null;
  readIt: (row: CardSourceRow<"unread">) => void;
  /** What reading this paper may use, said on its button. */
  readCredits: (sourceId: string) => number;
  /** Unread papers a batch is reading now. */
  reading: ReadonlySet<string>;
  upload: (row: CardSourceRow<"no-text">, file: File) => void;
  uploads: ReadonlyMap<string, RowUpload>;
  /** Why the last action on a row was refused, each shown under its own row. */
  refusals: readonly { id: string; message: string }[];
};

/** The note under a row, then what the student can do about it. */
function RowNote({ row, noteId, privateNoteId, actions, indent }: {
  row: CardSourceRow; noteId: string; privateNoteId: string; actions: RowActions;
  /** Under a checkbox row: in line with the title. */
  indent: boolean;
}) {
  if (row.state === "read") return null;
  const reading = row.state === "unread" && actions.reading.has(row.id);
  const refusals = actions.refusals.filter(({ id }) => id === row.id);
  return (
    <div className={"min-w-0 pb-1" + (indent ? " pl-7" : "")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <p id={noteId} className="text-meta text-muted">{reading ? READING_NOTE : PICKED_STATE_NOTES[row.state]}</p>
        {row.state === "unmarked" || row.state === "excluded" ? (
          <Link href={actions.openHref(row.id)} scroll={false} aria-label={`Open ${row.title}`}
            className={cardLinkClass + " min-w-11 justify-center text-meta"}>Open</Link>
        ) : null}
        {row.state === "unmarked" ? (
          <Button variant="ghost" size="sm" className="min-h-11 min-w-11 px-2 text-meta"
            aria-label={`Mark read: ${row.title}`} aria-describedby={noteId} aria-busy={actions.markingId === row.id || undefined}
            disabled={actions.markingId !== null} onClick={() => actions.markRead(row)}>
            Mark read
          </Button>
        ) : null}
        {row.state === "unread" && !reading ? (
          <Button variant="ghost" size="sm" className="min-h-11 min-w-11 px-2 text-meta"
            aria-label={`${readItLabel(actions.readCredits(row.id))}: ${row.title}`} aria-describedby={noteId}
            onClick={() => actions.readIt(row)}>
            {readItLabel(actions.readCredits(row.id))}
          </Button>
        ) : null}
        {row.state === "no-text" ? (
          <>
            {row.url ? <OpenPaperLink url={row.url} title={row.title} /> : null}
            <AddPdfButton title={row.title} describedBy={privateNoteId} upload={actions.uploads.get(row.id)} disabled={false}
              onFile={(file) => actions.upload(row, file)} />
          </>
        ) : null}
      </div>
      {refusals.map(({ message }) => <p key={message} role="alert" className="text-meta text-warning">{message}</p>)}
    </div>
  );
}

/** `Using`: the picked papers with a checkbox each, then the part's own sources. */
export function UsingPapers({ picked, assigned, isTicked, onToggle, disabled, actions }: {
  picked: Ready["picked"];
  assigned: Ready["assigned"];
  isTicked: (id: string) => boolean;
  onToggle: (id: string, on: boolean) => void;
  disabled: boolean;
  actions: RowActions;
}) {
  const ids = useId();
  const privateNoteId = ids + "-private";
  const { dropTarget, dropProps } = useRowPdfDrop();
  if (picked.length === 0 && assigned.length === 0) return null;
  // A row with no full text takes a dropped PDF anywhere on it.
  const rowProps = (row: CardSourceRow) => row.state === "no-text" && !disabled
    ? { ...dropProps(row.id, (file) => actions.upload(row, file)), className: dropTarget === row.id ? DROP_TARGET_CLASS.trim() : undefined }
    : {};
  return (
    <fieldset className="min-w-0 space-y-1" disabled={disabled}>
      <legend className="mb-1 text-meta font-medium text-faint">Using</legend>
      {[...picked, ...assigned].some((row) => row.state === "no-text") ? <PrivateDetailsNote id={privateNoteId} /> : null}
      {picked.length > 0 ? (
        <ul className="divide-y divide-border">
          {picked.map((paper, index) => {
            const boxId = `${ids}-${index}`;
            const { className, ...drop } = rowProps(paper) as { className?: string };
            return (
              <li key={paper.id} {...drop} className={"py-1" + (className ? " " + className : "")}>
                <label htmlFor={boxId} className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 py-1.5 has-disabled:cursor-default">
                  <input id={boxId} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary"
                    checked={isTicked(paper.id)} disabled={!isTickable(paper.state)}
                    aria-describedby={paper.state !== "read" ? boxId + "-note" : undefined}
                    onChange={(event) => onToggle(paper.id, event.target.checked)} />
                  <span className="min-w-0 wrap-anywhere text-ui text-foreground">{paper.title}</span>
                </label>
                <RowNote indent row={paper} noteId={boxId + "-note"} privateNoteId={privateNoteId} actions={actions} />
              </li>
            );
          })}
        </ul>
      ) : null}
      {assigned.length > 0 ? (
        <div className="space-y-1 pt-1">
          <p id={ids + "-assigned"} className="text-meta text-faint">Already assigned to this part</p>
          <ul aria-labelledby={ids + "-assigned"} className="space-y-1">
            {assigned.map((source, index) => {
              const { className, ...drop } = rowProps(source) as { className?: string };
              return (
                <li key={source.id} {...drop} className={className}>
                  <p className="wrap-anywhere text-ui text-muted">{source.title}</p>
                  <RowNote indent={false} row={source} noteId={`${ids}-assigned-${index}`} privateNoteId={privateNoteId} actions={actions} />
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </fieldset>
  );
}

/** "What's missing" before a part can run: each step in order, with its action. */
export function CardSteps({ partTitle, steps }: {
  partTitle: string;
  steps: readonly { key: string; text: string; action: ReactNode }[];
}) {
  return (
    <ol aria-label={`To write ${partTitle}`} className="list-decimal space-y-2 pl-5 text-ui text-foreground marker:text-faint">
      {steps.map(({ key, text, action }) => (
        <li key={key} className="space-y-1">
          <p className="wrap-anywhere">{text}</p>
          {action}
        </li>
      ))}
    </ol>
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
                <span className="block text-meta text-muted">{PART_MODE_DESCRIPTIONS[mode]}</span>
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
  return <Link href={href} scroll={false} className={cardLinkClass + " text-ui"}>{`Open ${partTitle}`}</Link>;
}

"use client";

import { DraftAssistMode } from "@prisma/client";
import { useRouter } from "next/navigation";
import { useActionState, useId } from "react";
import { addSectionAction, type OutlineFormState } from "@/src/features/research/actions/outline";
import {
  ASSIST_MODE_LABELS, ASSIST_MODE_ORDER, formatAssistCost, PART_MODE_DESCRIPTIONS,
  unavailableReason, type SectionAssist,
} from "@/src/features/research/domain/assist-mode";
import { panelHrefKeepingChat } from "@/src/features/research/domain/panel-param";
import { sectionTitleLabels } from "@/src/features/research/domain/section-text";
import { draftHandoffHref, type DraftRequest, type HandoffSection } from "@/src/features/research/domain/write-handoff";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Card } from "@/src/ui/card";

export type WriteHandoffSection = HandoffSection & {
  assist: SectionAssist;
  /** The part's own title and its chapter's, for the chat's section card lists. */
  partTitle?: string;
  chapterTitle?: string;
};

export function WriteHandoffCard({ projectId, sessionId, request, sections }: {
  projectId: string;
  /** The open chat, kept beside the panel. Null before it is saved. */
  sessionId: string | null;
  request: DraftRequest;
  sections: readonly WriteHandoffSection[];
}) {
  const router = useRouter();
  // The panel opens beside the chat, which stays open and where it was.
  const openDraft = (sectionId: string, mode?: DraftAssistMode) =>
    router.push(draftHandoffHref(projectId, sectionId, mode, sessionId), { scroll: false });
  const heading = useId();
  const [addState, addSection, adding] = useActionState(async (state: OutlineFormState, data: FormData) => {
    const result = await addSectionAction(state, data);
    if (result.createdSectionId) openDraft(result.createdSectionId);
    return result;
  }, {});
  if (request.kind === "none") return null;
  const section = request.kind === "section" ? sections.find(({ id }) => id === request.section?.id) : undefined;
  const missingTitle = request.kind === "section" ? request.missingTitle : undefined;
  const title = request.kind === "whole-paper"
    ? "Thales drafts one section at a time"
    : missingTitle ? `This project has no ${missingTitle} section yet` : section?.title ?? "Choose a section to write";
  const sectionLabels = sectionTitleLabels(sections);

  return (
    <Card role="group" aria-labelledby={heading} tone="quiet" className="@container mt-3 min-w-0 space-y-3 px-3 py-4 sm:px-4">
      <div className="space-y-1">
        <h2 id={heading} className="wrap-anywhere font-semibold text-reading leading-snug">{title}</h2>
        {request.kind === "whole-paper" && (
          <p className="text-ui leading-6 text-muted">Your paper stays your own work, and every claim stays tied to a saved source.</p>
        )}
      </div>
      {missingTitle && (
        <form action={addSection} className="space-y-2">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="title" value={missingTitle} />
          <Button type="submit" size="sm" disabled={adding || Boolean(addState.createdSectionId)}
            className="h-auto min-h-11 max-w-full whitespace-normal text-left">
            {adding ? `Adding ${missingTitle} section…` : `Add ${missingTitle} section`}
          </Button>
          {addState.message && <p role="alert" className="text-ui text-warning">{addState.message}</p>}
        </form>
      )}
      {section ? (
        <div className="grid gap-2 @[29rem]:grid-cols-3">
          {ASSIST_MODE_ORDER.map((mode) => {
            const offer = section.assist.offered.find((entry) => entry.mode === mode);
            const hold = section.assist.holds[mode];
            const label = heading + "-" + mode;
            return (
              <Button key={mode} variant="secondary" size="sm" disabled={!offer?.available}
                aria-labelledby={label} aria-describedby={label + "-details"}
                onClick={() => openDraft(section.id, mode)}
                className="h-auto min-h-11 min-w-0 flex-col items-start justify-start gap-1 rounded-control px-3 py-2 text-left">
                <span id={label} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>{ASSIST_MODE_LABELS[mode]}</span>{" "}
                  {mode === DraftAssistMode.COACH && <Badge size="sm" tone="neutral">Default</Badge>}
                </span>
                <span id={label + "-details"} className="grid gap-1 text-meta font-normal leading-5 text-muted">
                  {offer?.available && hold !== undefined && <span className="tabular-nums">{formatAssistCost(hold)}</span>}
                  <span>{PART_MODE_DESCRIPTIONS[mode]}</span>
                  {!offer?.available && <span>{unavailableReason(mode, offer?.reason ?? "preference")}</span>}
                </span>
              </Button>
            );
          })}
        </div>
      ) : sections.length ? (
        <div className="flex flex-wrap gap-2">
          {sections.map(({ id, title: sectionTitle }) => (
            <Button key={id} variant="secondary" size="sm" className="h-auto min-h-11 min-w-11 max-w-full whitespace-normal text-left"
              onClick={() => openDraft(id)}>
              <span className="min-w-0 wrap-anywhere">{sectionLabels.get(id) ?? sectionTitle}</span>
            </Button>
          ))}
        </div>
      ) : !missingTitle && (
        <Button variant="secondary" size="sm" className="min-h-11"
          onClick={() => router.push(panelHrefKeepingChat(projectId, sessionId, "outline"), { scroll: false })}>Open outline</Button>
      )}
    </Card>
  );
}

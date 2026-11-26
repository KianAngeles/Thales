"use client";

import { DraftAssistMode } from "@prisma/client";
import { useRouter } from "next/navigation";
import { useId } from "react";
import {
  ASSIST_MODE_DESCRIPTIONS, ASSIST_MODE_LABELS, ASSIST_MODE_ORDER, formatAssistCost,
  unavailableReason, type SectionAssistOptions,
} from "@/src/features/research/domain/assist-mode";
import { draftHandoffHref, type DraftRequest, type HandoffSection } from "@/src/features/research/domain/write-handoff";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Card } from "@/src/ui/card";

export type WriteHandoffSection = HandoffSection & { assist: SectionAssistOptions };

export function WriteHandoffCard({ projectId, request, sections }: {
  projectId: string;
  request: DraftRequest;
  sections: readonly WriteHandoffSection[];
}) {
  const router = useRouter();
  const heading = useId();
  if (request.kind === "none") return null;
  const section = request.kind === "section" ? sections.find(({ id }) => id === request.section?.id) : undefined;
  const title = request.kind === "whole-paper" ? "Thales drafts one section at a time" : section?.title ?? "Choose a section to write";

  return (
    <Card role="group" aria-labelledby={heading} tone="quiet" className="@container mt-3 min-w-0 space-y-3 px-3 py-4 sm:px-4">
      <div className="space-y-1">
        <h2 id={heading} className="wrap-anywhere font-serif text-lg leading-snug">{title}</h2>
        {request.kind === "whole-paper" && (
          <p className="text-sm leading-6 text-muted">Your paper stays your own work, and every claim stays tied to a saved source.</p>
        )}
      </div>
      {section ? (
        <div className="grid gap-2 @[29rem]:grid-cols-3">
          {ASSIST_MODE_ORDER.map((mode) => {
            const offer = section.assist.offered.find((entry) => entry.mode === mode);
            const hold = section.assist.holds[mode];
            const label = heading + "-" + mode;
            return (
              <Button key={mode} variant="secondary" size="sm" disabled={!offer?.available}
                aria-labelledby={label} aria-describedby={label + "-details"}
                onClick={() => router.push(draftHandoffHref(projectId, section.id, mode))}
                className="h-auto min-h-11 min-w-0 flex-col items-start justify-start gap-1 rounded-xl px-3 py-2 text-left">
                <span id={label} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>{ASSIST_MODE_LABELS[mode]}</span>{" "}
                  {mode === DraftAssistMode.COACH && <Badge size="sm" tone="neutral">Default</Badge>}
                </span>
                <span id={label + "-details"} className="grid gap-1 text-xs font-normal leading-5 text-muted">
                  {offer?.available && hold !== undefined && <span className="tabular-nums">{formatAssistCost(hold)}</span>}
                  <span>{ASSIST_MODE_DESCRIPTIONS[mode]}</span>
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
              onClick={() => router.push(draftHandoffHref(projectId, id))}>
              <span className="min-w-0 wrap-anywhere">{sectionTitle}</span>
            </Button>
          ))}
        </div>
      ) : (
        <Button variant="secondary" size="sm" className="min-h-11"
          onClick={() => router.push("/research/" + encodeURIComponent(projectId) + "?tab=outline")}>Open outline</Button>
      )}
    </Card>
  );
}

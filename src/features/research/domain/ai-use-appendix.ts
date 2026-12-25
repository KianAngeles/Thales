import type { AiProvider, DraftAssistMode } from "@prisma/client";
import { writtenByLine } from "@/src/features/research/domain/written-by";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";
import { outlineTitleLabels } from "@/src/features/research/domain/section-text";

export const AI_USE_SCOPE =
  "This appendix covers only text the AI wrote into the paper; coaching — questions and prompts that produced no text — is not recorded.";

type SectionProvenance = {
  id: string;
  /** A part's chapter, so the entry can be named "Chapter — Part". */
  parentId?: string | null;
  title: string;
  aiStrongestMode: DraftAssistMode | null;
  aiFirstUsedAt: Date | null;
  /** Who wrote the text there now; not who wrote every version. */
  aiProvider?: AiProvider | null;
  aiWasBackup?: boolean | null;
};

export function buildAiUseAppendix(sections: readonly SectionProvenance[], timeZone?: string | null) {
  const zone = resolveTimeZone(timeZone);
  const labels = outlineTitleLabels(sections);
  const entries = sections.flatMap((section) => {
    const usedAt = section.aiFirstUsedAt;
    const description = section.aiStrongestMode === "DRAFT"
      ? "AI drafted prose"
      : section.aiStrongestMode === "STRUCTURE"
        ? "AI produced a structural scaffold"
        : usedAt ? "AI wrote text; the assistance mode is unavailable" : null;
    if (!description) return [];
    const writtenBy = writtenByLine({ provider: section.aiProvider, wasBackup: section.aiWasBackup });
    return [{
      sectionId: section.id,
      title: labels.get(section.id) ?? section.title,
      description,
      firstUsedOn: usedAt ? getZonedDayKey(usedAt, zone) : null,
      ...(writtenBy ? { current: `The AI text there now: ${writtenBy}.` } : {}),
    }];
  });
  const empty = "No AI-written text was recorded for these sections.";
  return {
    entries,
    empty,
    scope: AI_USE_SCOPE,
    text: [
      ...(entries.length ? entries.map((entry) => entry.title + " — " + entry.description +
        (entry.firstUsedOn ? " (first recorded " + entry.firstUsedOn + ")." : ".") +
        (entry.current ? " " + entry.current : "")) : [empty]),
      "",
      AI_USE_SCOPE,
    ].join("\n"),
  };
}

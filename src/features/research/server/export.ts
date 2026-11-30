import "server-only";

import type { CitationStyle } from "@prisma/client";
import type { buildAiUseAppendix } from "@/src/features/research/domain/ai-use-appendix";
import { sectionTitleLabels, segmentSectionText } from "@/src/features/research/domain/section-text";
import type { buildProjectReferences } from "./references";

type References = ReturnType<typeof buildProjectReferences>["entries"];
type Appendix = ReturnType<typeof buildAiUseAppendix>;

export function markdownText(value: string): string {
  // Markdown escapes keep angle brackets literal in headings and prose.
  return value.replace(/[\\!*_[\]{}#|~<>]/g, "\\$&");
}

export function projectExportSlug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 60).replace(/-+$/g, "") || "research-project";
}

export function buildProjectMarkdown(input: {
  project: { title: string; citationStyle: CitationStyle; researchQuestion: string | null };
  sections: readonly { id: string; title: string; studentContent: string }[];
  references: References;
  appendix?: Appendix;
}) {
  const byId = new Map(input.references.map((reference) => [reference.id, reference]));
  const ids = new Set(byId.keys());
  const sectionLabels = sectionTitleLabels(input.sections);
  const lines = ["# " + markdownText(input.project.title), ""];
  if (input.project.researchQuestion) {
    lines.push("## Research question", "", markdownText(input.project.researchQuestion), "");
  }
  for (const section of input.sections) {
    lines.push("## " + markdownText(sectionLabels.get(section.id) ?? section.title), "");
    const prose = segmentSectionText(section.studentContent, ids).map((segment) => {
      if (segment.kind === "text") return markdownText(segment.text);
      if (segment.kind === "unresolved") return markdownText(segment.raw + " [unresolved citation]");
      const reference = byId.get(segment.sourceId);
      return reference ? markdownText(reference.citation) : markdownText(segment.raw);
    }).join("");
    if (prose.trim()) lines.push(prose, "");
  }
  if (input.references.length) {
    lines.push("## References (" + input.project.citationStyle + ")", "");
    for (const reference of input.references) {
      const parts = reference.parts.map((part) => {
        if (part.kind === "italic") return "*" + markdownText(part.text) + "*";
        if (part.kind === "link") return "[" + markdownText(part.text) + "](<" + new URL(part.href).href.replace(/[<>]/g, encodeURIComponent) + ">)";
        return markdownText(part.text);
      }).join("");
      lines.push(parts + (reference.issues.length ? " " + markdownText("[" + reference.issues.join("; ") + "]") : ""), "");
    }
  }
  if (input.appendix) {
    lines.push("## AI-use appendix", "");
    if (input.appendix.entries.length) {
      for (const entry of input.appendix.entries) {
        const when = entry.firstUsedOn ? " (first recorded " + entry.firstUsedOn + ")" : "";
        const title = sectionLabels.get(entry.sectionId) ?? entry.title;
        lines.push("- " + markdownText(title) + " — " + entry.description + when + ".");
      }
    } else {
      lines.push(input.appendix.empty);
    }
    lines.push("", input.appendix.scope, "");
  }
  return lines.join("\n");
}

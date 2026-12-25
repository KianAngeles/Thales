import "server-only";

import type { CitationStyle } from "@prisma/client";
import type { buildAiUseAppendix } from "@/src/features/research/domain/ai-use-appendix";
import { groupOutline, OPENING_TITLE } from "@/src/features/research/domain/outline-tree";
import { outlineTitleLabels, sectionTitleLabels, segmentSectionText } from "@/src/features/research/domain/section-text";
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
  /** Chapters and parts, as `listDraftSections` returns them. */
  sections: readonly { id: string; parentId: string | null; order: number; title: string; studentContent: string }[];
  references: References;
  appendix?: Appendix;
}) {
  const byId = new Map(input.references.map((reference) => [reference.id, reference]));
  const ids = new Set(byId.keys());
  const sectionLabels = outlineTitleLabels(input.sections);
  const lines = ["# " + markdownText(input.project.title), ""];
  if (input.project.researchQuestion) {
    lines.push("## Research question", "", markdownText(input.project.researchQuestion), "");
  }
  const render = (text: string) => segmentSectionText(text, ids).map((segment) => {
    if (segment.kind === "text") return markdownText(segment.text);
    if (segment.kind === "unresolved") return markdownText(segment.raw + " [unresolved citation]");
    const reference = byId.get(segment.sourceId);
    return reference ? markdownText(reference.citation) : markdownText(segment.raw);
  }).join("");
  // A chapter is a ## heading and each part a ###. The opening's text sits
  // straight under its chapter, as long as no part heading came before it in
  // the chapter (it would otherwise read as the end of that part). A part with
  // no text prints nothing, heading included.
  for (const { chapter, parts } of groupOutline(input.sections)) {
    lines.push("## " + markdownText(sectionLabels.get(chapter.id) ?? chapter.title), "");
    const partHeadings = sectionTitleLabels(parts);
    let headed = false;
    for (const part of parts) {
      const prose = render(part.studentContent);
      if (!prose.trim()) continue;
      if (part.title !== OPENING_TITLE || headed) {
        lines.push("### " + markdownText(partHeadings.get(part.id) ?? part.title), "");
        headed = true;
      }
      lines.push(prose, "");
    }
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
        const title = entry.title;
        const current = entry.current ? " " + entry.current : "";
        lines.push("- " + markdownText(title) + " — " + entry.description + when + "." + current);
      }
    } else {
      lines.push(input.appendix.empty);
    }
    lines.push("", input.appendix.scope, "");
  }
  return lines.join("\n");
}

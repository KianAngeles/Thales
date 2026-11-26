import type { Element, Root } from "hast";
import { createContext, useContext, type ComponentPropsWithoutRef } from "react";
import type { Components, ExtraProps } from "react-markdown";
import { BARE_CITATION_PATTERNS } from "@/src/features/research/domain/bare-citations";
import { PACK_MARKER_PATTERN, SOURCE_MARKER_PATTERN } from "@/src/features/research/domain/section-text";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { useResearchContextPanel } from "@/src/features/research/ui/project-context-panel";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";
import { Badge } from "@/src/ui/badge";

const markers = new RegExp(SOURCE_MARKER_PATTERN.source + "|\\[@\\]", "g");

function citationChips(sourceIds: readonly string[], counts: Map<string, number>) {
  function visit(parent: Root | Element) {
    for (let index = 0; index < parent.children.length; index += 1) {
      const child = parent.children[index];
      if (child.type === "element") {
        if (child.tagName !== "code" && child.tagName !== "pre") visit(child);
        continue;
      }
      if (child.type !== "text") continue;

      // The model only gets numbered selections. Rewrite those using the
      // saved pack and neutralize any stable marker the model tried to write.
      const selected = child.value.replace(SOURCE_MARKER_PATTERN, "[@]").replace(PACK_MARKER_PATTERN, (_marker, digits: string) => {
        const id = sourceIds[Number(digits) - 1];
        return id ? `[@${id}]` : "[@]";
      });
      const text = BARE_CITATION_PATTERNS.reduce((value, pattern) => value.replace(pattern, "[@]"), selected);
      const nodes: Element["children"] = [];
      let cursor = 0;
      for (const match of text.matchAll(markers)) {
        if (match.index > cursor) nodes.push({ type: "text", value: text.slice(cursor, match.index) });
        const id = match[1] ?? "";
        const occurrence = (counts.get(id) ?? 0) + 1;
        if (id) counts.set(id, occurrence);
        nodes.push({
          type: "element", tagName: "span",
          properties: { dataResearchSourceId: id, dataResearchCitationOccurrence: occurrence }, children: [],
        });
        cursor = match.index + match[0].length;
      }
      if (!nodes.length) continue;
      if (cursor < text.length) nodes.push({ type: "text", value: text.slice(cursor) });
      parent.children.splice(index, 1, ...nodes);
      index += nodes.length - 1;
    }
  }
  return () => (root: Root) => {
    counts.clear();
    visit(root);
  };
}

type AnswerSources = {
  answerId: string;
  sourceIds: readonly string[];
  sources?: Map<string, ClaimSourceLabel>;
  counts: Map<string, number>;
};

const AnswerSourcesContext = createContext<AnswerSources | null>(null);

function CitationSpan({ node, children }: ComponentPropsWithoutRef<"span"> & ExtraProps) {
  const answer = useContext(AnswerSourcesContext);
  const panel = useResearchContextPanel();
  const id = node?.properties.dataResearchSourceId;
  if (typeof id !== "string" || !answer) return <span>{children}</span>;
  if (!id) return <Badge size="sm" tone="warning">No source</Badge>;
  const source = answer.sources?.get(id);
  if (!source) return <Badge size="sm" tone="neutral">Source removed</Badge>;
  if (!panel) return <Badge size="sm" tone="neutral">{source.label}</Badge>;
  const active = panel.open && panel.sourceId === id;
  return (
    <button type="button"
      id={`citation-${answer.answerId}-${id}-${node?.properties.dataResearchCitationOccurrence}`}
      aria-label={`Open source ${answer.sourceIds.indexOf(id) + 1}: ${source.title ?? source.label}`}
      aria-pressed={active}
      onClick={(event) => panel.openSourceInPanel(id, {
        count: answer.counts.get(id) ?? 1, trigger: event.currentTarget,
      })}
      className="group mx-0.5 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center align-middle focus-visible:outline-none sm:min-h-0">
      <span className={"rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-none text-primary group-focus-visible:ring-2 group-focus-visible:ring-ring " +
        (active ? "border-primary bg-primary/20" : "border-primary/25 bg-primary/10 group-hover:bg-primary/20")}>
        {source.label}
      </span>
    </button>
  );
}

const researchComponents: Components = {
  // Leave generated link labels as prose instead of treating them as citations.
  a: ({ children }) => <>{children}</>,
  img: () => null,
  span: CitationSpan,
};

export function ResearchChatMarkdown({ text, answerId, sourceIds = [], sources }: {
  text: string;
  answerId: string;
  sourceIds?: readonly string[];
  sources?: Map<string, ClaimSourceLabel>;
}) {
  const counts = new Map<string, number>();
  return (
    <AnswerSourcesContext.Provider value={{ answerId, sourceIds, sources, counts }}>
      <StudyPartnerMarkdown content={text} skipHtml rehypePlugins={[citationChips(sourceIds, counts)]} components={researchComponents} />
    </AnswerSourcesContext.Provider>
  );
}

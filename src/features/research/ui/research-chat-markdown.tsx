import type { Element, Root } from "hast";
import { createContext, useContext, type ComponentPropsWithoutRef } from "react";
import type { Components, ExtraProps } from "react-markdown";
import { segmentResearchChatCitations } from "@/src/features/research/domain/chat-citations";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { useResearchContextPanel } from "@/src/features/research/ui/project-context-panel";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";
import { Badge } from "@/src/ui/badge";

function citationChips(sourceIds: readonly string[], counts: Map<string, number>) {
  function visit(parent: Root | Element) {
    for (let index = 0; index < parent.children.length; index += 1) {
      const child = parent.children[index];
      if (child.type === "element") {
        visit(child);
        continue;
      }
      if (child.type !== "text") continue;

      const parts = segmentResearchChatCitations(child.value, sourceIds);
      if (!parts.some((part) => part.kind === "citation")) continue;
      const nodes = parts.map((part): Element["children"][number] => {
        if (part.kind === "text") return { type: "text", value: part.value };
        const id = part.sourceId ?? "";
        const occurrence = (counts.get(id) ?? 0) + 1;
        if (id) counts.set(id, occurrence);
        return {
          type: "element", tagName: "span",
          properties: { dataResearchSourceId: id, dataResearchCitationOccurrence: occurrence }, children: [],
        };
      });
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

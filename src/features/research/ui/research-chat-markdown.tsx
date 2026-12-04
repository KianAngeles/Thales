import type { Element, Root } from "hast";
import { createContext, useContext, useState, type ComponentPropsWithoutRef } from "react";
import type { Components, ExtraProps } from "react-markdown";
import { segmentResearchChatCitations } from "@/src/features/research/domain/chat-citations";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { useResearchContextPanel } from "@/src/features/research/ui/project-context-panel";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";

const claimBlocks = new Set(["p", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "pre", "hr", "br"]);
const sentenceEnd = /[.!?…]+["'’”)]*(?=\s|$)/gu;
const hasProse = /[\p{L}\p{N}]/u;
const visibleCitationsPerClaim = 3;

/** A citation reads as a small dark tag, and turns primary while its source is open. */
const tagClass = "inline-flex h-5 items-center whitespace-nowrap rounded-control border px-[7px] align-[1px] text-label font-medium leading-none";
const idleTag = "border-border-stronger bg-surface-2 text-body";

function citationChips(sourceIds: readonly string[], counts: Map<string, number>) {
  let claim: Element[] = [];
  let group = 0;
  let afterSentence = false;

  function closeClaim() {
    if (claim.length > visibleCitationsPerClaim) {
      const overflow = claim.slice(visibleCitationsPerClaim);
      group += 1;
      overflow[0].properties.dataResearchCitationOverflow = overflow.length;
      for (const chip of overflow) chip.properties.dataResearchCitationGroup = group;
    }
    claim = [];
    afterSentence = false;
  }

  function visitProse(text: string) {
    const endings = [...text.matchAll(sentenceEnd)];
    const first = endings[0];
    const last = endings.at(-1);
    if ((afterSentence && hasProse.test(text)) ||
      (first && hasProse.test(text.slice(first.index + first[0].length)))) closeClaim();
    // A citation after the final punctuation still belongs to that sentence.
    if (last) afterSentence = !hasProse.test(text.slice(last.index + last[0].length));
  }

  function visit(parent: Root | Element) {
    for (let index = 0; index < parent.children.length; index += 1) {
      const child = parent.children[index];
      if (child.type === "element") {
        // Markdown already identified link labels and literal code. Their
        // bracketed text belongs to those elements, not to a source claim.
        if (child.tagName === "a" || child.tagName === "code") continue;
        const block = claimBlocks.has(child.tagName);
        if (block) closeClaim();
        visit(child);
        if (block) closeClaim();
        continue;
      }
      if (child.type !== "text") continue;

      const parts = segmentResearchChatCitations(child.value, sourceIds);
      if (!parts.some((part) => part.kind === "citation")) {
        visitProse(child.value);
        continue;
      }
      const nodes = parts.map((part): Element["children"][number] => {
        if (part.kind === "text") {
          visitProse(part.value);
          return { type: "text", value: part.value };
        }
        const id = part.sourceId ?? "";
        const occurrence = (counts.get(id) ?? 0) + 1;
        if (id) counts.set(id, occurrence);
        const chip: Element = {
          type: "element", tagName: "span",
          properties: { dataResearchSourceId: id, dataResearchCitationOccurrence: occurrence }, children: [],
        };
        if (id) claim.push(chip);
        return chip;
      });
      parent.children.splice(index, 1, ...nodes);
      index += nodes.length - 1;
    }
  }
  return () => (root: Root) => {
    counts.clear();
    claim = [];
    group = 0;
    afterSentence = false;
    visit(root);
    closeClaim();
  };
}

type AnswerSources = {
  answerId: string;
  sourceIds: readonly string[];
  sources?: Map<string, ClaimSourceLabel>;
  counts: Map<string, number>;
  expanded: ReadonlySet<number>;
  toggle: (group: number) => void;
};

const AnswerSourcesContext = createContext<AnswerSources | null>(null);

function CitationSpan({ node, children }: ComponentPropsWithoutRef<"span"> & ExtraProps) {
  const answer = useContext(AnswerSourcesContext);
  const id = node?.properties.dataResearchSourceId;
  if (typeof id !== "string" || !answer) return <span>{children}</span>;
  if (!id) return (
    <span className={tagClass + " gap-1 border-warning/45 text-warning"}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className="size-2.5">
        <path d="M12 8v5M12 17h.01" /><circle cx="12" cy="12" r="9" />
      </svg>
      No source
    </span>
  );

  const group = node?.properties.dataResearchCitationGroup;
  if (typeof group !== "number") return <SourceChip answer={answer} id={id} occurrence={node?.properties.dataResearchCitationOccurrence} />;
  const count = node?.properties.dataResearchCitationOverflow;
  const expanded = answer.expanded.has(group);
  return (
    <>
      {typeof count === "number" && (
        <button type="button" aria-expanded={expanded} onClick={() => answer.toggle(group)}
          className="mx-0.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-control px-1.5 align-middle text-label text-faint transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-5 sm:min-w-0">
          {expanded ? "Show fewer" : `+${count} more`}
        </button>
      )}
      {expanded && <SourceChip answer={answer} id={id} occurrence={node?.properties.dataResearchCitationOccurrence} />}
    </>
  );
}

function SourceChip({ answer, id, occurrence }: { answer: AnswerSources; id: string; occurrence: unknown }) {
  const panel = useResearchContextPanel();
  const source = answer.sources?.get(id);
  if (!source) return <span className={tagClass + " border-border-strong text-muted"}>Source removed</span>;
  if (!panel) return <span className={tagClass + " " + idleTag}>{source.label}</span>;
  const active = panel.open && panel.sourceId === id;
  return (
    <button type="button"
      id={`citation-${answer.answerId}-${id}-${occurrence}`}
      aria-label={`Open source ${answer.sourceIds.indexOf(id) + 1}: ${source.title ?? source.label}`}
      aria-pressed={active}
      onClick={(event) => panel.openSourceInPanel(id, {
        count: answer.counts.get(id) ?? 1, trigger: event.currentTarget,
      })}
      className="group mx-0.5 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center align-middle focus-visible:outline-none sm:min-h-0 sm:min-w-0">
      <span className={tagClass + " transition-colors group-focus-visible:ring-2 group-focus-visible:ring-ring " +
        (active ? "border-primary bg-primary text-on-primary" : idleTag + " group-hover:border-faint group-hover:text-foreground")}>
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
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  function toggle(group: number) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }
  return (
    <AnswerSourcesContext.Provider value={{ answerId, sourceIds, sources, counts, expanded, toggle }}>
      <StudyPartnerMarkdown content={text} skipHtml rehypePlugins={[citationChips(sourceIds, counts)]} components={researchComponents} />
    </AnswerSourcesContext.Provider>
  );
}

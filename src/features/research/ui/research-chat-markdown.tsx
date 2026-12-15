import type { Element, Root } from "hast";
import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { Components, ExtraProps } from "react-markdown";
import { findingHref, type FindingLocation } from "@/src/features/research/domain/finding-location";
import { segmentResearchChatCitations, type ChatCitationAuthors } from "@/src/features/research/domain/chat-citations";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { ContextLink, useResearchContextPanel } from "@/src/features/research/ui/project-context-panel";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";

const claimBlocks = new Set(["p", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "pre", "hr", "br"]);
const sentenceEnd = /[.!?…]+["'’”)]*(?=\s|$)/gu;
const hasProse = /[\p{L}\p{N}]/u;
const visibleCitationsPerClaim = 3;

/** A citation reads as a small dark tag, and turns primary while its source is open. */
const tagClass = "inline-flex h-5 items-center whitespace-nowrap rounded-control border px-[7px] align-[1px] text-label font-medium leading-none";
const idleTag = "border-border-stronger bg-surface-2 text-body";

function citationChips(
  sourceIds: readonly string[],
  counts: Map<string, number>,
  findingIdsBySource: FindingIdsBySource,
  authors: ChatCitationAuthors,
) {
  let claim: Element[] = [];
  let group = 0;
  let afterSentence = false;

  function closeClaim() {
    // Three sources per claim, not three chips: [S2.1][S2.2] is one source.
    const shown = new Set<unknown>();
    for (const chip of claim) {
      if (shown.size === visibleCitationsPerClaim) break;
      shown.add(chip.properties.dataResearchSourceId);
    }
    const overflow = claim.filter((chip) => !shown.has(chip.properties.dataResearchSourceId));
    if (overflow.length > 0) {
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

      const parts = segmentResearchChatCitations(child.value, sourceIds, findingIdsBySource, authors);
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
        if (id && part.findingId) chip.properties.dataResearchFindingId = part.findingId;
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

type FindingIdsBySource = Readonly<Record<string, readonly string[]>>;
type FindingLocations = Readonly<Record<string, Readonly<Record<string, FindingLocation>>>>;

type AnswerSources = {
  projectId?: string;
  chatSessionId?: string | null;
  findingLocations: FindingLocations;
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

  const findingId = node?.properties.dataResearchFindingId;
  const group = node?.properties.dataResearchCitationGroup;
  if (typeof group !== "number") return <SourceChip answer={answer} id={id} occurrence={node?.properties.dataResearchCitationOccurrence} findingId={findingId} />;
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
      {expanded && <SourceChip answer={answer} id={id} occurrence={node?.properties.dataResearchCitationOccurrence} findingId={findingId} />}
    </>
  );
}

const QUOTE_TIP_MARGIN = 8;
// Its widest, as the classes below say: the screen less 1rem, and 20rem from sm.
function quoteTipMaxWidth() {
  const room = window.innerWidth - 2 * QUOTE_TIP_MARGIN;
  return window.innerWidth >= 640 ? Math.min(320, room) : room;
}

/**
 * Shows a location chip's quote while the chip is hovered or focused (spec
 * §1). Text only, never focusable, and kept inside the viewport: it is fixed
 * to the chip's box and pulled in from the right edge on a 390px screen. The
 * pointer can move onto it without it closing; Escape closes it.
 */
function QuoteTip({ quote, children }: { quote: string; children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ left: number; top: number; bottom: number } | null>(null);

  function show() {
    const rect = (anchor.current?.firstElementChild ?? anchor.current)?.getBoundingClientRect();
    if (rect) setBox({ left: rect.left, top: rect.top, bottom: rect.bottom });
  }

  function place(width: number) {
    return box ? Math.max(QUOTE_TIP_MARGIN, Math.min(box.left, window.innerWidth - QUOTE_TIP_MARGIN - width)) : 0;
  }

  // Once rendered, its real size decides: pulled in by its own width, and
  // above the chip when there is no room below.
  useLayoutEffect(() => {
    const node = tip.current;
    if (!box || !node || node.offsetWidth === 0) return;
    node.style.left = place(node.offsetWidth) + "px";
    const above = box.bottom + node.offsetHeight > window.innerHeight && box.top - node.offsetHeight >= 0;
    node.style.top = (above ? box.top - node.offsetHeight : box.bottom) + "px";
    node.style.paddingTop = above ? "0" : "";
    node.style.paddingBottom = above ? "4px" : "";
  });

  useEffect(() => {
    if (!box) return;
    function close() { setBox(null); }
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [box]);

  return (
    <span ref={anchor} className="inline-flex min-w-0 max-w-full align-middle"
      onMouseEnter={show}
      onMouseLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) setBox(null);
      }}
      onFocus={show}
      onBlur={() => setBox(null)}
      onClick={() => setBox(null)}
      onKeyDown={(event) => { if (event.key === "Escape") setBox(null); }}>
      {children}
      {box && createPortal(
        // The padding, not a margin, spaces it from the chip, so the pointer
        // crosses no gap on its way onto it.
        <span ref={tip} role="tooltip"
          style={{ left: place(quoteTipMaxWidth()), top: box.bottom }}
          className="fixed z-50 w-max max-w-[calc(100vw-1rem)] pt-1 sm:max-w-80">
          <span className="block rounded-row border border-border-strong bg-surface px-2.5 py-1.5 text-meta leading-5 text-foreground">
            {"“" + quote + "”"}
          </span>
        </span>,
        document.body,
      )}
    </span>
  );
}

function SourceChip({ answer, id, occurrence, findingId }: { answer: AnswerSources; id: string; occurrence: unknown; findingId?: unknown }) {
  const panel = useResearchContextPanel();
  const source = answer.sources?.get(id);
  if (!source) return <span className={tagClass + " border-border-strong text-muted"}>Source removed</span>;
  // Resolved against the live card: a finding that is gone, or has no
  // location, cites the paper rather than another finding's page.
  const location = typeof findingId === "string" ? answer.findingLocations[id]?.[findingId] : undefined;
  if (location && answer.projectId) {
    const text = `${source.label} · ${location.label}`;
    const full = `${text}. Quote: "${location.quote}"`;
    const open = panel?.open && panel.sourceId === id;
    return (
      <QuoteTip quote={location.quote}>
        <ContextLink href={findingHref(answer.projectId, answer.chatSessionId ?? null, id, location.findingId)}
          id={`citation-${answer.answerId}-${id}-${occurrence}`} aria-label={`Open ${full}`}
          className="group mx-0.5 inline-flex min-h-11 min-w-0 max-w-full items-center justify-center align-middle focus-visible:outline-none sm:min-h-0">
          <span className={tagClass + " min-w-0 max-w-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-ring " +
            (open ? "border-primary bg-primary text-on-primary" : idleTag + " group-hover:border-faint group-hover:text-foreground")}>
            <span className="min-w-0 truncate">{text}</span>
          </span>
        </ContextLink>
      </QuoteTip>
    );
  }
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

export function ResearchChatMarkdown({
  text, answerId, sourceIds = [], sources, projectId, chatSessionId, findingLocations = {}, findingIdsBySource = {},
}: {
  text: string;
  answerId: string;
  sourceIds?: readonly string[];
  sources?: Map<string, ClaimSourceLabel>;
  projectId?: string;
  chatSessionId?: string | null;
  findingLocations?: FindingLocations;
  findingIdsBySource?: FindingIdsBySource;
}) {
  const counts = new Map<string, number>();
  const authors: Record<string, { family?: string | null; year?: number | null }> = {};
  for (const [id, source] of sources ?? []) authors[id] = { family: source.family, year: source.year };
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
    <AnswerSourcesContext.Provider value={{ projectId, chatSessionId, findingLocations, answerId, sourceIds, sources, counts, expanded, toggle }}>
      <StudyPartnerMarkdown content={text} skipHtml rehypePlugins={[citationChips(sourceIds, counts, findingIdsBySource, authors)]} components={researchComponents} />
    </AnswerSourcesContext.Provider>
  );
}

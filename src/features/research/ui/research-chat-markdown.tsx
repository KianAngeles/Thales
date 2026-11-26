import type { Element, Root } from "hast";
import { BARE_CITATION_PATTERNS } from "@/src/features/research/domain/bare-citations";
import { PACK_MARKER_PATTERN, SOURCE_MARKER_PATTERN } from "@/src/features/research/domain/section-text";
import { SourceChip, type ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { StudyPartnerMarkdown } from "@/src/features/study-partner/ui/study-partner-markdown";
import { Badge } from "@/src/ui/badge";

const markers = new RegExp(SOURCE_MARKER_PATTERN.source + "|\\[@\\]", "g");

function citationChips(sourceIds: readonly string[]) {
  function visit(parent: Root | Element) {
    for (let index = parent.children.length - 1; index >= 0; index -= 1) {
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
        nodes.push({
          type: "element", tagName: "span", properties: { dataResearchSourceId: match[1] ?? "" }, children: [],
        });
        cursor = match.index + match[0].length;
      }
      if (!nodes.length) continue;
      if (cursor < text.length) nodes.push({ type: "text", value: text.slice(cursor) });
      parent.children.splice(index, 1, ...nodes);
    }
  }
  return () => visit;
}

export function ResearchChatMarkdown({ text, projectId, sourceIds = [], sources }: {
  text: string;
  projectId: string;
  sourceIds?: readonly string[];
  sources?: Map<string, ClaimSourceLabel>;
}) {
  return (
    <StudyPartnerMarkdown content={text} skipHtml rehypePlugins={[citationChips(sourceIds)]}
      components={{
        // Research source links are app-owned. Leave generated link labels
        // as readable prose without letting them masquerade as citations.
        a: ({ children }) => <>{children}</>,
        img: () => null,
        span: ({ node, children }) => {
          const id = node?.properties.dataResearchSourceId;
          if (typeof id !== "string") return <span>{children}</span>;
          const source = sources?.get(id);
          return source ? <SourceChip projectId={projectId} source={source} />
            : <Badge size="sm" tone="warning">No source</Badge>;
        },
      }} />
  );
}

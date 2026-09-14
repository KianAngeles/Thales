import "server-only";

import { prisma } from "@/src/lib/db/client";
import { allocateBudget } from "@/src/lib/ai/grounding/budget";
import { MAX_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";
import {
  buildMatrix,
  exclusionReason,
  type MatrixRow,
  type MatrixSource,
} from "@/src/features/research/domain/matrix";
import { readSourceCard } from "@/src/features/research/domain/source-card";
import {
  buildSourcePack,
  type SourcePack,
} from "@/src/features/research/server/citation-validation";

// The numbered pack a synthesis prompt is built from.
//
// Three things happen here and each is a rule from somewhere else:
//
// - **Only FULL_TEXT + READ sources with a card enter it** — §2 rule 1 and §5.
//   Everything else is excluded *and named*, because a source that drops out
//   of an analysis unexplained is how a review quietly stops covering what its
//   author thinks it covers.
// - **The pack is built from one owner-scoped query**, never from ids the
//   client supplied. A client that could name the pack could name a stranger's
//   source into someone else's synthesis.
// - **Cards are budgeted by water-filling**, sharing the same allocator the
//   collection quiz path uses. A card is ~1.5–2 kB and the ceiling is 80 kB,
//   so twenty-five fit — which is where MAX_SYNTHESIS_SOURCES comes from
//   (architecture.md §3).

/**
 * Room for the header, the numbered delimiters, and the instruction block that
 * wraps the cards, inside the 80 kB `truncateGrounding` enforces. The same
 * reasoning as `COLLECTION_TEXT_BUDGET`: budgeting to the full cap would
 * silently lop the last card off the end.
 */
const PACK_TEXT_BUDGET = 68_000;

export type PackedSource = {
  /** 1-based, and the number the model is told to cite as `[Sn]`. */
  index: number;
  id: string;
  title: string;
  /** The card, rendered for the prompt and already inside its budget. */
  text: string;
};

export type ExcludedSource = {
  id: string;
  title: string;
  reason: string;
};

export type SourcePackResult = {
  packed: PackedSource[];
  excluded: ExcludedSource[];
  /** The validator's view of the same pack — indices and allowed ids. */
  pack: SourcePack;
  /** Every row, qualifying or not, for the matrix beside the result. */
  rows: MatrixRow[];
  /** Ids actually sent, which is what an artifact records for staleness. */
  sourceIds: string[];
};

const packSourceSelect = {
  id: true,
  title: true,
  authors: true,
  year: true,
  publication: true,
  access: true,
  state: true,
  sourceCard: true,
  cardPartialRead: true,
  position: true,
} as const;

/** One card as the prompt sees it. Compact: every character is budget. */
function renderCard(source: {
  title: string;
  year: number | null;
  publication: string | null;
  sourceCard: unknown;
  cardPartialRead?: boolean;
}): string {
  const card = readSourceCard(source.sourceCard);

  if (!card) {
    return "";
  }

  const method = Object.entries({
    Design: card.method.design,
    Sample: card.method.sample,
    Instrument: card.method.instrument,
    Setting: card.method.setting,
    "Data year": card.method.yearOfData,
  })
    .filter(([, value]) => value.length > 0)
    .map(([label, value]) => `${label}: ${value}`)
    .join("; ");

  return [
    `Title: ${source.title}`,
    // Beside the title rather than at the end, where fitting the pack would cut
    // it first. The model should weigh a silence from this source as possibly
    // a gap in the read rather than a gap in the literature.
    source.cardPartialRead
      ? "Read note: this card was built from the start and end of the paper only; its middle section, usually the results, was not read."
      : null,
    source.year ? `Year: ${source.year}` : null,
    source.publication ? `Venue: ${source.publication}` : null,
    card.objective ? `Objective: ${card.objective}` : null,
    method ? `Method: ${method}` : null,
    card.findings.length > 0
      ? `Findings:\n${card.findings
          .map(
            (finding) =>
              `- ${finding.claim}${finding.pageRef ? ` (${finding.pageRef})` : ""}`,
          )
          .join("\n")}`
      : null,
    card.limitations.length > 0
      ? `Stated limitations: ${card.limitations.join("; ")}`
      : null,
    card.relevanceToQuestion
      ? `Relevance to the question: ${card.relevanceToQuestion}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

/**
 * Assemble the pack for one project.
 *
 * One query, filtered on `userId` **directly** rather than through the project
 * relation. R3 reaches artifacts and sources through a project, and the nested
 * case is the one that gets missed — asking whether the *project* is the
 * caller's answers a different question from whether the *source* is.
 */
export async function assembleSourcePack(
  userId: string,
  projectId: string,
): Promise<SourcePackResult> {
  const sources = await prisma.researchSource.findMany({
    where: { projectId, userId },
    orderBy: { position: "asc" },
    select: packSourceSelect,
  });

  const rows = buildMatrix(sources as MatrixSource[]);

  const qualifying = sources.filter(
    (source) => exclusionReason(source as MatrixSource) === "",
  );

  const excluded: ExcludedSource[] = sources
    .map((source) => ({
      id: source.id,
      title: source.title,
      reason: exclusionReason(source as MatrixSource),
    }))
    .filter((entry) => entry.reason !== "");

  // Above the cap the student chooses; until that UI exists, the earliest
  // sources in their own ordering win, and the rest are named as excluded
  // rather than silently dropped off the end of a prompt.
  const overflow = qualifying.slice(MAX_SYNTHESIS_SOURCES);
  const inScope = qualifying.slice(0, MAX_SYNTHESIS_SOURCES);

  for (const source of overflow) {
    excluded.push({
      id: source.id,
      title: source.title,
      reason: `Over the ${MAX_SYNTHESIS_SOURCES}-source limit one synthesis can reason over. Reorder your sources to change which are included.`,
    });
  }

  const texts = inScope.map(renderCard);
  const allocations = allocateBudget(
    texts.map((text) => text.length),
    PACK_TEXT_BUDGET,
  );

  const packed: PackedSource[] = inScope.map((source, index) => ({
    index: index + 1,
    id: source.id,
    title: source.title,
    text:
      texts[index].length > allocations[index]
        ? `${texts[index].slice(0, allocations[index])}\n[This card was truncated to fit the pack.]`
        : texts[index],
  }));

  return {
    packed,
    excluded,
    // Built from the same list that was numbered, so the two cannot disagree
    // about what was actually sent.
    pack: buildSourcePack(packed),
    rows,
    sourceIds: packed.map((entry) => entry.id),
  };
}

/** The pack as the prompt sees it: numbered, delimited, nothing else. */
export function renderPack(packed: PackedSource[]): string {
  return packed
    .map(
      (source) =>
        `=== [S${source.index}] ===\n${source.text}`,
    )
    .join("\n\n");
}

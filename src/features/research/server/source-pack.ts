import "server-only";

import { prisma } from "@/src/lib/db/client";
import { allocateBudget } from "@/src/lib/ai/grounding/budget";
import {
  ProviderChainError,
  ProviderRequestError,
} from "@/src/lib/ai/provider-errors";
import {
  estimatePromptTokens,
  promptCharBudget,
} from "@/src/lib/ai/token-budget";
import { MAX_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";
import {
  buildMatrix,
  exclusionReason,
  type MatrixRow,
  type MatrixSource,
} from "@/src/features/research/domain/matrix";
import { partialReadPackNote } from "@/src/features/research/domain/read-parts";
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
  /**
   * Ids of the findings present in `text`, in card order. A finding on a card
   * from before ids exist has "" here: it keeps its number but names nothing.
   */
  findingIds?: string[];
  /** Offsets in `text` where each kept finding's `- ` line starts, parallel to `findingIds`. */
  findingStarts?: number[];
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

/** What a partial-read card says when no parts are stored for it. */
const START_END_READ_NOTE =
  "Read note: this card was built from the start and end of the paper only; its middle section, usually the results, was not read.";

/** One card as the prompt sees it. Compact: every character is budget. */
function renderCard(source: {
  title: string;
  year: number | null;
  publication: string | null;
  sourceCard: unknown;
  cardPartialRead?: boolean;
}): { text: string; findingStarts: number[]; findingIds: string[] } {
  const card = readSourceCard(source.sourceCard);

  if (!card) {
    return { text: "", findingStarts: [], findingIds: [] };
  }

  const findingLines = card.findings.map(
    (finding) => `- ${finding.claim}${finding.pageRef ? ` (${finding.pageRef})` : ""}`,
  );
  const findingsBlock =
    findingLines.length > 0 ? `Findings:\n${findingLines.join("\n")}` : null;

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

  const lines = [
    `Title: ${source.title}`,
    // Beside the title rather than at the end, where fitting the pack would cut
    // it first. The model should weigh a silence from this source as possibly
    // a gap in the read rather than a gap in the literature.
    // A card cut by section names what it skipped; one cut from the start and
    // end, or from before parts were stored, keeps the older sentence. Never
    // longer than that sentence, so packs do not grow.
    source.cardPartialRead
      ? card.readParts
        ? partialReadPackNote(
            { readParts: card.readParts, skippedParts: card.skippedParts },
            START_END_READ_NOTE.length,
          )
        : START_END_READ_NOTE
      : null,
    source.year ? `Year: ${source.year}` : null,
    source.publication ? `Venue: ${source.publication}` : null,
    card.objective ? `Objective: ${card.objective}` : null,
    method ? `Method: ${method}` : null,
    findingsBlock,
    card.limitations.length > 0
      ? `Stated limitations: ${card.limitations.join("; ")}`
      : null,
    card.relevanceToQuestion
      ? `Relevance to the question: ${card.relevanceToQuestion}`
      : null,
  ]
    .filter((line): line is string => line !== null);

  // Offsets are recorded where the lines are built, never recovered from the
  // text: a claim may itself contain newlines or a leading "- ".
  const findingStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    if (line === findingsBlock) {
      let at = offset + "Findings:\n".length;
      for (const findingLine of findingLines) {
        findingStarts.push(at);
        at += findingLine.length + 1;
      }
    }
    offset += line.length + 1;
  }

  return {
    text: lines.join("\n"),
    findingStarts,
    findingIds: card.findings.map((finding) => finding.id),
  };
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
  options: { onlyIds?: readonly string[] } = {},
): Promise<SourcePackResult> {
  const result = packFromSources(await loadProjectSourceRows(userId, projectId));

  return options.onlyIds ? restrictPack(result, options.onlyIds) : result;
}

/** The project's rows, owner-scoped, for callers that need them beside the pack. */
export async function loadProjectSourceRows(userId: string, projectId: string) {
  return prisma.researchSource.findMany({
    where: { projectId, userId },
    orderBy: { position: "asc" },
    select: packSourceSelect,
  });
}

/**
 * The same pack, kept to the given papers, in the given order.
 *
 * Each kept paper's text, finding ids and finding offsets are carried over
 * untouched: a card is rendered once, against the budget the *whole* pack
 * needed, so a smaller set never makes one longer. Only `index` is renumbered
 * 1..k, and `pack` and `sourceIds` are rebuilt to describe what is left. An id
 * that is not in the pack is ignored; `excluded` and `rows` are unchanged.
 */
export function restrictPack(
  result: SourcePackResult,
  ids: readonly string[],
): SourcePackResult {
  const byId = new Map(result.packed.map((entry) => [entry.id, entry]));
  const packed = [...new Set(ids)]
    .map((id) => byId.get(id))
    .filter((entry): entry is PackedSource => entry !== undefined)
    .map((entry, index) => ({ ...entry, index: index + 1 }));

  return {
    ...result,
    packed,
    pack: buildSourcePack(packed),
    sourceIds: packed.map((entry) => entry.id),
  };
}

export type SectionPackResult = SourcePackResult & {
  /**
   * Sources assigned to the section, qualifying or not. Zero and "assigned but
   * none qualify" are different things to tell a student, and `packed` alone
   * cannot say which.
   */
  assignedCount: number;
};

/**
 * Assemble the pack for one section: only the sources assigned to it (#108).
 *
 * The builder behind "Write/Regenerate this brief", and the one R5-4's
 * section-scoped drafts reuse. Same tier filter, cap, budget and exclusion
 * naming as the project pack, because it is the same code past the query.
 * Numbered from [S1] within the section, so a section brief's markers resolve
 * against its own `packSourceIds` and not the project's numbering.
 *
 * Takes a section id rather than source ids, for `assembleSourcePack`'s reason:
 * nothing a client sends can name a source into the pack. Both the source and
 * the section are filtered on `userId` directly, and on the project, so a
 * section id from another project or another student matches nothing.
 *
 * An unassigned project source is not in `excluded`. It was not left out of
 * this pack; it was never part of what the section asked for.
 */
export async function assembleSectionPack(
  userId: string,
  projectId: string,
  sectionId: string,
): Promise<SectionPackResult> {
  const sources = await prisma.researchSource.findMany({
    where: {
      projectId,
      userId,
      // The section's own sources, or a chapter's: the sources of its parts
      // (piece 2a). A part has no parts, so this is unchanged for a part.
      sections: {
        some: { projectId, userId, OR: [{ id: sectionId }, { parentId: sectionId }] },
      },
    },
    orderBy: { position: "asc" },
    select: packSourceSelect,
  });

  return { ...packFromSources(sources), assignedCount: sources.length };
}

/** Everything past the query, shared by the project and section packs. */
export function packFromSources(
  sources: Awaited<
    ReturnType<
      typeof prisma.researchSource.findMany<{ select: typeof packSourceSelect }>
    >
  >,
): SourcePackResult {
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

  const cards = inScope.map(renderCard);
  const allocations = allocateBudget(
    cards.map((card) => card.text.length),
    PACK_TEXT_BUDGET,
  );

  const packed: PackedSource[] = inScope.map((source, index) => {
    const card = cards[index];
    const cut = card.text.length > allocations[index];
    const text = cut
      ? `${card.text.slice(0, allocations[index])}\n[This card was truncated to fit the pack.]`
      : card.text;
    // A finding survives a cut only when its "- " marker is inside it, so a
    // cut that drops trailing findings drops their ids too.
    const kept = cut
      ? card.findingStarts.filter((start) => start + 2 <= allocations[index]).length
      : card.findingStarts.length;

    return {
      index: index + 1,
      id: source.id,
      title: source.title,
      text,
      findingIds: card.findingIds.slice(0, kept),
      findingStarts: card.findingStarts.slice(0, kept),
    };
  });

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

/**
 * The pack as the prompt sees it: numbered, delimited, nothing else.
 *
 * `numberFindings` is the chat only: each finding line starts with the label
 * to cite it by, `[S2.3] `, so the model has only to copy it. Numbers follow
 * the recorded finding offsets, never the text's line structure, so a claim
 * containing newlines cannot shift them.
 * Every other caller keeps the bullet form.
 */
export function renderPack(
  packed: PackedSource[],
  options: {
    numberFindings?: boolean;
    /**
     * One extra line per source id, shown right under its header. Added after
     * the finding markers are rewritten (their offsets are into `text`) and
     * outside the card budget, so a card's own text is the same with or
     * without it. The chat's alone.
     */
    headerLines?: ReadonlyMap<string, string>;
  } = {},
): string {
  return packed
    .map((source) => {
      let text = source.text;
      if (options.numberFindings && source.findingStarts) {
        // From the end, so earlier offsets stay valid as the marker grows.
        for (let number = source.findingStarts.length; number > 0; number -= 1) {
          const at = source.findingStarts[number - 1];
          text = `${text.slice(0, at)}[S${source.index}.${number}] ${text.slice(at + 2)}`;
        }
      }
      const header = options.headerLines?.get(source.id);
      return `=== [S${source.index}] ===\n${header ? `${header}\n` : ""}${text}`;
    })
    .join("\n\n");
}

// --- Pre-flight: does this prompt fit one request to this provider? ---------

/**
 * A pack that will not fit, and what would.
 *
 * `maxSources` is the number of cards that *would* fit, derived from the
 * average card actually in this pack rather than from a nominal card size. That
 * matters because card sizes vary by several hundred characters — a figure
 * derived from an assumed size would tell a student to drop to a count that
 * still does not fit.
 */
export type PackTooLarge = {
  /** The provider's per-request ceiling, in tokens. */
  limitTokens: number;
  /** What this prompt is estimated to cost, in tokens. */
  estimatedTokens: number;
  /** How many of these cards would fit. May be 0. */
  maxSources: number;
  /** How many were in the prompt. */
  sourceCount: number;
};

/**
 * Whether a built prompt fits one request to a provider, or null when it does.
 *
 * **Why this exists at all.** `maxRequestTokens` was honoured only in
 * `source-cards.ts`, so an over-budget synthesis or outline prompt was sent,
 * rejected, recorded as a generic attempt failure, and the chain fell through —
 * leaving the student with no statement that the request was too large and no
 * hint that reducing the source count is the one action that fixes it (#105).
 *
 * **Why it refuses rather than trims.** `source-cards.ts` can shrink a paper and
 * ask again, because the middle of a paper is the least load-bearing part of it.
 * A pack has no equivalent: every card is a source the analysis is supposed to
 * see, and quietly dropping one would change the answer while looking like a
 * success. So the honest outcomes are to send it or to say how many would fit.
 *
 * A provider with no ceiling (`null`) always fits — this narrows nothing that
 * works today.
 *
 * The estimate is `promptCharBudget`'s, which is deliberately conservative: at
 * 3.5 characters per token against a measured 3.96-4.28, a prompt this says
 * will not fit is genuinely close to the ceiling rather than comfortably under
 * it. Erring this way costs a student a refusal they could perhaps have
 * squeezed past; erring the other way costs them the opaque fall-through this
 * check exists to remove.
 */
export function checkPackFits(input: {
  /** The prompt as it would be sent, pack included. */
  promptChars: number;
  /** The same prompt built with an empty pack — everything that is not a card. */
  overheadChars: number;
  sourceCount: number;
  maxRequestTokens: number | null | undefined;
}): PackTooLarge | null {
  if (!input.maxRequestTokens) {
    return null;
  }

  const budget = promptCharBudget(input.maxRequestTokens);

  if (input.promptChars <= budget) {
    return null;
  }

  const packChars = Math.max(0, input.promptChars - input.overheadChars);
  const perCard = input.sourceCount > 0 ? packChars / input.sourceCount : 0;
  const roomForCards = Math.max(0, budget - input.overheadChars);

  return {
    limitTokens: input.maxRequestTokens,
    estimatedTokens: estimatePromptTokens(input.promptChars),
    // Floored: a fractional card is a card that does not fit.
    maxSources: perCard > 0 ? Math.floor(roomForCards / perCard) : 0,
    sourceCount: input.sourceCount,
  };
}

/**
 * The refusal a provider gets instead of a doomed request.
 *
 * Shaped as a `ProviderRequestError` with `kind: "too_large"` so it travels the
 * path the card path's refusal already travels: `describeOne` renders the limit
 * and the requested size, and `providerChainError` raises its `tooLarge` flag.
 * Nothing new had to be taught to `provider-errors.ts`.
 */
export function packTooLargeError(
  providerLabel: string,
  fit: PackTooLarge,
): ProviderRequestError {
  return new ProviderRequestError(
    providerLabel,
    `${providerLabel} cannot take ${fit.sourceCount} sources in one request.`,
    {
      kind: "too_large",
      status: null,
      retryAfterSeconds: null,
      tokenLimit: fit.limitTokens,
      requestedTokens: fit.estimatedTokens,
    },
  );
}

/**
 * What to tell a student when no configured provider can take the pack.
 *
 * Built here rather than in `provider-errors.ts` because only this layer knows
 * what a "source" is, and "reduce to N sources" is the entire value of the
 * message. Plain prose with no markdown: the form states render this straight
 * into a paragraph, so asterisks would reach the student as asterisks.
 *
 * `maxSources` of 0 is a different sentence, because telling someone to reduce
 * to zero sources tells them nothing — at that point the cards themselves are
 * the problem.
 *
 * A `ProviderChainError` rather than a new error class: it already extends
 * `PublicError`, so `getErrorMessage` surfaces the message verbatim, and it
 * already carries the `tooLarge` flag any caller would want to branch on.
 * `transient: false` is the honest value — waiting cannot make a prompt smaller.
 */
export function packTooLargeChainError(
  fit: PackTooLarge,
  subject: string,
): ProviderChainError {
  const limit = fit.limitTokens.toLocaleString("en-US");
  const estimated = fit.estimatedTokens.toLocaleString("en-US");

  const message =
    fit.maxSources <= 0
      ? `Your sources are too large to ${subject} on the free AI tier — one source card alone exceeds the ${limit}-token limit per request. Nothing was saved, and waiting will not change it. Shortening the cards, or adding a paid provider key, is what would.`
      : `${fit.sourceCount} sources are too large to ${subject} in one request on the free AI tier — about ${estimated} tokens against a ${limit}-token limit. Nothing was saved, and waiting will not change it. Reduce to ${fit.maxSources} ${fit.maxSources === 1 ? "source" : "sources"} by reordering so the ones you want come first and marking the rest excluded, or add a paid provider key.`;

  return new ProviderChainError(message, {
    transient: false,
    retryAfterSeconds: null,
    tooLarge: true,
    misconfigured: false,
  });
}

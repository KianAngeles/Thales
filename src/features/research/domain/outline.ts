import {
  guidancePointViolations,
  isDecisionQuestion,
  type GuidancePoint,
} from "@/src/features/research/domain/advice-mood";
import {
  readClaims,
  type GapAnalysis,
  type SynthesisClaim,
  type ThemeMap,
} from "@/src/features/research/domain/synthesis";

// The shape of a section brief, and a safe reader for the Json it is stored in.
//
// Client-safe: this describes a shape, not a secret, so the board and the
// server validate against one definition rather than two that drift.
//
// ---------------------------------------------------------------------------
// **This type is where R4's grounding separation is enforced.**
// ---------------------------------------------------------------------------
//
// R4 is the first phase with mixed grounding (`grounding-and-citations.md` §3),
// and the rule is that structural guidance is `ADVICE` while anything about
// what the literature says is `PROJECT`-grounded, carries `[Sn]` markers, and
// goes through the citation validator. **A brief must never assert a finding
// without a marker.**
//
// A prompt instruction cannot hold that line — §8 exists because prompt-only
// citation control fails silently, and R3-19 found the one field that skipped
// the validator had shipped with no backstop at all. So the separation is in
// the *type*, not in the wording of a prompt:
//
// - `purpose` and `avoid` are copied from `templates.ts` constants. **No model
//   writes them.** They are true of any paper in any field, which is what makes
//   them safe to state without a citation.
// - `argument` is model-written but structural: what this section has to
//   establish for the paper's logic to hold. It is prose, so it goes through
//   `validateProse` and rule 5 applies.
// - `literaturePoints` is the only place a claim about the student's sources may
//   live, and it is **not a string**. It is `SynthesisClaim[]`, the same shape
//   synthesis uses, so every entry carries resolved `sourceIds` and a `kind`
//   the validator sets. An unanchored sentence cannot be stored as a finding
//   here — it is demoted to `interpretation` and rendered as one.
//
// The consequence worth stating: there is no free-text field on a brief where a
// literature claim can hide. A model that wants to say "the studies disagree
// about X" has to put it in `literaturePoints` with markers, or say it in
// `argument` where it reads as structure and carries no authority.

/**
 * Process guidance for the methodology section — R4-12, reshaped for #107.
 *
 * Every field is `ADVICE` level: how a sampling frame works, what validating an
 * instrument means, which ethical safeguards a study involving people needs.
 * None of it is a claim about the student's field or their literature, and §3
 * names `ADVICE` as the level most likely to drift into confident
 * field-specific assertions — so these still pass through the validator for
 * rule 5, and the UI labels them as process guidance rather than findings.
 *
 * **Each field was a `string` until #107, and that was the defect.** A flat
 * string can hold "Choose a sampling method" or "A convenience sampling method
 * will be employed" equally well; they are the same type, the same length, and
 * the same shape, so nothing but a human reading the output could tell them
 * apart. `GuidancePoint` splits the field into the parts an instruction
 * actually has — the question, what to weigh, what the answer must survive —
 * and none of the three is a place to put an answer.
 *
 * Each field is nullable rather than the object being all-or-nothing: guidance
 * that decides for the student in `sampling` says nothing about `ethics`, and
 * dropping four good points to punish one is not the trade to make.
 */
export type MethodologyGuidance = {
  design: GuidancePoint | null;
  sampling: GuidancePoint | null;
  instrument: GuidancePoint | null;
  analysis: GuidancePoint | null;
  ethics: GuidancePoint | null;
};

/** The five fields, in the order the panel renders them. */
export const METHODOLOGY_FIELD_KEYS = [
  "design",
  "sampling",
  "instrument",
  "analysis",
  "ethics",
] as const;

export type MethodologyField = (typeof METHODOLOGY_FIELD_KEYS)[number];

/** What a brief was allowed to draw on. See `SectionBrief.scope`. */
export type BriefScope = "project" | "section";

/** Why a brief is structural only. See `SectionBrief.genericReason`. */
export type GenericReason = "no-synthesis" | "no-section-sources";

export type SectionBrief = {
  /**
   * What this section must accomplish. `ADVICE`, copied from the template —
   * never generated, so it cannot drift.
   */
  purpose: string;
  /** What belongs elsewhere. `ADVICE`, copied from the template. */
  avoid: string;
  /**
   * The argument this section has to land, in the paper's own terms.
   *
   * Model-written and structural. Validated as prose: rule 5 applies, and a
   * resolvable `[Sn]` is kept so the UI renders it as a source chip.
   */
  argument: string;
  /**
   * What the collected literature contributes to this section.
   *
   * The `PROJECT`-grounded half, and the only one. Claims, not prose — see the
   * note at the top of this file.
   */
  literaturePoints: SynthesisClaim[];
  /**
   * Methodology guidance, on the methodology section only. Null everywhere
   * else rather than empty strings, so "this section has no guidance" and "the
   * guidance came back blank" stay distinguishable.
   */
  methodology: MethodologyGuidance | null;
  /**
   * Whether this brief was generated without a synthesis to draw on.
   *
   * Set at generation and carried into the UI, which says so. Roadmap §7 allows
   * generating before synthesis and requires the banner; a brief that was
   * generic and did not admit it would be the more misleading of the two.
   */
  generic: boolean;
  /**
   * Why a generic brief is generic, or null when it is grounded.
   *
   * Two causes with two different remedies, so the banner has to know which:
   * no synthesis yet (synthesise, then regenerate), or a section-scoped brief
   * with no qualifying source assigned to the section (assign one, then
   * regenerate). A row stored before #108 can only have been the first.
   */
  genericReason: GenericReason | null;
  /**
   * What this brief was allowed to draw on (#108).
   *
   * `"section"`: "Write/Regenerate this brief", only the sources assigned to
   * this section. `"project"`: "Write/Regenerate all briefs", the whole
   * project pack, because keeping sections from overlapping needs the whole
   * paper in view. Recorded because a student reading a brief needs to know
   * which of the two produced it, and the two buttons look alike.
   */
  scope: BriefScope;
  /**
   * The pack this brief was generated against, in the order it was numbered.
   *
   * **This is what makes an `[Sn]` in `argument` still resolvable a month
   * later.** The validator deliberately *keeps* a marker that resolves, so the
   * UI can render it as a clickable source chip — and `[S3]` is a position in a
   * prompt, not an id. `ResearchArtifact` has a `sourceIds` column for exactly
   * this; a section does not, so the brief carries its own copy.
   *
   * Without it, R4 would repeat the defect the R3-19 pass found: prose
   * containing markers rendered as plain text, showing the student a literal
   * "[S3]" — a reference with no way to follow it. See
   * `grounding-and-citations.md` §8a, trap 2.
   */
  packSourceIds: string[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return null;
  }

  return value as Record<string, unknown>;
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * One guidance point from a stored value, or null if it may not stand.
 *
 * **The mood check runs at read time, not only at write time.** A row reaches
 * here from three directions and only one of them went through the generator:
 * a brief written before #107 existed, a row hand-edited in the database, and
 * a fresh generation. Checking here covers all three from one place, and costs
 * a handful of regexes on a render.
 *
 * ## The legacy shape
 *
 * Every brief generated before #107 stored a flat `string` per field, and by
 * the issue's own evidence some of those strings are Run 1 — a student's
 * methodology decided for them, sitting in a database today. Two bad options
 * and one good one:
 *
 * - Drop all legacy guidance. Safe, and throws away advice that was correct
 *   for the large majority of rows, at a cost the student pays in credits to
 *   regenerate.
 * - Keep all legacy guidance. Ships #107 to everyone who already has an
 *   outline.
 * - **Read it through the same check.** Advisory text survives as a
 *   consideration; text that decides for the student does not. That is #107's
 *   remedy applied backwards, for free, with no AI call.
 *
 * A migrated point gets an empty `decision`. Synthesising a question for it
 * would be putting words in the model's mouth a month after the run, and the
 * panel renders an absent question as absent.
 *
 * ## `requireDecision`
 *
 * Which is exactly what a **fresh** response may not do, so the generator
 * passes `requireDecision: true` and this default is the legacy one. The two
 * callers are asking different questions: a stored row asks "may what is here
 * stand", where a missing question is a fact about when the row was written; a
 * response asks "does this meet the contract", where a missing question is a
 * skipped layer 1. Reading both with the legacy answer let a generated point
 * with no question through (#112 review, P2).
 */
export function readGuidancePoint(
  value: unknown,
  label: string,
  options: { requireDecision?: boolean } = {},
): GuidancePoint | null {
  const record = asRecord(value);

  const point: GuidancePoint =
    record === null
      ? // The pre-#107 shape: one flat string, promoted to the one slot that
        // cannot hold a decision.
        {
          decision: "",
          considerations: typeof value === "string" ? [readText(value)] : [],
          justifyAgainst: "",
        }
      : {
          decision: readText(record.decision),
          considerations: Array.isArray(record.considerations)
            ? record.considerations
                .map((entry) => readText(entry))
                .filter((entry) => entry.length > 0)
            : [],
          justifyAgainst: readText(record.justifyAgainst),
        };

  point.considerations = point.considerations.filter(
    (entry) => entry.length > 0,
  );

  const empty =
    point.decision.length === 0 &&
    point.considerations.length === 0 &&
    point.justifyAgainst.length === 0;

  if (empty) {
    return null;
  }

  // Layer 1, for guidance being generated now. `guidancePointViolations` asks
  // whether what is present may stand, which is the right question of a
  // migrated row — it has no question, never will, and its advisory text is
  // still worth keeping. It is the wrong question of a fresh response, where a
  // blank `decision` is a point that skipped the enforced half of the contract
  // and would render as a decision panel with no decision in it.
  if (options.requireDecision && !isDecisionQuestion(point.decision)) {
    return null;
  }

  // The boundary. A point that decides for the student is dropped rather than
  // stored — `testing.md` §6b, and the same failure direction `supportingRows()`
  // had to get right: a missing line of advice costs less than a decision made
  // for them under a badge saying it is not one.
  return guidancePointViolations(point, label).length === 0 ? point : null;
}

/**
 * Methodology guidance from a stored row, or null.
 *
 * Null unless at least one field survives: an object of five empty or rejected
 * points would render as five empty headings, which reads as a broken panel
 * rather than as an absent one.
 */
export function readMethodologyGuidance(
  value: unknown,
): MethodologyGuidance | null {
  const record = asRecord(value);

  if (!record) {
    return null;
  }

  const guidance = Object.fromEntries(
    METHODOLOGY_FIELD_KEYS.map((key) => [
      key,
      readGuidancePoint(record[key], key),
    ]),
  ) as MethodologyGuidance;

  return Object.values(guidance).some((entry) => entry !== null)
    ? guidance
    : null;
}

/**
 * A stored brief, or null when there is nothing readable.
 *
 * The `readProgressEventMetadata` contract: a malformed, truncated or
 * wrong-typed row yields a typed default and never throws. A section whose
 * brief row is garbage renders as a section without a brief, which is a state
 * the board already has to handle.
 *
 * `generic` defaults to **true** for an unreadable row. The safe direction is
 * the one that admits more: a generic brief presented as grounded is a student
 * trusting structure that nothing backs, and the reverse only shows a banner
 * they can ignore.
 */
export function readSectionBrief(value: unknown): SectionBrief | null {
  const record = asRecord(value);

  if (!record) {
    return null;
  }

  const generic = record.generic === false ? false : true;

  const brief: SectionBrief = {
    purpose: readText(record.purpose),
    avoid: readText(record.avoid),
    argument: readText(record.argument),
    literaturePoints: readClaims(record.literaturePoints),
    methodology: readMethodologyGuidance(record.methodology),
    generic,
    // A generic row with no reason predates #108, when the only way to be
    // generic was to have no synthesis.
    genericReason: !generic
      ? null
      : record.genericReason === "no-section-sources"
        ? "no-section-sources"
        : "no-synthesis",
    // Every brief stored before #108 drew on the whole pack.
    scope: record.scope === "section" ? "section" : "project",
    packSourceIds: Array.isArray(record.packSourceIds)
      ? record.packSourceIds.filter(
          (entry): entry is string => typeof entry === "string",
        )
      : [],
  };

  return hasBriefContent(brief) ? brief : null;
}

/** Whether a brief has anything worth rendering. */
export function hasBriefContent(brief: SectionBrief): boolean {
  return (
    brief.purpose.length > 0 ||
    brief.avoid.length > 0 ||
    brief.argument.length > 0 ||
    brief.literaturePoints.length > 0 ||
    brief.methodology !== null
  );
}

/**
 * The literature points on a brief that are actually anchored to a source.
 *
 * The distinction the UI renders: a `finding` carries chips a student can click
 * through, an `interpretation` is shown in a separate, labelled block and never
 * looks like a finding (§4).
 */
export function briefFindings(brief: SectionBrief): SynthesisClaim[] {
  return brief.literaturePoints.filter((claim) => claim.kind === "finding");
}

export function briefInterpretations(brief: SectionBrief): SynthesisClaim[] {
  return brief.literaturePoints.filter((claim) => claim.kind !== "finding");
}

// --- Assignment validity ---------------------------------------------------

/**
 * One section, as the assignment rules see it.
 *
 * Structural rather than the Prisma row, so these stay pure: the same check
 * runs in the action before a write and in the UI before enabling a control,
 * from one definition.
 */
export type AssignableSection = {
  id: string;
  projectId: string;
  userId: string;
};

export type AssignableSource = {
  id: string;
  projectId: string;
  userId: string;
};

/**
 * Why an assignment must be refused, or null when it may proceed.
 *
 * **Risk 9, made explicit.** A source belongs to a project, a section belongs
 * to a project, and neither fact implies the other belongs to the caller. This
 * returns a reason rather than a boolean so the action can log which of the
 * three checks failed — a cross-project attempt and a cross-user attempt are
 * different events, and only one of them is a bug in our own UI.
 *
 * This is a pure helper and **not** the security boundary: the queries in
 * `server/sections.ts` filter on `userId` in the `where` clause regardless, per
 * the codebase rule. Two checks rather than one, because the query says "you
 * may not write this" and this says "and here is why", and a student deserves
 * the second.
 */
export function assignmentRefusal(
  section: AssignableSection | null,
  source: AssignableSource | null,
): string | null {
  if (!section) {
    return "That section could not be found.";
  }

  if (!source) {
    return "That source could not be found.";
  }

  // Checked before the project comparison: a mismatch here means one of the two
  // rows is not the caller's at all, which is a different thing from a student
  // muddling two of their own papers.
  if (section.userId !== source.userId) {
    return "That source and that section do not belong to the same account.";
  }

  if (section.projectId !== source.projectId) {
    return "A source can only be assigned to a section of the same project.";
  }

  return null;
}

/** Whether a section has any source behind it — the unsupported-section flag. */
export function isUnsupported(section: { sourceIds: string[] }): boolean {
  return section.sourceIds.length === 0;
}

/**
 * Sources assigned to no section at all.
 *
 * The other half of the same warning. A source nobody planned to use is not an
 * error — it may be background reading — so this names them and the UI flags
 * them inline rather than blocking anything.
 */
export function unassignedSourceIds(
  sourceIds: string[],
  sections: Array<{ sourceIds: string[] }>,
): string[] {
  const assigned = new Set(
    sections.flatMap((section) => section.sourceIds),
  );

  return sourceIds.filter((id) => !assigned.has(id));
}

/**
 * The board's word-target line: the sum of the targets, and how many sections
 * have none.
 *
 * A student can clear a target, and a cleared section adds to the section count
 * and nothing to the words. Summing over it without saying so reads as "every
 * section is accounted for" when one is not, so the count of untargeted
 * sections travels with the total.
 */
export function wordTargetSummary(
  sections: Array<{ wordTarget: number | null }>,
): { total: number; untargeted: number } {
  return sections.reduce(
    (summary, section) =>
      section.wordTarget === null
        ? { ...summary, untargeted: summary.untargeted + 1 }
        : { ...summary, total: summary.total + section.wordTarget },
    { total: 0, untargeted: 0 },
  );
}

/**
 * Whether the order of a list of sections is contiguous from zero.
 *
 * `data-model.md` §6 puts this in the action layer rather than in a CHECK,
 * because a gap is a UI bug rather than a falsehood taught to a student. This is
 * the assertion that lets a test say so.
 */
export function ordersAreContiguous(orders: number[]): boolean {
  return orders.every((order, index) => order === index);
}

// --- The synthesis digest --------------------------------------------------

/**
 * The synthesis, rendered for the outline prompt.
 *
 * **Markers, not names.** The stored artifacts carry resolved source *ids*,
 * because that is what the validator turned `[Sn]` into at synthesis time. The
 * outline prompt numbers its pack afresh, and the two numberings are not
 * guaranteed to agree — a source excluded from this pack shifts every index
 * after it. So each claim's ids are mapped back through the *current* pack's
 * numbering, and a claim whose source is not in this pack is dropped from the
 * digest entirely.
 *
 * That last part matters more than it looks. Feeding a model a finding it cannot
 * cite is an invitation to cite it anyway, by name — which is the one thing rule
 * 5 exists to catch, arriving through context we supplied ourselves.
 *
 * Pure, so a test can assert the renumbering without a database or a provider.
 */
export function buildSynthesisDigest(
  themeMap: ThemeMap,
  gapAnalysis: GapAnalysis,
  /** Source id → this pack's 1-based index. Ids absent from it are out of scope. */
  packIndexById: Map<string, number>,
  options: {
    /**
     * Drop a claim that cites any source outside the pack, rather than
     * trimming its markers to the ones inside.
     *
     * For a section-scoped pack (#108). Trimming "the two studies disagree
     * [S1] [S7]" to "[S1]" hands the model a cross-paper claim attributed to
     * one paper, and nothing downstream can see it: [S1] resolves, so the
     * citation validator passes it. The whole-project pack keeps trimming,
     * because there only an over-cap or excluded source is ever missing.
     */
    requireEverySource?: boolean;
  } = {},
): string {
  function markers(claim: SynthesisClaim): string | null {
    if (
      options.requireEverySource &&
      claim.sourceIds.some((id) => !packIndexById.has(id))
    ) {
      return null;
    }

    const indices = claim.sourceIds
      .map((id) => packIndexById.get(id))
      .filter((index): index is number => index !== undefined)
      .sort((a, b) => a - b);

    // An interpretation carries no source by definition, and passing it on as
    // context would launder it into the briefs as though it were grounded.
    if (indices.length === 0) {
      return null;
    }

    return indices.map((index) => `[S${index}]`).join(" ");
  }

  function renderClaims(claims: SynthesisClaim[]): string[] {
    return claims
      .map((claim) => {
        const cited = markers(claim);

        return cited ? `  - ${claim.text} ${cited}` : null;
      })
      .filter((line): line is string => line !== null);
  }

  const lines: string[] = [];

  for (const theme of themeMap.themes) {
    const claims = renderClaims(theme.claims);

    if (claims.length > 0) {
      lines.push(`Theme: ${theme.name}`, ...claims);
    }
  }

  const gaps = renderClaims(gapAnalysis.gaps);

  if (gaps.length > 0) {
    lines.push("Gaps in the literature:", ...gaps);
  }

  return lines.join("\n");
}

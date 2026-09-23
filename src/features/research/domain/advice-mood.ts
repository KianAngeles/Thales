// The ADVICE-level boundary between advising a student and deciding for them.
//
// ---------------------------------------------------------------------------
// **One definition, for every feature that generates ADVICE-level prose.**
// ---------------------------------------------------------------------------
//
// R4 has one such surface (methodology guidance). R5 has many more, and the
// reason this is a module rather than a block inside `server/outline.ts` is
// that a boundary re-implemented per feature is a boundary that holds in some
// features and not others — which is indistinguishable, from the student's
// side, from not having one.
//
// The prompt wording and the check live here **together**, deliberately. The
// R3-19 pass found a validator whose own docstring promised something the code
// had stopped doing (`grounding-and-citations.md` §8a, trap 1). A prompt that
// asks for one thing while a check enforces another is the same failure with
// two files instead of one: `ADVICE_MOOD_RULES` is what the model is told, and
// the functions below are what is enforced, and they are edited together or
// not at all.
//
// ## Why this exists
//
// Issue #107. The same project and the same inputs produced, on one run:
//
//     "The study design will be correlational…"
//     "A convenience sampling method will be employed…"
//
// and on the next:
//
//     "Choose a research design (e.g., cross-sectional, correlational)…"
//     "Select a sampling method…"
//
// The second is what the feature promises. The first hands a student their
// methodology decisions already made, underneath a panel that says in so many
// words *not a decision made for you*.
//
// Nothing in the pipeline could tell them apart. Both are well-formed JSON,
// fill every required field, pass `validateProse`, carry no citation for the
// author-year backstop to catch, and render without a warning. R4's grounding
// separation is structural and holds — `purpose` and `avoid` are template
// constants, `literaturePoints` is typed as validated claims — but *inside* an
// `ADVICE` field the difference between advising and deciding is grammatical
// mood, and no type expresses mood.
//
// ## What is enforced, and what is only detected
//
// Two layers, and they are not equally strong. Saying which is which matters,
// because `testing.md` §6b is explicit that a heuristic dressed up as an
// enforcement is worse than an admitted gap.
//
//  1. **A format contract, enforced.** `GuidancePoint.decision` must be a
//     question. A question cannot state a decision as already made, so this is
//     not pattern-matching against bad phrasing — it is a shape the violation
//     cannot take. This is why the type changed rather than only gaining a
//     check: on the old flat `string` field, "Choose a design" and "The design
//     will be correlational" were the same shape, and there was nothing for a
//     contract to bite on.
//
//  2. **A commitment-language check, detected.** The other fields are prose and
//     have to stay prose, so they get a heuristic. It is written to fail in the
//     safe direction and is a backstop, not the boundary.
//
// ## The rule behind layer 2
//
// **Two independent signals have to agree before anything is rejected**: the
// sentence commits to a choice, *and* it does not address the student. Either
// alone is far too broad. "Consider whether your instrument will be valid
// across both age groups" contains a future commitment and is perfectly good
// advice; "Select a sampling method" addresses the student and commits to
// nothing. Only the conjunction — a settled choice stated to nobody — is the
// report voice that #107 is about.
//
// ### What "addresses the student" is not
//
// It is not the presence of "you" or "your". That was the first version of
// this check and it left the boundary open at exactly the point it was built
// to close: "Your study will use convenience sampling" trips a commitment
// pattern, contains a second person, and was therefore *stored* — #107's Run 1
// with a possessive bolted to the front (#112 review, P1).
//
// A sentence whose committed subject is the student's study is talking
// **about** them, not **to** them. So the second person rescues a commitment
// only where it is not what was committed, and an imperative opener — a
// sentence that begins by telling the student to do something — settles it
// outright, whatever its subordinate clauses say.
//
// A question is exempt before either test runs. Layer 1's reasoning applies
// here too: a question cannot state a decision as already made, so "Which
// sampling method will be defensible given the population?" is the feature
// working, not a commitment (#112 review, P2).
//
// That conjunction is also why this is not fixture-tuning. A single
// `/will be/` test would pass #107's two runs and catch almost nothing else,
// which is exactly the shape of failure `testing.md` §3a records: a rule that
// looks discriminating because the fixtures were conveniently distinct.

/** A guidance field that decided something, and the phrase that gave it away. */
export type MoodViolation = {
  /** Dotted path, e.g. `sampling.considerations`. Goes straight into a log. */
  field: string;
  phrase: string;
};

/**
 * One decision a student has to make, and what they need in order to make it.
 *
 * **The shape is the enforcement.** A flat string can hold either mood; this
 * cannot hold "the design will be correlational" anywhere without it being
 * obviously in the wrong slot — `decision` is a question, `considerations` are
 * what to weigh, and `justifyAgainst` is what the answer must survive. None of
 * the three is a place to put an answer.
 */
export type GuidancePoint = {
  /**
   * The decision, phrased as a question the student answers.
   *
   * Enforced by `isDecisionQuestion`. See layer 1 above.
   */
  decision: string;
  /** What to weigh in answering it. */
  considerations: string[];
  /** What their answer has to stand up to when someone pushes back. */
  justifyAgainst: string;
};

/**
 * What the model is told. The other half of what is enforced below.
 *
 * Exported as lines rather than a paragraph so a caller can splice them into a
 * prompt beside its own rules, which is how `server/outline.ts` uses them and
 * how R5 is expected to.
 */
export const ADVICE_MOOD_RULES: string[] = [
  '- Guidance is addressed TO the student. Never make their decision for them, and never describe their study as though it were already designed.',
  '- "decision" must be a QUESTION they answer, ending in "?". Write "Which sampling method can you defend given who you can reach?", never "Use convenience sampling."',
  '- "considerations" and "justifyAgainst" are prose addressed to the student. Use "you" and "your", or begin with a verb they perform: Choose, Weigh, Decide, Check.',
  '- NEVER write "will be", "will be employed", "was conducted" or any phrasing that states what the study does, uses or found. That is the student\'s methodology chapter, not yours to write.',
  '- Correct: "Choose a research design (e.g., cross-sectional, correlational) that matches whether your question asks about association or change over time."',
  '- Wrong: "The study design will be correlational." Wrong: "A convenience sampling method will be employed."',
];

/**
 * The preamble for the one retry, when a first attempt decided for the student.
 *
 * Mirrors `STRICTER_PREFIX` in `server/outline.ts`, which does the same job for
 * the citation rule: the same chain asked more firmly, because a response in
 * the wrong mood is a prompt problem rather than a provider problem.
 */
export const ADVICE_MOOD_STRICT_PREFIX: string[] = [
  "IMPORTANT: a previous attempt was rejected because it decided the student's methodology for them instead of advising.",
  'Every "decision" is a question ending in "?". No sentence anywhere may say what the study will be, will use, or will do.',
  'Write "Choose a sampling method and say what it costs you", never "A convenience sampling method will be employed".',
];

/**
 * A settled choice: the study described as decided rather than to be decided.
 *
 * Future and past alike. The past tense is the same failure arriving as a
 * finished-paper voice — "a stratified sample was drawn" is no more the
 * student's decision to inherit than "will be drawn" is.
 */
const COMMITMENT_PATTERNS: RegExp[] = [
  /\b(?:will|shall)\s+be\b/i,
  /\b(?:will|shall)\s+(?:use|employ|adopt|apply|include|involve|follow|consist|utilise|utilize|calculate|measure|recruit|administer|collect|analyse|analyze|draw|sample|test|survey|interview|distribute|conduct)\b/i,
  /\b(?:is|are)\s+going\s+to\b/i,
  /\b(?:was|were)\s+(?:employed|used|adopted|calculated|selected|chosen|administered|conducted|applied|drawn|recruited|collected|analysed|analyzed|measured|distributed|surveyed|interviewed)\b/i,
  /\bthe\s+(?:study|research|researcher|researchers)\s+(?:uses|used|employs|employed|adopts|adopted|applies|applied)\b/i,
  /\bthis\s+(?:study|research|paper|thesis)\s+(?:uses|used|employs|employed|adopts|adopted)\b/i,
];

/** Second person — necessary evidence a sentence talks to the student, not sufficient. */
const SECOND_PERSON = /\b(?:you|your|yours|yourself)\b/i;

/**
 * How far back the subject of a commitment is looked for.
 *
 * Three words covers "your study", "your sampling method", "your chosen
 * design". Wider, and a subordinate clause ("you should think about whether
 * the sample") starts reading as the subject of a commitment it only precedes.
 */
const SUBJECT_WINDOW_WORDS = 3;

/**
 * Verbs that open an instruction to the student.
 *
 * A whitelist, and safe as one **because it can only rescue a sentence, never
 * condemn one**. Nothing is rejected for missing this list; a sentence reaches
 * it only after already tripping a commitment pattern, and the list decides
 * whether that commitment was addressed to the student or asserted at them. A
 * verb missing here costs at most one dropped line of advice, which is the
 * direction §6b says to fail in.
 */
const IMPERATIVE_OPENERS = new Set([
  "choose", "select", "decide", "outline", "define", "identify", "justify",
  "consider", "describe", "explain", "state", "weigh", "specify", "determine",
  "compare", "check", "name", "set", "plan", "document", "review", "assess",
  "ensure", "report", "pick", "list", "note", "think", "ask", "balance",
  "record", "confirm", "establish", "map", "draft", "start", "begin", "avoid",
  "prefer", "treat", "separate", "distinguish", "say", "show", "work", "make",
  "write", "keep", "expect", "remember", "watch", "read", "run", "pilot",
  "describe", "argue", "anticipate", "acknowledge", "count", "budget",
]);

/**
 * Split prose into sentences, conservatively.
 *
 * A break needs terminal punctuation, whitespace, and a capital after it. That
 * keeps "(e.g., cross-sectional, correlational)" in one piece — an abbreviation
 * split mid-clause would strip a sentence of the imperative that opened it and
 * turn good advice into a false positive.
 */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+(?=["'([]?[A-Z])/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/** A sentence that opens by telling the student to do something. */
function opensWithInstruction(sentence: string): boolean {
  const firstWord = sentence
    .replace(/^["'([\s]+/, "")
    .split(/[\s,.;:]+/)[0]
    ?.toLowerCase();

  return firstWord ? IMPERATIVE_OPENERS.has(firstWord) : false;
}

/**
 * A question, which asks rather than asserts.
 *
 * Layer 1's reasoning applied to layer 2: a question cannot state a decision as
 * already made, whatever verbs it contains. "Which sampling method will be
 * defensible given the population?" is the feature working, and it was being
 * charged a retry and then dropped for containing "will be" — the false
 * positive §6b says costs more than a miss.
 */
function isInterrogative(sentence: string): boolean {
  return sentence.trim().endsWith("?");
}

/**
 * Whether the student's study is what the commitment is *about*.
 *
 * The distinction the pronoun alone cannot make. "Your study will use
 * convenience sampling" is #107's Run 1 with a possessive bolted to the front:
 * the second person is the subject of the commitment, so the sentence talks
 * *about* the student rather than *to* them, and their methodology arrives
 * decided either way.
 */
function commitmentSubjectIsSecondPerson(
  sentence: string,
  matchIndex: number,
): boolean {
  // Back to the nearest clause break only: a second person on the far side of
  // a comma belongs to a different clause and is not this commitment's subject.
  const clause = sentence.slice(0, matchIndex).split(/[,;:—–(]/).pop() ?? "";

  return clause
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .slice(-SUBJECT_WINDOW_WORDS)
    .some((word) => SECOND_PERSON.test(word));
}

/**
 * Whether the sentence is addressed to the student rather than about them.
 *
 * Evaluated per commitment, because that is what the second person has to be
 * distinguished from. An imperative opener settles it outright — a sentence
 * that opens by telling the student to do something is an instruction however
 * its subordinate clauses read. Otherwise the second person rescues the
 * sentence only where it is not the thing being committed.
 */
function addressesStudent(sentence: string, matchIndex: number): boolean {
  if (opensWithInstruction(sentence)) {
    return true;
  }

  if (!SECOND_PERSON.test(sentence)) {
    return false;
  }

  return !commitmentSubjectIsSecondPerson(sentence, matchIndex);
}

/**
 * The phrases in `text` that decide for the student. Empty means it may stand.
 *
 * Returns the offending phrases rather than a boolean so a rejection can say
 * what tripped it — a log reading "rejected" teaches nobody which sentence to
 * look at, and #107 is a defect that only a human reading the output caught.
 */
export function decidingPhrases(text: string): string[] {
  if (typeof text !== "string" || text.trim().length === 0) {
    return [];
  }

  const found: string[] = [];

  for (const sentence of sentences(text)) {
    // A question asserts nothing, so nothing in it can be a settled choice.
    if (isInterrogative(sentence)) {
      continue;
    }

    for (const pattern of COMMITMENT_PATTERNS) {
      // Both signals, and in this order: the cheap test first, and the rescue
      // only for a sentence that already looks like a commitment.
      const match = pattern.exec(sentence);

      if (match === null || addressesStudent(sentence, match.index)) {
        continue;
      }

      found.push(match[0]);
    }
  }

  return found;
}

/**
 * Whether the text is a question the student answers — layer 1.
 *
 * Deliberately the whole of the contract. Anything more (does it begin with a
 * question word, is it open rather than yes/no) would be a heuristic wearing
 * the clothes of a contract, and the point of this layer is that it is not one.
 */
export function isDecisionQuestion(text: string): boolean {
  const trimmed = typeof text === "string" ? text.trim() : "";

  return trimmed.length > 1 && trimmed.endsWith("?");
}

/**
 * Everything wrong with one guidance point, or an empty list.
 *
 * `label` names the field in the caller's own terms (`sampling`, `design`) so
 * the returned paths read as `sampling.considerations` in a log without the
 * caller having to rebuild them.
 *
 * An empty `decision` is not a violation here — a point with nothing in it is
 * handled by the reader, which drops it. This function answers "is what is
 * here allowed to stand", not "is it complete".
 */
export function guidancePointViolations(
  point: GuidancePoint,
  label: string,
): MoodViolation[] {
  const violations: MoodViolation[] = [];
  const decision = typeof point.decision === "string" ? point.decision.trim() : "";

  if (decision.length > 0 && !isDecisionQuestion(decision)) {
    violations.push({
      field: `${label}.decision`,
      // Truncated: this reaches a log line, and a whole paragraph there buries
      // the next entry.
      phrase: decision.slice(0, 80),
    });
  }

  for (const phrase of decidingPhrases(decision)) {
    violations.push({ field: `${label}.decision`, phrase });
  }

  for (const consideration of point.considerations ?? []) {
    for (const phrase of decidingPhrases(consideration)) {
      violations.push({ field: `${label}.considerations`, phrase });
    }
  }

  for (const phrase of decidingPhrases(point.justifyAgainst ?? "")) {
    violations.push({ field: `${label}.justifyAgainst`, phrase });
  }

  return violations;
}

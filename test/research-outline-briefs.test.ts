import { beforeEach, describe, expect, it, vi } from "vitest";

// R4's brief generation: the one AI call, and the grounding separation it has to
// hold.
//
// **This is the file that matters most in R4.** §3 makes R4 the first phase with
// mixed grounding, and the risk is not that a brief is unhelpful — it is that a
// structural field quietly carries an empirical claim about the student's field
// with nothing behind it. The R3-19 pass found exactly that failure shipped in
// synthesis: two fields skipped the validator and rule 5 was never consulted on
// them (`grounding-and-citations.md` §8a, trap 1). These tests exist so R4 cannot
// repeat it.

const mocks = vi.hoisted(() => ({
  completeStructured: vi.fn(),
  getGroqProvider: vi.fn(),
  getOpenRouterProvider: vi.fn(),
  isGeminiConfigured: vi.fn(),
  generateGeminiResearchJson: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: mocks.completeStructured,
  getGroqProvider: mocks.getGroqProvider,
  getOpenRouterProvider: mocks.getOpenRouterProvider,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: mocks.isGeminiConfigured,
  geminiResearchModel: "gemini-test",
}));
vi.mock("@/src/lib/ai/gemini/research", () => ({
  generateGeminiResearchJson: mocks.generateGeminiResearchJson,
}));

import {
  buildOutlinePrompt,
  outlineRequestSize,
  runOutlineBriefs,
  runSingleBrief,
  validateBriefs,
  type BriefTarget,
} from "@/src/features/research/server/outline";
import { withGeminiLimit } from "@/src/features/usage/server/gemini-limit";
import type { SectionBrief } from "@/src/features/research/domain/outline";

/**
 * `validateBriefs` reports rejected guidance alongside the briefs since #107.
 * These tests predate that and care only about the map, so they go through a
 * helper rather than growing a `.briefs` on every line.
 */
function briefsOf(
  ...args: Parameters<typeof validateBriefs>
): Map<string, SectionBrief> | null {
  return validateBriefs(...args)?.briefs ?? null;
}
import {
  BareCitationError,
  buildSourcePack,
} from "@/src/features/research/server/citation-validation";

const groq = {
  id: "GROQ",
  label: "Groq",
  endpoint: "https://example.invalid",
  structuredModel: "groq-test",
  maxRequestTokens: 8_000,
};

const packed = [
  { index: 1, id: "s1", title: "Paper one", text: "Findings:\n- A relates to B." },
  { index: 2, id: "s2", title: "Paper two", text: "Findings:\n- A does not relate to B." },
];

const pack = buildSourcePack(packed);

const targets: BriefTarget[] = [
  {
    id: "sec1",
    slot: "rrl",
    title: "Review of Related Literature",
    order: 0,
    purpose: "Organise the literature by theme and end at the gap.",
    avoid: "A chain of one-paragraph summaries.",
  },
  {
    id: "sec2",
    slot: "methodology",
    title: "Research Methodology",
    order: 1,
    purpose: "Justify the design and describe the respondents.",
    avoid: "Presenting findings.",
  },
];

const input = {
  sections: targets,
  packed,
  pack,
  researchQuestion: "How does A relate to B?",
  field: "Education",
  level: "UNDERGRADUATE",
  paperType: "THESIS",
  synthesisDigest: "Theme: Measurement\n  - Instruments differ. [S1] [S2]",
};

/** A well-formed response for the two targets above. */
function answer() {
  return {
    sections: [
      {
        slot: "rrl",
        argument: "Establish that the field has not settled the question.",
        literaturePoints: [
          { text: "The two disagree about measurement [S1].", sourceIds: ["S1", "S2"] },
        ],
      },
      {
        slot: "methodology",
        argument: "Justify a design that can separate the two effects.",
        literaturePoints: [],
        methodology: {
          design: {
            decision: "Which design can answer the question as asked?",
            considerations: ["A single time point cannot show change."],
            justifyAgainst: "A reader expecting a causal claim.",
          },
          sampling: {
            decision: "Which sampling frame can you actually reach?",
            considerations: ["Define the frame before the size."],
            justifyAgainst: "Why these respondents and not others.",
          },
          instrument: {
            decision: "How do you know your instrument measures what you think?",
            considerations: ["Say how validity was established."],
            justifyAgainst: "A reader who doubts the scale.",
          },
          analysis: {
            decision: "Which test fits your variables' measurement level?",
            considerations: ["Name the test and why it fits the data."],
            justifyAgainst: "An examiner asking why not a different test.",
          },
          ethics: {
            decision: "What does consent have to cover for these respondents?",
            considerations: ["Consent, and what happens to the data afterwards."],
            justifyAgainst: "An ethics board reading only your protocol.",
          },
        },
      },
    ],
  };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }

  mocks.isGeminiConfigured.mockReturnValue(false);
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(null);
  mocks.completeStructured.mockResolvedValue(answer());
});

describe("the structural half never comes from the model", () => {
  it("takes purpose and avoid from the template, ignoring what the model sent", () => {
    // The hard line in §3. If the model could write `purpose`, a field-specific
    // empirical claim could enter a brief without ever passing a citation check —
    // which is the one route the type system is there to close.
    const briefs = briefsOf(
      {
        sections: [
          {
            slot: "rrl",
            argument: "x",
            literaturePoints: [],
            purpose: "Screen time definitely reduces attention in children.",
            avoid: "Anything I disagree with.",
          },
        ],
      },
      targets,
      pack,
      { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
    );

    const brief = briefs?.get("sec1");

    expect(brief?.purpose).toBe(
      "Organise the literature by theme and end at the gap.",
    );
    expect(brief?.avoid).toBe("A chain of one-paragraph summaries.");
    expect(brief?.purpose).not.toContain("Screen time");
  });
});

describe("a brief never asserts a finding without a marker", () => {
  it("demotes an unanchored literature point to an interpretation", () => {
    const briefs = briefsOf(
      {
        sections: [
          {
            slot: "rrl",
            argument: "x",
            literaturePoints: [
              { text: "Everyone agrees screen time is harmful.", sourceIds: [] },
            ],
          },
        ],
      },
      targets,
      pack,
      { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
    );

    const point = briefs?.get("sec1")?.literaturePoints[0];

    // §4: it never renders looking like a finding, and the UI puts it in its own
    // labelled block.
    expect(point?.kind).toBe("interpretation");
    expect(point?.sourceIds).toEqual([]);
  });

  it("keeps a point anchored to a source in the pack as a finding", () => {
    const briefs = briefsOf(answer(), targets, pack, {
      generic: false,
      packSourceIds: ["s1", "s2"],
      dropRejectedGuidance: true,
    });

    const point = briefs?.get("sec1")?.literaturePoints[0];

    expect(point?.kind).toBe("finding");
    expect(point?.sourceIds).toEqual(["s1", "s2"]);
  });

  it("drops a marker that resolves to nothing and demotes what is left", () => {
    // Rule 2 and rule 4 together: [S9] does not exist in a two-source pack.
    const briefs = briefsOf(
      {
        sections: [
          {
            slot: "rrl",
            argument: "x",
            literaturePoints: [{ text: "A claim [S9].", sourceIds: ["S9"] }],
          },
        ],
      },
      targets,
      pack,
      { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
    );

    const point = briefs?.get("sec1")?.literaturePoints[0];

    expect(point?.kind).toBe("interpretation");
    expect(point?.text).not.toContain("[S9]");
  });
});

describe("rule 5 applies to every generated field", () => {
  it("rejects an author-year in the argument", () => {
    // The argument is structural, which is exactly why this is worth asserting:
    // trap 1 in §8a was a field nobody thought needed the check.
    expect(() =>
      validateBriefs(
        {
          sections: [
            {
              slot: "rrl",
              argument: "As Reyes (2021) showed, the field is unsettled.",
              literaturePoints: [],
            },
          ],
        },
        targets,
        pack,
        { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
      ),
    ).toThrow(BareCitationError);
  });

  it("rejects an author-year inside methodology guidance", () => {
    // ADVICE-level content has even less business naming a source than a
    // literature point does, and §3 calls ADVICE the level most likely to drift.
    expect(() =>
      validateBriefs(
        {
          sections: [
            {
              slot: "methodology",
              argument: "Justify the design.",
              literaturePoints: [],
              methodology: {
                design: "Use the approach of (Creswell, 2014).",
                sampling: "",
                instrument: "",
                analysis: "",
                ethics: "",
              },
            },
          ],
        },
        targets,
        pack,
        { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
      ),
    ).toThrow(BareCitationError);
  });

  it("rejects an author-year in a literature point", () => {
    expect(() =>
      validateBriefs(
        {
          sections: [
            {
              slot: "rrl",
              argument: "x",
              literaturePoints: [
                { text: "Smith (2019) disagrees.", sourceIds: ["S1"] },
              ],
            },
          ],
        },
        targets,
        pack,
        { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
      ),
    ).toThrow(BareCitationError);
  });
});

describe("methodology guidance is attached to one section only", () => {
  it("keeps it on the methodology section", () => {
    const briefs = briefsOf(answer(), targets, pack, {
      generic: false,
      packSourceIds: ["s1", "s2"],
      dropRejectedGuidance: true,
    });

    expect(
      briefs?.get("sec2")?.methodology?.sampling?.considerations[0],
    ).toContain("frame");
  });

  it("ignores it on any other section, whatever the model returned", () => {
    // Not a retry — the field is simply not read there. A model that attached
    // methodology guidance to the introduction is wrong about where it goes, not
    // about how to write it.
    const briefs = briefsOf(
      {
        sections: [
          {
            slot: "rrl",
            argument: "x",
            literaturePoints: [],
            methodology: {
              design: {
                decision: "Does this belong here?",
                considerations: ["It does not."],
                justifyAgainst: "The template.",
              },
            },
          },
        ],
      },
      targets,
      pack,
      { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
    );

    expect(briefs?.get("sec1")?.methodology).toBeNull();
  });

  it("stores null rather than five empty points", () => {
    const briefs = briefsOf(
      {
        sections: [
          {
            slot: "methodology",
            argument: "x",
            literaturePoints: [],
            methodology: {
              design: { decision: "", considerations: [], justifyAgainst: "" },
              sampling: { decision: "", considerations: [], justifyAgainst: "" },
            },
          },
        ],
      },
      targets,
      pack,
      { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
    );

    expect(briefs?.get("sec2")?.methodology).toBeNull();
  });
});

describe("matching briefs to sections", () => {
  it("matches on slot, never on position", () => {
    // A response one entry short would otherwise shift every brief onto the wrong
    // section — worse than a missing brief, because it looks correct.
    const briefs = briefsOf(
      {
        sections: [
          { slot: "methodology", argument: "Second section's brief.", literaturePoints: [] },
        ],
      },
      targets,
      pack,
      { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
    );

    expect(briefs?.has("sec1")).toBe(false);
    expect(briefs?.get("sec2")?.argument).toBe("Second section's brief.");
  });

  it("drops a slot the model invented", () => {
    const briefs = briefsOf(
      {
        sections: [
          { slot: "conclusion", argument: "No such section here.", literaturePoints: [] },
          { slot: "rrl", argument: "Real.", literaturePoints: [] },
        ],
      },
      targets,
      pack,
      { generic: false, packSourceIds: ["s1", "s2"], dropRejectedGuidance: true },
    );

    expect(briefs?.size).toBe(1);
    expect(briefs?.get("sec1")?.argument).toBe("Real.");
  });

  it("returns null for a response with nothing usable", () => {
    for (const raw of [null, {}, { sections: [] }, { sections: "no" }]) {
      expect(
        validateBriefs(raw, targets, pack, {
          generic: false,
          packSourceIds: [],
          dropRejectedGuidance: true,
        }),
      ).toBeNull();
    }
  });

  it("records the pack order, so a stored marker stays resolvable", () => {
    // Without this, `[S1]` in a brief renders as literal text a month later —
    // §8a trap 2, which R3-19 found shipped.
    const briefs = briefsOf(answer(), targets, pack, {
      generic: false,
      packSourceIds: ["s1", "s2"],
      dropRejectedGuidance: true,
    });

    expect(briefs?.get("sec1")?.packSourceIds).toEqual(["s1", "s2"]);
  });
});

describe("one call for every brief", () => {
  it("makes exactly one provider call for the whole outline", async () => {
    // Roadmap §7 is explicit. Splitting it would multiply the spend by the
    // section count for no gain.
    await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });

  it("puts every section in that one prompt", async () => {
    await runOutlineBriefs(input);

    const prompt = mocks.completeStructured.mock.calls[0][1][0].content;

    expect(prompt).toContain("slot: rrl");
    expect(prompt).toContain("slot: methodology");
  });

  it("returns a brief per section, keyed by section id", async () => {
    const run = await runOutlineBriefs(input);

    expect([...run.briefs.keys()].sort()).toEqual(["sec1", "sec2"]);
    expect(run.provider).toBe("GROQ");
    expect(run.model).toBe("groq-test");
  });

  it("regenerates a single brief through the same call, with one section", async () => {
    await runSingleBrief({ ...input, sections: [targets[0]] });

    const prompt = mocks.completeStructured.mock.calls[0][1][0].content;

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
    expect(prompt).toContain("slot: rrl");
    expect(prompt).not.toContain("slot: methodology");
  });

  it("refuses to use the single-brief path for several sections", async () => {
    // A guard against the cheap path quietly becoming the expensive one.
    await expect(runSingleBrief(input)).rejects.toThrow(
      /regenerates exactly one section/,
    );
  });
});

describe("generic mode keys on the synthesis, not on the source cards", () => {
  // The case a review caught: cards exist, so `packed` is non-empty, but no
  // synthesis has been run. Keying generic mode off the pack marked this run
  // grounded — the prompt asked for source-specific literature points while the
  // pre-generation banner promised generic briefs, and the per-brief warning was
  // suppressed. roadmap.md §7 is explicit: "degrade to a generic brief and say so
  // when synthesis is absent".
  const cardsButNoSynthesis = { ...input, synthesisDigest: "" };

  it("is generic when there is no synthesis, even with a full pack", async () => {
    const run = await runOutlineBriefs(cardsButNoSynthesis);

    expect(run.generic).toBe(true);
    expect([...run.briefs.values()].every((brief) => brief.generic)).toBe(true);
  });

  it("does not send the pack, so there is nothing to cite", async () => {
    // "Generic" is made true rather than merely labelled: with no sources in the
    // prompt there are no [Sn] to ask for.
    await runOutlineBriefs(cardsButNoSynthesis);

    const prompt = mocks.completeStructured.mock.calls[0][1][0].content;

    expect(prompt).not.toContain("=== [S1] ===");
    expect(prompt).not.toContain("Every source is numbered");
    expect(prompt).toContain('"literaturePoints": an empty array');
  });

  it("drops a marker the model invented anyway", async () => {
    // Validated against the pack that was actually sent — empty — so an [S1]
    // cannot resolve against a source the model never saw.
    mocks.completeStructured.mockResolvedValue({
      sections: [
        {
          slot: "rrl",
          argument: "Building on [S1].",
          literaturePoints: [{ text: "A claim [S1].", sourceIds: ["S1"] }],
        },
      ],
    });

    const run = await runOutlineBriefs(cardsButNoSynthesis);
    const brief = run.briefs.get("sec1")!;

    expect(brief.argument).not.toContain("[S1]");
    expect(brief.literaturePoints[0].kind).toBe("interpretation");
    expect(brief.packSourceIds).toEqual([]);
  });

  it("is not generic once a synthesis digest exists", async () => {
    const run = await runOutlineBriefs(input);

    expect(run.generic).toBe(false);
    expect([...run.briefs.values()].every((brief) => !brief.generic)).toBe(true);
  });

  it("is generic when artifacts exist but every claim fell outside this pack", async () => {
    // `buildSynthesisDigest` drops a claim whose sources are not in the current
    // pack, so an empty digest means there is genuinely nothing grounded to build
    // on — whatever rows exist in the database.
    const run = await runOutlineBriefs({ ...input, synthesisDigest: "   " });

    expect(run.generic).toBe(true);
  });
});

describe("generating without a synthesis", () => {
  const genericInput = {
    ...input,
    packed: [],
    pack: buildSourcePack([]),
    synthesisDigest: "",
  };

  it("is allowed, and marks every brief generic", async () => {
    // Roadmap §7: allowed, with a banner. The structure is useful on its own.
    const run = await runOutlineBriefs(genericInput);

    expect(run.generic).toBe(true);
    // Every brief carries the flag, not just the run: the board renders the
    // banner per section, and a section whose brief did not admit it would read
    // as grounded.
    expect([...run.briefs.values()].every((brief) => brief.generic)).toBe(true);
  });

  it("tells the model to make no claim about the literature", async () => {
    await runOutlineBriefs(genericInput);

    const prompt = mocks.completeStructured.mock.calls[0][1][0].content;

    expect(prompt).toContain("make no claim about what the literature says");
    expect(prompt).toContain('"literaturePoints": an empty array');
  });

  it("omits the citation rules, having no sources to cite", async () => {
    await runOutlineBriefs(genericInput);

    const prompt = mocks.completeStructured.mock.calls[0][1][0].content;

    expect(prompt).not.toContain("Every source is numbered");
  });
});

describe("the prompt", () => {
  it("carries the citation rules and the separation rules when sources exist", () => {
    const prompt = buildOutlinePrompt(input, { strict: false });

    expect(prompt).toContain("Every source is numbered");
    expect(prompt).toContain('"literaturePoints" is the ONLY place');
    expect(prompt).toContain("Do not put findings there.");
  });

  it("includes the numbered pack", () => {
    const prompt = buildOutlinePrompt(input, { strict: false });

    expect(prompt).toContain("=== [S1] ===");
    expect(prompt).toContain("=== [S2] ===");
  });

  it("includes the synthesis digest when there is one", () => {
    expect(buildOutlinePrompt(input, { strict: false })).toContain(
      "Instruments differ. [S1] [S2]",
    );
  });

  it("adds the stricter prefix on the retry", () => {
    const prompt = buildOutlinePrompt(input, { strict: true });

    expect(prompt).toContain("a previous attempt was rejected");
  });

  it("says plainly when there is no research question", () => {
    const prompt = buildOutlinePrompt(
      { ...input, researchQuestion: null },
      { strict: false },
    );

    expect(prompt).toContain("not settled on a research question");
  });
});

describe("the retry loop", () => {
  it("retries once with a stricter prompt after a bare citation", async () => {
    mocks.completeStructured
      .mockResolvedValueOnce({
        sections: [
          { slot: "rrl", argument: "As Reyes (2021) showed.", literaturePoints: [] },
        ],
      })
      .mockResolvedValueOnce(answer());

    const run = await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
    expect(
      mocks.completeStructured.mock.calls[1][1][0].content,
    ).toContain("a previous attempt was rejected");
    expect(run.briefs.size).toBe(2);
  });

  it("throws BareCitationError when the stricter prompt also cites by name", async () => {
    mocks.completeStructured.mockResolvedValue({
      sections: [
        { slot: "rrl", argument: "Reyes (2021) again.", literaturePoints: [] },
      ],
    });

    await expect(runOutlineBriefs(input)).rejects.toThrow(BareCitationError);
  });

  it("fails honestly when the response is unreadable twice", async () => {
    mocks.completeStructured.mockResolvedValue({ nonsense: true });

    await expect(runOutlineBriefs(input)).rejects.toThrow(
      /came back unreadable, twice/,
    );
  });

  it("refuses up front when no provider is configured", async () => {
    mocks.getGroqProvider.mockReturnValue(null);
    mocks.getOpenRouterProvider.mockReturnValue(null);
    mocks.isGeminiConfigured.mockReturnValue(false);

    await expect(runOutlineBriefs(input)).rejects.toThrow(
      "Thales can't reach its AI right now. Nothing was saved. Please try again later.",
    );
    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });

  it("carries degraded grounding through to the result", async () => {
    // A brief is only as grounded as the cards it read, and the badge says so.
    const run = await runOutlineBriefs(input, undefined, true);

    expect(run.degradedGrounding).toBe(true);
  });
});

describe("outlineRequestSize — #101", () => {
  it("measures the stricter prompt, pack and digest included", () => {
    // The hold used to price a flat 1,200 characters, with no pack in it at all.
    const size = outlineRequestSize(input);

    expect(size.promptChars).toBe(
      buildOutlinePrompt(input, { strict: true }).length,
    );
    expect(size.promptChars).toBeGreaterThan(
      buildOutlinePrompt(input, { strict: false }).length,
    );
    // The ceiling the call actually passes, not the 4,096 default.
    expect(size.maxOutputTokens).toBe(8_192);
  });

  it("names the model Google says answered", async () => {
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.generateGeminiResearchJson.mockImplementation(async ({ onAnswer }) => { onAnswer?.("gemini-3.5-flash-lite"); return answer(); });
    expect(await runOutlineBriefs(input)).toMatchObject({ provider: "GEMINI", model: "gemini-3.5-flash-lite" });
  });

  it("holds Gemini to the same output ceiling the hold priced", async () => {
    // Without it Gemini answers up to its model default and settles past the hold.
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.generateGeminiResearchJson.mockResolvedValue(answer());

    await runOutlineBriefs(input);

    const [request] = mocks.generateGeminiResearchJson.mock.calls[0];
    expect(request.maxOutputTokens).toBe(outlineRequestSize(input).maxOutputTokens);
  });

  it("grows with the pack", () => {
    const longer = [
      ...packed,
      { index: 3, id: "s3", title: "Paper three", text: "x".repeat(5_000) },
    ];

    expect(
      outlineRequestSize({ ...input, packed: longer, pack: buildSourcePack(longer) })
        .promptChars,
    ).toBeGreaterThan(outlineRequestSize(input).promptChars + 5_000);
  });

  it("does not hold a generic run for a pack it will not send", () => {
    const generic = { ...input, synthesisDigest: "" };

    expect(outlineRequestSize(generic).promptChars).toBe(
      buildOutlinePrompt(
        { ...generic, packed: [], pack: buildSourcePack([]) },
        { strict: true },
      ).length,
    );
  });
});

// #108: "Write/Regenerate this brief" grounds only on the section's assigned
// sources. The action builds that pack; these tests hold what the run does
// with it.
describe("a section-scoped run — #108", () => {
  const one = [targets[0]];
  const sectionPacked = [packed[0]];
  const sectionInput = {
    ...input,
    sections: one,
    packed: sectionPacked,
    pack: buildSourcePack(sectionPacked),
    synthesisDigest: "Theme: Measurement\n  - One scale dominates. [S1]",
    sectionScope: { hasSynthesis: true },
  };

  it("marks the brief section-scoped", async () => {
    const run = await runSingleBrief(sectionInput);

    expect(run.briefs.get("sec1")?.scope).toBe("section");
    expect(run.briefs.get("sec1")?.packSourceIds).toEqual(["s1"]);
  });

  it("tells the model the sources are the section's own", async () => {
    await runSingleBrief(sectionInput);

    const prompt = mocks.completeStructured.mock.calls[0][1][0].content;

    expect(prompt).toContain("assigned to this section");
    expect(prompt).toContain("=== [S1] ===");
    expect(prompt).not.toContain("=== [S2] ===");
  });

  it("holds citation closure to the narrower pack", async () => {
    // [S2] is a real project source, but not one this section was given, so
    // it cannot resolve: the existing validator, pointed at the section pack.
    mocks.completeStructured.mockResolvedValue({
      sections: [
        {
          slot: "rrl",
          argument: "Building on [S2].",
          literaturePoints: [{ text: "A claim.", sourceIds: ["S2"] }],
        },
      ],
    });

    const run = await runSingleBrief(sectionInput);
    const brief = run.briefs.get("sec1")!;

    expect(brief.argument).not.toContain("[S2]");
    expect(brief.literaturePoints[0].kind).toBe("interpretation");
  });

  it("falls back to structural guidance when nothing is assigned, and says why", async () => {
    const run = await runSingleBrief({
      ...sectionInput,
      packed: [],
      pack: buildSourcePack([]),
      synthesisDigest: "",
    });
    const brief = run.briefs.get("sec1")!;
    const prompt = mocks.completeStructured.mock.calls[0][1][0].content;

    expect(run.generic).toBe(true);
    expect(brief.generic).toBe(true);
    expect(brief.genericReason).toBe("no-section-sources");
    expect(prompt).toContain("No sources are assigned to this section");
    expect(prompt).not.toContain("have not synthesised");
    expect(prompt).toContain('"literaturePoints": an empty array');
  });

  it("is generic for want of a synthesis when there is none, sources or not", async () => {
    const run = await runSingleBrief({
      ...sectionInput,
      synthesisDigest: "",
      sectionScope: { hasSynthesis: false },
    });

    expect(run.briefs.get("sec1")?.genericReason).toBe("no-synthesis");
    expect(mocks.completeStructured.mock.calls[0][1][0].content).not.toContain(
      "=== [S1] ===",
    );
  });

  it("stays grounded on the section's cards when no synthesis claim is wholly theirs", async () => {
    // A synthesis exists, but every claim also rests on a source outside the
    // section, so the digest is empty. The section still has its sources.
    const run = await runSingleBrief({ ...sectionInput, synthesisDigest: "" });

    expect(run.generic).toBe(false);
    expect(run.briefs.get("sec1")?.genericReason).toBeNull();
    expect(mocks.completeStructured.mock.calls[0][1][0].content).toContain(
      "=== [S1] ===",
    );
  });

  it("is held for the section's prompt, not the project's", () => {
    // Cards at a realistic size (~1.5 kB, architecture.md §3): the fixture's
    // one-line cards are shorter than the section-scope instruction itself.
    const sized = packed.map((entry) => ({ ...entry, text: "x".repeat(1_500) }));
    const sectionSize = outlineRequestSize({
      ...sectionInput,
      packed: [sized[0]],
      pack: buildSourcePack([sized[0]]),
    }).promptChars;
    const projectSize = outlineRequestSize({
      ...input,
      sections: one,
      packed: sized,
      pack: buildSourcePack(sized),
    }).promptChars;

    expect(sectionSize).toBeLessThan(projectSize);
  });
});

describe("a whole-outline run keeps the project pack — #108", () => {
  it("marks every brief project-scoped", async () => {
    const run = await runOutlineBriefs(input);

    expect([...run.briefs.values()].every((brief) => brief.scope === "project")).toBe(
      true,
    );
    expect(run.briefs.get("sec1")?.packSourceIds).toEqual(["s1", "s2"]);
  });

  it("records no synthesis as the reason it went generic", async () => {
    const run = await runOutlineBriefs({ ...input, synthesisDigest: "" });

    expect(run.briefs.get("sec1")?.genericReason).toBe("no-synthesis");
  });
});

describe("when the day's Gemini requests are used up", () => {
  it("goes to Groq without trying Gemini", async () => {
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.getGroqProvider.mockReturnValue(groq);
    mocks.completeStructured.mockResolvedValue(answer());

    const run = await withGeminiLimit(async () => { throw new Error("limit"); }, () => runOutlineBriefs(input));

    expect(run).toMatchObject({ provider: "GROQ" });
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });
});

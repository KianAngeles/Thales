// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// Which AI wrote a result, saved with it and said on screen. "Backup" is
// decided when the text is written and never again; nothing saved, no line.

const mocks = vi.hoisted(() => ({
  sectionUpdateMany: vi.fn(),
  artifactUpsert: vi.fn(),
  artifactUpdateMany: vi.fn(),
  projectUpdateMany: vi.fn(),
  isGeminiConfigured: vi.fn(),
  generateGeminiResearchJson: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSection: { updateMany: mocks.sectionUpdateMany },
    researchArtifact: { upsert: mocks.artifactUpsert, updateMany: mocks.artifactUpdateMany },
    researchProject: { updateMany: mocks.projectUpdateMany },
    $transaction: (statements: unknown[]) => Promise.all(statements),
  },
}));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: vi.fn(),
  getGroqProvider: () => null,
  getOpenRouterProvider: () => null,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: mocks.isGeminiConfigured,
  geminiResearchModel: "gemini-test",
}));
vi.mock("@/src/lib/ai/gemini/research", () => ({
  generateGeminiResearchJson: mocks.generateGeminiResearchJson,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/src/features/research/actions/synthesis", () => ({
  generateSynthesisAction: vi.fn(),
  updateArtifactAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/question", () => ({
  runQuestionCoachAction: vi.fn(),
  saveQuestionAction: vi.fn(),
  discardCoachRunAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/review", () => ({ generateProjectReviewAction: vi.fn() }));
vi.mock("@/src/features/research/actions/source-cards", () => ({
  generateSourceCardAction: vi.fn(),
  generateSourceCardFromPdfAction: vi.fn(),
  updateSourceCardAction: vi.fn(),
}));

import { isBackupAi, writtenByLine } from "@/src/features/research/domain/written-by";
import { WrittenBy } from "@/src/features/research/ui/written-by";
import { saveResearchArtifacts, updateArtifactContent } from "@/src/features/research/server/artifacts";
import { saveBriefs, updateBrief } from "@/src/features/research/server/sections";
import { writeGeneratedProse } from "@/src/features/research/server/section-draft";
import { runSectionProse, type ProseDraftInput } from "@/src/features/research/server/drafting";
import { buildSourcePack } from "@/src/features/research/server/citation-validation";
import { saveCoachRun } from "@/src/features/research/server/projects";
import { readCoachRun } from "@/src/features/research/domain/question";
import { EMPTY_SOURCE_CARD } from "@/src/features/research/domain/source-card";
import { buildAiUseAppendix } from "@/src/features/research/domain/ai-use-appendix";
import { buildReadinessReport } from "@/src/features/research/domain/readiness";
import { buildProjectMarkdown } from "@/src/features/research/server/export";
import { SourceCardView } from "@/src/features/research/ui/source-card";
import { ArtifactEditor } from "@/src/features/research/ui/artifact-editor";
import { SectionBriefCard } from "@/src/features/research/ui/section-brief-card";
import { QuestionCoach } from "@/src/features/research/ui/question-coach";
import { ReviewTab } from "@/src/features/research/ui/review-tab";
import { SynthesisTab } from "@/src/features/research/ui/synthesis-tab";

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.isGeminiConfigured.mockReturnValue(true);
  mocks.sectionUpdateMany.mockResolvedValue({ count: 1 });
  mocks.artifactUpsert.mockResolvedValue({});
  mocks.artifactUpdateMany.mockResolvedValue({ count: 1 });
  mocks.projectUpdateMany.mockResolvedValue({ count: 1 });
});

afterEach(cleanup);

const text = () => document.body.textContent ?? "";

describe("the words", () => {
  it("counts as a backup only an AI the student had not chosen, Gemini by default", () => {
    expect(isBackupAi("GROQ", "GEMINI")).toBe(true);
    expect(isBackupAi("GROQ", "GROQ")).toBe(false);
    expect(isBackupAi("GEMINI", undefined)).toBe(false);
    expect(isBackupAi("GROQ", null)).toBe(true);
  });

  it("says exactly who wrote it", () => {
    expect(writtenByLine({ provider: "GROQ", wasBackup: true })).toBe("Written by Groq, a backup AI");
    expect(writtenByLine({ provider: "GEMINI", wasBackup: false })).toBe("Written by Gemini");
    // Not recorded: only the name.
    expect(writtenByLine({ provider: "GROQ", wasBackup: null })).toBe("Written by Groq");
    expect(writtenByLine({ provider: "GROQ", wasBackup: true, edited: true }))
      .toBe("Written by Groq, a backup AI. Edited by you.");
    expect(writtenByLine({ provider: null, wasBackup: true, edited: true })).toBeNull();
    expect(writtenByLine({ provider: "SOMETHING", wasBackup: true })).toBeNull();
  });

  it("renders nothing when no provider was saved", () => {
    const { container } = render(<WrittenBy provider={null} wasBackup={null} edited />);
    expect(container.textContent).toBe("");
  });
});

const packed = [{ index: 1, id: "s1", title: "Paper one", text: "A relates to B." }];
const input: ProseDraftInput = {
  section: { title: "Introduction", slot: "introduction", wordTarget: 800, brief: null },
  sectionPack: {
    packed, excluded: [], pack: buildSourcePack(packed), rows: [], sourceIds: ["s1"], assignedCount: 1,
  },
  researchQuestion: "How does screen time relate to attention?",
  field: null,
  level: "UNDERGRADUATE",
  paperType: "THESIS",
};

const written = () => mocks.sectionUpdateMany.mock.calls.at(-1)![0].data;

describe("a section draft saves who wrote it, with the text", () => {
  async function draft(preferred: "GEMINI" | "GROQ") {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({ paragraphs: [{ text: "A relates to B [S1]." }] });
    await writeGeneratedProse("u1", "p1", "sec1", await runSectionProse(input, "DRAFT", preferred));
    return written();
  }

  it("marks a backup against the choice the run was given", async () => {
    expect(await draft("GROQ")).toMatchObject({
      aiContent: "A relates to B [@s1].", aiProvider: "GEMINI", aiWasBackup: true,
    });
  });

  it("words it from what was saved, whatever the student chooses later", async () => {
    const data = await draft("GROQ");
    await draft("GEMINI");
    expect(writtenByLine({ provider: data.aiProvider, wasBackup: data.aiWasBackup })).toBe("Written by Gemini, a backup AI");
  });

  it("replaces both facts when another run rewrites it", async () => {
    await draft("GROQ");
    expect(await draft("GEMINI")).toMatchObject({ aiProvider: "GEMINI", aiWasBackup: false });
  });
});

describe("a brief saves who wrote it, with the text", () => {
  const brief = { purpose: "p" };

  it("writes both in the same update, and replaces both on regeneration", async () => {
    await saveBriefs("u1", [{ sectionId: "sec1", brief, provider: "GROQ", wasBackup: true }]);
    expect(written()).toMatchObject({ brief, briefProvider: "GROQ", briefWasBackup: true });

    await saveBriefs("u1", [{ sectionId: "sec1", brief, provider: "GEMINI", wasBackup: false }]);
    expect(written()).toMatchObject({ briefProvider: "GEMINI", briefWasBackup: false });
  });

  it("leaves both alone when the student edits it", async () => {
    await updateBrief("u1", "sec1", brief);
    expect(Object.keys(written())).toEqual(["brief", "briefEditedAt"]);
  });
});

describe("a synthesis saves whether it was a backup's", () => {
  const write = {
    kind: "THEME_MAP" as const, content: {}, model: "m", degradedGrounding: false, sourceIds: [],
  };

  it("writes it with the text, on the first run and on a regeneration", async () => {
    await saveResearchArtifacts("u1", "p1", [{ ...write, provider: "GROQ", wasBackup: true }]);
    const sent = mocks.artifactUpsert.mock.calls[0][0];
    expect(sent.create).toMatchObject({ provider: "GROQ", wasBackup: true });
    expect(sent.update).toMatchObject({ provider: "GROQ", wasBackup: true });
  });

  it("clears an older answer when a writer records none", async () => {
    await saveResearchArtifacts("u1", "p1", [{ ...write, provider: "GEMINI" }]);
    expect(mocks.artifactUpsert.mock.calls[0][0].update.wasBackup).toBeNull();
  });

  it("leaves both alone when the student corrects it", async () => {
    await updateArtifactContent("u1", "a1", {});
    expect(Object.keys(mocks.artifactUpdateMany.mock.calls[0][0].data)).toEqual(["content", "editedAt"]);
  });
});

describe("question help keeps the name across a reload", () => {
  const result = {
    critique: "Too broad.",
    candidates: [1, 2, 3].map((n) => ({ question: `Q${n}?`, tradeOff: "t", feasibility: "STRONG" as const })),
    warnings: [],
  };

  async function reload(extra: Record<string, unknown>) {
    await saveCoachRun("u1", "p1", { topic: "Workload", ...result, ...extra });
    const saved = mocks.projectUpdateMany.mock.calls.at(-1)![0].data;
    return readCoachRun({ topic: "Workload", ...saved });
  }

  function show(savedRun: ReturnType<typeof readCoachRun>) {
    render(<QuestionCoach projectId="p1" topic="Workload" saved={null} savedRun={savedRun} price={1} summary={null} />);
  }

  it("shows the saved name after a reload, and still says it has read nothing", async () => {
    show(await reload({ provider: "GROQ", wasBackup: true }));

    expect(screen.getByText("Written by Groq, a backup AI")).toBeTruthy();
    expect(text()).toContain("has read nothing — check anything that sounds like a finding.");
  });

  it("names nothing for a run saved before this, or a value it does not know", async () => {
    const old = await reload({});
    expect(old).not.toHaveProperty("provider");
    expect(await reload({ provider: "ACME", wasBackup: "yes" })).not.toHaveProperty("provider");
    expect(await reload({ provider: "GROQ", wasBackup: "yes" })).not.toHaveProperty("wasBackup");

    show(old);
    expect(screen.getByText("Written by a model that has read nothing — check anything that sounds like a finding.")).toBeTruthy();
  });
});

describe("a card says which AI read it", () => {
  function card(provider: string | null) {
    render(<SourceCardView card={{ ...EMPTY_SOURCE_CARD, objective: "Workload." }}
      pageSource={{ metadataVerified: false, pages: null, cardEditedAt: null }}
      provider={provider} degradedGrounding={false} generatedAt={null} editedAt={new Date()} />);
  }

  it("says Read by, never a backup and never Edited by you", () => {
    card("GROQ");
    expect(screen.getByText("Read by Groq")).toBeTruthy();
    expect(text()).not.toContain("backup AI");
    expect(text()).not.toContain("Edited by you");
    expect(text()).not.toContain("Written by");
  });

  it("says nothing when no provider was saved", () => {
    card(null);
    expect(text()).not.toContain("Read by");
  });
});

describe("a synthesis on screen", () => {
  function show(props: { provider: "GROQ" | null; wasBackup: boolean | null; editedAt: Date | null }) {
    render(<ArtifactEditor projectId="p1" artifactId="a1" content={{}} {...props}><p>Result</p></ArtifactEditor>);
  }

  it("says who wrote it, and that you edited it", () => {
    show({ provider: "GROQ", wasBackup: true, editedAt: new Date() });
    expect(screen.getByText("Written by Groq, a backup AI. Edited by you.")).toBeTruthy();
    expect(text()).not.toContain("Corrected by you");
    expect(text()).toContain("Regenerating replaces your version.");
  });

  it("keeps the old sentence, with no name, when none was saved", () => {
    show({ provider: null, wasBackup: null, editedAt: new Date() });
    expect(text()).toContain("Corrected by you — regenerating replaces your version.");
    expect(text()).not.toContain("Written by");
  });
});

describe("the three results on the Synthesis tab", () => {
  it("each say who wrote them", () => {
    const artifacts = ["THEME_MAP", "CONTRADICTIONS", "GAP_ANALYSIS"].map((kind) => ({
      id: kind, kind, content: {}, model: "m", provider: "GROQ" as const, wasBackup: true, degradedGrounding: false,
      generationCount: 1, editedAt: null, sourceIds: [], createdAt: new Date(), updatedAt: new Date(), projectId: "p1",
    }));
    render(<SynthesisTab projectId="p1" projectTitle="T" rows={[]} artifacts={artifacts as never} themeMap={null}
      warnings={[]} staleness={null} sourceLabels={new Map()} qualifyingSourceIds={[]} hasResearchQuestion
      remainingCredits={0} allowanceCredits={0} chatHref="/research/p1" />);

    expect(screen.getAllByText("Written by Groq, a backup AI")).toHaveLength(3);
  });
});

describe("a brief on screen", () => {
  const brief = {
    purpose: "Organise by theme.", avoid: "", argument: "", literaturePoints: [], methodology: null,
    generic: false, genericReason: null, scope: "project" as const, packSourceIds: [],
  };

  it("says who wrote it, and that you edited it", () => {
    render(<SectionBriefCard projectId="p1" brief={brief} sources={new Map()} provider="GROQ" wasBackup edited />);
    expect(screen.getByText("Written by Groq, a backup AI. Edited by you.")).toBeTruthy();
  });

  it("says nothing for a brief no AI is recorded for", () => {
    render(<SectionBriefCard projectId="p1" brief={brief} sources={new Map()} provider={null} wasBackup={null} edited />);
    expect(text()).not.toContain("Written by");
    expect(text()).not.toContain("Edited by you");
  });
});

describe("the AI-use page", () => {
  const section = {
    id: "a", title: "Introduction", aiStrongestMode: "DRAFT" as const, aiFirstUsedAt: new Date("2026-10-01T00:00:00Z"),
  };
  const line = "Introduction — AI drafted prose (first recorded 2026-10-01). The AI text there now: Written by Groq, a backup AI.";

  it("names the AI of the text there now, in the copy, the preview and the file", () => {
    const appendix = buildAiUseAppendix([{ ...section, aiProvider: "GROQ", aiWasBackup: true }], "UTC");
    expect(appendix.text).toContain(line);

    const markdown = buildProjectMarkdown({
      project: { title: "T", citationStyle: "APA7", researchQuestion: null },
      sections: [], references: [], appendix,
    });
    expect(markdown).toContain(line);

    render(<ReviewTab projectId="p1" style="APA7" references={[]} archived={false} remaining={10}
      appendix={appendix} sources={new Map()}
      review={{
        report: buildReadinessReport({ researchQuestion: null, subQuestions: [], sources: [], sections: [] }),
        saved: null, revision: "r1", blocked: null, estimate: null,
      }} />);
    expect(text()).toContain("The AI text there now: Written by Groq, a backup AI.");
  });

  it("adds nothing for a section with no saved provider", () => {
    const appendix = buildAiUseAppendix([{ ...section, aiProvider: null, aiWasBackup: null }], "UTC");
    expect(appendix.text).toContain("Introduction — AI drafted prose (first recorded 2026-10-01).");
    expect(appendix.text).not.toContain("Written by");
  });
});

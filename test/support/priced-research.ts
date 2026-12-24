import { vi } from "vitest";

// One research project held in memory, for the priced-run tests. The real pages,
// actions, prompts, provider clients and meter run on it; only the database, the
// network and the credit ledger are faked.

type Row = Record<string, unknown> & { id: string };
const at = new Date("2026-12-24T00:00:00Z");

const card = (index: number) => ({
  rulesVersion: 3, objective: `Objective ${index}`,
  method: { design: "Survey", sample: "40 students", instrument: "", setting: "", yearOfData: "" },
  findings: [{ id: `f${index}`, claim: `Finding number ${index} about sleep`, pageRef: "p. 2", quote: "", pdfPage: null, section: null }],
  limitations: [], relevanceToQuestion: "It fits.",
});

const source = (index: number, extra: object = {}): Row => ({
  id: `s${index}`, userId: "owner", projectId: "p1", title: `Paper ${index}`, authors: [], year: 2020,
  publication: null, publisher: null, volume: null, issue: null, pages: null, doi: null, url: null, abstract: null,
  metadataVerified: true, origin: "UPLOAD", access: "FULL_TEXT", state: "READ", relevance: null, exclusionReason: null,
  position: index, documentId: `d${index}`, externalSource: null, externalFetchedAt: null, createdAt: at, updatedAt: at,
  sourceCard: card(index), cardGeneratedAt: at, cardDegradedGrounding: false, cardPartialRead: false, cardEditedAt: null,
  cardModel: "m", cardProvider: "GROQ",
  document: { id: `d${index}`, extractionStatus: "READY", extractedText: "Sleep and memory in class. ".repeat(60), storagePath: null },
  ...extra,
});

export const unreadSource = (index: number, extra: object = {}) =>
  source(index, { sourceCard: null, cardGeneratedAt: null, ...extra });

export const scannedSource = (index: number) => unreadSource(index, {
  document: { id: `d${index}`, extractionStatus: "INSUFFICIENT", extractedText: null, storagePath: null },
});

const section = (id: string, slot: string, parentId: string | null, order: number, sources: string[], extra: object = {}): Row => ({
  id, slot, parentId, order, title: `Title ${id}`, userId: "owner", projectId: "p1", brief: null, wordTarget: 500,
  generationCount: 0, briefEditedAt: null, createdAt: at, updatedAt: at, format: null, formatOptions: null,
  sources: sources.map((sourceId) => ({ id: sourceId })), studentContent: "", aiContent: "", aiContentMode: null,
  aiContentFormat: null, aiDiagram: null, aiFirstUsedAt: null, aiStrongestMode: null, ...extra,
});

const theme = { themes: [{ name: "Recall", claims: [{ text: "Sleep helps recall.", sourceIds: ["s1"] }, { text: "All four agree.", sourceIds: ["s1", "s2", "s3", "s4"] }] }], unthemedSourceIds: [] };

function project() {
  return {
    id: "p1", userId: "owner", title: "Sleep project", topic: "Sleep and grades" as string | null, field: "Education",
    paperType: "THESIS", level: "UNDERGRADUATE", template: "IMRAD", citationStyle: "APA7", phase: "QUESTION",
    archivedAt: null as Date | null, createdAt: at, updatedAt: at,
    researchQuestion: "How does sleep relate to grades?" as string | null,
    subQuestions: [], scope: {}, variables: {}, hypotheses: {}, questionEditedAt: null,
    coachOutput: null as unknown, coachGeneratedAt: null as Date | null,
  };
}

export const rows = {
  project: project(), sources: [] as Row[], sections: [] as Row[], artifacts: [] as Row[],
};

export const ledger = { reserve: vi.fn(), settle: vi.fn(), release: vi.fn(), remaining: 900 };
/** Every write a run makes. Rejects or answers 0 rows to stand for a failed save. */
export const save = vi.fn();
export const recordProgress = vi.fn();
export const provider = {
  fetch: vi.fn(),
  answer: {} as unknown,
  inputTokens: 1_000,
};

export const answers = {
  coach: {
    critique: "Too broad.", warnings: [],
    candidates: ["One?", "Two?", "Three?"].map((question) => ({ question, tradeOff: "Narrower.", feasibility: "STRONG" })),
  },
  synthesis: {
    themes: [{ name: "Recall", claims: [{ text: "Sleep helps recall.", sourceIds: ["S1"] }] }], unthemedSourceIds: [], contradictions: [],
    gapAnalysis: { gaps: [], justification: "", matchesResearchQuestion: true, mismatchExplanation: "" },
  },
  briefs: {
    sections: ["introduction", "methodology", "background"].map((slot) => ({ slot, argument: `What ${slot} must do.`, literaturePoints: [] })),
  },
  critique: { findings: [{ kind: "hedging", paragraph: 1, quote: "might", note: "This weakens the point." }] },
  review: {
    findings: [], questions: Array.from({ length: 10 }, (_, index) => ({ group: "scope", sectionNumber: 1, question: `Why choice number ${index}?` })),
  },
  card: { ...card(9), findings: [{ claim: "Sleep helps.", pageRef: "", quote: "" }] },
  draft: { paragraphs: [{ text: "Sleep helps recall [S1]." }] },
  structure: { paragraphs: [{ topicSentence: "Open with sleep.", plan: ["Say why [S1]."] }] },
  sectionCoach: {
    points: [{ decision: "What will you open with?", considerations: ["What does the reader know already?"], justifyAgainst: "Which other opening did you consider?" }],
  },
};

type Where = { id?: unknown; OR?: unknown; parentId?: unknown; sourceCard?: unknown; document?: { extractionStatus: string }; sections?: { some: { OR: [{ id: string }, unknown] } } };

function findSources(where: Where) {
  const wanted = where.id && typeof where.id === "object" ? (where.id as { in: string[] }).in : null;
  const sectionId = where.sections?.some.OR[0].id;
  const assigned = sectionId && new Set(rows.sections
    .filter((entry) => entry.id === sectionId || entry.parentId === sectionId)
    .flatMap((entry) => (entry.sources as { id: string }[]).map(({ id }) => id)));

  return rows.sources.filter((row) =>
    (typeof where.id !== "string" || row.id === where.id) && (!wanted || wanted.includes(row.id)) &&
    (!assigned || assigned.has(row.id)) && (!where.sourceCard || row.sourceCard === null) &&
    (!where.document || (row.document as { extractionStatus: string } | null)?.extractionStatus === where.document.extractionStatus));
}

const withParent = (row: Row) => {
  const { sources: _sources, ...rest } = row;
  void _sources;
  return { ...rest, parent: rows.sections.find(({ id }) => id === row.parentId) ?? null, project: rows.project };
};

export const prisma = {
  researchProject: {
    findFirst: async ({ where }: { where: Where }) => (where.id === "p1" ? { ...rows.project } : null),
    updateMany: async (args: { data: object }) => ("topic" in args.data ? { count: 1 } : save(args)),
  },
  researchSource: {
    findMany: async ({ where }: { where: Where }) => findSources(where),
    findFirst: async ({ where }: { where: Where }) => findSources(where)[0] ?? null,
    count: async () => 0,
    updateMany: async (args: { where: { id: string }; data: object }) => {
      const result = await save(args);
      if (result.count > 0) rows.sources = rows.sources.map((row) => (row.id === args.where.id ? { ...row, ...args.data } : row));
      return result;
    },
  },
  researchSection: {
    findMany: async () => rows.sections,
    findFirst: async ({ where }: { where: Where }) => {
      const row = rows.sections.find(({ id }) => id === where.id);
      return row && row.parentId !== null ? withParent(row) : null;
    },
    updateMany: (args: object) => save(args),
  },
  researchArtifact: {
    findMany: async () => rows.artifacts,
    findFirst: async ({ where }: { where: { kind: string } }) => rows.artifacts.find(({ kind }) => kind === where.kind) ?? null,
    upsert: (args: object) => save(args),
  },
  researchNote: { findMany: async () => [] },
  chatSession: { findMany: async () => [], findFirst: async () => null },
  $transaction: async (work: Promise<unknown>[]) => Promise.all(work),
};

export const period = {
  sweepExpiredReservations: async () => {},
  openPeriod: async () => ({ id: "period", geminiRequests: 0, geminiRequestAllowance: 18 }),
  reserveCreditsWithEntry: ledger.reserve,
  settleReservation: ledger.settle,
  releaseReservation: ledger.release,
  readUsageSnapshot: async () => ({ remainingCredits: ledger.remaining, allowanceCredits: 1_000 }),
  getUsageSnapshotForUser: async () => ({
    remainingCredits: ledger.remaining, allowanceCredits: 1_000, resetsAt: "2026-12-25T00:00:00.000Z",
  }),
};

/** The project as every test starts with it. Call after `vi.resetAllMocks()`. */
export function resetPricedResearch() {
  rows.project = project();
  rows.sources = [source(1), source(2), source(3), source(4)];
  rows.sections = [
    section("chap1", "introduction", null, 0, []),
    section("part1", "background", "chap1", 1, ["s1", "s2"], { studentContent: "Sleep might help recall." }),
    section("chap2", "methodology", null, 2, []),
    section("part2", "opening", "chap2", 3, []),
  ];
  rows.artifacts = [{ id: "a1", kind: "THEME_MAP", content: theme, model: "m", provider: "GEMINI", degradedGrounding: false, generationCount: 1, editedAt: null, sourceIds: ["s1", "s2", "s3", "s4"], createdAt: at, updatedAt: at, projectId: "p1" }];
  ledger.remaining = 900;
  ledger.reserve.mockResolvedValue({ id: "entry" });
  ledger.settle.mockResolvedValue(true);
  ledger.release.mockResolvedValue(true);
  save.mockImplementation(async () => ({ count: 1 }));
  provider.answer = {};
  provider.inputTokens = 1_000;
  provider.fetch.mockImplementation(async (url: string) => {
    const text = JSON.stringify(provider.answer);

    return String(url).includes("generativelanguage")
      ? Response.json({
          candidates: [{ content: { parts: [{ text }] } }],
          usageMetadata: { promptTokenCount: provider.inputTokens, candidatesTokenCount: 200 },
        })
      : Response.json({
          choices: [{ message: { content: text }, finish_reason: "stop" }],
          usage: { prompt_tokens: provider.inputTokens, completion_tokens: 200 },
        });
  });
  vi.stubGlobal("fetch", provider.fetch);
}

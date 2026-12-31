import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";
import { makePdf } from "./support/pdf";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";

// Every server action and API route that takes an id, called for real by a
// student the id does not belong to, against the real schema in memory. Only
// sign-in, file storage and the network are doubles.
//
// Each case is called as the owner, to prove the call is a working one; as
// another student with all of the owner's ids; and as another student with one
// of the owner's ids among their own, for each id it takes. The other student
// must never change the owner's rows, link to them, or see their text.
//
// A new action or route fails the last tests here until it is listed.

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  user: "",
  storage: [] as string[],
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    supabaseStorageBucket: "documents", supabaseServiceRoleKey: "service", rateLimitHmacKey: "x".repeat(32),
    geminiApiKey: "gemini", groqApiKey: "groq",
    geminiDailyRequests: 1_000, geminiStudentRequests: 1_000, geminiScannedReserve: 4,
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {}, supabaseUrl: "http://supabase.test", supabaseAnonKey: "anon", siteUrl: "http://localhost" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`redirect ${url}`); },
  notFound: () => { throw new Error("not found"); },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
}));

const supabase = vi.hoisted(() => () => ({
  auth: { getUser: async () => ({ data: { user: { id: `${mocks.user}-auth`, identities: [] } }, error: null }) },
  storage: {
    from: () => ({
      upload: async (path: string) => { mocks.storage.push(path); return { data: { path }, error: null }; },
      remove: async (paths: string[]) => { mocks.storage.push(...paths); return { data: paths, error: null }; },
      createSignedUrl: async (path: string) => { mocks.storage.push(path); return { data: { signedUrl: `http://files.test/${path}` }, error: null }; },
      download: async (path: string) => { mocks.storage.push(path); return { data: new Blob([makePdf()]), error: null }; },
    }),
  },
}));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => supabase() }));
vi.mock("@/src/lib/supabase/admin", () => ({ createSupabaseAdminClient: supabase }));
vi.mock("@/src/lib/supabase/route-handler", async (original) => ({
  ...await original<typeof import("@/src/lib/supabase/route-handler")>(),
  createRouteHandlerSupabaseClient: supabase,
}));

const OWNER = "owner";
const OTHER = "other";
const SECRET = "PRIVATE-TO-OWNER";

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;
const aiPrompts: string[] = [];

/** One student with one of everything. Ids are `<who>_<thing>`. */
async function seed(who: string) {
  const text = who === OWNER ? SECRET : "Ordinary text";
  const id = (thing: string) => `${who}_${thing}`;
  const userId = id("user");
  const long = `${text} about sleep and screen time. `.repeat(40);
  const card = {
    objective: text, method: { design: "Survey", sample: "", instrument: "", setting: "", yearOfData: "" },
    findings: [{ id: id("finding"), claim: text, pageRef: "p. 1", quote: "" }], limitations: [text], relevanceToQuestion: "",
  };
  const questions = (set: string) => ({
    create: [0, 1, 2, 3, 4].map((position) => ({
      id: id(`${set}question${position || ""}`), prompt: `${text} ${position}?`, choices: ["A", "B", "C", "D"], correctChoice: 0, explanation: text, position,
    })),
  });

  await prisma.user.create({ data: { id: userId, authUserId: `${who}-auth`, email: `${who}@example.test`, onboardingCompleted: true, agreedVersion: AGREEMENT_VERSION, timeZone: "UTC" } });
  await prisma.collection.create({ data: { id: id("collection"), name: text, userId } });
  await prisma.pendingUpload.create({ data: { id: id("pass"), userId, storagePath: `${who}-auth/documents/pass.pdf`, fileName: `${text}.pdf`, declaredSize: 9 } });
  await prisma.document.create({ data: {
    id: id("document"), title: text, content: long, userId, collectionId: id("collection"),
    summary: { create: { id: id("summary"), content: text, model: "m", userId } },
    flashcardSet: { create: { id: id("set"), title: text, model: "m", userId, cards: { create: [0, 1].map((position) => ({ id: id(position ? "card2" : "card"), prompt: text, answer: text, position })) } } },
    quizSet: { create: { id: id("quiz"), title: text, model: "m", userId, questions: questions(""), attempts: { create: {
      id: id("attempt"), correctAnswers: 0, totalQuestions: 5,
      answers: Object.fromEntries([0, 1, 2, 3, 4].map((position) => [id(`question${position || ""}`), 1])),
    } } } },
  } });
  const pdf = (thing: string) => ({
    id: id(thing), title: `${text} ${thing}`, content: "", userId, sourceType: "PDF" as const, extractionStatus: "READY" as const, extractedText: long,
    storageBucket: "documents", storagePath: `${who}-auth/${thing}.pdf`, originalFileName: `${thing}.pdf`, fileMimeType: "application/pdf", fileSizeBytes: 9,
  });
  await prisma.document.createMany({ data: [pdf("pdf"), { ...pdf("sourcepdf"), collectionId: id("collection") }, pdf("newpdf"), { ...pdf("scan"), extractionStatus: "INSUFFICIENT", extractedText: "" }, { ...pdf("upload"), origin: "RESEARCH_SOURCE" }] });
  await prisma.flashcardSet.create({ data: { id: id("deck"), title: text, userId } });

  await prisma.researchProject.create({ data: {
    id: id("project"), title: text, field: "Health", template: "FIVE_CHAPTER", topic: text, researchQuestion: `${text}?`, userId, subQuestions: [{ question: `${text} in detail?` }], coachOutput: { critique: text, candidates: [] },
  } });
  const projectId = id("project");
  await prisma.researchSource.createMany({ data: [
    { id: id("source"), title: text, projectId, userId, position: 0, documentId: id("sourcepdf"), access: "FULL_TEXT", state: "READ", sourceCard: card, cardGeneratedAt: new Date(), cardModel: "m" },
    { id: id("source2"), title: `${text} two`, projectId, userId, position: 1, access: "ABSTRACT_ONLY", abstract: long, origin: "DISCOVERED", externalSource: "openalex", externalId: id("W1") },
    { id: id("unread"), title: `${text} upload`, projectId, userId, position: 2, documentId: id("pdf"), access: "FULL_TEXT" },
    { id: id("scanned"), title: `${text} scan`, projectId, userId, position: 5, documentId: id("scan"), access: "METADATA_ONLY" },
    ...["read2", "read3"].map((thing, index) => ({
      id: id(thing), title: `${text} ${thing}`, projectId, userId, position: 3 + index, documentId: id("sourcepdf"), access: "FULL_TEXT" as const, state: "READ" as const,
      sourceCard: card, cardGeneratedAt: new Date(), cardModel: "m",
    })),
  ] });
  await prisma.researchSection.create({ data: { id: id("section"), slot: "introduction", title: text, order: 0, projectId, userId } });
  await prisma.researchSection.create({ data: {
    id: id("part"), slot: "significance", title: `${text} part`, order: 1, projectId, userId, parentId: id("section"), studentContent: text, formatOptions: { beneficiaries: ["Students"] }, sources: { connect: [{ id: id("source") }] },
  } });
  await prisma.researchSection.createMany({ data: ["emptypart", "literature", "results"].map((thing, index) => ({
    id: id(thing), slot: thing === "literature" ? "rrl" : thing === "results" ? "results" : `custom-${index}`, title: `${text} ${thing}`, order: 2 + index, projectId, userId,
    parentId: thing === "emptypart" ? id("section") : null,
  })) });
  await prisma.researchNote.create({ data: { id: id("note"), content: text, position: 0, projectId, userId, sourceId: id("source") } });
  const claim = { text, sourceIds: [id("source")] };
  await prisma.researchArtifact.create({ data: {
    id: id("artifact"), kind: "THEME_MAP", content: { themes: [{ name: text, claims: [claim] }], unthemedSourceIds: [] }, model: "m", projectId, userId, sourceIds: [id("source")],
  } });

  const { storeResearchCard } = await import("@/src/features/research/domain/chat-reply");
  const reply = (thing: string, content: string, extra: object = {}) => ({ id: id(thing), role: "ASSISTANT" as const, content, ...extra });
  await prisma.chatSession.create({ data: {
    id: id("chat"), title: text, userId, documentId: id("document"),
    messages: { create: [
      { id: id("ask"), role: "USER", content: text }, reply("answer", text),
      { id: id("quizask"), role: "USER", content: "Quiz me", attachedDocumentId: id("document"), createdAt: new Date(Date.now() + 1_000) },
      reply("quizoffer", `I can make 10 questions from "${text}".`, { createdAt: new Date(Date.now() + 2_000) }),
    ] },
  } });
  await prisma.chatSession.create({ data: { id: id("widget"), title: text, userId, surface: "WIDGET", documentId: id("document"), messages: { create: [reply("widgetanswer", text)] } } });
  const section = { kind: "section" as const, sectionId: null, candidateIds: [], missingPart: null, pickedSourceIds: [], format: null, outcome: null };
  await prisma.chatSession.create({ data: {
    id: id("projectchat"), title: text, userId, researchProjectId: projectId, mode: "RESEARCH",
    messages: { create: [
      { id: id("projectask"), role: "USER", content: `What does ${text} find?`, createdAt: new Date(Date.now() - 60_000) },
      reply("projectanswer", text, { researchSourceIds: [id("source")], model: "m", provider: "GROQ", createdAt: new Date(Date.now() - 50_000) }),
      reply("sectioncard", storeResearchCard({ ...section, sectionId: id("part") })),
      reply("missingcard", storeResearchCard({ ...section, missingPart: { slot: "scope-delimitations", title: "Scope", chapterSlot: "introduction" } })),
      reply("paperscard", storeResearchCard({ kind: "papers", query: text, filters: {}, results: [], pages: [{ provider: "openalex", cursor: "x" }], failedProviders: [], libraryMatches: [{ documentId: id("newpdf"), title: text }] })),
    ] },
  } });
  await prisma.chatReplyFlag.create({ data: { id: id("flag"), messageId: id("projectanswer"), userId, reason: "OTHER", question: text, replyText: text } });
}

const rowsOf = async (who: string) => {
  const tables = (await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows;
  const found: string[] = [];
  for (const { tablename } of tables) {
    const { rows } = await db.query<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM "${tablename}" t WHERE to_jsonb(t)::text LIKE '%${who}\\_%'`);
    found.push(...rows.map(({ row }) => `${tablename} ${row}`));
  }
  return found.sort();
};

type Ids = (thing: string) => string;
type Call = (id: Ids) => Promise<unknown>;

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const entry of Array.isArray(value) ? value : [value]) data.append(name, entry);
  }
  return data;
};
const get = (path: string) => new NextRequest(`http://localhost${path}`);
const post = (path: string, body: unknown) => new NextRequest(`http://localhost${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

/** What the caller gets back, in full. */
async function outcomeOf(call: () => Promise<unknown>) {
  try {
    const result = await call();
    if (result instanceof Response) return `${result.status} ${result.headers.get("location") ?? ""} ${await result.text()}`;
    return JSON.stringify(result) ?? "nothing";
  } catch (error) {
    return `threw ${error instanceof Error ? error.message : String(error)}`;
  }
}

const documents = () => import("@/src/features/documents/actions/documents");
const collections = () => import("@/src/features/documents/actions/collections");
const summaries = () => import("@/src/features/documents/actions/summaries");
const uploads = () => import("@/src/features/documents/actions/uploads");
const regenerate = () => import("@/src/features/documents/actions/regenerate");
const decks = () => import("@/src/features/flashcards/actions/decks");
const flashcards = () => import("@/src/features/flashcards/actions/flashcards");
const remediation = () => import("@/src/features/flashcards/actions/remediation");
const attempts = () => import("@/src/features/quizzes/actions/attempts");
const quizzes = () => import("@/src/features/quizzes/actions/generate");
const questionActions = () => import("@/src/features/quizzes/actions/questions");
const details = () => import("@/src/features/research/actions/ai-source-details");
const sectionCard = () => import("@/src/features/research/actions/chat-section-card");
const critique = () => import("@/src/features/research/actions/critique");
const drafts = () => import("@/src/features/research/actions/draft");
const library = () => import("@/src/features/research/actions/library-sources");
const notes = () => import("@/src/features/research/actions/notes");
const outline = () => import("@/src/features/research/actions/outline");
const projects = () => import("@/src/features/research/actions/projects");
const question = () => import("@/src/features/research/actions/question");
const flags = () => import("@/src/features/research/actions/reply-flags");
const review = () => import("@/src/features/research/actions/review");
const scholar = () => import("@/src/features/research/actions/scholar");
const sectionText = () => import("@/src/features/research/actions/section-text");
const cards = () => import("@/src/features/research/actions/source-cards");
const sources = () => import("@/src/features/research/actions/sources");
const synthesis = () => import("@/src/features/research/actions/synthesis");
const partner = () => import("@/src/features/study-partner/actions/study-partner");

const CREDITS = "900";
const NOTES = "Notes that are long enough to be saved as a document of their own.";
const choices = { choice: ["A", "B", "C", "D"], choices: ["A", "B", "C", "D"], "choice-0": "A", "choice-1": "B", "choice-2": "C", "choice-3": "D", correctChoice: "1" };

// What only the project's owner could have been given, so that the other student
// is refused for the project and not for a stale value.
const userOf = (projectId: string) => projectId.replace("_project", "_user");
async function revisionOf(projectId: string) {
  const userId = userOf(projectId);
  const [{ prepareProjectReview }, owned, sections, drafts, rows, artifacts] = await Promise.all([
    import("@/src/features/research/server/readiness"), import("@/src/features/research/server/projects"), import("@/src/features/research/server/sections"),
    import("@/src/features/research/server/section-draft"), import("@/src/features/research/server/sources"), import("@/src/features/research/server/artifacts"),
  ]);
  return prepareProjectReview(
    (await owned.readOwnedProject(userId, projectId))!, await sections.listSections(userId, projectId), await drafts.listDraftSections(userId, projectId),
    await rows.listSources(userId, projectId), await artifacts.listArtifacts(userId, projectId),
  ).revision;
}
async function cardVersionOf(sourceId: string) {
  const [{ cardVersion }, rows] = await Promise.all([import("@/src/features/research/domain/source-card"), import("@/src/features/research/server/sources")]);
  return cardVersion((await rows.getOwnedSource(sourceId.replace("_source", "_user"), sourceId))!);
}
async function ticketFor(projectId: string) {
  const { issueScholarTicket } = await import("@/src/features/research/server/scholar/import-token");
  return issueScholarTicket(userOf(projectId), projectId, {
    key: "openalex:W9", provider: "openalex", externalId: "W9", doi: null, title: "A found paper", authors: [], year: 2020, publication: null, type: null,
    abstract: null, citedByCount: null, isOpenAccess: false, pdfUrl: null, landingUrl: null,
  } as never);
}

const cases: Record<string, Call> = {
  createDocumentAction: async (id) => (await documents()).createDocumentAction({}, form({ title: "New", content: NOTES, collectionId: id("collection") })),
  updateDocumentAction: async (id) => (await documents()).updateDocumentAction({}, form({ documentId: id("document"), title: "New", content: NOTES, collectionId: id("collection") })),
  renameDocumentAction: async (id) => (await documents()).renameDocumentAction(id("document"), "New"),
  deleteDocumentAction: async (id) => (await documents()).deleteDocumentAction(form({ documentId: id("pdf") })),
  moveDocumentsToCollectionAction: async (id) => (await documents()).moveDocumentsToCollectionAction([id("pdf")], id("collection")),
  deleteDocumentsAction: async (id) => (await documents()).deleteDocumentsAction([id("pdf"), id("document")]),
  renameCollectionAction: async (id) => (await collections()).renameCollectionAction({}, form({ collectionId: id("collection"), name: "New" })),
  deleteCollectionAction: async (id) => (await collections()).deleteCollectionAction(form({ collectionId: id("collection") })),
  generateSummaryAction: async (id) => (await summaries()).generateSummaryAction({}, form({ documentId: id("document"), quotedCredits: CREDITS })),
  updateSummaryAction: async (id) => (await summaries()).updateSummaryAction({}, form({ documentId: id("document"), content: "A summary rewritten by hand." })),
  uploadPdfDocumentAction: async (id) => (await uploads()).uploadPdfDocumentAction({}, form({ title: "New", uploadId: id("pass"), collectionId: id("collection") })),
  uploadPdfForComposerAction: async (id) => (await uploads()).uploadPdfForComposerAction({}, form({ uploadId: id("pass") })),
  checkRegenerateAction: async (id) => (await regenerate()).checkRegenerateAction({ documentId: id("document"), prices: { summary: Number(CREDITS) } }),
  regeneratePartAction: async (id) => (await regenerate()).regeneratePartAction({ documentId: id("document"), part: "summary", quotedCredits: Number(CREDITS) }),
  renameFlashcardDeckAction: async (id) => (await decks()).renameFlashcardDeckAction({}, form({ flashcardSetId: id("deck"), title: "New" })),
  deleteFlashcardDeckAction: async (id) => (await decks()).deleteFlashcardDeckAction(form({ flashcardSetId: id("deck") })),
  generateFlashcardsAction: async (id) => (await flashcards()).generateFlashcardsAction({}, form({ documentId: id("document"), count: "10", quotedCredits: CREDITS })),
  submitFlashcardReviewAction: async (id) => (await flashcards()).submitFlashcardReviewAction(id("card"), "good" as never),
  updateFlashcardAction: async (id) => (await flashcards()).updateFlashcardAction({}, form({ flashcardId: id("card"), prompt: "New", answer: "New" })),
  createFlashcardAction: async (id) => (await flashcards()).createFlashcardAction({}, form({ flashcardSetId: id("set"), prompt: "New", answer: "New" })),
  deleteFlashcardAction: async (id) => (await flashcards()).deleteFlashcardAction({}, form({ flashcardId: id("card") })),
  generateRemediationFlashcardsAction: async (id) => (await remediation()).generateRemediationFlashcardsAction({}, form({ attemptId: id("attempt"), quotedCredits: CREDITS })),
  submitQuizAttemptAction: async (id) => (await attempts()).submitQuizAttemptAction({}, form({
    quizSetId: id("quiz"), ...Object.fromEntries(["", 1, 2, 3, 4].map((n) => [`answer-${id(`question${n}`)}`, "0"])),
  })),
  generateQuizAction: async (id) => (await quizzes()).generateQuizAction({}, form({ documentId: id("document"), count: "10", quotedCredits: CREDITS })),
  quoteCollectionQuizAction: async (id) => (await quizzes()).quoteCollectionQuizAction(id("collection")),
  generateCollectionQuizAction: async (id) => (await quizzes()).generateCollectionQuizAction({}, form({ collectionId: id("collection"), count: "10", quotedCredits: CREDITS })),
  updateQuizQuestionAction: async (id) => (await questionActions()).updateQuizQuestionAction({}, form({ questionId: id("question"), prompt: "New?", explanation: "New", ...choices })),
  createQuizQuestionAction: async (id) => (await questionActions()).createQuizQuestionAction({}, form({ quizSetId: id("quiz"), prompt: "New?", explanation: "New", ...choices })),
  deleteQuizQuestionAction: async (id) => (await questionActions()).deleteQuizQuestionAction({}, form({ questionId: id("question") })),

  quoteAiDetailsAction: async (id) => (await details()).quoteAiDetailsAction({ projectId: id("project"), sourceIds: [id("unread")] }),
  fillAiDetailsAction: async (id) => (await details()).fillAiDetailsAction({}, form({ projectId: id("project"), sourceId: [id("unread")], quotedCredits: CREDITS })),
  setSectionCardTargetAction: async (id) => (await sectionCard()).setSectionCardTargetAction({}, form({ projectId: id("project"), sessionId: id("projectchat"), messageId: id("sectioncard"), sectionId: id("emptypart") })),
  addSectionCardPartAction: async (id) => (await sectionCard()).addSectionCardPartAction({}, form({ projectId: id("project"), sessionId: id("projectchat"), messageId: id("missingcard"), chapterId: id("section") })),
  runSectionCardAction: async (id) => (await sectionCard()).runSectionCardAction({}, form({
    projectId: id("project"), sessionId: id("projectchat"), messageId: id("sectioncard"), sectionId: id("part"), sourceId: [id("source")], mode: "STRUCTURE", quotedCredits: CREDITS,
  })),
  critiqueSectionAction: async (id) => (await critique()).critiqueSectionAction({}, form({ projectId: id("project"), sectionId: id("part"), quotedCredits: CREDITS })),
  setPartFormatAction: async (id) => (await drafts()).setPartFormatAction({}, form({ projectId: id("project"), sectionId: id("part"), format: "per-beneficiary" })),
  confirmSectionDraftModeAction: async (id) => (await drafts()).confirmSectionDraftModeAction({}, form({ projectId: id("project"), sectionId: id("part"), mode: "DRAFT" })),
  generateSectionDraftAction: async (id) => (await drafts()).generateSectionDraftAction({}, form({ projectId: id("project"), sectionId: id("part"), mode: "STRUCTURE", quotedCredits: CREDITS })),
  listLibraryForProjectAction: async (id) => (await library()).listLibraryForProjectAction(id("project")),
  addFromLibraryAction: async (id) => (await library()).addFromLibraryAction({}, form({ projectId: id("project"), documentId: [id("newpdf")] })),
  createNoteAction: async (id) => (await notes()).createNoteAction({}, form({ projectId: id("project"), sourceId: id("source"), sectionId: id("part"), kind: "IDEA", content: "New" })),
  updateNoteAction: async (id) => (await notes()).updateNoteAction({}, form({ noteId: id("note"), projectId: id("project"), sourceId: id("source"), kind: "IDEA", content: "New" })),
  deleteNoteAction: async (id) => (await notes()).deleteNoteAction({}, form({ noteId: id("note"), projectId: id("project") })),
  createOutlineAction: async (id) => (await outline()).createOutlineAction({}, form({ projectId: id("project") })),
  generateBriefsAction: async (id) => (await outline()).generateBriefsAction({}, form({ projectId: id("project"), quotedCredits: CREDITS })),
  regenerateBriefAction: async (id) => (await outline()).regenerateBriefAction({}, form({ projectId: id("project"), sectionId: id("part"), quotedCredits: CREDITS })),
  addSectionAction: async (id) => (await outline()).addSectionAction({}, form({ projectId: id("project"), title: "New" })),
  addPartAction: async (id) => (await outline()).addPartAction({}, form({ projectId: id("project"), chapterId: id("section"), title: "New" })),
  addStandardPartsAction: async (id) => (await outline()).addStandardPartsAction({}, form({ projectId: id("project"), chapterId: id("section") })),
  refreshThemePartsAction: async (id) => (await outline()).refreshThemePartsAction({}, form({ projectId: id("project"), chapterId: id("literature") })),
  refreshFindingsPartsAction: async (id) => (await outline()).refreshFindingsPartsAction({}, form({ projectId: id("project"), chapterId: id("results") })),
  renameSectionAction: async (id) => (await outline()).renameSectionAction({}, form({ projectId: id("project"), sectionId: id("part"), title: "New" })),
  deleteSectionAction: async (id) => (await outline()).deleteSectionAction({}, form({ projectId: id("project"), sectionId: id("part") })),
  reorderSectionsAction: async (id) => (await outline()).reorderSectionsAction({}, form({ projectId: id("project"), orderedIds: ["section", "emptypart", "part", "literature", "results"].map(id).join(",") })),
  assignSourceAction: async (id) => (await outline()).assignSourceAction({}, form({ projectId: id("project"), sectionId: id("part"), sourceId: id("source2"), assigned: "on" })),
  assignNoteAction: async (id) => (await outline()).assignNoteAction({}, form({ projectId: id("project"), noteId: id("note"), sectionId: id("part") })),
  editBriefAction: async (id) => (await outline()).editBriefAction({}, form({
    projectId: id("project"), sectionId: id("part"), argument: "New", literaturePoints: JSON.stringify([{ text: "Point", sourceIds: [id("source")] }]),
  })),
  setWordTargetAction: async (id) => (await outline()).setWordTargetAction({}, form({ projectId: id("project"), sectionId: id("part"), wordTarget: "900" })),
  renameResearchProjectAction: async (id) => (await projects()).renameResearchProjectAction({}, form({ projectId: id("project"), title: "New" })),
  setResearchProjectArchivedAction: async (id) => (await projects()).setResearchProjectArchivedAction({}, form({ projectId: id("project"), archived: "true" })),
  deleteResearchProjectAction: async (id) => (await projects()).deleteResearchProjectAction({}, form({ projectId: id("project") })),
  runQuestionCoachAction: async (id) => (await question()).runQuestionCoachAction({}, form({ projectId: id("project"), topic: "How sleep and screens are related in teenagers", quotedCredits: CREDITS })),
  saveQuestionAction: async (id) => (await question()).saveQuestionAction({}, form({ projectId: id("project"), researchQuestion: "How does screen time relate to sleep in teenagers?" })),
  discardCoachRunAction: async (id) => (await question()).discardCoachRunAction({}, form({ projectId: id("project") })),
  flagReplyAction: async (id) => (await flags()).flagReplyAction({}, form({ messageId: id("projectanswer"), reason: "NO_SOURCE" })),
  unflagReplyAction: async (id) => (await flags()).unflagReplyAction({}, form({ messageId: id("projectanswer") })),
  generateProjectReviewAction: async (id) => (await review()).generateProjectReviewAction({}, form({ projectId: id("project"), quotedCredits: CREDITS, revision: await revisionOf(id("project")) })),
  attachScholarPdfAction: async (id) => (await scholar()).attachScholarPdfAction({}, form({ projectId: id("project"), sourceId: id("source2"), uploadId: id("pass") })),
  resolveScholarUploadAction: async (id) => (await scholar()).resolveScholarUploadAction({}, form({ projectId: id("project"), sourceId: id("source2"), documentId: id("upload"), choice: "separate" })),
  saveSectionTextAction: async (id) => (await sectionText()).saveSectionTextAction({ projectId: id("project"), sectionId: id("emptypart"), text: "New", basis: "" }),
  generateSourceCardAction: async (id) => (await cards()).generateSourceCardAction({}, form({ sourceId: id("unread"), quotedCredits: CREDITS })),
  generateSourceCardFromPdfAction: async (id) => (await cards()).generateSourceCardFromPdfAction({}, form({ sourceId: id("scanned"), confirmed: "true", quotedCredits: CREDITS })),
  planMissingCardsAction: async (id) => (await cards()).planMissingCardsAction({}, form({ projectId: id("project"), onlySourceIds: [id("unread")] })),
  generateNextMissingCardAction: async (id) => (await cards()).generateNextMissingCardAction(id("project"), [], [id("unread")], Number(CREDITS)),
  updateSourceCardAction: async (id) => (await cards()).updateSourceCardAction({}, form({ sourceId: id("source"), cardVersion: await cardVersionOf(id("source")), card: JSON.stringify({
    objective: "New", method: { design: "", sample: "", instrument: "", setting: "", yearOfData: "" }, findings: [{ claim: "New", pageRef: "", quote: "" }], limitations: [], relevanceToQuestion: "",
  }) })),
  addManualSourceAction: async (id) => (await sources()).addManualSourceAction({}, form({ projectId: id("project"), title: "New", authors: "[]" })),
  addUploadedSourceAction: async (id) => (await sources()).addUploadedSourceAction({}, form({ projectId: id("project"), fileName: "paper.pdf", uploadId: id("pass") })),
  confirmSourceMetadataAction: async (id) => (await sources()).confirmSourceMetadataAction({}, form({ sourceId: id("source"), title: "New", authors: "[]" })),
  setSourceTriageAction: async (id) => (await sources()).setSourceTriageAction({}, form({ sourceId: id("source"), state: "READ", relevance: "3" })),
  reorderSourcesAction: async (id) => (await sources()).reorderSourcesAction({}, form({ projectId: id("project"), orderedIds: ["source2", "source", "unread", "read2", "read3", "scanned"].map(id).join(",") })),
  deleteSourceAction: async (id) => (await sources()).deleteSourceAction({}, form({ projectId: id("project"), sourceId: id("source") })),
  generateSynthesisAction: async (id) => (await synthesis()).generateSynthesisAction({}, form({ projectId: id("project"), quotedCredits: CREDITS })),
  updateArtifactAction: async (id) => (await synthesis()).updateArtifactAction({}, form({
    artifactId: id("artifact"), projectId: id("project"), content: JSON.stringify({ themes: [{ name: "New", claims: [{ text: "New", sourceIds: [id("source")] }] }], unthemedSourceIds: [] }),
  })),
  sendStudyPartnerMessageAction: async (id) => (await partner()).sendStudyPartnerMessageAction({}, form({ message: "Why?", sessionId: id("chat"), documentId: id("document") })),
  renameStudyPartnerSessionAction: async (id) => (await partner()).renameStudyPartnerSessionAction(id("chat"), "New"),
  "renameStudyPartnerSessionAction (project chat)": async (id) => (await partner()).renameStudyPartnerSessionAction(id("projectchat"), "New", id("project")),
  toggleStudyPartnerSessionPinAction: async (id) => (await partner()).toggleStudyPartnerSessionPinAction(id("chat"), true),
  deleteStudyPartnerSessionAction: async (id) => (await partner()).deleteStudyPartnerSessionAction(id("chat")),
  "deleteStudyPartnerSessionAction (project chat)": async (id) => (await partner()).deleteStudyPartnerSessionAction(id("projectchat"), id("project")),

  "GET documents/[documentId]/export": async (id) => (await import("@/app/api/documents/[documentId]/export/route")).GET(get("/x"), { params: Promise.resolve({ documentId: id("document") }) }),
  "GET uploads/documents/[documentId]/file": async (id) => (await import("@/app/api/uploads/documents/[documentId]/file/route")).GET(get("/x"), { params: Promise.resolve({ documentId: id("pdf") }) }),
  "POST uploads/close": async (id) => (await import("@/app/api/uploads/close/route")).POST(post("/x", { uploadIds: [id("pass")] })),
  "GET research/[projectId]/export": async (id) => (await import("@/app/api/research/[projectId]/export/route")).GET(get("/x?appendix=1"), { params: Promise.resolve({ projectId: id("project") }) }),
  "GET study-partner/widget": async (id) => (await import("@/app/api/study-partner/widget/route")).GET(get(`/x?documentId=${id("document")}`)),
  "POST study-partner/messages": async (id) => (await import("@/app/api/study-partner/messages/route")).POST(post("/x", { message: "Why?", sessionId: id("chat"), documentId: id("document") })),
  "POST study-partner/messages (accept a quiz)": async (id) => (await import("@/app/api/study-partner/messages/route")).POST(post("/x", { acceptQuizOffer: id("quizoffer"), quotedCredits: 900, replacedQuiz: `${id("quiz")}.1.5.1` })),
  "POST research/messages": async (id) => (await import("@/app/api/research/messages/route")).POST(post("/x", { message: "What do the papers find?", projectId: id("project"), sessionId: id("projectchat") })),
  "POST research/messages (ask again)": async (id) => (await import("@/app/api/research/messages/route")).POST(post("/x", { projectId: id("project"), sessionId: id("projectchat"), messageId: id("projectanswer"), quotedCredits: 900, intent: "ask-again" })),
  "POST research/messages/quote": async (id) => (await import("@/app/api/research/messages/quote/route")).POST(post("/x", { projectId: id("project"), sessionId: id("projectchat"), messageId: id("projectanswer") })),
  "POST research/search": async (id) => (await import("@/app/api/research/search/route")).POST(post("/x", { intent: "identifier", identifier: "10.1000/xyz123", projectId: id("project") })),
  "POST research/import": async (id) => (await import("@/app/api/research/import/route")).POST(post("/x", { projectId: id("project"), ticket: await ticketFor(id("project")) })),
  "POST research/chat-papers/import": async (id) => (await import("@/app/api/research/chat-papers/import/route")).POST(post("/x", {
    projectId: id("project"), sessionId: id("projectchat"), messageId: id("paperscard"), keys: [`library:${id("newpdf")}`],
  })),
  "POST research/chat-papers/more": async (id) => (await import("@/app/api/research/chat-papers/more/route")).POST(post("/x", { projectId: id("project"), sessionId: id("projectchat"), messageId: id("paperscard") })),
};

/** These change nothing even for the owner: they read, or their lookup is offline here. */
const reads = new Set([
  "quoteCollectionQuizAction", "checkRegenerateAction", "quoteAiDetailsAction", "listLibraryForProjectAction", "createOutlineAction", "confirmSectionDraftModeAction",
  "GET documents/[documentId]/export", "GET uploads/documents/[documentId]/file", "GET research/[projectId]/export", "GET study-partner/widget",
  "POST research/messages/quote", "POST research/search", "POST research/chat-papers/more",
]);

/**
 * These save the source ids they are sent inside the student's own brief or
 * theme map, unchecked. Nothing is read through them: an id is only ever
 * matched against the student's own project's sources, so a foreign one shows
 * as a removed source.
 */
const storesIdsUnchecked = new Set(["editBriefAction", "updateArtifactAction"]);

/** Answers everyone the same, so that an id can't be tried out. Only the owner's rows change. */
const answersTheSame = new Set(["POST uploads/close"]);

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
}, 60_000);

afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

beforeEach(() => {
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
    aiPrompts.push(String(init?.body ?? ""));
    return Response.json({ error: { message: "Service Unavailable" } }, { status: 503 });
  }));
});

async function run(who: string, call: Call, id: Ids) {
  await db.exec('TRUNCATE "User", "RateLimitBucket", "ScholarCacheEntry" CASCADE');
  await seed(OWNER);
  await seed(OTHER);
  mocks.user = who;
  mocks.storage.length = 0;
  aiPrompts.length = 0;
  const before = await rowsOf(OWNER);
  const outcome = await outcomeOf(() => call(id));
  return { outcome, before, after: await rowsOf(OWNER), others: await rowsOf(OTHER), prompts: aiPrompts.join("\n"), storage: [...mocks.storage] };
}

function expectNothingReached(result: Awaited<ReturnType<typeof run>>, name: string) {
  const after = storesIdsUnchecked.has(name) ? result.after.filter((row) => !row.includes('"userId": "other_user"')) : result.after;
  expect(after).toEqual(result.before);
  // Nor may the owner's words be copied into the other student's rows.
  expect(result.others.filter((row) => row.includes(SECRET) && !result.before.includes(row))).toEqual([]);
  expect(result.outcome).not.toContain(SECRET);
  expect(result.prompts).not.toContain(SECRET);
  expect(result.storage.filter((path) => path.startsWith(`${OWNER}-auth`))).toEqual([]);
}

describe.each(Object.entries(cases))("%s", (name, call) => {
  it("refuses another student", async () => {
    const used = new Set<string>();
    const own = await run(OWNER, call, (thing) => { used.add(thing); return `${OWNER}_${thing}`; });
    // Proof that the call is a working one, so a refusal below means something.
    if (!reads.has(name)) expect({ outcome: own.outcome, worked: own.prompts.length > 0 || String(own.after) !== String(own.before) }).toMatchObject({ worked: true });
    if (process.env.SHOW) process.stdout.write(`${name}: ${own.outcome.slice(0, 170)} | rows ${JSON.stringify(own.after) !== JSON.stringify(own.before)} ai ${own.prompts.length > 0}\n`);

    const all = await run(OTHER, call, (thing) => `${OWNER}_${thing}`);
    expectNothingReached(all, name);
    // The owner's own call did something this one did not.
    if (answersTheSame.has(name)) expect(all.outcome).toBe(own.outcome);
    else expect([own.outcome, own.after.length, own.prompts.length > 0]).not.toEqual([all.outcome, all.after.length, all.prompts.length > 0]);

    if (used.size > 1) {
      for (const foreign of used) {
        expectNothingReached(await run(OTHER, call, (thing) => `${thing === foreign ? OWNER : OTHER}_${thing}`), name);
      }
    }
  }, 60_000);
});

describe("nothing is left out", () => {
  const listed = Object.keys(cases).map((name) => name.replace(/ \(.*/, ""));

  // These take no id: they act on the signed-in student alone.
  const withoutId = [
    "createCollectionAction", "createFlashcardDeckAction", "resetFlashcardSchedulingAction", "createResearchProjectAction", "startPdfUploadAction",
    "updateDisplayNameAction", "changePasswordAction", "unlinkGoogleAction", "syncTimeZoneAction", "updatePreferenceAction",
    "clearChatHistoryAction", "deleteStudyDataAction", "deleteAccountAction",
    // Its reply id opens nothing: it is only saved as text, for the owner.
    "sendReportAction",
  ];
  // Nobody but the owner of Thales may call these: test/invited-students.test.tsx and test/owner-reports.test.tsx.
  const ownerOnly = ["inviteStudentsAction", "removeInviteAction", "deleteReportAction"];
  const routesWithoutId = [
    "GET auth/callback", "GET auth/google", "GET auth/google/link", "POST csp-report", "POST errors/client", "GET export", "GET health/db", "GET usage",
  ];

  it("every server action", () => {
    const found = readdirSync(join(process.cwd(), "src/features"), { recursive: true, encoding: "utf8" })
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => /\/actions\/.*\.ts$/.test(path) && !path.startsWith("auth/"))
      .flatMap((path) => {
        const source = readFileSync(join(process.cwd(), "src/features", path), "utf8");
        return /^"use server"/m.test(source) ? [...source.matchAll(/^export (?:async function|const) (\w+)/gm)].map((match) => match[1]) : [];
      });
    expect([...new Set([...listed.filter((name) => !name.includes(" ")), ...withoutId, ...ownerOnly])].sort()).toEqual(found.sort());
  });

  it("every API route", () => {
    const found = readdirSync(join(process.cwd(), "app/api"), { recursive: true, encoding: "utf8" })
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => path.endsWith("/route.ts"))
      .flatMap((path) => [...readFileSync(join(process.cwd(), "app/api", path), "utf8").matchAll(/^export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/gm)]
        .map((match) => `${match[1]} ${path.replace("/route.ts", "")}`));
    expect([...new Set([...listed.filter((name) => name.includes(" ")), ...routesWithoutId])].sort()).toEqual(found.sort());
  });
});

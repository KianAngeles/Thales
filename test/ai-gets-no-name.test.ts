import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import ts from "typescript";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";
import { createDatabase } from "./support/database";
import { makePdf } from "./support/pdf";

// No AI is ever sent the student's name or email. Every feature runs for real,
// from its action or route to the request; only the servers behind `fetch` are
// doubles. The runs and the calls are listed from the files, so a new one fails
// here until it is added below.

const NAME = "Zorvanthe Quillbrakk";
const EMAIL = "vexmoor.7731@plinthwick.example";
const PRIVATE = /zorvanthe|quillbrakk|vexmoor|plinthwick/i;
const AI_HOSTS = { gemini: "generativelanguage.googleapis.com", groq: "api.groq.com", openrouter: "openrouter.ai" };
type Ai = keyof typeof AI_HOSTS;
const AIS = Object.keys(AI_HOSTS) as Ai[];

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  jar: new Map<string, string>(),
  /** Runs `work` as the metered run on this line. */
  during: null as null | (<T>(work: () => T) => T),
  /** Later work of the same run, begun outside it. */
  sameRun: null as null | (() => <T>(work: () => T) => T),
  /** Notes who asked, for a request that is only sent after a wait. */
  asked: null as null | (<T>(work: () => T) => T),
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    supabaseStorageBucket: "documents", supabaseServiceRoleKey: "service", rateLimitHmacKey: "x".repeat(32),
    geminiApiKey: "gemini", groqApiKey: "groq", openrouterApiKey: "openrouter", openrouterChatModel: "some/model",
    geminiDailyRequests: 1_000, geminiStudentRequests: 1_000, geminiScannedReserve: 4,
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({
  publicEnv: { googleAuthFlag: true }, supabaseUrl: "https://signin.supabase.test", supabaseAnonKey: "anon",
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => {
  const redirect = (url: string) => { throw new Error(`redirect ${url}`); };
  return { redirect, permanentRedirect: redirect, notFound: () => redirect("not-found"), unstable_rethrow: () => {} };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined),
    getAll: () => [...mocks.jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => { mocks.jar.set(name, value); },
  }),
}));
// The real meter, noting which line began the run a request belongs to.
vi.mock("@/src/features/usage/server/meter", async (original) => {
  const meter = await original<typeof import("@/src/features/usage/server/meter")>();
  return {
    ...meter,
    runMetered: (input: never, work: () => Promise<unknown>) => mocks.during!(() => meter.runMetered(input, work)),
    beginMeteredTurn: (input: never) => mocks.during!(async () => {
      const inRun = mocks.sameRun!();
      const turn = await meter.beginMeteredTurn(input);
      return { ...turn, run: (work: () => Promise<unknown>) => inRun(() => turn.run(work)) };
    }),
  };
});
// Counted in the database before it is sent, and a wait drops callers from the stack.
vi.mock("@/src/lib/ai/gemini/request", async (original) => {
  const { sendToGemini } = await original<typeof import("@/src/lib/ai/gemini/request")>();
  return { sendToGemini: (input: never) => mocks.asked!(() => sendToGemini(input)) };
});

const root = process.cwd().replaceAll("\\", "/");
/** The app's own lines in the calls that led here, nearest first: `src/a.ts:12`. */
function linesHere() {
  const before = Error.stackTraceLimit;
  Error.stackTraceLimit = 100;
  const stack = new Error().stack!;
  Error.stackTraceLimit = before;
  return stack.replaceAll("\\", "/").replaceAll("%20", " ").split("\n")
    .flatMap((line) => line.split(`${root}/`)[1]?.match(/^((?:src|app)\/.+?:\d+):\d+/)?.[1] ?? []);
}

const runs = new AsyncLocalStorage<string>();
const askers = new AsyncLocalStorage<string[]>();
mocks.asked = (work) => askers.run(linesHere(), work);
mocks.during = (work) => runs.run(linesHere()[0]!, work);
mocks.sameRun = () => {
  const run = runs.getStore()!;
  return (work) => runs.run(run, work);
};

type Sent = { ai: Ai; text: string; body: string; run: string | undefined; lines: string[] };
let sent: Sent[];
let answering: Ai;

const REPLY = "Sleep helps recall.";
const lines = (...events: object[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));

/** Prose gets a reply. Anything with a fixed shape gets one that can't be used, so the AI is asked again more firmly. */
function answerFrom(ai: Ai, url: URL, body: { stream?: boolean; response_format?: object; generationConfig?: { responseMimeType?: string } }) {
  if (ai !== answering) return Response.json({ error: { message: "Service Unavailable" } }, { status: 503 });
  const text = body.response_format || body.generationConfig?.responseMimeType ? "{}" : REPLY;
  if (ai === "gemini") {
    const answer = { candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } };
    return url.pathname.includes("stream") ? lines(answer) : Response.json(answer);
  }
  const usage = { prompt_tokens: 10, completion_tokens: 5 };
  return body.stream
    ? lines({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }, { choices: [], usage })
    : Response.json({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage });
}

const person = { id: "11111111-1111-4111-8111-111111111111", email: EMAIL, user_metadata: { full_name: NAME }, identities: [{ provider: "google", identity_data: { email: EMAIL, full_name: NAME } }] };

async function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const ai = AIS.find((name) => AI_HOSTS[name] === url.hostname);
  const callers = [...linesHere(), ...(askers.getStore() ?? [])];
  if (ai) {
    const body = await request.text();
    const headers = [...request.headers].map(([name, value]) => `${name}: ${value}`).join("\n");
    sent.push({ ai, body, text: `${decodeURIComponent(url.href)}\n${headers}\n${body}`, run: runs.getStore(), lines: callers });
    return answerFrom(ai, url, JSON.parse(body));
  }
  if (url.hostname !== "signin.supabase.test") throw new Error(`unexpected ${url.href}`);
  if (url.pathname.endsWith("/user")) return Response.json(person);
  if (url.pathname.startsWith("/storage/v1/object/")) return new Response(makePdf());
  throw new Error(`unexpected ${url.href}`);
}

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
}, 60_000);

afterAll(async () => {
  await (globalThis as { pgPool?: { end(): Promise<void> } }).pgPool?.end();
  await server?.stop();
  await db?.close();
});

const text = "Sleep and memory in class. ".repeat(60);
const card = (index: number) => ({
  rulesVersion: 3, objective: `Objective ${index}`,
  method: { design: "Survey", sample: "40 students", instrument: "", setting: "", yearOfData: "" },
  findings: [{ id: `f${index}`, claim: `Finding number ${index} about sleep`, pageRef: "p. 2", quote: "", pdfPage: null, section: null }],
  limitations: [], relevanceToQuestion: "It fits.",
});

/** One student with something of everything. */
async function seed(displayName: string | null = NAME) {
  await db.exec('TRUNCATE "User", "RateLimitBucket" CASCADE');
  const userId = "sam";
  await prisma.user.create({ data: {
    id: userId, authUserId: person.id, email: EMAIL, displayName, onboardingCompleted: true, agreedVersion: AGREEMENT_VERSION, timeZone: "UTC",
  } });
  await prisma.collection.create({ data: { id: "biology", name: "Biology", userId } });
  await prisma.document.create({ data: {
    id: "notes", title: "Sleep", content: text, userId, collectionId: "biology",
    summary: { create: { userId, content: "Sleep helps.", model: "m" } },
    flashcardSet: { create: { userId, title: "Sleep", cards: { create: { prompt: "Why?", answer: "Recall.", position: 0 } } } },
    quizSet: { create: {
      userId, title: "Sleep", model: "m",
      questions: { create: { id: "q1", prompt: "What helps?", choices: ["Sleep", "Noise", "Salt", "Rain"], correctChoice: 0, explanation: "Sleep.", position: 0 } },
      attempts: { create: { id: "attempt", correctAnswers: 0, totalQuestions: 1, answers: { q1: 1 } } },
    } },
  } });
  await prisma.document.create({ data: {
    id: "paper", title: "A PDF", content: "", userId, collectionId: "biology", sourceType: "PDF", storageBucket: "documents", storagePath: `${person.id}/paper.pdf`,
    extractedText: text, extractionStatus: "READY",
  } });
  await prisma.researchProject.create({ data: { id: "p1", userId, title: "Sleep project", topic: "Sleep", field: "Education", researchQuestion: "How does sleep relate to grades?" } });
  for (const index of [1, 2, 3, 4, 5, 6]) {
    const scanned = index === 6;
    const read = index < 5;
    await prisma.document.create({ data: {
      id: `d${index}`, title: `Paper ${index}`, content: "", userId, origin: "RESEARCH_SOURCE", sourceType: "PDF",
      storageBucket: "documents", storagePath: `${person.id}/d${index}.pdf`,
      extractedText: scanned ? null : text, extractionStatus: scanned ? "INSUFFICIENT" : "READY",
    } });
    await prisma.researchSource.create({ data: {
      id: `s${index}`, documentId: `d${index}`, userId, projectId: "p1", title: `Paper ${index} on sleep`, position: index,
      access: "FULL_TEXT", state: "READ", ...(read ? { year: 2020, metadataVerified: true, sourceCard: card(index), cardGeneratedAt: new Date() } : {}),
    } });
  }
  await prisma.researchSection.create({ data: { id: "chapter", slot: "introduction", title: "Introduction", order: 0, userId, projectId: "p1" } });
  await prisma.researchSection.create({ data: {
    id: "part", slot: "background", title: "Background", order: 1, userId, projectId: "p1", parentId: "chapter",
    studentContent: "Sleep might help recall.", sources: { connect: [{ id: "s1" }, { id: "s2" }] },
  } });
  await prisma.chatSession.create({ data: {
    id: "project-chat", title: "Chat", userId, mode: "RESEARCH", researchProjectId: "p1",
    messages: { create: [
      { role: "USER", content: "What helps recall?", createdAt: new Date(2026, 1, 1) },
      { id: "reply", role: "ASSISTANT", content: "Sleep [@s1#f1].", researchSourceIds: ["s1"], createdAt: new Date(2026, 1, 2) },
    ] },
  } });
  await prisma.chatReplyFlag.create({ data: { userId, messageId: "reply", reason: "OTHER", question: "What helps recall?", replyText: "Sleep." } });
}

beforeEach(async () => {
  sent = [];
  answering = "gemini";
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  mocks.jar.clear();
  mocks.jar.set("sb-signin-auth-token", JSON.stringify({
    access_token: "access", refresh_token: "refresh", token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: person,
  }));
  await seed();
});

const PRICE = "999999";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries({ quotedCredits: PRICE, ...fields })) data.set(name, value);
  return data;
};
/** An action, up to where it sends the student next. */
const act = async (action: (state: never, data: FormData) => Promise<unknown>, fields: Record<string, string>) => {
  try {
    return await action({} as never, form(fields));
  } catch (error) {
    if (!(error as Error).message.startsWith("redirect ")) throw error;
  }
};
const post = async (route: "study-partner" | "research", body: object) => {
  const { POST } = route === "research" ? await import("@/app/api/research/messages/route") : await import("@/app/api/study-partner/messages/route");
  const request = new NextRequest(`http://localhost/api/${route}/messages`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  for (const [name, value] of mocks.jar) request.cookies.set(name, value);
  const answer = await POST(request);
  expect(answer.status).toBe(200);
  return answer.text();
};
const project = { projectId: "p1" };
const part = { ...project, sectionId: "part" };
const again = { ...project, sessionId: "project-chat", messageId: "reply", quotedCredits: Number(PRICE) };

const features: Record<string, () => Promise<unknown>> = {
  "a chat": () => post("study-partner", { message: "Why sleep?" }),
  "a chat about a document": () => post("study-partner", { message: "Why sleep?", documentId: "notes" }),
  "a chat about a PDF": () => post("study-partner", { message: "Why sleep?", documentId: "paper" }),
  "the small window": () => post("study-partner", { message: "Where are my quizzes?", surface: "WIDGET" }),
  "a quiz from chat": async () => {
    await post("study-partner", { message: "Quiz me on this", documentId: "notes" });
    const offer = await prisma.chatMessage.findFirstOrThrow({ where: { role: "ASSISTANT", session: { mode: { not: "RESEARCH" } } } });
    const { readReplacedQuizzes } = await import("@/src/features/study-partner/server/replaced-quiz");
    const replaced = (await readReplacedQuizzes(["notes"])).get("notes");
    await post("study-partner", { acceptQuizOffer: offer.id, quotedCredits: Number(PRICE), replacedQuiz: replaced?.version });
  },
  "the chat form": async () => act((await import("@/src/features/study-partner/actions/study-partner")).sendStudyPartnerMessageAction, { message: "Why sleep?", documentId: "notes" }),
  "a project chat": () => post("research", { ...project, message: "What do my sources say about sleep?" }),
  "asking again": () => post("research", { ...again, intent: "ask-again" }),
  "asking again using all": () => post("research", { ...again, intent: "ask-all" }),
  "a summary": async () => act((await import("@/src/features/documents/actions/summaries")).generateSummaryAction, { documentId: "notes" }),
  "regenerating everything": async () => {
    const { regeneratePartAction } = await import("@/src/features/documents/actions/regenerate");
    for (const part of ["summary", "flashcards", "quiz"] as const) await regeneratePartAction({ documentId: "notes", part, quotedCredits: Number(PRICE) });
  },
  "flashcards": async () => act((await import("@/src/features/flashcards/actions/flashcards")).generateFlashcardsAction, { documentId: "paper", count: "10" }),
  "cards on missed questions": async () => act((await import("@/src/features/flashcards/actions/remediation")).generateRemediationFlashcardsAction, { attemptId: "attempt" }),
  "a quiz": async () => act((await import("@/src/features/quizzes/actions/generate")).generateQuizAction, { documentId: "notes", count: "10" }),
  "a collection quiz": async () => act((await import("@/src/features/quizzes/actions/generate")).generateCollectionQuizAction, { collectionId: "biology", count: "10" }),
  "the question coach": async () => act((await import("@/src/features/research/actions/question")).runQuestionCoachAction, { ...project, topic: "Sleep" }),
  "a source card": async () => act((await import("@/src/features/research/actions/source-cards")).generateSourceCardAction, { sourceId: "s5" }),
  "a source card from a scan": async () => act((await import("@/src/features/research/actions/source-cards")).generateSourceCardFromPdfAction, { sourceId: "s6", confirmed: "true" }),
  "every missing source card": async () => (await import("@/src/features/research/actions/source-cards")).generateNextMissingCardAction("p1", [], undefined, Number(PRICE)),
  "source details": async () => act((await import("@/src/features/research/actions/ai-source-details")).fillAiDetailsAction, { ...project, sourceId: "s5" }),
  "a synthesis": async () => act((await import("@/src/features/research/actions/synthesis")).generateSynthesisAction, project),
  "the briefs": async () => act((await import("@/src/features/research/actions/outline")).generateBriefsAction, project),
  "one brief": async () => act((await import("@/src/features/research/actions/outline")).regenerateBriefAction, part),
  "Coach": async () => act((await import("@/src/features/research/actions/draft")).generateSectionDraftAction, { ...part, mode: "COACH" }),
  "Structure": async () => act((await import("@/src/features/research/actions/draft")).generateSectionDraftAction, { ...part, mode: "STRUCTURE" }),
  "a critique": async () => act((await import("@/src/features/research/actions/critique")).critiqueSectionAction, part),
  "the AI review": async () => {
    const { generateProjectReviewAction } = await import("@/src/features/research/actions/review");
    return act(generateProjectReviewAction, { ...project, revision: await reviewRevision() });
  },
};

/** What the Review tab puts in its form. */
async function reviewRevision() {
  const [{ prepareProjectReview }, { readOwnedProject }, { listSections }, { listDraftSections }, { listSources }, { listArtifacts }] = await Promise.all([
    import("@/src/features/research/server/readiness"), import("@/src/features/research/server/projects"),
    import("@/src/features/research/server/sections"), import("@/src/features/research/server/section-draft"),
    import("@/src/features/research/server/sources"), import("@/src/features/research/server/artifacts"),
  ]);
  return prepareProjectReview(
    (await readOwnedProject("sam", "p1"))!, await listSections("sam", "p1"), await listDraftSections("sam", "p1"),
    await listSources("sam", "p1"), await listArtifacts("sam", "p1"),
  ).revision;
}

/** Every use of these names in the app, by line. A renamed import or a function handed on counts, and never matches a request. */
function usesOf(names: ReadonlySet<string>) {
  const found: string[] = [];
  for (const path of appFiles) {
    const source = parse(path);
    (function visit(node: ts.Node) {
      if (ts.isIdentifier(node) && names.has(node.text)) {
        const { parent } = node;
        const plain = ts.isFunctionDeclaration(parent) || ts.isTypeQueryNode(parent) || (ts.isImportSpecifier(parent) && !parent.propertyName);
        if (!plain) found.push(`${path}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      }
      ts.forEachChild(node, visit);
    })(source);
  }
  return found.sort();
}
const appFiles = ["src", "app"].flatMap((folder) => (readdirSync(folder, { recursive: true }) as string[])
  .map((name) => `${folder}/${name.replaceAll("\\", "/")}`).filter((name) => /\.tsx?$/.test(name)));
const parse = (path: string) => ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** The functions that send a request to an AI, and the ones that send theirs to Gemini through the one that does. */
function senders() {
  const names = new Set<string>();
  for (const path of appFiles.filter((name) => name.startsWith("src/lib/ai/"))) {
    (function visit(node: ts.Node, inside?: string) {
      const here = ts.isFunctionDeclaration(node) ? node.name?.text : inside;
      if (ts.isCallExpression(node) && ["fetch", "sendToGemini"].includes(node.expression.getText())) names.add(here ?? `${path}, outside a function`);
      ts.forEachChild(node, (child) => visit(child, here));
    })(parse(path));
  }
  return names;
}

describe("what the AI is sent", () => {
  const seenRuns = new Set<string>();
  const seenLines = new Set<string>();

  describe.each(AIS)("with %s answering", (ai) => {
    it.each(Object.keys(features))("has no name or email in it: %s", async (feature) => {
      answering = ai;
      await features[feature]!();

      expect(sent.length).toBeGreaterThan(0);
      for (const request of sent) {
        if (request.run) seenRuns.add(request.run);
        for (const line of request.lines) seenLines.add(line);
      }
      expect(sent.flatMap((request) => request.text.match(PRIVATE) ?? [])).toEqual([]);
    }, 20_000);
  });

  // These two read what the tests above sent, so they need the whole file.
  it("was checked for every run that spends credits", () => {
    const every = usesOf(new Set(["runMetered", "beginMeteredTurn"])).filter((line) => !line.startsWith("src/features/usage/server/meter.ts:"));
    expect(every.length).toBeGreaterThan(20);
    expect(every.filter((line) => !seenRuns.has(line))).toEqual([]);
  });

  it("was checked for every call to an AI, and only src/lib/ai makes one", () => {
    const every = usesOf(senders());
    expect(every.length).toBeGreaterThan(20);
    expect(every.filter((line) => !seenLines.has(line))).toEqual([]);
    const hosts = new RegExp(Object.values(AI_HOSTS).join("|").replaceAll(".", "\\."));
    expect(appFiles.filter((path) => !path.startsWith("src/lib/ai/") && hosts.test(readFileSync(path, "utf8")))).toEqual([]);
  });

  it.each(["a chat about a document", "a project chat", "asking again using all"])("is the same with and without a saved name, at the same price: %s", async (feature) => {
    const turns = [];
    for (const name of [null, NAME]) {
      await seed(name);
      sent = [];
      await features[feature]!();
      const { estimatedCredits } = await prisma.usageEntry.findFirstOrThrow();
      turns.push({ bodies: sent.map(({ body }) => body), estimatedCredits });
    }
    expect(turns[1]).toEqual(turns[0]);
  }, 20_000);
});

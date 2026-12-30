import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { Prisma, PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { UsageEstimate } from "@/src/features/usage/domain/credits";
import { createDatabase } from "./support/database";
import { makePdf } from "./support/pdf";

// The line under the chat box against the hold the real routes take. It is a
// guide: a first message that counts a PDF's pages can hold more. The
// loaders, the prompts, the estimates and the schema are real; sign-in, file
// storage and the meter are faked, and no AI is asked.

const mocks = vi.hoisted(() => ({
  databaseUrl: "", signedIn: true, gemini: true, groq: false, geminiUsedUp: false as boolean | null,
  pdf: null as Uint8Array<ArrayBuffer> | null, held: vi.fn(),
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, rateLimitHmacKey: "x".repeat(32) },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn(), usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const user = { id: "sam", timeZone: "UTC", displayName: "Sam" };
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: async () => (mocks.signedIn ? user : null),
  requireOnboardedAppUser: async () => user,
}));
vi.mock("@/src/server/guards/rate-limit", () => ({ checkRateLimit: async () => ({ ok: true }), rateLimits: {}, retryAfterSeconds: () => 1 }));
const supabase = { storage: { from: () => ({ download: async () => (mocks.pdf ? { data: new Blob([mocks.pdf]), error: null } : { data: null, error: new Error("missing") }) }) } };
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({ ok: true, appUser: user, finalizeResponse: (response: Response) => response, supabase }),
}));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => supabase }));
vi.mock("@/src/lib/ai/gemini/client", async (original) => ({
  ...await original<typeof import("@/src/lib/ai/gemini/client")>(), isGeminiConfigured: () => mocks.gemini,
}));
vi.mock("@/src/lib/ai/providers/index", async (original) => ({
  ...await original<typeof import("@/src/lib/ai/providers/index")>(),
  getGroqProvider: () => (mocks.groq ? { id: "GROQ", label: "Groq", maxRequestTokens: 8_000 } : null),
  getOpenRouterProvider: () => null,
}));
vi.mock("@/src/features/usage/server/gemini-day", async (original) => ({
  ...await original<typeof import("@/src/features/usage/server/gemini-day")>(), isGeminiUsedUp: async () => { if (mocks.geminiUsedUp === null) throw new Error("no answer"); return mocks.geminiUsedUp; },
}));
vi.mock("@/src/features/usage/server/meter", async (original) => ({
  ...await original<typeof import("@/src/features/usage/server/meter")>(), beginMeteredTurn: mocks.held, runMetered: mocks.held,
}));

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
  // Loaded here, because on a busy computer a page takes longer to load than a
  // test may run, and a test cut off half way changes the mocks of the next.
  await import("@/app/api/study-partner/messages/route");
  await import("@/app/api/study-partner/widget/route");
  await import("@/src/features/study-partner/actions/study-partner");
  await import("@/app/api/research/messages/route");
  await import("@/app/(app)/study-partner/page");
  await import("@/app/(app)/documents/[documentId]/page");
  await import("@/app/(app)/research/[projectId]/page");
}, 60_000);
afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

beforeEach(async () => {
  Object.assign(mocks, { signedIn: true, gemini: true, groq: false, geminiUsedUp: false, pdf: null });
  mocks.held.mockReset().mockRejectedValue(new Error("stop at the hold"));
  await db.exec('TRUNCATE "User" CASCADE');
  for (const id of ["sam", "lee"]) {
    await prisma.user.create({ data: { id, authUserId: `${id}-auth`, email: `${id}@example.test`, onboardingCompleted: true } });
  }
});

/** What the route holds for this message, or null when it answers without holding. */
async function hold(route: "study-partner" | "research", body: object): Promise<UsageEstimate | null> {
  mocks.held.mockClear();
  const { POST } = route === "research"
    ? await import("@/app/api/research/messages/route")
    : await import("@/app/api/study-partner/messages/route");
  const sent = POST(new NextRequest(`http://localhost/api/${route}/messages`, {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  }));
  await sent.catch((error: Error) => { if (error.message !== "stop at the hold") throw error; });
  return mocks.held.mock.calls[0]?.[0].estimate ?? null;
}

/** The props a page gives the component that takes `name`. */
function propsWith(name: string, node: unknown): Record<string, unknown> | null {
  const props = (node as { props?: Record<string, unknown> } | null)?.props;
  if (!props) return null;
  return name in props ? props : [props.children].flat().map((child) => propsWith(name, child)).find(Boolean) ?? null;
}

const reasoning = "compare ``` ";
const worst = reasoning.padEnd(2_000, "x");
const nextFive = (credits: number) => Math.ceil(credits / 5) * 5;

describe("Study Partner", () => {
  const history = [3_000, 200, 40, 7_000].map((length, index) => ({
    role: index % 2 ? "ASSISTANT" as const : "USER" as const, content: "h".repeat(length), createdAt: new Date(2026, 1, 1, 0, index),
  }));
  const addChat = (surface: "WORKSPACE" | "WIDGET", documentId: string | null = null) => prisma.chatSession.create({
    data: { id: "chat", userId: "sam", title: "Chat", mode: "GENERAL", surface, documentId, messages: { create: history } },
  });

  type Case = Partial<Prisma.DocumentUncheckedCreateInput> & { summaryText?: string };
  const pdf = { sourceType: "PDF", content: "", storageBucket: "documents", storagePath: "sam/doc.pdf" } as const;
  const cases: Record<string, () => Case> = {
    "typed notes": () => ({ content: "n".repeat(12_000) }),
    // Two code units each in JavaScript, one character each in the database.
    "text outside the basic plane": () => ({
      title: "Sleep 😴 𝑥²", content: "é𝑥 😴".repeat(900), extractedText: "𝛼β ".repeat(9_000), extractionStatus: "READY", summaryText: "ü😴".repeat(500),
    }),
    "text that only passes the cap counted that way": () => ({ extractedText: "😴".repeat(45_000), extractionStatus: "READY" }),
    "a text longer than the cap": () => ({ ...pdf, extractedText: "t".repeat(120_000), extractionStatus: "READY" }),
    "a PDF with more pages than text": () => {
      mocks.pdf = new Uint8Array(900_001);
      return { ...pdf, fileSizeBytes: 900_001, extractedText: "short", extractionStatus: "READY" };
    },
    "a big scan whose pages were counted": () => {
      mocks.pdf = new Uint8Array(900_001);
      return { ...pdf, fileSizeBytes: 900_001, extractionStatus: "INSUFFICIENT", pageCount: 3 };
    },
    "a small file with many counted pages": () => {
      mocks.pdf = new Uint8Array(900_001);
      return { ...pdf, fileSizeBytes: 900_001, extractedText: "short", extractionStatus: "READY", pageCount: 141 };
    },
  };

  async function addDocument({ summaryText, ...data }: Case, userId = "sam", id = "doc") {
    await prisma.document.create({ data: {
      id, userId, title: "Sleep", content: "", ...data,
      ...(summaryText ? { summary: { create: { userId, content: summaryText, model: "m" } } } : {}),
    } });
  }

  it.each(Object.entries(cases))("lists each document with exactly the size the route holds for: %s", async (_, make) => {
    await addDocument(make());
    await addDocument({ content: "Not hers to see" }, "lee", "lees");
    await addChat("WORKSPACE");
    const { listDocumentAttachmentOptionsForCurrentUser } = await import("@/src/features/study-partner/server/sessions");
    const { chatMessagePrice, estimateSizedChatTurn } = await import("@/src/features/usage/domain/chat-message-price");
    const options = await listDocumentAttachmentOptionsForCurrentUser();
    expect(options.map(({ id }) => id)).toEqual(["doc"]);
    const sizes = { provider: "GEMINI" as const, historyChars: 10_240, document: options[0]!.chatSize! };

    const held = await hold("study-partner", { message: worst, sessionId: "chat", documentId: "doc" });
    expect(estimateSizedChatTurn({ message: worst, ...sizes })).toEqual(held);
    expect(chatMessagePrice(sizes)).toBe(nextFive(held!.credits));
    for (const message of ["Why?", "Explain why ```const``` works", "y".repeat(2_000)]) {
      expect((await hold("study-partner", { message, sessionId: "chat", documentId: "doc" }))!.credits).toBeLessThanOrEqual(chatMessagePrice(sizes));
    }
  });

  it("counts the most a PDF nobody has read yet can add, since the first message reads it", async () => {
    // At more pages than this, the pages count for more than any text.
    mocks.pdf = makePdf({ text: "sleep and memory ".repeat(20), pages: 38 });
    await addDocument({ ...pdf, fileSizeBytes: mocks.pdf.length });
    const { listDocumentAttachmentOptionsForCurrentUser } = await import("@/src/features/study-partner/server/sessions");
    const { chatMessagePrice } = await import("@/src/features/usage/domain/chat-message-price");
    const [listed] = await listDocumentAttachmentOptionsForCurrentUser();
    const held = await hold("study-partner", { message: worst, documentId: "doc" });

    expect((await prisma.document.findUniqueOrThrow({ where: { id: "doc" } })).extractedText!.length).toBeGreaterThan(4_000);
    expect(held!.credits).toBeLessThanOrEqual(chatMessagePrice({ provider: "GEMINI", historyChars: 0, document: listed!.chatSize! }));
  });

  it.each(["the streaming route", "the server action"])("holds a first message at the real pages, which reading the PDF for it counted: %s", async (way) => {
    // 120 pages that its size makes look like one.
    mocks.pdf = makePdf({ text: "sleep and memory ".repeat(5), pages: 120 });
    await addDocument({ ...pdf, fileSizeBytes: 40_000 });
    let held: UsageEstimate | null;
    if (way === "the server action") {
      const { sendStudyPartnerMessageAction } = await import("@/src/features/study-partner/actions/study-partner");
      const form = new FormData();
      form.set("message", worst);
      form.set("documentId", "doc");
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      await sendStudyPartnerMessageAction({}, form).finally(() => logged.mockRestore());
      held = mocks.held.mock.calls[0]?.[0].estimate ?? null;
    } else {
      held = await hold("study-partner", { message: worst, documentId: "doc" });
    }
    const { estimateSizedChatTurn } = await import("@/src/features/usage/domain/chat-message-price");
    const { storedChatDocumentSize } = await import("@/src/features/usage/domain/estimates");
    const row = await prisma.document.findUniqueOrThrow({ where: { id: "doc" } });
    const at = (pageCount: number | null) => estimateSizedChatTurn({ provider: "GEMINI", message: worst, historyChars: 0, document: storedChatDocumentSize({
      title: row.title.length, notes: 0, summary: 0, extractedText: row.extractedText!.length, extractionStatus: row.extractionStatus,
      fileSizeBytes: row.fileSizeBytes, hasPdf: true, pageCount,
    }) });

    expect(row.pageCount).toBe(120);
    expect(held).toEqual(at(120));
    expect(held!.credits).toBeGreaterThan(at(null).credits);
  });

  it("never loads a document's text to size it, and lists nothing when signed out", async () => {
    await addDocument({ content: "n".repeat(500), extractedText: "SECRET ".repeat(100), extractionStatus: "READY" });
    const { listDocumentAttachmentOptionsForCurrentUser } = await import("@/src/features/study-partner/server/sessions");
    const many = vi.spyOn(prisma.document, "findMany");
    const raw = vi.spyOn(prisma, "$queryRaw");
    await listDocumentAttachmentOptionsForCurrentUser();

    expect(raw).toHaveBeenCalledOnce();
    const loaded = JSON.stringify([await many.mock.results[0]!.value, await raw.mock.results[0]!.value]);
    expect(loaded).not.toContain("SECRET");
    expect(loaded).not.toContain("nnn");
    mocks.signedIn = false;
    expect(await listDocumentAttachmentOptionsForCurrentUser()).toEqual([]);
    expect(raw).toHaveBeenCalledOnce();
    many.mockRestore();
    raw.mockRestore();
  });

  it("tells the page whose prices to use, unless signed out or without an AI", async () => {
    const { default: StudyPartnerPage } = await import("@/app/(app)/study-partner/page");
    const provider = async () => propsWith("messageProvider", await StudyPartnerPage({ searchParams: Promise.resolve({}) }))!.messageProvider;

    expect(await provider()).toBe("GEMINI");
    mocks.signedIn = false;
    expect(await provider()).toBeNull();
    Object.assign(mocks, { signedIn: true, gemini: false });
    expect(await provider()).toBeNull();
  });

  const smallWindow = async (documentId = "") => {
    const { GET } = await import("@/app/api/study-partner/widget/route");
    return (await GET(new NextRequest(`http://localhost/api/study-partner/widget?documentId=${documentId}`))).json();
  };

  it.each([null, "doc"])("sends the small window what its turns hold, the app's own text included (document: %s)", async (documentId) => {
    await addDocument(cases["text outside the basic plane"]!());
    await addDocument({ content: "Not hers to see" }, "lee", "lees");
    // The window's threads last a day.
    history.forEach((entry, index) => { entry.createdAt = new Date(Date.now() - 60_000 + index); });
    await addChat("WIDGET", documentId);
    const { estimateSizedChatTurn } = await import("@/src/features/usage/domain/chat-message-price");
    const { messagePricing, messages } = await smallWindow(documentId ?? "");
    const historyChars = messages.reduce((total: number, { content }: { content: string }) => total + content.length, 0);

    expect(messagePricing.navigationChars).toBeGreaterThan(1_000);
    expect(estimateSizedChatTurn({ message: worst, historyChars, ...messagePricing }))
      .toEqual(await hold("study-partner", { message: worst, sessionId: "chat", documentId: documentId ?? "", surface: "WIDGET" }));
  });

  it("prices a counted PDF by its pages in the small window and beside the document, as the turn holds", async () => {
    await addDocument(cases["a small file with many counted pages"]!());
    const { default: DocumentPage } = await import("@/app/(app)/documents/[documentId]/page");
    const page = JSON.stringify(await DocumentPage({ params: Promise.resolve({ documentId: "doc" }), searchParams: Promise.resolve({}) }), (key, value) => (key === "_owner" ? undefined : value));
    const { estimateSizedChatTurn } = await import("@/src/features/usage/domain/chat-message-price");
    const { messagePricing } = await smallWindow("doc");
    const chars = "Sleep".length + 141 * 520 * 4;

    expect(messagePricing.document).toEqual({ chars, hasPdf: true });
    expect(page).toContain(JSON.stringify({ chars, hasPdf: true }));
    expect(estimateSizedChatTurn({ message: worst, historyChars: 0, ...messagePricing }))
      .toEqual(await hold("study-partner", { message: worst, documentId: "doc", surface: "WIDGET" }));
  });

  it("sends the small window nothing without an AI, or about another student's document", async () => {
    await addDocument({ content: "Not hers to see" }, "lee", "lees");
    expect((await smallWindow("lees")).messagePricing.document).toBeNull();
    mocks.gemini = false;
    expect((await smallWindow()).messagePricing).toBeNull();
  });

  describe("when the price can't be looked up", () => {
    const failure = new Error("too slow");
    let logged: MockInstance<typeof console.error>;
    beforeEach(() => { logged = vi.spyOn(console, "error").mockImplementation(() => {}); });
    afterEach(() => logged.mockRestore());

    it("still lists the documents, without their sizes", async () => {
      await addDocument({ content: "n".repeat(500) });
      const { listDocumentAttachmentOptionsForCurrentUser } = await import("@/src/features/study-partner/server/sessions");
      const raw = vi.spyOn(prisma, "$queryRaw").mockRejectedValue(failure);
      const listed = await listDocumentAttachmentOptionsForCurrentUser().finally(() => raw.mockRestore());

      expect(listed).toMatchObject([{ id: "doc", title: "Sleep", chatSize: undefined }]);
      expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("[study-partner.chat]"), failure);
    });

    it.each(["the document's size", "the app's own text"])("still opens the small window's thread (%s)", async (part) => {
      await addDocument({ content: "n".repeat(500) });
      history.forEach((entry, index) => { entry.createdAt = new Date(Date.now() - 60_000 + index); });
      await addChat("WIDGET", "doc");
      const navigation = await import("@/src/features/study-partner/server/navigation-context");
      const broken = part === "the app's own text"
        ? vi.spyOn(navigation, "buildNavigationContext").mockRejectedValue(failure)
        : vi.spyOn(prisma, "$queryRaw").mockRejectedValue(failure);
      const thread = await smallWindow("doc").finally(() => broken.mockRestore());

      expect(thread).toMatchObject({ sessionId: "chat", documentId: "doc", messagePricing: null });
      expect(thread.messages).toHaveLength(history.length);
      expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("[study-partner.widget]"), failure);
    });
  });

  it("gives the document page's chat the size as it is now, a new summary included", async () => {
    await addDocument({ ...cases["text outside the basic plane"]!(), summaryText: undefined });
    const { default: DocumentPage } = await import("@/app/(app)/documents/[documentId]/page");
    const { estimateSizedChatTurn } = await import("@/src/features/usage/domain/chat-message-price");
    /** The document the page hands its chat, wherever the page puts it. */
    const chatDocument = (node: unknown): { chatSize?: never } | null => {
      if (!node || typeof node !== "object") return null;
      const { props } = node as { props?: Record<string, unknown> };
      if (props?.variant === "inline") return props.document as { chatSize?: never };
      return Object.values(props ?? (Array.isArray(node) ? node : {})).map(chatDocument).find(Boolean) ?? null;
    };
    const page = async () => chatDocument(await DocumentPage({ params: Promise.resolve({ documentId: "doc" }), searchParams: Promise.resolve({}) }))!.chatSize!;
    const held = () => hold("study-partner", { message: worst, documentId: "doc" });
    const priced = (document: never) => estimateSizedChatTurn({ provider: "GEMINI", message: worst, historyChars: 0, document });

    const before = await page();
    expect(priced(before)).toEqual(await held());
    await prisma.summary.create({ data: { userId: "sam", documentId: "doc", content: "ü😴".repeat(3_000), model: "m" } });
    const after = await page();
    expect(priced(after)).toEqual(await held());
    expect(priced(after).credits).toBeGreaterThan(priced(before).credits);

    // A first message that counts the pages. The chat asks the page again after it.
    mocks.pdf = makePdf({ text: "sleep and memory ".repeat(5), pages: 120 });
    await prisma.document.update({ where: { id: "doc" }, data: { ...pdf, fileSizeBytes: 40_000, extractedText: null, extractionStatus: "PENDING" } });
    const unread = await page();
    await held();
    const counted = await page();
    expect(priced(counted)).toEqual(await held());
    expect(priced(counted).credits).toBeGreaterThan(priced(unread).credits);
  });
});

describe("project chat", () => {
  const topics = ["sleep", "workload", "screens", "lunches", "classes", "tutoring", "homework", "reading", "noise", "bullying"];
  /** Papers of very different lengths, so which ones are sent matters. */
  async function addProject(paperChars: (index: number) => number, count = 10) {
    await prisma.researchProject.create({ data: { id: "p1", userId: "sam", title: "Sleep project", paperType: "THESIS", level: "UNDERGRADUATE", template: "IMRAD", citationStyle: "APA7" } });
    await prisma.document.createMany({ data: Array.from({ length: count }, (_, index) => ({ id: `d${index}`, userId: "sam", title: `Paper ${index}`, content: "" })) });
    await prisma.researchSource.createMany({ data: Array.from({ length: count }, (_, index) => ({
      id: `s${index}`, documentId: `d${index}`, userId: "sam", projectId: "p1", title: `Study of ${topics[index]} at school`, authors: [{ family: `Longauthorname${"abcdefghij"[index]}`, given: "A" }],
      year: 2010 + index, access: "FULL_TEXT" as const, state: "READ" as const, position: index,
      sourceCard: {
        objective: `Whether ${topics[index]} matters.`, method: { design: "", sample: "", instrument: "", setting: "", yearOfData: "" },
        findings: Array.from({ length: Math.ceil(paperChars(index) / 500) }, (_, number) => ({ id: `f${index}-${number}`, claim: `${topics[index]} `.repeat(80).slice(0, 480), pageRef: "" })),
        limitations: [], relevanceToQuestion: "",
      },
    })) });
  }
  async function addChat(messages: string[]) {
    await prisma.chatSession.create({ data: {
      id: "chat", userId: "sam", title: "Chat", mode: "RESEARCH", researchProjectId: "p1",
      messages: { create: messages.map((content, index) => ({
        role: index % 2 ? "ASSISTANT" as const : "USER" as const, content, createdAt: new Date(2026, 1, 1, 0, index),
        researchSourceIds: index % 2 ? topics.map((_, id) => `s${id}`) : [],
      })) },
    } });
  }
  const price = async (sessionId: string | null = null) => {
    const { readResearchMessagePrice } = await import("@/src/features/research/server/message-price");
    const { readProjectResearchChat } = await import("@/src/features/research/server/chats");
    const chat = sessionId ? await readProjectResearchChat("sam", "p1", sessionId) : null;
    return readResearchMessagePrice({ user, project: { id: "p1", title: "Sleep project" }, chat });
  };
  const questions = [
    "Hi", "What do my sources say?", worst, `${reasoning}my sources`,
    ...topics.map((topic) => `What about ${topic} at school?`),
    "Explain Longauthornamea and Longauthornamej", `Longauthornamec ${reasoning}`.padEnd(2_000, "x"),
  ];
  async function holds(sessionId: string | null = null) {
    const all: number[] = [];
    for (const message of questions) {
      const held = await hold("research", { projectId: "p1", message, ...(sessionId ? { sessionId } : {}) });
      if (held) all.push(held.credits);
    }
    return all;
  }

  it("is the request with every paper, for the longest guided message", async () => {
    await addProject((index) => 500 + index * 300);
    const held = await hold("research", { projectId: "p1", message: worst.replace("compare", "compare my sources") });

    expect(held).not.toBeNull();
    expect(await price()).toBe(nextFive(held!.credits));
    expect(Math.max(...await holds())).toBeLessThanOrEqual((await price())!);
  });

  // One test each: together they could take longer than one test may run.
  it.each([400, 900, 1_100, 1_300, 1_500, 1_700, 2_000, 3_000])("is never passed in a long chat, whichever papers a question picks (replies of %i characters)", async (length) => {
    // A paper that isn't sent is cited by name, and the history is cut at 6,000
    // characters, so other papers mean a longer history and another cut. Short
    // papers, or leaving them out would save more than that adds.
    await addProject(() => 0);
    const cited = "Yes [S1][S2][S3][S9]. ".repeat(200).slice(0, length);
    await addChat(Array.from({ length: 12 }, (_, index) => (index % 2 ? cited : "What about it? ".repeat(20))));
    const line = (await price("chat"))!;
    expect(line).toBeGreaterThan((await price())!);
    expect(Math.max(...await holds("chat"))).toBeLessThanOrEqual(line);
  });

  it("stops at what a provider with a small request takes, though a short message leaves room for one more paper", async () => {
    await addProject((index) => [4_000, 500, 3_500, 1_000, 4_000, 2_500, 500, 4_000, 3_000, 1_500][index]!);
    const whole = (await price())!;
    for (const [gemini, geminiUsedUp] of [[false, false], [true, true]] as const) {
      Object.assign(mocks, { groq: true, gemini, geminiUsedUp });
      const line = (await price())!;
      const held = await holds();

      expect(held.length).toBeGreaterThan(5);
      expect(Math.max(...held)).toBeLessThanOrEqual(line);
      if (gemini) expect(line).toBeLessThan(whole);
      // A guide near the real hold, not just any number above it.
      expect(line - Math.max(...held)).toBeLessThanOrEqual(15);
    }
  });

  const onPage = async (searchParams: object) => {
    const { default: ProjectPage } = await import("@/app/(app)/research/[projectId]/page");
    const content = await ProjectPage({ params: Promise.resolve({ projectId: "p1" }), searchParams: Promise.resolve(searchParams) });
    return (propsWith("chat", content)!.chat as { messagePrice: number | null }).messagePrice;
  };

  it("is on the page for the chat that is open, the same with any panel beside it", async () => {
    await addProject((index) => 500 + index * 300);
    await addChat(["Hi", "z".repeat(5_000)]);

    expect(await onPage({})).toBe(await price());
    expect(await onPage({ chat: "chat" })).toBe(await price("chat"));
    expect(await price("chat")).toBeGreaterThan((await price())!);
    for (const panel of ["question", "sources", "synthesis", "outline", "draft", "review", "outputs", "citations", "project"]) {
      expect(await onPage({ panel, chat: "chat" }), panel).toBe(await price("chat"));
    }
    expect(await onPage({ tab: "sources" })).toBe(await price());
  }, 20_000);

  it("reads the chat and its flags once for the whole page", async () => {
    await addProject(() => 500);
    await addChat(["Hi", "Hello."]);
    const chats = vi.spyOn(prisma.chatSession, "findFirst");
    const flags = vi.spyOn(prisma.chatReplyFlag, "findMany");
    expect(await onPage({ chat: "chat" })).toBeGreaterThan(0);
    expect(chats).toHaveBeenCalledOnce();
    expect(flags).toHaveBeenCalledOnce();
    chats.mockRestore();
    flags.mockRestore();
  }, 20_000);

  it("counts a flagged reply as the notice that is sent instead", async () => {
    await addProject(() => 500);
    await addChat(["Hi", "z".repeat(5_000)]);
    const before = await price("chat");
    const reply = await prisma.chatMessage.findFirstOrThrow({ where: { role: "ASSISTANT" } });
    await prisma.chatReplyFlag.create({ data: { userId: "sam", messageId: reply.id, reason: "OTHER", question: "Hi", replyText: "z" } });
    const line = (await price("chat"))!;

    expect(line).toBeLessThan(before!);
    expect(Math.max(...await holds("chat"))).toBeLessThanOrEqual(line);
  });

  it("is left out, and the page still loads, when it can't be worked out", async () => {
    await addProject(() => 4_000);
    Object.assign(mocks, { groq: true, geminiUsedUp: null });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await onPage({ panel: "draft" })).toBeNull();
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  }, 20_000);

  it("has no price without an AI or a paper it can read, or for another student's project", async () => {
    await addProject(() => 500, 1);
    expect(await price()).toBeGreaterThan(0);
    const { readResearchMessagePrice } = await import("@/src/features/research/server/message-price");
    expect(await readResearchMessagePrice({ user: { ...user, id: "lee" }, project: { id: "p1", title: "Sleep project" }, chat: null })).toBeNull();
    mocks.gemini = false;
    expect(await price()).toBeNull();
    mocks.gemini = true;
    await prisma.researchSource.deleteMany();
    expect(await price()).toBeNull();
  });
});

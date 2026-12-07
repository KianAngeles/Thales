import "server-only";

import { SaxesParser, type SaxesTagNS } from "saxes";
import { z } from "zod";
import { env } from "@/src/lib/config/env";
import { createLogger } from "@/src/lib/logger";
import { maxStoredExtractionChars } from "@/src/lib/pdf/extraction";
export { pmcidFrom } from "@/src/features/research/domain/pmcid";

// Full text from Europe PMC's official REST API, for papers in its open access
// subset. Europe PMC permits automated retrieval only through its OAI, REST,
// SOAP and bulk services (https://europepmc.org/Copyright), and its open
// access subset is licensed per article
// (https://europepmc.org/downloads/openaccess), so each article's own licence
// is checked before anything is stored. No HTML page is ever fetched.
//
// Endpoints (https://europepmc.org/RestfulWebService):
//   GET /search?query=PMCID:PMC…&resultType=core&format=json  (isOpenAccess, license)
//   GET /{PMCID}/fullTextXML  (JATS XML, open access subset only)

const log = createLogger("research.scholar");

const API = "https://www.ebi.ac.uk/europepmc/webservices/rest";
// Measured from dev: search answered in 0.6–9 s (once past 8 s), full text in
// 15–22 s for a ~100 KB article. Generous, because an article that passed the
// open access check almost always arrives if given the time.
const SEARCH_TIMEOUT_MS = 15_000;
const FULL_TEXT_TIMEOUT_MS = 40_000;
const MAX_XML_BYTES = 5 * 1024 * 1024;
/** Below this much body text (abstract aside) a PDF is still worth trying. */
export const EUROPE_PMC_MIN_BODY_CHARS = 2_000;

const PMCID = /^PMC\d{1,10}$/;

/** Creative Commons or public domain: what Europe PMC's open access subset is published under. */
export function mayStoreEuropePmcText(license: string | null | undefined) {
  const value = (license ?? "").trim().toLowerCase();
  return /^cc0\b/.test(value) || /^cc[ -]by\b/.test(value) || value === "public domain" || value === "pd";
}

function headers(accept: string) {
  const email = env.scholarContactEmail;
  return { Accept: accept, "User-Agent": "Thales Scholar Search" + (email ? " (mailto:" + email + ")" : "") };
}

const searchResponse = z.object({
  resultList: z.object({
    result: z.array(z.object({
      pmcid: z.string().nullish(),
      isOpenAccess: z.string().nullish(),
      license: z.string().nullish(),
    }).passthrough()),
  }),
});

/**
 * The article's licence when it is in the open access subset under a licence
 * that allows storing a copy. Null otherwise, or on any failure.
 */
export async function checkEuropePmcOpenAccess(pmcid: string): Promise<{ pmcid: string; license: string } | null> {
  if (!PMCID.test(pmcid)) return null;
  const url = new URL(API + "/search");
  url.searchParams.set("query", "PMCID:" + pmcid);
  url.searchParams.set("resultType", "core");
  url.searchParams.set("format", "json");
  url.searchParams.set("pageSize", "1");
  try {
    const response = await fetch(url, {
      headers: headers("application/json"), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      log.info(`europe pmc search returned ${response.status}`);
      return null;
    }
    const parsed = searchResponse.safeParse(await response.json());
    const record = parsed.success ? parsed.data.resultList.result[0] : undefined;
    if (!record || record.pmcid?.toUpperCase() !== pmcid) return null;
    if (record.isOpenAccess !== "Y" || !mayStoreEuropePmcText(record.license)) return null;
    return { pmcid, license: record.license!.trim() };
  } catch {
    log.info("europe pmc search failed");
    return null;
  }
}

async function readCapped(response: Response): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_XML_BYTES) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_XML_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** The article's full text as readable markdown, or null when it can't be had or is too thin. */
export async function fetchEuropePmcText(pmcid: string): Promise<{ text: string; licenseUrl: string | null } | null> {
  if (!PMCID.test(pmcid)) return null;
  try {
    const response = await fetch(`${API}/${pmcid}/fullTextXML`, {
      headers: headers("application/xml"), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(FULL_TEXT_TIMEOUT_MS),
    });
    const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!response.ok || (type !== "application/xml" && type !== "text/xml")) {
      await response.body?.cancel().catch(() => undefined);
      log.info(`europe pmc full text returned ${response.status} ${type || "no type"}`);
      return null;
    }
    const xml = await readCapped(response);
    if (xml === null) {
      log.info("europe pmc full text was too large");
      return null;
    }
    const text = europePmcTextFromJats(xml);
    if (!text) {
      log.info("europe pmc full text had too little body text");
      return null;
    }
    return { text, licenseUrl: jatsLicenseUrl(xml) };
  } catch {
    log.info("europe pmc full text failed");
    return null;
  }
}

const CC_URL = /https?:\/\/(?:www\.)?creativecommons\.org\/(?:licenses|publicdomain)\/[a-z0-9.\-/]{1,40}/i;

/**
 * The Creative Commons URL in the article's own licence statement, made https,
 * for the credit line to link. Null when it names none.
 */
export function jatsLicenseUrl(xml: string): string | null {
  const statement = /<license\b[\s\S]{0,4000}?<\/license>/i.exec(xml)?.[0];
  const url = statement ? CC_URL.exec(statement)?.[0] : undefined;
  if (!url) return null;
  return url.replace(/^http:/i, "https:").replace("://www.", "://").replace(/\/?$/, "/");
}

// Elements whose text never belongs in the reading copy.
const SKIPPED = new Set(["ref-list", "back", "sub-article", "response", "graphic", "inline-graphic", "media", "supplementary-material", "alternatives", "object-id", "fn-group"]);
const FORMULAS = new Set(["inline-formula", "disp-formula"]);

type Block = { kind: "title" | "heading" | "para" | "caption" | "table"; text: string; level?: number };

/**
 * JATS (the XML Europe PMC serves) as markdown: the title, the abstract, and
 * the body's sections as numbered headings ("§2.1 Methods") so a reading can
 * cite a section the way it cites a page. Figure and table captions are kept;
 * reference lists and back matter are dropped. Null for anything that isn't
 * well-formed XML without a DOCTYPE, or whose body is too short to read.
 */
export function europePmcTextFromJats(xml: string): string | null {
  const blocks: Block[] = [];
  const path: string[] = [];
  const sectionCounts: number[] = [0];
  let skipDepth = 0;
  let buffer: string | null = null;
  let bufferKind: Block["kind"] = "para";
  let bufferLevel = 0;
  let inBody = false;
  let inAbstract = false;
  let bodyChars = 0;
  let captionLabel = "";
  let captionFor: "fig" | "table-wrap" | null = null;
  let tableRows: string[][] | null = null;
  let tableRow: string[] | null = null;
  let cell: string | null = null;
  let titleDone = false;
  // A figure or table nested inside a paragraph: the paragraph carries on after it.
  let resumePara = false;

  const flush = () => {
    if (buffer === null) return;
    const text = buffer.replace(/\s+/g, " ").trim();
    if (text) {
      // A paragraph that opens like a list item, heading or quote must stay a paragraph.
      const safe = bufferKind === "para" && /^(?:#{1,6}\s|[-+>]\s|\d+[.)]\s)/.test(text) ? "\\" + text : text;
      blocks.push({ kind: bufferKind, text: safe, level: bufferLevel });
      if (inBody && bufferKind === "para") bodyChars += text.length;
    }
    buffer = null;
  };
  const start = (kind: Block["kind"], level = 0) => {
    flush();
    buffer = "";
    bufferKind = kind;
    bufferLevel = level;
  };
  const within = (name: string) => path.includes(name);

  const parser = new SaxesParser({ xmlns: true });
  // An external DOCTYPE (PMC's JATS files name their DTD) is fine: saxes never
  // fetches it. An internal subset could declare entities, so it is refused.
  parser.on("doctype", (doctype: string) => { if (doctype.includes("[")) throw new Error("doctype"); });
  parser.on("opentag", (tag: SaxesTagNS) => {
    const name = tag.local;
    path.push(name);
    // A reference list (or supplementary list) wrapped in its own section goes whole, heading and number included.
    const secType = name === "sec" ? String(tag.attributes["sec-type"]?.value ?? "") : "";
    if (skipDepth > 0 || SKIPPED.has(name) || secType === "ref-list" || secType === "supplementary-material") {
      skipDepth++;
      return;
    }
    if (FORMULAS.has(name)) {
      if (cell !== null) cell += " [formula] ";
      else if (buffer !== null) buffer += " [formula] ";
      skipDepth++;
      return;
    }
    if (name === "body") inBody = true;
    if (name === "abstract" && within("article-meta") && !inAbstract) {
      // Only the first abstract: later ones are graphical or translated.
      if (blocks.some((block) => block.kind === "heading" && block.text === "Abstract")) { skipDepth++; return; }
      inAbstract = true;
      flush();
      blocks.push({ kind: "heading", text: "Abstract", level: 2 });
    }
    if (name === "article-title" && within("title-group") && !titleDone) start("title");
    if (name === "sec" && inBody) {
      const depth = path.filter((part) => part === "sec").length;
      sectionCounts.length = depth;
      sectionCounts[depth - 1] = (sectionCounts[depth - 1] ?? 0) + 1;
    }
    if (name === "label" && path.at(-2) === "sec" && inBody) start("heading");
    if (name === "title" && path.at(-2) === "sec" && (inBody || inAbstract)) {
      const depth = path.filter((part) => part === "sec").length;
      const pending = buffer !== null && bufferKind === "heading" ? (buffer as string).replace(/\s+/g, " ").trim().replace(/\.$/, "") : "";
      buffer = null;
      if (inBody) {
        const number = pending && /^[\dA-Z.]+$/i.test(pending) ? pending : sectionCounts.slice(0, depth).join(".");
        start("heading", Math.min(depth + 1, 6));
        buffer = "§" + number + " ";
      } else {
        start("heading", 3);
      }
    }
    if (name === "p" && (inBody || inAbstract) && cell === null && !captionFor) start("para");
    if ((name === "fig" || name === "table-wrap") && inBody && !captionFor) {
      resumePara = buffer !== null && bufferKind === "para";
      flush();
      captionFor = name;
      captionLabel = "";
    }
    if (name === "label" && captionFor && path.at(-2) === captionFor) start("caption");
    if (name === "caption" && captionFor) {
      const label = buffer !== null && bufferKind === "caption" ? (buffer as string).replace(/\s+/g, " ").trim() : "";
      buffer = null;
      captionLabel = label;
      start("caption");
    }
    if (name === "table" && captionFor === "table-wrap") {
      flush();
      tableRows = [];
    }
    if (name === "tr" && tableRows) tableRow = [];
    if ((name === "td" || name === "th") && tableRow) cell = "";
  });
  // The paper's own text is escaped so the reader shows it as written: no
  // links, images, code or emphasis can come out of it. Table cells escape pipes too.
  const append = (text: string) => {
    if (skipDepth > 0) return;
    if (cell !== null) cell += text.replace(/[\\`*_[\]|]/g, "\\$&");
    else if (buffer !== null) buffer += text.replace(/[\\`*_[\]]/g, "\\$&");
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", (tag: SaxesTagNS) => {
    const name = tag.local;
    path.pop();
    if (skipDepth > 0) {
      skipDepth--;
      return;
    }
    if (name === "article-title" && bufferKind === "title" && buffer !== null) {
      flush();
      titleDone = true;
    }
    if (name === "title" || name === "p") {
      if (bufferKind !== "caption") flush();
    }
    if ((name === "td" || name === "th") && tableRow && cell !== null) {
      tableRow.push(cell.replace(/\s+/g, " ").trim());
      cell = null;
    }
    if (name === "tr" && tableRows && tableRow) {
      if (tableRow.some(Boolean)) tableRows.push(tableRow);
      tableRow = null;
    }
    if (name === "caption" && captionFor) {
      const text = (buffer ?? "").replace(/\s+/g, " ").trim();
      buffer = null;
      const label = captionLabel || (captionFor === "fig" ? "Figure" : "Table");
      blocks.push({ kind: "caption", text: `[${label}${text ? ": " + text : ""}]` });
    }
    if (name === "table" && tableRows) {
      if (tableRows.length) {
        const width = Math.max(...tableRows.map((cells) => cells.length));
        const line = (cells: string[]) => "| " + Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ") + " |";
        const [header, ...rest] = tableRows;
        blocks.push({ kind: "table", text: [line(header), line(Array(width).fill("---")), ...rest.map(line)].join("\n") });
      }
      tableRows = null;
    }
    if (name === captionFor) {
      buffer = null;
      captionFor = null;
      if (resumePara) start("para");
      resumePara = false;
    }
    if (name === "abstract") {
      flush();
      inAbstract = false;
    }
    if (name === "body") {
      flush();
      inBody = false;
    }
  });

  try {
    parser.write(xml).close();
  } catch {
    return null;
  }
  flush();
  if (bodyChars < EUROPE_PMC_MIN_BODY_CHARS) return null;

  const markdown = blocks.map((block) => {
    if (block.kind === "title") return "# " + block.text;
    if (block.kind === "heading") return "#".repeat(block.level ?? 2) + " " + block.text;
    return block.text;
  }).join("\n\n");
  return markdown.slice(0, maxStoredExtractionChars);
}

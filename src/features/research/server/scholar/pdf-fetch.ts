import "server-only";

import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList } from "node:net";
import type { IncomingMessage } from "node:http";
import { maxPdfUploadBytes, hasPdfSignature } from "@/src/lib/storage/documents";
import { mayStoreScholarPdf } from "@/src/features/research/domain/scholar-pdf";

const block = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) block.addSubnet(address, prefix);
for (const [address, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) block.addSubnet(address, prefix, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function isPublicScholarAddress(address: string, family: number) {
  if (family === 4) return !block.check(address, "ipv4");
  return family === 6 && globalV6.check(address, "ipv6") && !block.check(address, "ipv6");
}

export class ScholarPdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScholarPdfError";
  }
}

function safePdfUrl(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new ScholarPdfError("The publisher did not provide an eligible HTTPS PDF link.");
  }
  url.hash = "";
  return url;
}

async function resolveTarget(url: URL, signal: AbortSignal) {
  const name = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await new Promise<Awaited<ReturnType<typeof lookup>>[]>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    void lookup(name, { all: true }).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
  if (!addresses.length || addresses.some(({ address, family }) => !isPublicScholarAddress(address, family))) {
    throw new ScholarPdfError("The PDF link did not resolve to a public publisher address.");
  }
  return addresses[0];
}

function send(url: URL, target: {address: string; family: number}, method: "HEAD" | "GET", signal: AbortSignal, email: string) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    // Pin the checked IP through connection establishment. TLS still verifies
    // the original hostname, and every redirect starts with a fresh lookup.
    const req = request(url, {
      method, agent: false, signal, family: target.family,
      lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
      headers: { Accept: "application/pdf", "User-Agent": "Thales Scholar Search (mailto:" + email + ")" },
    }, resolve);
    req.on("error", reject);
    req.end();
  });
}

/** Most redirects followed for one link; every hop is still checked like the first. */
const MAX_REDIRECTS = 6;
const PDF_MAGIC = Buffer.from("%PDF-");
// Download types that say nothing about the content. Accepted only when the
// file itself starts with "%PDF-"; HTML and other named types never are.
const GENERIC_TYPES = new Set([
  "", "application/octet-stream", "binary/octet-stream", "application/download",
  "application/x-download", "application/force-download", "application/unknown",
]);
const pageError = () => new ScholarPdfError("The publisher's link returned a page rather than a PDF.");

/** Returns true when the type is generic, so the bytes must prove it is a PDF. */
// A declared size over the cap is refused up front; an undeclared one (chunked,
// as many repositories answer HEAD) is capped while streaming the GET.
function requirePdfHeaders(response: IncomingMessage) {
  const type = response.headers["content-type"]?.split(";")[0].trim().toLowerCase() ?? "";
  const generic = GENERIC_TYPES.has(type);
  if (type !== "application/pdf" && type !== "application/x-pdf" && !generic) throw pageError();
  const raw = response.headers["content-length"];
  const size = raw && /^\d+$/.test(raw) ? Number(raw) : null;
  if (size !== null && (size === 0 || size > maxPdfUploadBytes)) {
    throw new ScholarPdfError("The PDF is empty or exceeds the 20 MB upload limit.");
  }
  return generic;
}

/** Time allowed for one link, unless the caller has less left. */
export const PDF_FETCH_TIMEOUT_MS = 12_000;

export async function fetchScholarPdf(input: string, email: string, license?: string | null, timeoutMs = PDF_FETCH_TIMEOUT_MS) {
  const signal = AbortSignal.timeout(timeoutMs);
  let redirects = 0;

  async function follow(start: URL, method: "HEAD" | "GET") {
    let url = start;
    while (true) {
      if (!mayStoreScholarPdf(url.href, license)) {
        throw new ScholarPdfError("This arXiv PDF has no documented license for automatic storage. Open it on arXiv or upload a copy you have permission to use.");
      }
      const target = await resolveTarget(url, signal);
      const response = await send(url, target, method, signal, email);
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        response.destroy();
        if (!response.headers.location || redirects >= MAX_REDIRECTS) {
          throw new ScholarPdfError("The PDF link exceeded the supported redirects.");
        }
        redirects += 1;
        url = safePdfUrl(new URL(response.headers.location, url).href);
        continue;
      }
      if (status !== 200) {
        response.destroy();
        throw new ScholarPdfError("The publisher did not provide a downloadable PDF.");
      }
      return { url, response };
    }
  }

  try {
    const head = await follow(safePdfUrl(input), "HEAD");
    try {
      requirePdfHeaders(head.response);
    } finally {
      head.response.destroy();
    }
    const { response } = await follow(head.url, "GET");
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      const generic = requirePdfHeaders(response);
      let checked = !generic;
      for await (const part of response) {
        const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
        size += chunk.length;
        if (size > maxPdfUploadBytes) throw new ScholarPdfError("The PDF exceeds the 20 MB upload limit.");
        chunks.push(chunk);
        // Stop a generic download as soon as its first bytes show it is not a PDF.
        if (!checked && size >= PDF_MAGIC.length) {
          if (!Buffer.concat(chunks, size).subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) throw pageError();
          checked = true;
        }
      }
      if (!checked) throw pageError();
    } finally {
      response.destroy();
    }
    const bytes = Uint8Array.from(Buffer.concat(chunks, size));
    if (!hasPdfSignature(bytes)) throw new ScholarPdfError("The publisher returned an invalid PDF file.");
    return bytes;
  } catch (error) {
    if (error instanceof ScholarPdfError) throw error;
    throw new ScholarPdfError(signal.aborted ? "The PDF download timed out." : "The publisher's PDF could not be reached.");
  }
}

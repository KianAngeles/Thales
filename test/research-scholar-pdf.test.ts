import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { IncomingHttpHeaders } from "node:http";
import { beforeEach, expect, it, vi } from "vitest";
import { fetchScholarPdf, isPublicScholarAddress } from "@/src/features/research/server/scholar/pdf-fetch";
import { canStoreScholarPdf, isReusableLicence, licenceNameFromUrl, mayStoreScholarPdf, rankPdfLinks } from "@/src/features/research/domain/scholar-pdf";

const wire = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock("@/src/lib/config/env", () => ({ env: { supabaseStorageBucket: "documents" } }));
vi.mock("node:dns/promises", () => ({ lookup: wire.lookup }));
vi.mock("node:https", () => ({ request: wire.request }));

beforeEach(() => {
  vi.resetAllMocks();
  wire.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});

function reply(status: number, headers: IncomingHttpHeaders, payload = "") {
  const response = Object.assign(Readable.from(payload ? [Buffer.from(payload)] : []), { statusCode: status, headers });
  wire.request.mockImplementationOnce((_url, _options, callback) => Object.assign(new EventEmitter(), {
    end: () => callback(response),
  }));
}

const pdf = "https://publisher.example/paper.pdf";
const email = "scholar@example.org";
const REUSABLE = "cc-by";
const bytes = "%PDF-1.4\n";

it("requires a public address for every destination and refuses mixed DNS answers", async () => {
  for (const ip of ["127.0.0.1", "192.168.1.1", "169.254.169.254", "100.64.3.2"]) {
    expect(isPublicScholarAddress(ip, 4)).toBe(false);
  }
  for (const ip of ["::", "::1", "::ffff:127.0.0.1", "fd00::1", "2001:db8::1"]) {
    expect(isPublicScholarAddress(ip, 6)).toBe(false);
  }
  expect(isPublicScholarAddress("2606:4700:4700::1111", 6)).toBe(true);
  wire.lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }, { address: "::1", family: 6 }]);
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("public publisher address");
  expect(wire.request).not.toHaveBeenCalled();
});

it("validates every redirect before connecting", async () => {
  reply(302, { location: "https://second.example/secret.pdf" });
  wire.lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]);
  wire.lookup.mockResolvedValueOnce([{ address: "10.0.0.1", family: 4 }]);
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("public publisher address");
  expect(wire.request).toHaveBeenCalledOnce();
});

it("pins the validated address, uses HEAD first and verifies the downloaded PDF", async () => {
  const headers = { "content-type": "application/pdf", "content-length": String(bytes.length) };
  reply(200, headers);
  reply(200, headers, bytes);
  const downloaded = await fetchScholarPdf(pdf, email, REUSABLE);
  expect(Buffer.from(downloaded).toString("utf8")).toBe(bytes);
  expect(wire.request.mock.calls.map(([, options]) => options.method)).toEqual(["HEAD", "GET"]);
  const pin = vi.fn();
  wire.request.mock.calls[1][1].lookup("publisher.example", {}, pin);
  expect(pin).toHaveBeenCalledWith(null, "93.184.216.34", 4);
});

it("refuses login pages, oversized headers, insecure redirects and invalid signatures", async () => {
  reply(200, { "content-type": "text/html" });
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("returned a page");
  reply(200, { "content-type": "application/pdf", "content-length": "24000000" });
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("20 MB");
  reply(302, { location: "http://publisher.example/paper.pdf" });
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("eligible HTTPS");
  const headers = { "content-type": "application/pdf", "content-length": "9" };
  reply(200, headers);
  reply(200, headers, "<html />");
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("invalid PDF");
});

it("requires a reusable licence for arXiv and refuses to fetch without one", async () => {
  const arxiv = "https://arxiv.org/pdf/2401.12345";
  expect(mayStoreScholarPdf(arxiv)).toBe(false);
  expect(mayStoreScholarPdf(arxiv, "CC-BY-4.0")).toBe(true);
  expect(mayStoreScholarPdf(arxiv, "https://creativecommons.org/licenses/by-sa/4.0/")).toBe(false);
  expect(mayStoreScholarPdf(arxiv, "cc-by-sa-4.0")).toBe(false);
  expect(mayStoreScholarPdf(arxiv, "http://arxiv.org/licenses/nonexclusive-distrib/1.0/")).toBe(false);
  await expect(fetchScholarPdf(arxiv, email)).rejects.toThrow("no reusable licence");
  await expect(fetchScholarPdf(arxiv, email, "cc-by-sa-4.0")).rejects.toThrow("no reusable licence");
  await expect(fetchScholarPdf(pdf, email, "cc-by-nc")).rejects.toThrow("no reusable licence");
  expect(wire.request).not.toHaveBeenCalled();
});

it("accepts a generic octet-stream download only when it starts with %PDF-", async () => {
  const generic = { "content-type": "application/octet-stream", "content-length": String(bytes.length) };
  reply(200, generic);
  reply(200, generic, bytes);
  expect(Buffer.from(await fetchScholarPdf(pdf, email, REUSABLE)).toString("utf8")).toBe(bytes);
  reply(200, { "content-type": "binary/octet-stream", "content-length": "20" });
  reply(200, { "content-type": "binary/octet-stream", "content-length": "20" }, "<html>login</html>  ");
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("returned a page");
});

it("refuses a generic download whose PDF marker is not at the start", async () => {
  const generic = { "content-type": "application/octet-stream", "content-length": "15" };
  reply(200, generic);
  reply(200, generic, "junk\n%PDF-1.4\n");
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("returned a page");
});

it("still refuses HTML and other named non-PDF types outright", async () => {
  reply(200, { "content-type": "text/html; charset=utf-8", "content-length": "9" });
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("returned a page");
  reply(200, { "content-type": "image/png", "content-length": "9" });
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("returned a page");
  expect(wire.request).toHaveBeenCalledTimes(2);
});

it("follows up to 6 redirects and rejects the 7th", async () => {
  const headers = { "content-type": "application/pdf", "content-length": String(bytes.length) };
  for (let hop = 1; hop <= 6; hop++) reply(302, { location: `https://hop${hop}.example/paper.pdf` });
  reply(200, headers);
  reply(200, headers, bytes);
  expect(Buffer.from(await fetchScholarPdf(pdf, email, REUSABLE)).toString("utf8")).toBe(bytes);
  expect(wire.request).toHaveBeenCalledTimes(8);

  wire.request.mockReset();
  for (let hop = 1; hop <= 7; hop++) reply(302, { location: `https://hop${hop}.example/paper.pdf` });
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("exceeded the supported redirects");
  expect(wire.request).toHaveBeenCalledTimes(7);
});

it("still blocks an unsafe host deep in a redirect chain", async () => {
  for (let hop = 1; hop <= 4; hop++) reply(302, { location: `https://hop${hop}.example/paper.pdf` });
  wire.lookup
    .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
    .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
    .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
    .mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }])
    .mockResolvedValueOnce([{ address: "169.254.169.254", family: 4 }]);
  await expect(fetchScholarPdf(pdf, email, REUSABLE)).rejects.toThrow("public publisher address");
  expect(wire.request).toHaveBeenCalledTimes(4);
});

it("downloads when HEAD gives no size, still capping the streamed body", async () => {
  reply(200, { "content-type": "application/pdf" });
  reply(200, { "content-type": "application/pdf" }, bytes);
  expect(Buffer.from(await fetchScholarPdf(pdf, email, REUSABLE)).toString("utf8")).toBe(bytes);
});

it("uses the time it is given for one link", async () => {
  const headers = { "content-type": "application/pdf", "content-length": String(bytes.length) };
  reply(200, headers);
  reply(200, headers, bytes);
  const timeout = vi.spyOn(AbortSignal, "timeout");
  await fetchScholarPdf(pdf, email, REUSABLE, 5_000);
  expect(timeout).toHaveBeenCalledWith(5_000);
  timeout.mockRestore();
});

it("accepts only reusable licences (CC0, public domain, CC BY)", () => {
  for (const licence of [
    "cc0", "cc0-1.0", "public-domain", "pd", "cc-by", "cc-by-4.0", "cc-by-3.0", "CC-BY-4.0", "  cc-by  ",
    "CC BY 4.0", "cc by", "cc_by_4.0", "Public Domain", "CCBY",
    "https://creativecommons.org/publicdomain/zero/1.0/", "https://creativecommons.org/publicdomain/mark/1.0/",
    "https://creativecommons.org/licenses/by/4.0/", "https://creativecommons.org/licenses/by/4.0",
    "http://creativecommons.org/licenses/by/4.0", "http://creativecommons.org/licenses/by/4.0/",
    "https://www.creativecommons.org/licenses/by/3.0/", "HTTPS://CreativeCommons.org/licenses/by/4.0/",
    "https://creativecommons.org/licenses/by/4.0/legalcode", "https://creativecommons.org/licenses/by/4.0/deed.en",
  ]) {
    expect(isReusableLicence(licence), licence).toBe(true);
  }
  for (const licence of [
    null, undefined, "", "   ",
    "cc-by-sa", "cc-by-sa-4.0", "CC BY-SA 4.0", "cc-by-nc", "cc-by-nc-4.0", "cc-by-nc-sa-4.0", "cc-by-nc-nd-4.0",
    "cc-by-nd", "cc-by-nd-4.0", "CC BY-NC", "CCBYNC", "CCBYSA", "CCBYND", "CCBYNCND",
    "other-oa", "publisher-specific-oa", "implied-oa", "elsevier user license", "unknown",
    "https://creativecommons.org/licenses/by-sa/4.0/", "https://creativecommons.org/licenses/by-nc/4.0/",
    "http://creativecommons.org/licenses/by-nc/4.0", "https://creativecommons.org/licenses/by-nd/4.0/",
    "https://creativecommons.org/licenses/by-nc-sa/4.0/", "https://creativecommons.org/licenses/by-nc/4.0/legalcode",
    "https://example.org/licenses/by/4.0/",
  ]) {
    expect(isReusableLicence(licence), String(licence)).toBe(false);
  }
});

it("applies the licence rule to every host, arXiv included", () => {
  const publisher = "https://example.org/a.pdf";
  expect(mayStoreScholarPdf(publisher, null)).toBe(false);
  expect(mayStoreScholarPdf(publisher)).toBe(false);
  expect(mayStoreScholarPdf(publisher, "other-oa")).toBe(false);
  expect(mayStoreScholarPdf(publisher, "cc-by-nc")).toBe(false);
  expect(mayStoreScholarPdf(publisher, "cc-by")).toBe(true);
  expect(mayStoreScholarPdf("https://arxiv.org/pdf/2401.12345", "cc-by-sa-4.0")).toBe(false);
  expect(mayStoreScholarPdf("https://arxiv.org/pdf/2401.12345", "cc-by-4.0")).toBe(true);
});

it("tells canStoreScholarPdf a paper with no reusable link is not storable", () => {
  expect(canStoreScholarPdf({ pdfUrl: "https://example.org/a.pdf", pdfReuseLicense: null })).toBe(false);
  expect(canStoreScholarPdf({ pdfUrl: "https://example.org/a.pdf", pdfReuseLicense: "cc-by-nc" })).toBe(false);
  expect(canStoreScholarPdf({ pdfUrl: "https://example.org/a.pdf", pdfReuseLicense: "cc-by" })).toBe(true);
});

it("ranks only the reusable repository copy when the publisher link is cc-by-nc", () => {
  const ranked = rankPdfLinks([
    { url: "https://publisher.example/paper.pdf", license: "cc-by-nc", repository: false },
    { url: "https://repository.example.edu/paper.pdf", license: "cc-by", repository: true },
    { url: "https://other.example/paper.pdf", license: null, repository: false },
  ]);
  expect(ranked.links.map((link) => link.url)).toEqual(["https://repository.example.edu/paper.pdf"]);
  expect(ranked.found).toBe(3);
});

it("keeps the stricter licence when the same URL is listed twice", () => {
  const url = "https://repository.example.edu/paper.pdf";
  expect(rankPdfLinks([{ url, license: "cc-by", repository: true }, { url, license: "cc-by-nc", repository: true }]).links).toEqual([]);
  expect(rankPdfLinks([{ url, license: "cc-by-nc", repository: true }, { url, license: "cc-by", repository: true }]).links).toEqual([]);
  expect(rankPdfLinks([{ url, license: null, repository: true }, { url, license: "cc-by", repository: true }]).links.map((l) => l.url)).toEqual([url]);
});

it("lets canStoreScholarPdf agree with the merge when pdfUrl is repeated in pdfLinks", () => {
  const url = "https://example.org/a.pdf";
  expect(canStoreScholarPdf({ pdfUrl: url, pdfReuseLicense: "cc-by", pdfLinks: [{ url, license: "cc-by-nc", repository: false }] })).toBe(false);
});

it("names a reusable Creative Commons link the way the licence names itself", () => {
  expect(licenceNameFromUrl("https://creativecommons.org/licenses/by/4.0/")).toBe("CC BY 4.0");
  expect(licenceNameFromUrl("https://creativecommons.org/licenses/by/")).toBe("CC BY");
  expect(licenceNameFromUrl("https://creativecommons.org/licenses/by/3.0/legalcode")).toBe("CC BY 3.0");
  expect(licenceNameFromUrl("https://creativecommons.org/publicdomain/zero/1.0/")).toBe("CC0 1.0");
  expect(licenceNameFromUrl("https://creativecommons.org/publicdomain/mark/1.0/")).toBe("Public Domain Mark 1.0");
  expect(licenceNameFromUrl("https://creativecommons.org/licenses/by-nc/4.0/")).toBeNull();
});

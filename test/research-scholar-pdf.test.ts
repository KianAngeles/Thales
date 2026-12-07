import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { IncomingHttpHeaders } from "node:http";
import { beforeEach, expect, it, vi } from "vitest";
import { fetchScholarPdf, isPublicScholarAddress } from "@/src/features/research/server/scholar/pdf-fetch";
import { mayStoreScholarPdf } from "@/src/features/research/domain/scholar-pdf";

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
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("public publisher address");
  expect(wire.request).not.toHaveBeenCalled();
});

it("validates every redirect before connecting", async () => {
  reply(302, { location: "https://second.example/secret.pdf" });
  wire.lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]);
  wire.lookup.mockResolvedValueOnce([{ address: "10.0.0.1", family: 4 }]);
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("public publisher address");
  expect(wire.request).toHaveBeenCalledOnce();
});

it("pins the validated address, uses HEAD first and verifies the downloaded PDF", async () => {
  const headers = { "content-type": "application/pdf", "content-length": String(bytes.length) };
  reply(200, headers);
  reply(200, headers, bytes);
  const downloaded = await fetchScholarPdf(pdf, email);
  expect(Buffer.from(downloaded).toString("utf8")).toBe(bytes);
  expect(wire.request.mock.calls.map(([, options]) => options.method)).toEqual(["HEAD", "GET"]);
  const pin = vi.fn();
  wire.request.mock.calls[1][1].lookup("publisher.example", {}, pin);
  expect(pin).toHaveBeenCalledWith(null, "93.184.216.34", 4);
});

it("refuses login pages, oversized headers, insecure redirects and invalid signatures", async () => {
  reply(200, { "content-type": "text/html" });
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("returned a page");
  reply(200, { "content-type": "application/pdf", "content-length": "24000000" });
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("20 MB");
  reply(302, { location: "http://publisher.example/paper.pdf" });
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("eligible HTTPS");
  const headers = { "content-type": "application/pdf", "content-length": "9" };
  reply(200, headers);
  reply(200, headers, "<html />");
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("invalid PDF");
});

it("requires documented reuse permission for arXiv, including redirects there", async () => {
  const arxiv = "https://arxiv.org/pdf/2401.12345";
  expect(mayStoreScholarPdf(arxiv)).toBe(false);
  expect(mayStoreScholarPdf(arxiv, "CC-BY-4.0")).toBe(true);
  expect(mayStoreScholarPdf(arxiv, "https://creativecommons.org/licenses/by-sa/4.0/")).toBe(true);
  expect(mayStoreScholarPdf(arxiv, "http://arxiv.org/licenses/nonexclusive-distrib/1.0/")).toBe(false);
  await expect(fetchScholarPdf(arxiv, email)).rejects.toThrow("no documented license");
  expect(wire.request).not.toHaveBeenCalled();
  reply(302, { location: arxiv });
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("no documented license");
  expect(wire.request).toHaveBeenCalledOnce();
});

it("accepts a generic octet-stream download only when it starts with %PDF-", async () => {
  const generic = { "content-type": "application/octet-stream", "content-length": String(bytes.length) };
  reply(200, generic);
  reply(200, generic, bytes);
  expect(Buffer.from(await fetchScholarPdf(pdf, email)).toString("utf8")).toBe(bytes);
  reply(200, { "content-type": "binary/octet-stream", "content-length": "20" });
  reply(200, { "content-type": "binary/octet-stream", "content-length": "20" }, "<html>login</html>  ");
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("returned a page");
});

it("refuses a generic download whose PDF marker is not at the start", async () => {
  const generic = { "content-type": "application/octet-stream", "content-length": "15" };
  reply(200, generic);
  reply(200, generic, "junk\n%PDF-1.4\n");
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("returned a page");
});

it("still refuses HTML and other named non-PDF types outright", async () => {
  reply(200, { "content-type": "text/html; charset=utf-8", "content-length": "9" });
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("returned a page");
  reply(200, { "content-type": "image/png", "content-length": "9" });
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("returned a page");
  expect(wire.request).toHaveBeenCalledTimes(2);
});

it("follows up to 6 redirects and rejects the 7th", async () => {
  const headers = { "content-type": "application/pdf", "content-length": String(bytes.length) };
  for (let hop = 1; hop <= 6; hop++) reply(302, { location: `https://hop${hop}.example/paper.pdf` });
  reply(200, headers);
  reply(200, headers, bytes);
  expect(Buffer.from(await fetchScholarPdf(pdf, email)).toString("utf8")).toBe(bytes);
  expect(wire.request).toHaveBeenCalledTimes(8);

  wire.request.mockReset();
  for (let hop = 1; hop <= 7; hop++) reply(302, { location: `https://hop${hop}.example/paper.pdf` });
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("exceeded the supported redirects");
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
  await expect(fetchScholarPdf(pdf, email)).rejects.toThrow("public publisher address");
  expect(wire.request).toHaveBeenCalledTimes(4);
});

it("downloads when HEAD gives no size, still capping the streamed body", async () => {
  reply(200, { "content-type": "application/pdf" });
  reply(200, { "content-type": "application/pdf" }, bytes);
  expect(Buffer.from(await fetchScholarPdf(pdf, email)).toString("utf8")).toBe(bytes);
});

it("uses the time it is given for one link", async () => {
  const headers = { "content-type": "application/pdf", "content-length": String(bytes.length) };
  reply(200, headers);
  reply(200, headers, bytes);
  const timeout = vi.spyOn(AbortSignal, "timeout");
  await fetchScholarPdf(pdf, email, null, 5_000);
  expect(timeout).toHaveBeenCalledWith(5_000);
  timeout.mockRestore();
});

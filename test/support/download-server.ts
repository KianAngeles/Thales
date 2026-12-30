import http from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { NodeNextRequest, NodeNextResponse } from "next/dist/server/base-http/node";
import { sendResponse } from "next/dist/server/send-response";
// @ts-expect-error Next ships it without types.
import compression from "next/dist/compiled/compression";

// A real HTTP server around one route, sending its answer with Next's own code,
// and with the compression `next start` adds when asked.

export async function serveRoute(route: (request: NextRequest) => Promise<Response>, { compress = false } = {}) {
  /** How each answer ended for the server: null, or what Next threw. */
  const ended: unknown[] = [];
  const zip = compression() as (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void;
  const server = http.createServer((req, res) => {
    const answer = async () => {
      const response = await route(new NextRequest(`http://localhost${req.url}`));
      await sendResponse(new NodeNextRequest(req), new NodeNextResponse(res), response);
    };
    const run = () => void answer().then(() => ended.push(null), (error: unknown) => ended.push(error));
    if (compress) zip(req, res, run);
    else run();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ended,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

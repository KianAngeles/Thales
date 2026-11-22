import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import type { ScholarResult } from "@/src/features/research/domain/scholar";
import { env } from "@/src/lib/config/env";
import { SOURCE_ABSTRACT_MAX_LENGTH } from "@/src/features/research/domain/limits";

const MAX_AGE = 30 * 60_000;
const MAX_TOKEN_LENGTH = 64_000;

type Ticket = { userId: string; projectId: string; expires: number; result: ScholarResult };

function sign(body: string) {
  return createHmac("sha256", env.rateLimitHmacKey ?? env.databaseUrl).update("scholar-import-v1:").update(body).digest();
}

export function issueScholarTicket(userId: string, projectId: string, result: ScholarResult) {
  const ticket: Ticket = {
    userId, projectId, expires: Date.now() + MAX_AGE,
    result: {
      ...result,
      abstract: result.abstract?.slice(0, SOURCE_ABSTRACT_MAX_LENGTH) ?? null,
    },
  };
  const body = Buffer.from(JSON.stringify(ticket)).toString("base64url");
  const encoded = body + "." + sign(body).toString("base64url");
  return encoded.length <= MAX_TOKEN_LENGTH ? encoded : null;
}

export function readScholarTicket(token: string, userId: string, projectId: string): ScholarResult | null {
  if (token.length > MAX_TOKEN_LENGTH || !/^[\w-]+\.[\w-]+$/.test(token)) return null;
  const [body, signature] = token.split(".");
  const provided = Buffer.from(signature, "base64url");
  const expected = sign(body);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;

  const ticket = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Ticket;
  return ticket.userId === userId && ticket.projectId === projectId && ticket.expires > Date.now()
    ? ticket.result : null;
}

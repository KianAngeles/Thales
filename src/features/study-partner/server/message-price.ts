import "server-only";

import { Prisma, type DocumentExtractionStatus } from "@prisma/client";
import type { ChatDocumentSize } from "@/src/features/usage/domain/chat-message-price";
import { storedChatDocumentSize } from "@/src/features/usage/domain/estimates";
import { maxGroundingChars } from "@/src/lib/ai/grounding/fallback";
import { prisma } from "@/src/lib/db/client";

/**
 * A text's length as JavaScript counts it. Postgres counts an emoji or a
 * mathematical letter as one character, and the hold counts it as two. Text
 * with nothing but ASCII, whose bytes and characters agree, skips the search.
 */
function textLength(text: Prisma.Sql) {
  return Prisma.sql`coalesce(char_length(${text}) + CASE
    WHEN octet_length(${text}) = char_length(${text}) THEN 0
    ELSE char_length(regexp_replace(${text}, '[^' || chr(65536) || '-' || chr(1114111) || ']+', '', 'g'))
  END, 0)`;
}

/**
 * How much each of the student's newest documents adds to a chat message, or
 * just one document. Measured in the database: a hundred documents' texts are
 * too much to load for a number.
 */
export async function readChatDocumentSizes(
  userId: string,
  options: { documentId?: string; take?: number },
): Promise<Map<string, ChatDocumentSize>> {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      title: number;
      notes: number;
      summary: number;
      extractedText: number;
      extractionStatus: DocumentExtractionStatus;
      pageCount: number | null;
      fileSizeBytes: number | null;
      hasPdf: boolean;
    }>
  >`
    SELECT d."id", d."extractionStatus", d."pageCount", d."fileSizeBytes",
      coalesce(d."storageBucket", '') <> '' AND coalesce(d."storagePath", '') <> '' AS "hasPdf",
      ${textLength(Prisma.sql`d."title"`)} AS "title",
      ${textLength(Prisma.sql`d."content"`)} AS "notes",
      ${textLength(Prisma.sql`s."content"`)} AS "summary",
      -- Never sent past the cap, so nothing after it is measured.
      ${textLength(Prisma.sql`left(d."extractedText", ${maxGroundingChars}::int)`)} AS "extractedText"
    FROM (
      SELECT * FROM "Document"
      WHERE "userId" = ${userId}
        ${options.documentId ? Prisma.sql`AND "id" = ${options.documentId}` : Prisma.empty}
      ORDER BY "updatedAt" DESC, "id" DESC
      LIMIT ${options.take ?? 1}::int
    ) d
    LEFT JOIN "Summary" s ON s."documentId" = d."id"`;

  return new Map(rows.map((row) => [row.id, storedChatDocumentSize(row)]));
}

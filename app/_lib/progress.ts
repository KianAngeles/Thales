import { ProgressEventType, type Prisma, type PrismaClient } from "@prisma/client";

type ProgressWriter = Pick<PrismaClient, "progressEvent"> | Prisma.TransactionClient;

export type ProgressEventMetadata = {
  regenerated?: boolean;
  correctAnswers?: number;
  totalQuestions?: number;
};

export async function recordProgressEvent(
  writer: ProgressWriter,
  input: {
    type: ProgressEventType;
    userId: string;
    documentId?: string | null;
    metadata?: ProgressEventMetadata;
  },
) {
  return writer.progressEvent.create({
    data: {
      type: input.type,
      userId: input.userId,
      documentId: input.documentId ?? null,
      metadata: input.metadata
        ? (input.metadata as Prisma.InputJsonValue)
        : undefined,
    },
  });
}

export function readProgressEventMetadata(value: unknown): ProgressEventMetadata {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return {};
  }

  const metadata = value as Record<string, unknown>;

  return {
    regenerated:
      typeof metadata.regenerated === "boolean" ? metadata.regenerated : undefined,
    correctAnswers:
      typeof metadata.correctAnswers === "number"
        ? metadata.correctAnswers
        : undefined,
    totalQuestions:
      typeof metadata.totalQuestions === "number"
        ? metadata.totalQuestions
        : undefined,
  };
}

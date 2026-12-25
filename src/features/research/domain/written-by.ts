import type { AiProvider } from "@prisma/client";
import { normalizePreferredProvider } from "@/src/features/settings/domain/defaults";

export const AI_PROVIDER_NAMES: Record<AiProvider, string> = {
  GEMINI: "Gemini",
  GROQ: "Groq",
  OPENROUTER: "OpenRouter",
};

/** A stored value as a provider, or null for one the app does not know. */
export function readAiProvider(value: unknown): AiProvider | null {
  return typeof value === "string" && Object.hasOwn(AI_PROVIDER_NAMES, value) ? (value as AiProvider) : null;
}

/**
 * Whether the AI that answered was not the student's chosen one. Decide it when
 * the text is written and save it: today's choice says nothing about old text.
 */
export function isBackupAi(provider: AiProvider, preferred: unknown): boolean {
  return provider !== normalizePreferredProvider(preferred);
}

/** "Written by …", or null when no provider was saved. */
export function writtenByLine({ provider, wasBackup, edited }: {
  provider: unknown;
  wasBackup?: boolean | null;
  edited?: boolean;
}): string | null {
  const known = readAiProvider(provider);

  if (!known) return null;

  const line = `Written by ${AI_PROVIDER_NAMES[known]}${wasBackup ? ", a backup AI" : ""}`;

  return edited ? `${line}. Edited by you.` : line;
}

/** For a source card, whose reader is chosen by the app, so never a backup. */
export function readByLine(provider: unknown): string | null {
  const known = readAiProvider(provider);

  return known ? `Read by ${AI_PROVIDER_NAMES[known]}` : null;
}

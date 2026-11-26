import { maxStudyPartnerMessageCharacters } from "@/src/features/study-partner/domain/message";
import { WRITE_HANDOFF_INTENT } from "@/src/features/research/domain/write-handoff";

const storageKey = "thales:research-composer";

export function saveComposerHandoff(target: string, text: string, intent?: typeof WRITE_HANDOFF_INTENT) {
  const id = crypto.randomUUID();
  window.sessionStorage.setItem(storageKey, JSON.stringify({ id, target, text, intent, createdAt: Date.now() }));
  return id;
}

export function takeComposerHandoff(id: string, target: string) {
  return takeComposerHandoffEntry(id, target)?.text ?? null;
}

export function takeComposerHandoffEntry(id: string, target: string): {
  text: string;
  intent?: typeof WRITE_HANDOFF_INTENT;
} | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (entry?.id !== id || entry.target !== target) return null;
    window.sessionStorage.removeItem(storageKey);
    if (
      typeof entry.createdAt !== "number" ||
      Date.now() - entry.createdAt > 5 * 60 * 1000 ||
      typeof entry.text !== "string" ||
      Array.from(entry.text).length > maxStudyPartnerMessageCharacters
    ) return null;
    return {
      text: entry.text,
      ...(entry.intent === WRITE_HANDOFF_INTENT ? { intent: WRITE_HANDOFF_INTENT } : {}),
    };
  } catch {
    return null;
  }
}

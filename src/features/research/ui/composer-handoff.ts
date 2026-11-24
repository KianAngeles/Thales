import { maxStudyPartnerMessageCharacters } from "@/src/features/study-partner/domain/message";

const storageKey = "thales:research-composer";

export function saveComposerHandoff(target: string, text: string) {
  const id = crypto.randomUUID();
  window.sessionStorage.setItem(storageKey, JSON.stringify({ id, target, text, createdAt: Date.now() }));
  return id;
}

export function takeComposerHandoff(id: string, target: string) {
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
    return entry.text;
  } catch {
    return null;
  }
}

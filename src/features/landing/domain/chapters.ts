export type Chapter = { id: string; name: string; start: number; end: number; text: string };

/** The parts of thales-film-v1.mp4, in seconds. The film opens before the first and closes after the last. */
export const CHAPTERS: readonly Chapter[] = [
  {
    id: "library",
    name: "Library",
    start: 4.6,
    end: 8.7,
    text: "Add a PDF up to 20 MB, or paste your notes. You get a summary you can edit.",
  },
  {
    id: "flashcards",
    name: "Flashcards",
    start: 8.7,
    end: 14.6,
    text: "Choose 10, 20 or 30 cards. The ones you forget come back until they stick.",
  },
  {
    id: "quizzes",
    name: "Quizzes",
    start: 14.6,
    end: 20.5,
    text: "Every question tells you why the answer is right.",
  },
  {
    id: "study-partner",
    name: "Study Partner",
    start: 20.5,
    end: 25.6,
    text: "Ask about a document, or about a short passage you select.",
  },
  {
    id: "research",
    name: "Research",
    start: 25.6,
    end: 29.2,
    text: "Search published papers, save them, and ask one question across several of them.",
  },
  {
    id: "draft",
    name: "Draft",
    start: 29.2,
    end: 34.2,
    text: "Write next to your sources. Each citation leads back to its paper.",
  },
];

/** The chapter on screen, or null before Library and after Draft. */
export function chapterAt(seconds: number): Chapter | null {
  return CHAPTERS.find(({ start, end }) => seconds >= start && seconds < end) ?? null;
}

/** Whether the film may play before anyone asks. It's 5.8 MB and it moves. */
export function mayStartByItself(input: { wide: boolean; reduceMotion: boolean; saveData: boolean }): boolean {
  return input.wide && !input.reduceMotion && !input.saveData;
}

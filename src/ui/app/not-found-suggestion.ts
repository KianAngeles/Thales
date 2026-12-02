export type NotFoundSuggestion = {
  href: string;
  label: string;
  description: string;
};

// First match wins, so the more specific words come first: "/quizzes-deck"
// is about studying even though it does not contain "doc", and "/documents"
// should not be read as a chat because of some later rule.
const rules: ReadonlyArray<{ pattern: RegExp; suggestion: NotFoundSuggestion }> = [
  {
    pattern: /quiz|flash|deck|card|study|review|attempt|weak/,
    suggestion: {
      href: "/study",
      label: "Study",
      description: "Flashcard decks and quizzes now live together here",
    },
  },
  {
    pattern: /doc|librar|pdf|upload|collection|file|note|summar/,
    suggestion: {
      href: "/library",
      label: "Library",
      description: "Every document you have added, with its summary",
    },
  },
  {
    pattern: /research|project|source|draft|paper|cite/,
    suggestion: {
      href: "/research",
      label: "Research",
      description: "Your research projects, sources and drafts",
    },
  },
  {
    pattern: /chat|partner|ask|conversation|session/,
    suggestion: {
      href: "/study-partner",
      label: "New chat",
      description: "Start a chat; past ones are listed in the sidebar",
    },
  },
  {
    pattern: /setting|account|profile|prefer/,
    suggestion: {
      href: "/settings",
      label: "Settings",
      description: "Account, appearance and study preferences",
    },
  },
  {
    pattern: /dash|home|progress|stat|streak/,
    suggestion: {
      href: "/home",
      label: "Home",
      description: "Your progress and what to pick up next",
    },
  },
];

const fallback: NotFoundSuggestion = {
  href: "/home",
  label: "Home",
  description: "Your progress and what to pick up next",
};

/** The one "Were you looking for" link on the 404 page, guessed from the path. */
export function suggestForMissingPath(pathname: string): NotFoundSuggestion {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // A malformed escape is still worth matching on as typed.
  }
  const lower = path.toLowerCase();

  return rules.find((rule) => rule.pattern.test(lower))?.suggestion ?? fallback;
}

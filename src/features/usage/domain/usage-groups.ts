import { UsageFeature } from "@prisma/client";

export type UsageGroup = "research-writing" | "chat" | "study-material" | "sources";

// Credits in four lines a student can read at a glance, always all four so an
// unused one reads as 0 rather than going missing. Every feature has to name a
// group, so a new one cannot drop out of the total unnoticed.
export const featureGroups: Record<UsageFeature, UsageGroup> = {
  // Every Research generation that produces prose: the question coach, the
  // outline, draft and critique passes.
  [UsageFeature.RESEARCH_WRITING]: "research-writing",
  [UsageFeature.CHAT]: "chat",
  [UsageFeature.SUMMARY]: "study-material",
  [UsageFeature.FLASHCARDS]: "study-material",
  [UsageFeature.QUIZ]: "study-material",
  [UsageFeature.COLLECTION_QUIZ]: "study-material",
  [UsageFeature.REMEDIATION_FLASHCARDS]: "study-material",
  [UsageFeature.RESEARCH_SOURCE_CARD]: "sources",
  [UsageFeature.RESEARCH_SOURCE_METADATA]: "sources",
  [UsageFeature.RESEARCH_SYNTHESIS]: "sources",
};

export const groupLabels: ReadonlyArray<[UsageGroup, string]> = [
  ["research-writing", "Research writing"],
  ["chat", "Chat replies"],
  ["study-material", "Summaries, flashcards and quizzes"],
  ["sources", "Source cards, citations and synthesis"],
];

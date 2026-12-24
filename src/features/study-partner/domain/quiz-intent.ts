import {
  MAX_STUDY_SET_ITEMS,
  MIN_STUDY_SET_ITEMS,
  studySetCountRule,
} from "@/src/features/documents/domain/study-set-size";

// "Quiz me" is the one thing a student asks chat for that chat cannot
// answer by talking: it is a request to *make* something. Detecting it is
// deliberately done here with rules rather than by asking a model, for two
// reasons — a classifier call would add a round trip to every single
// message, and a model that decides "yes, quiz" is one prompt injection
// away from deciding it on a message that never asked.
//
// The rules are intentionally narrow. A false negative is a normal chat
// reply, which is what the student would have got before this existed. A
// false positive is an offer nobody asked for, instead of an answer.

export type QuizDifficulty = "easy" | "hard";

export type QuizIntent = {
  /** How many questions were asked for, clamped to what the generator supports. */
  questionCount?: number;
  difficulty?: QuizDifficulty;
  /**
   * What the student said to quiz them on ("chapter 4", "the important
   * concepts"). Narrows generation, and is matched against document titles
   * when no document is attached to the conversation.
   */
  topic?: string;
};

/** The generator's own bounds — see quizSchema in ai/document-generation.ts. */
export const MIN_QUIZ_QUESTIONS = MIN_STUDY_SET_ITEMS;
export const MAX_QUIZ_QUESTIONS = MAX_STUDY_SET_ITEMS;
/** When no number is asked for. The offer names it, and its button the price. */
export const DEFAULT_CHAT_QUIZ_QUESTIONS = 10;

// "quiz", "test me", "practice questions". Deliberately not "test" alone:
// "test my understanding of recursion" is a quiz request, but "how do I
// test this hypothesis" is not.
const subjectPattern =
  /\b(quiz(?:zes)?|test\s+(?:me|my\s+(?:knowledge|understanding|recall))|practice\s+(?:questions|test)|multiple[-\s]choice\s+questions)\b/i;

// The request half. Without one of these, "quiz" is being talked about
// rather than asked for.
const requestPatterns = [
  /\bquiz\s+(?:me|us)\b/i,
  /\btest\s+(?:me|my\s+(?:knowledge|understanding|recall))\b/i,
  /\b(?:make|create|generate|give|build|write|set|prepare|do|start|run)\s+(?:me\s+)?(?:a|an|some|another|\d+)?\s*[\w\s,-]{0,40}?\b(?:quiz|practice\s+(?:questions|test)|multiple[-\s]choice\s+questions)\b/i,
  /\b(?:i\s+want|i(?:'|’)?d\s+like|can\s+you|could\s+you|please)\b[\w\s,'-]{0,40}?\bquiz\b/i,
];

// Talking *about* quizzes rather than asking for one. "Where are my
// quizzes", "how does the quiz page work", "what did I score on the quiz".
const discussionPatterns = [
  /^\s*(?:where|how|why|what|when|which|who)\b(?![\w\s,'-]{0,30}\bquiz\s+me\b)/i,
  /\b(?:explain|tell\s+me\s+about|what\s+is)\b[\w\s,'-]{0,30}\bquiz\b/i,
];

// "Quiz me on X", "a quiz about X", "test my understanding of X" —
// everything after the preposition is what they want it to cover.
const topicPattern =
  /\b(?:quiz\s+(?:me|us)|test\s+(?:me|my\s+(?:knowledge|understanding|recall))|quiz|practice\s+questions)\b[\w\s]{0,20}?\b(?:on|about|from|over|covering|regarding|of)\s+(.+)/i;

const countPattern = /\b(\d{1,2})\s*(?:-|\s)?\s*(?:questions?|items?|mcqs?|q)\b/i;

// In value order, so a word's place in the list gives its number.
const unitWords = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const teenWords = [
  "ten", "eleven", "twelve", "thirteen", "fourteen",
  "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const tensWords = [
  "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
];

// A compound is matched whole, or "twenty-five" would read as five and leave
// "twenty-" behind in the topic. Past thirty is matched for the same reason,
// then clamped like digits.
const spelledNumber = `(?:(?:${tensWords.join("|")})(?:[-\\s](?:${unitWords.join("|")}))?|${[
  ...teenWords,
  ...unitWords.slice(MIN_STUDY_SET_ITEMS - 1),
].join("|")})`;

const spelledCountPattern = new RegExp(
  `\\b(${spelledNumber})[-\\s]+(?:questions?|items?)\\b`,
  "i",
);

function spelledValue(words: string) {
  const [first = "", unit] = words.toLowerCase().split(/[-\s]/);
  const tens = tensWords.indexOf(first);

  if (tens !== -1) {
    return (tens + 2) * 10 + (unit ? unitWords.indexOf(unit) + 1 : 0);
  }

  const teen = teenWords.indexOf(first);

  return teen === -1 ? unitWords.indexOf(first) + 1 : teen + 10;
}

const easyPattern = /\b(easy|easier|simple|simpler|basic|beginner|gentle|light)\b/i;
const hardPattern =
  /\b(hard|harder|difficult|challenging|tough|tricky|advanced|exam[-\s]level|rigorous)\b/i;

// Filler the topic phrase picks up on the way through: "quiz me on this
// document" is grounded, not a topic, and "please" is not a subject.
const topicNoisePattern =
  /^(?:this|that|these|those|the|it|my|our|here)?\s*(?:document|doc|pdf|file|page|material|content|text|notes?|chapter|reading|stuff|thing)?\s*(?:please|thanks|thank\s+you)?[.!?\s]*$/i;

// Where the subject stops and the requirements start. "Quiz me on the Krebs
// cycle with 8 questions, make it hard" is about the Krebs cycle — the rest
// is read separately below and would only pollute the generation prompt.
const topicCutPatterns = [
  new RegExp(
    `\\b(?:with|using|containing|including)\\s+(?:only\\s+)?(?=\\d|${spelledNumber}(?!\\w|-(?!question|item)))`,
    "i",
  ),
  /,?\s*(?:and\s+)?(?:please\s+)?(?:make|keep)\s+(?:it|them)\b/i,
  /,?\s*one\s+(?:question|card)\s+at\s+a\s+time\b/i,
];

const MAX_TOPIC_CHARS = 120;

function normalizeTopic(raw: string) {
  const subject = topicCutPatterns.reduce((phrase, pattern) => {
    const index = phrase.search(pattern);

    return index === -1 ? phrase : phrase.slice(0, index);
  }, raw);

  const topic = subject
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    // A count can sit inside the subject phrase too ("quiz me on 10
    // questions from chapter 4"), and it is read separately either way.
    .replace(countPattern, " ")
    .replace(spelledCountPattern, " ")
    .replace(/[.!?,;\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!topic || topicNoisePattern.test(topic)) {
    return undefined;
  }

  return topic.length > MAX_TOPIC_CHARS
    ? topic.slice(0, MAX_TOPIC_CHARS).trimEnd()
    : topic;
}

function readQuestionCount(message: string) {
  const digits = countPattern.exec(message)?.[1];
  const spelled = spelledCountPattern.exec(message)?.[1];
  const requested = digits ? Number(digits) : spelled ? spelledValue(spelled) : undefined;

  if (!requested || !Number.isFinite(requested)) {
    return undefined;
  }

  // Clamped rather than refused: "quiz me with 50 questions" is a clear ask
  // the generator can only partly honour, and 30 questions is a far better
  // answer than an argument about the ceiling.
  return Math.min(Math.max(requested, MIN_QUIZ_QUESTIONS), MAX_QUIZ_QUESTIONS);
}

/**
 * Reads a "make me a quiz" request out of a chat message, or returns null
 * when the message is anything else.
 */
export function detectQuizIntent(message: string): QuizIntent | null {
  const normalized = message.replace(/\s+/g, " ").trim();

  if (!normalized || !subjectPattern.test(normalized)) {
    return null;
  }

  if (discussionPatterns.some((pattern) => pattern.test(normalized))) {
    return null;
  }

  if (!requestPatterns.some((pattern) => pattern.test(normalized))) {
    return null;
  }

  const questionCount = readQuestionCount(normalized);
  const rawTopic = topicPattern.exec(normalized)?.[1];
  const topic = rawTopic ? normalizeTopic(rawTopic) : undefined;
  const difficulty: QuizDifficulty | undefined = hardPattern.test(normalized)
    ? "hard"
    : easyPattern.test(normalized)
      ? "easy"
      : undefined;

  return {
    ...(questionCount ? { questionCount } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(topic ? { topic } : {}),
  };
}

/**
 * The student's requirements as prompt rules, built here rather than at
 * each provider so "10 hard questions on chapter 4" means the same thing
 * whichever model ends up writing the quiz.
 *
 * One count rule, whether or not a number was asked for: two in the same
 * prompt is an instruction a small model resolves however it likes.
 */
export function buildQuizRequestRules(preferences?: QuizIntent): string[] {
  const rules = [
    studySetCountRule("quiz", preferences?.questionCount ?? DEFAULT_CHAT_QUIZ_QUESTIONS),
  ];

  if (preferences?.difficulty === "easy") {
    rules.push(
      "- The student asked for an easy quiz: check recall and core definitions, and keep the wording plain.",
    );
  }

  if (preferences?.difficulty === "hard") {
    rules.push(
      "- The student asked for a difficult quiz: check application, comparison and edge cases rather than recall, and make the wrong choices genuinely plausible.",
    );
  }

  if (preferences?.topic) {
    rules.push(
      `- The student asked to be quizzed specifically on: ${preferences.topic}. Draw the questions from the parts of the material that cover it. If the material does not cover it, quiz them on the closest thing it does cover rather than inventing anything.`,
    );
  }

  return rules;
}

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
//
// Offers in saved chats are recognised by reading the student's message again
// with these rules, so tightening them closes offers that are still open.
// REQUESTS in test/chat-quiz-intent.test.ts lists the messages that must stay
// requests.
const directRequests = [
  /\bquiz\s+(?:me|us)\b/gi,
  /\btest\s+(?:me|my\s+(?:knowledge|understanding|recall))\b/gi,
  /\b(?:i\s+want|i'?d\s+like|can\s+you|could\s+you|please)\b[\w\s'-]{0,20}?\bquiz\s+myself\b/gi,
  /\b(?:(?:can|could)\s+you(?:\s+please)?|please,?)\s+quiz\b(?!\s+(?:is|was|on\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b)/gi,
];

// What can come before "a quiz" and make it a request. The words between the
// two are checked by `namesAQuiz`.
const makingRequests = [
  /\b(?:make|create|generate|give|build|write|set|prepare|do|start|run)\b/gi,
  /\bmake\s[\w\s'-]{0,30}?\binto\b/gi,
  /\b(?:i\s+want|i'?d\s+like)\b/gi,
  /\bplease,?\s+i\s+need\b/gi,
];

// The same, for words that say less by themselves: only with "a quiz" or
// "5 quiz questions", never "the quiz".
const politeRequests = [
  /\bplease,?(?=\s+(?:an?|another|some|\d+)\s)/gi,
  /\bplease\b[\w\s,'-]{0,20}?\b(?:can|could|may)\s+(?:i|we)\s+(?:have|get|take|try)\b/gi,
  /\b(?:i\s+want|i'?d\s+like)\s+to\s+(?:take|have|try|get)\b/gi,
  ...[
    "let\\s+me\\s+(?:take|have|try)",
    "(?:put|throw)\\s+together",
    "come\\s+up\\s+with",
    "(?:turn|convert|transform|change)\\s[\\w\\s'-]{0,30}?\\b(?:into|to)(?=\\s+an?\\s)",
    "(?:add|include|ask|find|get|show|send|suggest|offer|provide|design|produce|develop|draft|craft|compose)",
    "(?:study|review|revise|learn|practi[cs]e)\\s[\\w\\s'-]{0,30}?\\b(?:with|using)",
    "practi[cs]e\\s+with",
  ].map((words) => new RegExp(
    `\\b(?:i\\s+want|i'?d\\s+like|can\\s+you|could\\s+you|please),?\\s+(?:(?:please|also|just|then|maybe|kindly|help|me|you|to)\\s+){0,4}${words}\\b`,
    "gi",
  )),
];

const quizNoun = /\b(?:quiz|practice\s+(?:questions|test)|multiple[-\s]choice\s+questions)\b/i;

// "Give me feedback on my quiz", "a plan before the quiz": what is asked for
// is something else, and the quiz only belongs to it.
const otherThingPattern =
  /\b(?:on|for|about|before|after|during|until|from|at|to|than|per|against|because|since|so|which|who|why|how|when|if|while|i|you|he|she|they|we|not|no|without|instead|help|pass|is|are|was|were|in(?!\s+an?\b)|with(?!\s+(?:an?|another|some|\d+)\b)|(?<!\b(?:set|series|couple|bunch|list|number|lot|mix|round)\s)of)\b/i;

// "Make from my notes a quiz", "make 10 questions for a quiz": these do ask.
const quizSourcePattern =
  /\b(?:(?:from|for|using|about|on)\s+(?:me|us|this|that|these|those|chapter\s+\w+|(?:my|our|the|this|that|these|those)\s+\w+)(?=\s+an?\b)|questions\s+for(?=\s+an?\b))/gi;

// "Quiz tips", "the quiz is tomorrow".
const notTheQuizPattern =
  /^\s+(?:tips?|scores?|grades?|results?|answers?|mistakes?|page|feature|tab|review|summary|plan|schedule|advice|feedback|history|strategy|prep|preparation|anxiety|is|was|has|had|will|helps?|works?|counts?)\b/i;

// "Don't quiz me", but not "why don't you quiz me".
const refusalPattern =
  /(?<!\bwhy\s)\b(?:don't|dont|do\s+not|didn't|did\s+not|never|not|no|without|instead\s+of|rather\s+than)\s+(?:(?:just|even|ever|please|want|need|have|like|try|start|going|you|to|me|make|give|an?|any|another|the)\s+)*$/i;

// "My teacher will quiz me", "I have to do a quiz tomorrow", "when I do a quiz".
const someoneElsePattern =
  /\b(?:(?:he|she|they|teacher|prof(?:essor)?|instructor|lecturer|tutor|exam|it|this|that)(?:\s+\w+)?(?:\s+(?:will|might|may|would|could|always|usually|often|sometimes)|\s+(?:is|are)\s+(?:going\s+to|gonna)|\s+(?:wants|likes|has)\s+to|'ll|'d)(?:\s+\w+)?|(?:they|teacher|prof(?:essor)?|instructor|lecturer|tutor)|(?:i|we)(?:'ve)?\s+(?:have|had|got)\s+to|(?:i|we)\s+(?:must|will|might|may|always|usually|often|sometimes|never)|(?:i|we)'ll|(?:i'm|we're)\s+(?:going\s+to|gonna)|(?:when|whenever|if|while|after|before|once)\s+(?:i|we))\s+$/i;

const MAX_WORDS_BETWEEN_CHARS = 60;

/** Whether what follows a request word is a quiz to be made, not one they had. */
function namesAQuiz(rest: string, needsArticle: boolean) {
  const quiz = quizNoun.exec(rest);

  if (!quiz || quiz.index > MAX_WORDS_BETWEEN_CHARS) {
    return false;
  }

  const between = rest.slice(0, quiz.index).replace(quizSourcePattern, " ").replace(/\bone\s+last\b/gi, "one");
  // "Make my notes a quiz" asks for one; "make a plan, my quiz ..." doesn't.
  const own = between.split(/\b(?:an?|another|some|one|\d+)\b/i).at(-1)!;

  return (
    /^[\w\s,'-]*$/.test(between) &&
    !otherThingPattern.test(between) &&
    !/\b(?:my|your|his|her|their|our|last|previous|failed)\b|,\s*the\b/i.test(own) &&
    !(needsArticle && own === between) &&
    !notTheQuizPattern.test(rest.slice(quiz.index + quiz[0].length))
  );
}

function asksForAQuiz(message: string) {
  const asked = (patterns: RegExp[], follows: (rest: string) => boolean = () => true) =>
    patterns.some((pattern) => [...message.matchAll(pattern)].some((match) => {
      const before = message.slice(0, match.index);

      return (
        !refusalPattern.test(before) &&
        !someoneElsePattern.test(before) &&
        follows(message.slice(match.index + match[0].length))
      );
    }));

  return (
    asked(directRequests) ||
    asked(makingRequests, (rest) => namesAQuiz(rest, false)) ||
    asked(politeRequests, (rest) => namesAQuiz(rest, true))
  );
}

// Talking *about* quizzes rather than asking for one. "Where are my
// quizzes", "how does the quiz page work", "what did I score on the quiz".
const discussionPatterns = [
  /^\s*(?:where|how|why|what|when|which|who)\b(?![\w\s,'-]{0,30}\bquiz\s+me\b)/i,
  // "Explain osmosis, then quiz me" does ask.
  /\b(?:explain|tell\s+me\s+about|what\s+is)\b(?![\w\s,'-]{0,30}?(?:,|\bthen|\band)\s+(?:(?:then|just|please)\s+)*quiz\s+(?:me|us)\b)[\w\s,'-]{0,30}\bquiz\b/i,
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
  // Phones type a curly apostrophe.
  const normalized = message.replace(/’/g, "'").replace(/\s+/g, " ").trim();

  if (!normalized || !subjectPattern.test(normalized)) {
    return null;
  }

  if (discussionPatterns.some((pattern) => pattern.test(normalized))) {
    return null;
  }

  if (!asksForAQuiz(normalized)) {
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

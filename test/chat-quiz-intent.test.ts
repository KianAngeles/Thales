import { describe, expect, it } from "vitest";
import { buildQuizOffer, readOpenQuizOffer } from "@/src/features/study-partner/domain/quiz-offer";
import { detectQuizIntent } from "@/src/features/study-partner/domain/quiz-intent";

/**
 * Messages whose offers are in saved chats.
 *
 * Frozen: an offer stays open only while its request is still read as one. When
 * the rules change, every one of these must keep passing. Add to it, never edit
 * or remove one.
 */
const REQUESTS = [
  "Quiz me on this.",
  "Quiz me on Sleep and Memory",
  "quiz us",
  "please quiz me",
  "Can you quiz me on my notes",
  "explain osmosis, then quiz me",
  "Summarise this, then quiz me with 5 questions",
  "I have an exam tomorrow quiz me",
  "why don't you quiz me on chapter 3",
  "I don't know this well, so quiz me",
  "I failed my quiz, please quiz me again",
  "Pretend you're my teacher and quiz me",
  "Don't explain it, just quiz me",
  "I want to quiz myself on chapter 3",
  "test me",
  "test my understanding of recursion",
  "make me a 10 question quiz",
  "make a quiz from my notes",
  "make my notes into a quiz",
  "make from my notes a quiz",
  "make me a short, hard quiz",
  "make me a quiz like my last quiz",
  "make my students a quiz on cells",
  "Give me a hard quiz",
  "Give me one last quiz",
  "give me a couple of quiz questions",
  "give me practice questions for my quiz tomorrow",
  "I have a quiz on Friday, make me a practice test",
  "create a study guide with a quiz at the end",
  "generate 10 multiple choice questions",
  "let's do a quiz",
  "start the quiz",
  "can you make a hard quiz about chapter 4",
  "could you give me another quiz",
  "can you turn this into a quiz",
  "please convert this to a quiz",
  "can you put together a quiz on cells",
  "could you ask me 5 quiz questions",
  "please include a quiz",
  "I want a quiz on mitosis",
  "I want you to make a quiz",
  "I want to take a quiz",
  "I’d like a quiz",
  "I'd like to do a quiz on biology",
  "please, can I have a quiz",
  "please a quiz on cells",
  "id like a quiz",
  "Id like a quiz on cells",
];

const MENTIONS = [
  "I failed my quiz",
  "Please help, I failed my quiz",
  "Can you help me, I failed my quiz",
  "I'd like to understand why I failed my quiz",
  "Can you go over the answers from my last quiz",
  "Give me feedback on my quiz",
  "Give me the answers to the last quiz",
  "give me quiz tips",
  "Can you help me study for my quiz tomorrow",
  "Please help me prepare for the quiz",
  "please summarise chapter 2, I have a quiz on Friday",
  "give me a summary, my quiz is tomorrow",
  "give me a summary, the quiz tomorrow covers cells",
  "make a study plan before the quiz",
  "write a message to my teacher about the quiz",
  "I want to do well on my quiz",
  "I have to do a quiz tomorrow",
  "My teacher is going to give us a quiz tomorrow",
  "my teacher will quiz me on Friday",
  "the exam will test my knowledge of cells",
  "How does the quiz page work?",
  "where are my quizzes",
  "student id for the quiz",
  "what is the id of my quiz",
  "please send my student id for the quiz",
];

const REFUSALS = [
  "Don't quiz me, just explain osmosis",
  "don’t quiz me",
  "dont quiz me",
  "please dont make a quiz",
  "please do not quiz me yet",
  "Please don't make a quiz",
  "you don't have to quiz me",
  "I don't want a quiz",
  "I don't want you to make me a quiz",
  "Give me an answer, not a quiz",
  "can you explain this without a quiz",
  "give me a summary instead of a quiz",
];

describe("what asks for a quiz", () => {
  it.each(REQUESTS)("%s", (content) => {
    expect(detectQuizIntent(content)).not.toBeNull();
    // What a tighter rule would quietly close.
    expect(readOpenQuizOffer(
      { role: "ASSISTANT", content: buildQuizOffer({ questions: 10, title: "Sleep" }), provider: null, model: null, hasQuiz: false },
      { role: "USER", content, attachedDocumentId: null, attachedDocumentTitle: null },
    )).not.toBeNull();
  });
});

describe("what only mentions one, or refuses it", () => {
  it.each([...MENTIONS, ...REFUSALS])("%s", (message) => {
    expect(detectQuizIntent(message)).toBeNull();
  });
});

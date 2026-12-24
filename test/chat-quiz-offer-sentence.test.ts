import { describe, expect, it } from "vitest";
import {
  buildQuizOffer,
  QUIZ_OFFER_WORDINGS,
  readOpenQuizOffer,
  readQuizOffer,
} from "@/src/features/study-partner/domain/quiz-offer";

/**
 * One offer as it was saved, for each wording ever used, newest first.
 *
 * Frozen: offers like these are in students' chats. When the wording changes,
 * keep the old one in QUIZ_OFFER_WORDINGS and add an example at the top here.
 * Never edit or remove one.
 */
const SAVED_OFFERS = [
  { text: 'I can make 10 questions from "Sleep and Memory".', questions: 10, title: "Sleep and Memory" },
];

const TITLES = [
  "Sleep and Memory",
  "A",
  " padded ",
  'The "Great" War',
  '"',
  '".',
  'Ends like it".',
  "Cells [part 2] (final)",
  "**Bold** _notes_ `x`",
  "Two\nlines\r\nand more",
  "100% {title} {questions} $& $1",
  "I can make 12 questions from ",
  'I can make 12 questions from "Biology".',
  '" questions from "',
  "睡眠と記憶 😀",
];

describe("every wording ever used", () => {
  it.each(SAVED_OFFERS)("still reads $text", ({ text, questions, title }) => {
    expect(readQuizOffer(text)).toEqual({ questions, title });
  });

  it("has one saved example each, the current one first", () => {
    const [current] = SAVED_OFFERS;

    expect(QUIZ_OFFER_WORDINGS).toHaveLength(SAVED_OFFERS.length);
    expect(buildQuizOffer(current!)).toBe(current!.text);
    expect(QUIZ_OFFER_WORDINGS.map((wording, index) => buildQuizOffer(SAVED_OFFERS[index]!, wording)))
      .toEqual(SAVED_OFFERS.map(({ text }) => text));
  });

  it.each(TITLES)("gives back the title %j", (title) => {
    for (const wording of QUIZ_OFFER_WORDINGS) {
      for (const questions of [4, 10, 30]) {
        expect(readQuizOffer(buildQuizOffer({ questions, title }, wording))).toEqual({ questions, title });
      }
    }
  });
});

describe("what is not an offer", () => {
  const offer = SAVED_OFFERS[0]!.text;

  it.each([
    "",
    ` ${offer}`,
    `${offer}\n`,
    `${offer} Shall I?`,
    `Sure! ${offer}`,
    offer.toLowerCase(),
    offer.replace("10", "010"),
    offer.replace("10", "3"),
    offer.replace("10", "31"),
    offer.replace("10", "ten"),
    offer.replace("10", "-10"),
    offer.replace("10", "1e1"),
    'I can make 10 questions from "".',
    // Every reply Thales itself wrote to a quiz request before offers.
    "I can only build a quiz from material you've saved, and your library is empty right now.\n\nAdd a document in [your library](/library) — or attach a PDF to this conversation — and I'll turn it into a quiz.",
    "I build quizzes from your saved material, so I need to know which document to use.\n\nAttach one to this conversation, or tell me which of these to quiz you on:\n\n- [Sleep](/documents/a)",
    'More than one of your documents could be what you mean by "sleep":\n\n- [Sleep 1](/documents/a)\n\nTell me which one and I\'ll build the quiz from it.',
    'I can\'t build a quiz from "Sleep" yet — add source content or upload a PDF before generating a quiz.',
    "I couldn't create that quiz — the quiz generator did not respond\n\nNothing was saved, so try asking again in a moment.",
    "Thales is busy right now. Nothing was saved. Please come back in a little while.",
    "Thales has used up its free AI for now. Nothing was saved. Come back in about 5 hours.",
    "Thales can't reach its AI right now. Nothing was saved. Please try again later.",
    "Your quiz on **Sleep** is ready — 10 questions.",
  ])("%j", (text) => {
    expect(readQuizOffer(text)).toBeNull();
  });
});

describe("an open offer", () => {
  const reply = { role: "ASSISTANT", content: SAVED_OFFERS[0]!.text, provider: null, model: null, hasQuiz: false };
  const request = { role: "USER", content: "Quiz me on sleep", attachedDocumentId: "doc", attachedDocumentTitle: "Sleep and Memory" };

  it("follows a quiz request, with nobody named as its writer and no quiz", () => {
    expect(readOpenQuizOffer(reply, request)).toEqual({
      questions: 10, title: "Sleep and Memory", intent: { topic: "sleep" },
      attachedDocumentId: "doc", attachedDocumentTitle: "Sleep and Memory",
    });
  });

  it.each([
    ["an AI wrote the very same sentence", { ...reply, provider: "GEMINI" }, request],
    ["an AI wrote it before replies named their provider", { ...reply, model: "gemini-2.5-flash" }, request],
    ["it already has its quiz", { ...reply, hasQuiz: true }, request],
    ["the student wrote it", { ...reply, role: "USER" }, request],
    ["the message before asks for something else", reply, { ...request, content: "Explain sleep" }],
    ["the message before only mentions a quiz", reply, { ...request, content: "How does the quiz page work?" }],
    ["the message before is a reply", reply, { ...request, role: "ASSISTANT" }],
    ["there is no message before", reply, undefined],
  ])("is not one when %s", (_, candidate, before) => {
    expect(readOpenQuizOffer(candidate, before)).toBeNull();
  });
});

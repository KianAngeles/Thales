import { expect, it } from "vitest";
import { matchQuote } from "@/src/features/research/domain/match-quote";

const quote = "Sleep deprivation reduced recall by a third in the delayed test.";

it("finds a quote split across pieces, ignoring how the pieces break the spaces", () => {
  const pieces = ["Methods aside. Sleep depri", "vation reduced recall", " by a third in the ", "delayed test. Next."];
  expect(matchQuote(pieces, quote)).toEqual({
    start: { piece: 0, offset: 15 },
    end: { piece: 3, offset: 13 },
  });
});

it("normalises both sides: curly quotes, ligatures, soft hyphens, collapsed whitespace", () => {
  const pieces = ["Participants “re­ported” signiﬁcant   gains on the post test."];
  const match = matchQuote(pieces, 'Participants "reported" significant gains on the post test.');
  expect(match).toEqual({ start: { piece: 0, offset: 0 }, end: { piece: 0, offset: pieces[0].length } });
});

it("joins a word hyphenated at the end of a piece, as the locator joins line-break hyphens", () => {
  const pieces = ["Sleep deprivation reduced re-", "call by a third in the delayed test."];
  expect(matchQuote(pieces, quote)).toEqual({ start: { piece: 0, offset: 0 }, end: { piece: 1, offset: 36 } });
});

it("takes the first occurrence", () => {
  const pieces = [quote, "Other text.", quote];
  expect(matchQuote(pieces, quote)?.start.piece).toBe(0);
});

it("gives up rather than guess: a partial quote, a missing quote, or one too short to trust", () => {
  expect(matchQuote(["Sleep deprivation reduced recall by a third"], quote)).toBeNull();
  expect(matchQuote(["Nothing like it here."], quote)).toBeNull();
  expect(matchQuote(["recall improved"], "recall improved")).toBeNull();
  expect(matchQuote([], quote)).toBeNull();
});

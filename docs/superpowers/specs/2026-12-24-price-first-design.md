# Always show the price first: short design

Date: 2026-12-24. Status: approved by kian in chat ("yes"). Items marked **My call** were added while writing this up. This is part 1 of 2; part 2 is `2026-12-24-checked-pages-and-ai-names-design.md`.

## Why

The rule is that credits are only spent after a stated price and a click. Several screens break it. **Success:** outside ordinary chat messages, no click in Thales can spend a credit the student wasn't shown first, or more than they were shown.

## Approaches considered

- **A. The price on every button, and an offer in chat for quizzes.** Same as flashcards today. **Picked.**
- **B. One confirmation dialog for everything.** Safe, but an extra step where a button is enough.
- **C. Show the cost afterwards.** Least work, but it breaks the rule.

## Design

**Buttons that get a price**

| Where | Today |
|---|---|
| Summary, first time and again | nothing |
| Flashcards from missed questions | nothing |
| Research question help | nothing |
| Outline briefs, all and one | the credits left |
| Synthesis | the credits left |
| Critique of the student's writing | nothing |
| Reading one paper into a card, from text or from the PDF | nothing, or "one Gemini request" |
| AI review | an estimate that isn't checked |

They work like the flashcards button: `Generate summary · up to 40 credits`. The server checks the price it was shown. If it went up, nothing runs and the button shows the new one. The charge never passes the price shown.

**A quiz asked for in chat**

Thales answers at no cost with an offer, `I can make 10 questions from "Sleep and Memory".`, and a button, `Make quiz · up to 76 credits`. Only the button makes the quiz. The offer still works after a reload. It never charges twice for one offer.

**Ordinary chat messages**

They don't ask each time. A small line under the box says `Each message: up to about 30 credits`. It changes with the attached document, or the project's papers.

## Constraints

- No new package, no database change, no live AI calls.
- Prices already on screen stay the same.

## Known limits

- The line for chat messages is a guide, not a promise, and says "about".
- A price can change between seeing and pressing. The student is then asked again.

## Not in this change

Cheaper prompts, a price list page, the home page's words.

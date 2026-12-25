# Choosing how many flashcards or questions: short design

Date: 2026-12-23. kian picked approach A in chat. Items marked **My call** were added while writing this up.

## Why

A deck always has 6 to 8 cards and a quiz 4 to 10 questions. Students can't ask for more, and no price is shown before the click. **Success:** the student picks 10, 20 or 30, sees the most it can cost, and gets that many whenever the material supports it.

## Approaches considered

- **A. Three buttons: 10, 20, 30.** One tap, prices easy to compare. **Picked.**
- **B. A slider from 5 to 30.** Any number, but fiddly on a phone.
- **C. Three buttons plus "Other".** Most flexible, one more control to learn.

## Design

1. **The choice.** "How many cards?" or "How many questions?" with `10`, `20 · Recommended`, `30`. 20 is selected at the start, also when making a new set.
2. **The price is on the button:** "Generate quiz · up to 145 credits". It changes with the number. More items cost more because the answer is longer.
3. **"Up to" is a promise.** The student is never charged more than the price they saw. If the price rose since the page loaded, nothing runs and the new price is shown.
4. **A failed generation costs 0.** Today a reply that can't be used can still be charged. (**My call**, it follows the existing credits rule.)
5. **Short documents.** Thales makes as many good items as the material supports, never repeats or pads, and charges for what was made. The student sees "Made 21 of the 30 you asked for. Thales only keeps good, different ones.", in chat too.
   - At most 1 item per 10 words of readable text (notes plus extracted text), never under 4: 134 words gives 13. The price uses the same number, so a short note shows a lower price.
   - No limit when the text can't be counted, such as a scanned PDF.
   - A collection counts all the documents it reads together. A document it can't read at all is left out of the quiz, so it doesn't lift the limit; one read only through its saved summary can't be counted, so it does. (**My call**)
   - Writing without spaces, such as Japanese, counts 12 characters as a word, or a long document would look like one word. (**My call**)
6. **Replacing a set asks first.**
   - Quiz: "This replaces your 10 questions and deletes 3 past scores."
   - Flashcards: "This replaces your 8 cards and their review progress." (**My call**: the review schedule is lost too.)
7. **Where it works:** document flashcards, document quizzes and collection quizzes.
8. **In chat,** "quiz me with 25 questions" makes 25, up to 30. "Quiz me" with no number stays at up to 10, because chat shows no price first. (**My call**)
9. **"Regenerate everything"** keeps the size each set has now, and shows its total "up to" price. (**My call**)

10. **A reply Groq rejects is still used.** Groq checks the shape after writing, and one bad question rejects the whole set. It sends the written text back with the error, so Thales reads that text through the same checks as a normal reply, drops broken items and repeats, and keeps up to the number asked for. At least 4 good items is a success; fewer goes to the next provider. Cards and questions only. The tokens are counted (estimated from the text length when Groq reports none, and marked as not measured), and the recovered text is never logged.

## Constraints

- No database migration and no new dependency.
- The server only accepts 10, 20 or 30 from the buttons.
- Every provider gets the same count rules.
- Amber stays for warnings only.

## Main risk

30 questions is a long answer for free models: it could be cut off or time out. The plan measures this first and stops if a provider can't do it.

Measured on 2026-12-23: Gemini made 30 of 30 in under 18 seconds. Groq wrote 22 to 35 questions but its own check rejected all four replies, which is why point 10 exists. OpenRouter's free model has been retired; that is fixed in a separate PR.

## Not in this change

Adding more items to an existing set, custom numbers, choosing difficulty on the page, prices in chat.

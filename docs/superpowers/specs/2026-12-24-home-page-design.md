# Home page: short design

Date: 2026-12-24. Status: kian picked prototype C ("i like c"). Items marked **My call** were added while polishing it.

## Why

Today `/` sends everyone straight into the empty app, and `/about` is a plain list. A visitor should understand Thales in a few seconds and want to try it. **Success:** someone who has never heard of Thales can say what it does after the first screen. Google's brand check also needs a home page that explains the app.

## Approaches considered

- **A. Try one sentence.** A small working demo first. Hands-on, but the film sits lower.
- **B. Follow the thread.** One sentence followed down the page. Clearest story, longest page.
- **C. The film is the page.** The film plays at the top and its chapters are the features. **Picked.**

## Design

The approved look and every word are in `docs/brand/home-page/prototype.html`, desktop and phone. Live version: https://claude.ai/artifact/9ts4JHQVAbhKkHfm8po8gc

1. **Top:** headline, one sentence, "Open Thales", then the film with six chapters. The current chapter shows its progress on its row, and its text in one space kept free under the list, so no row ever moves. Choosing one jumps the film there. On phones the header keeps "Sign in" beside "Open Thales".
2. **Features:** all six, each with one or two sentences and a small drawing. (**My call:** so nobody has to watch the film to find them.)
3. **Promises:** one large paragraph on page numbers, backup AI, prices and the student's own writing.
4. **Questions:** four, with honest answers, including that Google may use what is sent to its free AI.
5. **Footer:** the film's last line at a normal heading size, "Open Thales" and the links, above a drawn scene: a night row of the logo's columns on a grid floor. The gold thread runs through the study objects (page, flashcard, quiz, answer, papers, page number) to the lit column in the middle. The stars include the Little Dipper, which the real Thales is said to have taught sailors to steer by. A dim column drops its gold ribbon when the mouse is over it. kian found the first version, a full-width wordmark, too big and too plain.

**Who sees it**
- Visitors, and signed-in people who aren't invited, see this page at `/`.
- Signed-in students go straight to Home, as today.
- `/about` now leads here, so there is one page to keep up to date. (**My call**)

**The film**
- On a computer it starts by itself without sound, and only once it's on screen.
- On a phone, with Reduce Motion, or with data saving on, it waits for Play. The film is 5.8 MB. (**My call**)
- Sound only ever starts when someone presses the button.

**Look**
- Always dark, like the film, whatever theme the student chose. (**My call**)
- Gold is allowed on this page. Inside the app it stays for warnings and the logo.

## Constraints

- No new package, no AI calls, no database change.
- No made-up reviews, numbers or logos of schools.

## Known limits

- Privacy and Terms don't exist yet, so the footer leaves out its "The fine print" group until they do.
- The film shows an invented document, "Sleep and Memory".

## Not in this change

Privacy page, terms, the 18+ step, a light version, other languages, visitor statistics.

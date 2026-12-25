# Checked pages and AI names: short design

Date: 2026-12-24. Status: approved by kian in chat ("yes"), and changed by kian on 2026-12-25 (notes without pages, AI names saved in more places, `(PDF p. 6)` in chat). Items marked **My call** were added while writing this up. Part 2 of 2, built after `2026-12-24-price-first-design.md` is merged.

## Why

A wrong page sends a student to the wrong paragraph, or into a wrong citation. Today a paper card shows a page the AI wrote and nobody checked, and chat can repeat it. In most of Research, nothing says which AI wrote a result. **Success:** every page shown was found by Thales or typed by the student, and every AI result names its AI.

## Approaches considered

- **A. Show only what was checked, and take pages out before the AI sees them.** **Picked.**
- **B. Show unchecked pages with a warning.** Students would still copy them.
- **C. Ask the AI again to check itself.** Costs credits, and still can't be trusted.

## Design

**Pages**
- A paper card shows the page Thales found for the quote, the same one chat citations use. If it found none, the card shows none.
- A page the student typed stays, and counts as checked by them. It shows on the card and in the editor.
- An unchecked page stops showing but stays saved.
- A page in brackets inside a card's own text, like "Scores rose (p. 12)", is left out of the notes. It is also left out on screen, unless the student has edited the card, because then it may be theirs. The editor always shows the saved text.
- The notes sent to the AI carry no pages at all, not even checked or typed ones, in every prompt: chat, synthesis, outline, drafts, critique and review. So notes can only get shorter, and prices follow them.
- In project chat and Study Partner, a page the AI adds in brackets, like `(p. 12)` or `(PDF p. 6)`, is removed. The pages Thales adds to citations stay. Study Partner is also told not to give page numbers. (**My call:** a page the student wrote in their question can be repeated.)
- A page inside a sentence, like "on page 12", is left alone, because cutting it can break the sentence.

**AI names**
- Synthesis, outline briefs, section drafts, question help and paper cards say who wrote them: `Written by Groq, a backup AI` or `Read by Groq`. Critique, review and chat already do.
- "Backup" means it wasn't the AI the student had chosen when it was written. If that wasn't saved, only the name shows.
- Cards are read by Groq on purpose, so they only say `Read by Groq`, never "a backup AI".
- Question help saves the name, and whether it was a backup, inside its own saved answer.

## Constraints

- One small migration, approved by kian: which AI wrote a section's draft and brief and whether it was a backup, and whether a synthesis was written by a backup. Five empty columns.
- No new package, no live AI calls. Nothing is read again, so no credits are spent.

## Known limits

- Some older cards lose a page number, because nobody ever checked it.
- Older drafts, briefs and question help have no AI name, because it wasn't saved. Older syntheses show the name without saying whether it was a backup.

## Not in this change

Reading old papers again, checking pages written inside sentences.

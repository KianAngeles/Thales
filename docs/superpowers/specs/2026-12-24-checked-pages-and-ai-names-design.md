# Checked pages and AI names: short design

Date: 2026-12-24. Status: approved by kian in chat ("yes"). Items marked **My call** were added while writing this up. Part 2 of 2, built after `2026-12-24-price-first-design.md` is merged.

## Why

A wrong page sends a student to the wrong paragraph, or into a wrong citation. Today a paper card shows a page the AI wrote and nobody checked, and chat can repeat it. In most of Research, nothing says which AI wrote a result. **Success:** every page shown was found by Thales or typed by the student, and every AI result names its AI.

## Approaches considered

- **A. Show only what was checked, and take unchecked pages out before the AI sees them.** **Picked.**
- **B. Show unchecked pages with a warning.** Students would still copy them.
- **C. Ask the AI again to check itself.** Costs credits, and still can't be trusted.

## Design

**Pages**
- A paper card shows the page Thales found for the quote, the same one chat citations use. If it found none, the card shows none.
- A page the student typed stays, and counts as checked by them.
- The notes sent to the AI carry only those pages, everywhere: chat, synthesis, outline, drafts and review.
- In project chat and Study Partner, a page the AI adds in brackets, like `(p. 12)`, is removed. Study Partner is also told not to give page numbers. (**My call:** a page the student wrote in their question can be repeated.)
- A page inside a sentence, like "on page 12", is left alone, because cutting it can break the sentence.

**AI names**
- Synthesis, outline briefs, section drafts, question help and paper cards say who wrote them: `Written by Groq, a backup AI` or `Read by Groq`. Critique, review and chat already do.
- "Backup" means it wasn't the AI the student had chosen when it was written. (**My call**)

## Constraints

- One small migration: which AI wrote a section's draft and brief. kian approves it first.
- No new package, no live AI calls. Nothing is read again, so no credits are spent.

## Known limits

- Some older cards lose a page number, because nobody ever checked it.
- Older drafts and briefs have no AI name, because it wasn't saved.

## Not in this change

Reading old papers again, checking pages written inside sentences.

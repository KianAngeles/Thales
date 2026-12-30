# Working within the free limits: short design

Date: 2026-12-27, changed 2026-12-28. Status: approved by kian in chat ("yes"), changes included. Items marked **My call** were added while writing this up.

## Why

Google's free AI allows 500 requests a day, 15 a minute and 250,000 tokens a minute (kian's AI Studio page, 2026-12-28), and Groq's page lists 100 a day, all shared by every student. Vercel's free plan stops a job after 5 minutes and refuses an answer over 4.5 MB unless it's sent in pieces. **Success:** ten testers can study on the same day, nobody uses up everyone's share, and nothing breaks only because it's online.

## Approaches considered

- **A. One shared Google count, a share for each student, and a few requests kept for scanned PDFs.** **Picked.**
- **B. First come, first served.** One student could use the whole day before lunch.
- **C. Google only for scanned PDFs.** Fair, but wastes most of Google's day and leans on Groq's smaller limits.

## Design

**One Google count**
- 450 requests a day for everyone, 40 for each student, and the last 30 only for PDFs that only Google can read. All three are settings with these defaults.
- The day is Google's: it starts at midnight in California, which is afternoon in the Philippines. (**My call:** the student's share follows the same day.)
- Counted before each request, so two students can't both take the last one. If Google itself says the day is used up, the count closes until the next day. A refusal for the minute never closes it: Groq answers that one.
- When a student's share or the day is used up, Groq answers instead, as today. Only a scanned PDF has to wait, and says until when.
- Settings: `Google AI: 3 of your 40 used today. Thales has 417 left for everyone.` The number for everyone leaves out the 30 that are kept.

**Chat names** come from the first message. No AI. The privacy page loses the words `names a new chat,`.

**The model.** Google shut down `gemini-2.5-flash` on 2026-12-01 and answers its requests with `gemini-3.5-flash-lite`. That is now the default for every feature. New replies show the model Google says answered; old replies keep their label. Requests to a Gemini 3 model use the settings Google documents for it.

**The allowance.** 2,000 credits a day instead of 1,000, from each student's next day. A day already started keeps its 1,000.

**Real page counts.** Saved when a PDF is added and used for every price, at 520 tokens a page: what Google reported on 2026-12-27 for text and scanned pages alike (258 was the old model's number). A PDF without a count is still guessed from its size.

**Chat charges** (added 2026-12-29). Each ordinary message in Study Partner, the small window and project chat holds a price worked out on the server for that exact message. The charge never goes above it; Thales covers the rest. The line under the box stays a guide.

**Chat turns that leave nothing** (added 2026-12-31). A Study Partner or small-window message is charged only when its reply is saved. An empty reply, one that breaks off on screen and one that can't be saved cost 0. Closing the page isn't a failure: the reply is still written, saved and charged. Neither is deleting the chat meanwhile, as in project chat. A message whose PDF needs more than a whole day's credits is refused before anything is held, with its own sentence instead of "wait for the reset", and the line under the box says so too.

**"Regenerate everything"** runs as up to three separate jobs from the open page, with one price shown first, as today: `2 of 3: flashcards`. What's done stays if a later one fails or the page is closed, and only finished ones are charged.

**Time.** Every AI job has 4 minutes in total. When the time is nearly up, no other AI is tried, and the job ends as failed and free.

**Big downloads.** "Export everything" and the other exports are sent in pieces, with the same content as today.

## Constraints

- One migration: a page count on documents and two small tables for the Google count. kian sees it first.
- No new packages. The only outside calls allowed while building are Google's free token counts and the two real requests kian approved, all on made-up PDFs.

## Known limits

- The count can't see requests made with the same Google key outside Thales, until Google refuses.
- Groq isn't counted. Students see today's "come back later" message when it runs out.

## Not in this change

Choosing pages of a long PDF, a Groq count, the Vercel set-up itself.

# Working within the free limits: short design

Date: 2026-12-27. Status: approved by kian in chat ("yes"). Items marked **My call** were added while writing this up.

## Why

Google's free AI allows about 20 requests a day and Groq's page lists 100, shared by every student. Vercel's free plan stops a job after 5 minutes and refuses an answer over 4.5 MB unless it's sent in pieces. **Success:** ten testers can study on the same day, nobody uses up everyone's share, and nothing breaks only because it's online.

## Approaches considered

- **A. One shared Google count, a share for each student, and a few requests kept for scanned PDFs.** **Picked.**
- **B. First come, first served.** One student could use the whole day before lunch.
- **C. Google only for scanned PDFs.** Fair, but wastes most of Google's day and leans on Groq's smaller limits.

## Design

**One Google count**
- 18 requests a day for everyone, 5 for each student, and the last 4 only for PDFs that only Google can read. All three are settings with these defaults.
- The day is Google's: it starts at midnight in California, which is afternoon in the Philippines. (**My call:** the student's share follows the same day.)
- Counted before each request, so two students can't both take the last one. If Google itself says the day is used up, the count closes until the next day.
- When a student's share or the day is used up, Groq answers instead, as today. Only a scanned PDF has to wait, and says until when.
- Settings: `Google AI: 3 of your 5 used today. Thales has 9 left for everyone.`

**Chat names** come from the first message. No AI. The privacy page loses the words `names a new chat,`.

**Real page counts.** Saved when a PDF is added and used for every price. A PDF without one is still guessed from its size.

**"Regenerate everything"** runs as up to three separate jobs from the open page, with one price shown first, as today: `2 of 3: flashcards`. What's done stays if a later one fails or the page is closed, and only finished ones are charged.

**Time.** Every AI job has 4 minutes in total. When the time is nearly up, no other AI is tried, and the job ends as failed and free.

**Big downloads.** "Export everything" and the other exports are sent in pieces, with the same content as today.

## Constraints

- One migration: a page count on documents and two small tables for the Google count. kian sees it first.
- No new packages. The only outside calls allowed while building are Google's free token counts, on made-up PDFs.

## Known limits

- The count can't see requests made with the same Google key outside Thales, until Google refuses.
- Groq isn't counted. Students see today's "come back later" message when it runs out.

## Not in this change

Choosing pages of a long PDF, other AI models, a Groq count, the Vercel set-up itself.

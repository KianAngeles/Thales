# 18+ step, privacy page and terms: short design

Date: 2026-12-25. Status: approved by kian in chat ("yes"). Items marked **My call** were added while writing this up. The words of both pages are in `docs/legal/privacy.md` and `docs/legal/terms.md`, and kian reads them before they're built.

## Why

Google's free AI may not be used by people under 18, may use what it receives, and says not to send it personal information. Philippine law says people must be told what happens to their data before it's collected. **Success:** nobody uses Thales without being told, in plain words, and agreeing.

## Approaches considered

- **A. One step with three boxes, before anything else, for everyone.** **Picked.**
- **B. "By continuing, you agree" on the sign-in page.** Weak proof of consent.
- **C. Ask for a birthday.** Collects data Thales doesn't need.

## Design

**The step** (the existing `/onboarding` page, so there's still only one)
```
Before you start

[ ] I'm 18 or older.
[ ] I agree to the Terms and have read the Privacy page.
[ ] I understand that Google and Groq process what I send to the AI,
    and that people at Google may read it. I won't add private details
    about myself or others.

Not 18 yet? You can't use Thales, because the AI services it uses
are for adults only.

[ Continue ]
Sign out · Download my data · Delete my account

Your PDFs            (only when there are some)
<title of each PDF, opens it>
```
- Shown to every account that hasn't agreed to the current version, including existing ones. Afterwards the student lands where they were going.
- Saved: the date and the version. Nothing else.
- Until then, nothing in the app works except these pages and three things that always work: downloading their data, opening their own PDFs, and deleting their account.
- The PDFs are listed by title under "Download my data", because the download leaves them out. Only the student's own, and only when there are some. Opening one still checks that it's theirs and that they're allowed in. A long list scrolls inside itself.

**The pages:** `/privacy` and `/terms`, open to everyone, in the home page's look, easy to read and to print.

**Links:** the home page footer ("The fine print"), the sign-in and sign-up pages, Settings under Data & privacy, and each other.

**Small changes that make the pages true**
- The saved name is no longer sent to any AI. Home still greets with it.
- Deleting an account also deletes its email from the invite list. The dialog says a new invite is needed to come back. (**My call**)
- Settings no longer says documents are "private to this account" without saying that the AI services receive them. The home page's "Who can see my documents?" also says that kian runs the database.
- Where files, notes and papers are added: `Don't add private details about other people, such as names from interviews.`

## Constraints

- One small migration: two empty columns on User. kian sees it first.
- No new packages, no live AI calls.
- The contact address must exist before testers are invited.

## Not in this change

Turning on Groq's zero data retention (kian does it in Groq's settings), deleting a removed student's work from inside Thales (kian does it by hand, within 6 months), a report button.

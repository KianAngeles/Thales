# Report a problem inside Thales: short design

Date: 2026-12-31. Status: approved by kian in chat ("yes"). Replaces the email link for signed-in students. Items marked **My call** were added while writing this up. The privacy page change is in `docs/legal/privacy.md`.

## Why

The email link does nothing on a computer with no email app chosen, which was kian's own computer. A report should work in every browser, and reach kian even if he forgets to look.

## Approaches considered

- **A. A form in Thales that saves the report and emails it to kian through Cloudflare.** **Picked.** Cloudflare sends to his own verified Gmail for free.
- **B. Saved only, read in Settings.** Nothing tells him a report came.
- **C. Sending from the student's Gmail.** Needs Gmail permissions Google reviews strictly, and students would distrust it.

## Design

**The form,** opened by every "Report a problem" and "Report" link for a signed-in student:

```
Report a problem
┌───────────────────────────────────────┐
│ What happened?                        │
└───────────────────────────────────────┘
Sent to Kian with this page, the time and your email address.

[ Send ]   Cancel
```

- 10 to 2,000 characters. After sending: `Sent. Thanks, Kian will look at it.`
- Saved with the page path (never the part after `?` or `#`), the time, the student, and the error reference or reply id where there is one.
- At most 5 an hour per student: `You've sent 5 reports this hour. Try again later, or write to thales@kianangeles.dev.`
- Then emailed to kian through Cloudflare's REST API: from `reports@kianangeles.dev`, to his verified Gmail, reply-to the student's email, subject `Thales report: ` and the first 60 characters. If the email fails, the report is still saved, and the student isn't told it failed. (**My call**)

**Signed out** (home page, legal pages, an error before sign-in): the address as text with a `Copy address` button, and the email link beside it.

**kian's list:** Settings shows him, and only him, the newest 50 reports with email, page, time and words, and a Delete button.

**Kept** 6 months, then deleted; deleted at once with the student's account.

**The privacy page** gets the new lines in `docs/legal/privacy.md`, and the agreement version becomes `2026-12-31`, so everyone agrees again once.

## Constraints

- Four settings, read once and never printed: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_EMAIL_TOKEN`, `REPORT_FROM_EMAIL`, `REPORT_TO_EMAIL`. Without them, reports are saved and shown in Settings only.
- One migration, which kian sees first. No new packages.

## Not in this change

Screenshots, replying from inside Thales, marking a report done.

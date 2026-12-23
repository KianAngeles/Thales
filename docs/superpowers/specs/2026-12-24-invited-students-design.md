# Invited students only: short design

Date: 2026-12-24. Status: approved by kian in chat ("Yes"). Items marked **My call** were added while writing this up.

## Why

The first live version is for a few invited testers. All students share the same free AI limits, so strangers must not be able to use them. **Success:** kian adds an email from his phone, that student signs in with Google, and nobody else gets in.

## Approaches considered

- **A. A list inside Thales that only kian can open.** Changes take seconds. **Picked.**
- **B. A table edited in Supabase.** Less to build, but easy to get wrong by hand.
- **C. A setting in Vercel.** Simplest, but every change needs a redeploy.

## Design

- **Where:** a new "Invited students" section in Settings, shown only to the owner.
- **Owner:** the account whose email matches the private setting `OWNER_EMAIL`. Never in the code: the repo is public. The owner is always allowed in and can't be removed.
- **Switch:** `INVITE_ONLY`. On by default in production, off in development. Any value except `false` means on. Opening to everyone later is this one setting.
- **Adding:** paste one or several emails. Thales sends no email. Up to 100 in total. (**My call**)
- **The list:** each email shows "Joined" or "Not yet", with a Remove button that asks first. (**My call**: asking first)
- **Sign-in while on:** Google only. The email and password form is hidden, and the server refuses it too.
- **Not invited:** back to the sign-in page with a plain message, signed out. No Thales account is made. The sign-in record that Supabase made is deleted.
- **Removed:** access ends at the next page or request. Their work is kept. Inviting them again brings it back. A link in a page that is already open takes them to the sign-in page with the same message, not to empty pages that look as if their work was deleted.
- **When off:** sign-in works exactly as today, and the owner's section says the list isn't in use.

## Constraints

- One small migration with row level security on. kian approves it before it's applied.
- No new package. No AI calls.
- Built after the direct upload work is merged.

## Known limits

- A removed student can't delete their own account. They ask kian.
- When a student deletes their account, their email stays on the list until kian removes it. (**My call**)
- Visitors who aren't signed in can still look around the empty pages.
- On the live Supabase project, email sign-up must also be turned off. That's a setup step for launch.

## Not in this change

Invite emails, invite links, a waiting list, roles, the 18+ step, one shared AI count.

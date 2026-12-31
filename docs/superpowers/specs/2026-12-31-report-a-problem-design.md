# Report a problem: short design

Date: 2026-12-31. Status: approved by kian in chat ("yes"). Items marked **My call** were added while writing this up.

## Why

Testers need one obvious way to tell kian something went wrong, with enough detail to find it. **Success:** a tester can report from wherever the problem is, in two clicks, and kian can tell which page and when.

## Approaches considered

- **A. An email link to thales@kianangeles.dev, with the page and time filled in.** **Picked.** No database, no new service, no new personal data in Thales.
- **B. A form inside Thales.** Stores messages in the database and needs new privacy wording.
- **C. A form service.** Sends students' words to another company.

## Design

The link opens the student's email app:

```
To:      thales@kianangeles.dev
Subject: Problem in Thales
Body:    What happened:

         What you expected:


         ---
         Page: /documents/cmy0959ra0004c0v86w025p4w
         Time: 31 Dec 2026, 3:40 PM (Asia/Manila)
         Reference: 7f3a… (only on an error page)
```

- The page is the path only, never the part after `?` or `#`. No name, email, document title or chat text is added. (**My call**)
- The time is in the student's own time zone, with the zone named.
- Under the link, small: `Opens your email app. You can also write to thales@kianangeles.dev.` where there is room, so a student without an email app still knows the address. (**My call**)

**Where it appears**
- The account menu, under Settings.
- Settings, in Data & privacy.
- Error pages, beside "Try again", with the error's reference.
- Under each Study Partner and project chat reply, beside Copy or Flag, as a small "Report" link. Its body adds `Reply: <message id>`. It shows once the reply is saved and its id has arrived.
- The home page footer and the Privacy and Terms pages.

## Constraints

No database change, no new package, no AI calls, no new outside address. The privacy page stays true as written.

## Not in this change

Attaching screenshots, a form, a list of reports inside Thales.

# Security

Where each control lives and why it lives there. Security code is placed by
responsibility, not gathered into one `security/` folder — the checks that
matter belong next to the thing they protect.

## The server/client boundary

**The rule:** every module that touches Prisma or reads a secret declares
`import "server-only"` on its first line. Importing one into a client component
is then a build error rather than a review comment.

This is the control the codebase most lacked. Before it, the boundary held
entirely by convention: twenty-six modules touched Prisma, fourteen client
components imported from them, and every one of those imports happened to say
`import type` — which TypeScript erases, so nothing ever shipped. One `import {`
instead of `import type` would have pulled the driver, the connection pool, and
`DATABASE_URL` into a browser bundle, with nothing to catch it.

`domain/` is what makes the rule liveable. A component needs the *shape* of what
a query returns, and without somewhere client-safe to put that shape it has to
reach into the module holding the connection. Each feature's `domain/types.ts`
is where those shapes are named.

Config is split for the same reason, and the split is the safety property rather
than a naming convention:

| Module | Holds | Guard |
| --- | --- | --- |
| `lib/config/env.ts` | `DATABASE_URL`, service role key, every provider key | `server-only` |
| `lib/config/public-env.ts` | `NEXT_PUBLIC_*` only | client-safe |

`env.ts` cannot be imported from a client component, so there is no arrangement
of imports that leaks a secret through it. A single module with a "public"
section would rely on nobody reading the wrong export.

`NEXT_PUBLIC_*` values must be read as literal `process.env.NEXT_PUBLIC_X`
references. Next inlines them by matching the text, so a computed lookup
silently becomes `undefined` in the browser.

### Two modules that had to be split

Both were found by asking which client components import from server files, and
both had the same shape — a secret-reading function sharing a module with
something the UI legitimately needs.

- `auth/google.ts` held `getGoogleAuthState()`, which reads
  `GOOGLE_CLIENT_SECRET`, next to the `AuthNotice` type and `getAuthNotice()`,
  which are presentation. That mixture is *why* `auth-form-shell.tsx` imported
  from a module that reads a secret. Now `server/auth/google-config.ts` and
  `features/auth/domain/notices.ts`.
- `auth/google-popup.ts` imports `next/server` to build the OAuth popup
  response, and exported the one message-type string the browser listener needs.
  The constant is now `features/auth/domain/popup-message.ts`.

The lesson generalizes: when a client component has to import from a server
module, the module is usually holding two things.

## Authentication

Supabase Auth, cookie sessions, refreshed in `proxy.ts` on every matched
request.

| Context | Use |
| --- | --- |
| Page or server action | `server/auth/session.ts` — `requireOnboardedAppUser()` |
| Route handler | `server/guards/require-api-user.ts` — `requireApiUser(request, …)` |

They are not interchangeable: `session.ts` redirects, and the guard returns a
response you hand back.

**Nobody uses the app before agreeing to the current terms.** `mayUseApp` in
`features/legal/domain/agreement.ts` decides, and both guards ask it. Besides
agreeing itself, only three things work without it: downloading your data,
opening your own PDFs, and deleting the account. Only for these are there a
lighter guard, `requireAppUser`, and the route guard's `beforeAgreeing` option.
Everything else uses the full guards. `test/agreement-gate.test.ts` lists the
exceptions and fails when a new one appears.

**Every `/api` route must call the guard.** `proxy.ts`'s matcher deliberately
excludes `/api`, and the onboarding check needs Prisma, which the proxy has no
business reaching. The exceptions are the sign-in routes, the health check, and
two routes for the browser's own error reports, `/api/csp-report` and
`/api/errors/client`. Routes once carried their own copy of that
check; duplicating an authorization check is worse than duplicating
anything else, because forgetting to copy it fails open and silently.

The guard also hands back the Supabase client it built, so a route needing one
for its real work reuses it rather than constructing a second per request.

Password changes re-verify the current password by signing in with it first.
Supabase's `updateUser` trusts the session alone, which would make an unlocked
laptop enough to take an account.

## Authorization

There are no roles. Every resource belongs to exactly one user, and the check is
always the same: **filter on `userId` in the query**, never in application code
after the fetch.

```ts
await prisma.document.findFirst({ where: { id, userId: appUser.id } });
```

`test/another-student-refused.test.ts` runs every server action and API route
that takes an id as a student the id does not belong to, against the real
schema in memory. A new one fails the test until it is added there.

Keeping all queries inside `features/*/server/`
is what makes that auditable: there is one layer to read, and a query outside it
is visible as a layering violation before it is a security question.

Non-owned records resolve through `notFound()` rather than a 403, so the
existence of another user's document is not observable.

### The database's own rules

Supabase also offers the database to browsers directly, through its public API
and the public `anon` key. The app never uses that, and it is closed twice:

- **No permissions.** The `anon` and `authenticated` roles have none on any
  table.
- **Row level security is on for every table, with no policies,** so those roles
  would see no rows even if a permission were granted by mistake. Prisma
  connects as the tables' owner, which these rules do not apply to: they are a
  second lock, and the `userId` filter stays the check that counts.

A migration that creates a table must also turn this on:
`ALTER TABLE "Name" ENABLE ROW LEVEL SECURITY;`.
`test/row-level-security.test.ts` runs every migration and fails if one forgot.

## File storage

One private bucket, `documents`: PDFs only, 20 MB each. A signed-in student can
only read, and only in the folder named after their own auth user id. They can't
add, change or delete a file directly: the server does that for them, with the
service role key. The rules are in `supabase/storage.sql`, to run once in a new
Supabase project's SQL editor; Prisma does not run it.

A path is the student's folder and a random id ending in `.pdf`. The file's name
is in the database only. Files from before this change keep their paths.

### How a PDF is uploaded

1. The browser sends the file's name and size. The server checks them and the
   student's space, writes a `PendingUpload` row (the pass), and returns its id
   and a one-time address.
2. The browser sends the PDF straight to storage. The address is a secret while
   it works, so it is never logged or shown.
3. The browser sends back the id. The server finds the pass by id and owner,
   reads the file from storage and checks it before saving a document. It never
   takes a path, bucket or owner from the browser.

**An address works again whenever its path is empty,** until it expires after 2
hours. So a path with a live address is never left empty: a file that isn't kept
is replaced by a tiny placeholder, and only then is its pass settled. If the
placeholder fails, the pass keeps counting toward the student's space. Passes
older than 3 hours are cleared with whatever is at their path, unless a document
uses it. That clean-up runs when someone starts an upload.

`POST /api/uploads/close` closes an upload that failed or that the student left.
It only takes the student's own uploads that nobody has begun to finish, and
answers the same whatever the ids were.

Finishing and closing each take a pass with one conditional update, so only one
of them can have it. Deleting study data or an account deliberately takes over a
pass that a finish holds: a finish saves its document only if it still has the
pass, so that one then saves nothing.

## Database connections

**The live app must use Supabase's pooled address** in `DATABASE_URL`: the
transaction pooler, port 6543. Every server opens its own connections, and the
direct address runs out of them quickly. `DIRECT_URL` is for migrations only.

`lib/db/pool.ts` keeps at most 5 connections per server, waits 10 seconds for
one, closes idle ones after 30 seconds, and gives up on a query after 30
seconds. A connection whose query timed out is closed, never reused: it could
still be inside a transaction. None of this limits an AI call: those run between queries, with no
connection held. The query limit is kept by the app. A `statement_timeout`
would be a session setting, which the pooler can pass on to another server.

**Every connection is encrypted and checked.** The server must show a
certificate that Supabase signed, for the name in the address, or nothing is
sent to it. `lib/db/connection.mjs` decides this for the app, the scripts and
Prisma's command line, so open every new connection through it. Nothing in the
address or the environment can loosen it. The only exception is a database on
this computer: `localhost`, `127.x.x.x`, `::1` or a local socket. The app and
the scripts ignore encryption settings in a local address, so a local database
that demands encryption needs `PGSSLMODE` set.

A refused connection logs `[database] The database connection was refused` with
the reason: the certificate, the name, or no encryption.

**When the certificate changes:** `certs/supabase-ca.crt` is Supabase's public
root certificate, not a secret, and lasts until April 2031. If Supabase replaces
it, download the new one from the project's database settings, save it over that
file, run `npx prisma migrate status` to check it, and deploy. Until then the app
can't reach its database. Never turn the check off to get it back.

Prisma Studio reads its certificates from Node, so start it with
`NODE_EXTRA_CA_CERTS=certs/supabase-ca.crt` set. Without it, Studio is refused.

The app and the scripts trust only Supabase's certificate. Prisma's commands
also accept a publicly trusted one for the exact name. A Prisma command given
`--url` skips the check in `prisma.config.ts`, so don't use it with a remote
database. Prisma's own output can show the server's name.

## Rate limiting

`server/guards/rate-limit.ts`. Fixed windows counted in Postgres, one upsert per
request.

| Rule | Limit | Keyed on |
| --- | --- | --- |
| `signIn` | 10 / 5 min | submitted email |
| `signInNetwork` | 30 / 5 min | network address |
| `signUp` | 5 / hour | submitted email |
| `signUpNetwork` | 100 / 10 min | network address |
| `export` | 5 / hour | user id |
| `chat` | 30 / min | user id |
| `upload` | 20 / 10 min | user id |
| `researchSearch` | 30 / 5 min | user id |
| `researchImport` | 60 / hour | user id |
| `researchPdfFetch` | 20 / hour | user id |
| `researchFlag` | 30 / hour | user id |
| `problemReport` | 5 / hour | user id |

Sign-in is keyed on the submitted email because a sign-in attempt has no user id
yet — establishing one is what it is trying to do.

The daily credit allowance in `features/usage` is **not** a rate limit. It
meters spend, and the two endpoints that most need limiting spend nothing:
signing in is free and is what a password guesser hammers, and `/api/export`
runs ten unbounded queries over an entire library for free.

Counted in Postgres, not memory: a serverless instance's memory is per-instance
and resets on deploy, which makes an in-memory limiter a suggestion. Not in
`proxy.ts` either — it would have to reach Prisma, and its matcher excludes
`/api`.

**It fails open.** If the database is unreachable the request proceeds and the
failure is logged. A limiter that takes the whole app down with it has done more
harm than the abuse it guards against, and everything behind these limits has
already passed an authorization check.

## Input validation

zod schemas in `features/*/domain/schemas.ts`, parsed at the action boundary.

Credentials are converted. Three boundaries were assessed and deliberately left
as hand-written checks — quiz question editing (ordered per-field messages and
cross-field rules that `superRefine` would risk reordering, one call site),
uploads (name, size, then the file itself — zod adds nothing), and the
data-privacy typed phrase (already one shared `phraseMatches` both sides
import). Converting them would have been ceremony.

Two rules when adding validation:

- **Do not tighten a rule while moving it.** The email pattern is the app's
  original regex, not `z.string().email()`, because zod's is stricter and would
  reject addresses that already have accounts.
- **Sign-in gets no password length rule.** An existing password shorter than
  today's minimum must still let its owner in. Length belongs on signup and the
  change-password dialog.

The destructive settings actions re-check the typed confirmation phrase on the
server. A server action is a public endpoint; "the client would not have called
it" is not an authorization check.

## Secrets and data

- `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS. Two uses: deleting the Supabase auth
  user in `deleteAccountAction`, and students' PDFs, which means making upload
  addresses, reading and saving uploads, and removing files. It can reach
  anyone's file, so paths come only from rows already checked to belong to the
  student. `lib/supabase/admin.ts` returns `null` rather than throwing when it
  is unset: uploads and account deletion are then refused, and other deletions
  leave their files behind.
- Uploaded PDFs are served through short-lived signed URLs, never public links.
  Storage paths are prefixed with the auth user id.
- Account deletion orders Prisma → auth user → admin-authorized Storage cleanup.
  Removing storage first can leave live document rows pointing at missing PDFs
  if the database delete fails; removing the login first can leave a row nobody
  can sign in to reach. Failures after the database delete are reported as
  partial completion, and duplicate database/auth deletions are treated as the
  requested end state.
- **What an account deletion leaves until the clean-up:** the passes of recent
  uploads, without their owner or file name, and a placeholder at each of their
  paths. The path still holds the old auth user id. If a placeholder failed, the
  PDF itself is still there. All of it goes the first time someone starts an
  upload at least 3 hours later. Deleting study data leaves the same, but the
  passes keep their owner.
- Personal data never goes in a URL or query string.

## Response headers

`next.config.ts` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options:
DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and a
`Permissions-Policy` denying camera, microphone, and geolocation.

**There is a Content-Security-Policy.** `proxy.ts` sets it on every page with a
fresh nonce per request, from `server/security/csp.ts`. Scripts need the nonce,
images and fonts come only from the app itself, connections go only to the app
and to Supabase, and nothing may frame the app. It is enforced in production (unless `CSP_REPORT_ONLY=true`)
and report-only in development. Browsers report violations to
`/api/csp-report`.

## Text sent to an AI

A document, paper or web page can hold text written to steer a model. Three
things limit what that can do:

- **Every prompt that carries such text says it is study material** and that
  instructions inside it must be ignored: `STUDY_MATERIAL_RULE` in
  `lib/ai/prompt/study-material.ts`, placed ahead of the text.
  `test/study-material-rule.test.ts` checks the prompts. It is an instruction,
  not a guarantee; a model can still be fooled.
- **A reply can do nothing by itself.** It is shown or saved for the student who
  asked. No model is given tools, other students' data, or a way to act.
- **Links in a reply open only http and https sites, or the app's own pages.**
  Anything else, `/api` addresses included, shows as plain text, and pictures
  show only their description. The rule is in `study-partner-markdown.tsx`,
  the one place AI Markdown is rendered. Raw HTML is never rendered.

## Known gaps

- **Google-only accounts cannot set a password.** The settings row says Google
  cannot be disconnected until a password is set, and nothing offers a way to
  set one. Carried over from the settings plan; see
  `docs/settings-implementation.md`.
- **Limits on signed-in actions are per user, not per network.**

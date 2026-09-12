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

**Every `/api` route must call the guard.** `proxy.ts`'s matcher deliberately
excludes `/api`, and the onboarding check needs Prisma, which the proxy has no
business reaching. Six routes each carried their own copy of that check before
it existed; duplicating an authorization check is worse than duplicating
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

Around 124 such filters exist. Keeping all queries inside `features/*/server/`
is what makes that auditable: there is one layer to read, and a query outside it
is visible as a layering violation before it is a security question.

Non-owned records resolve through `notFound()` rather than a 403, so the
existence of another user's document is not observable.

## Rate limiting

`server/guards/rate-limit.ts`. Fixed windows counted in Postgres, one upsert per
request.

| Rule | Limit | Keyed on |
| --- | --- | --- |
| `signIn` | 10 / 5 min | submitted email |
| `signUp` | 5 / hour | submitted email |
| `export` | 5 / hour | user id |
| `chat` | 30 / min | user id |
| `upload` | 20 / 10 min | user id |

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
uploads (`instanceof File`, MIME, byte size — zod adds nothing), and the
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

- `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS. One caller: deleting the Supabase
  auth user in `deleteAccountAction`. `lib/supabase/admin.ts` returns `null`
  rather than throwing when it is unset, so the UI can disable the row instead
  of the server failing to boot.
- Uploaded PDFs are served through short-lived signed URLs, never public links.
  Storage paths are prefixed with the auth user id.
- Account deletion orders Prisma → admin-authorized Storage cleanup → auth
  user. Removing storage first can leave live document rows pointing at missing
  PDFs if the database delete fails; removing the login first can leave a row
  nobody can sign in to reach. Failures after the database delete are reported
  as partial completion, and duplicate database/auth deletions are treated as
  the requested end state.
- Personal data never goes in a URL or query string.

## Response headers

`next.config.ts` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options:
DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and a
`Permissions-Policy` denying camera, microphone, and geolocation.

**There is no Content-Security-Policy, deliberately.** It is the header that
matters most and also the one that breaks an app silently: react-pdf loads a
worker, the Supabase client opens its own connections, Tailwind injects styles.
A policy nobody has exercised in a real browser is either loose enough to be
meaningless or tight enough to break the document viewer in a way no build step
catches. Adding one is worthwhile — as a change that can be verified against a
running page.

## Known gaps

- **No CSP** (above).
- **Google-only accounts cannot set a password.** The settings row says Google
  cannot be disconnected until a password is set, and nothing offers a way to
  set one. Carried over from the settings plan; see
  `docs/settings-implementation.md`.
- **No tests.** `typecheck`, `lint`, and `build` are the entire safety net.
- **Rate limits are per-user, not per-IP.** Unauthenticated abuse of routes
  outside sign-in is uncapped.

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Testing

Run the deterministic unit and mocked server suite once with `npm test`, or use
`npm run test:watch` while developing. Tests run with Vitest in Node and mock
Prisma, Supabase, and Next cache boundaries; they do not connect to a deployed
Supabase project or mutate developer data.

## Continuous integration

Pull requests and pushes to `main` run locked installation, Prisma validation,
tests, typecheck, lint, a production build, and a production-only dependency
audit. High or critical production advisories fail the workflow; there are no
current audit exceptions. Any future temporary exception must name its advisory,
owner, expiry date, and removal issue in the workflow change that introduces it.

CI uses non-secret, correctly shaped placeholders for `DATABASE_URL`,
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and
`NEXT_PUBLIC_SITE_URL`. The suite does not contact them, so repository secrets
are not required. Deployment environments must configure real database and
Supabase values and whichever optional provider credentials they enable
(`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, Google OAuth keys, and
`SUPABASE_SERVICE_ROLE_KEY`); those values must remain in the hosting platform's
secret store, never in GitHub workflow YAML. `SUPABASE_SERVICE_ROLE_KEY` is
needed for PDF uploads, for removing stored PDFs and for deleting accounts.

`DATABASE_URL` must be Supabase's pooled address (transaction pooler, port 6543),
not the direct one. See `docs/architecture/security.md`.

Production deployments should also set a stable `RATE_LIMIT_HMAC_KEY` secret.
When it is absent, the server derives the limiter key from an existing
server-only database or service-role credential so raw account and network
identifiers are never stored.

## Invite-only

Two settings decide who may use Thales.

- `INVITE_ONLY`: whether only invited emails may use it. Leave it unset and it is
  on in production and off otherwise. `false` turns it off, so anyone can sign
  in. Any other value turns it on.
- `OWNER_EMAIL`: your own email. It is always let in while invite-only is on.
  Without it, only invited emails get in and the server logs an error.

```bash
INVITE_ONLY=true
OWNER_EMAIL=owner@example.com
```

Both are server-only. Set the real values in `.env` locally and in the hosting
platform's secret store, never in the repository. A change needs a redeploy, or
a restart locally. A preview deployment is invite-only too, and needs its own
`OWNER_EMAIL`.

`OWNER_EMAIL` and each invite must be exactly the address Google shows for that
account, dots included.

The account with the owner's email has an "Invited students" section in
Settings, for adding and removing students. Thales doesn't email them.

Before launch:

- Apply the database migration before deploying the code.
- Try one real Google sign-in with `INVITE_ONLY=true`.
- Keep `INVITE_ONLY` on from the first live day.
- Before inviting anyone, turn off email sign-up in the live Supabase project:
  under Authentication, Sign In / Providers, turn off the Email provider, and
  leave "Confirm email" on. Otherwise someone could sign up with an invited
  student's email and a password of their own. Don't turn off "Allow new users
  to sign up": that would also stop invited students from signing in with
  Google for the first time.

A removed student may still be able to download their own PDFs directly from
Supabase, for as long as their Supabase sign-in record exists. They can't use
Thales or see anyone else's files.

## Problem reports

Inside the app, "Report a problem" opens a form for a signed-in student.
Visitors get the contact address instead, with a button that copies it. So does
everyone on Home (the public page), Privacy, Terms and the two error pages
outside the app.

A problem a student reports is saved in the database, and the account with the
owner's email sees the newest 50 under "Problem reports" in Settings. Four
settings also email it to you through Cloudflare. Without all four, it is only
saved.

- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account that sends the email.
- `CLOUDFLARE_EMAIL_TOKEN`: an API token that may send email from that account,
  and nothing else.
- `REPORT_FROM_EMAIL`: the sender, on a domain set up for sending in Cloudflare.
- `REPORT_TO_EMAIL`: where reports arrive. It must be a verified destination
  address in Cloudflare.

```bash
CLOUDFLARE_ACCOUNT_ID=your-account-id
CLOUDFLARE_EMAIL_TOKEN=your-api-token
REPORT_FROM_EMAIL=reports@example.com
REPORT_TO_EMAIL=owner@example.com
```

All four are server-only. Set the real values in `.env` locally and in the
hosting platform's secret store, never in the repository. A change needs a
redeploy, or a restart locally.

Cloudflare's "Email preview" can keep what an email says for about 7 days. Turn
it off for the sending domain.

If an email can't be sent, the report is still saved, the student isn't told,
and the server logs Cloudflare's status and error codes. Reports are deleted
after 180 days, or with the student's account.

Apply the database migration before deploying the code.

## Content Security Policy

Production responses enforce a request-nonce CSP from `proxy.ts`. Next.js 16
reads the request policy and applies that nonce to its framework scripts and
inline script/style elements. The only cross-origin browser connection allowed
is the origin from `NEXT_PUBLIC_SUPABASE_URL`, which is required when the PDF
viewer follows a signed Storage redirect. The local pdf.js worker is allowed by
`worker-src 'self'`.

Development sends the same policy as `Content-Security-Policy-Report-Only` and
adds only the `unsafe-eval` and websocket allowances required by React debugging
and HMR. Set `CSP_REPORT_ONLY=true` in staging or production to collect rollout
telemetry at `/api/csp-report` before enforcing. Reports omit script samples and
strip URL query strings before logging.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

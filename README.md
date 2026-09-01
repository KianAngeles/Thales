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

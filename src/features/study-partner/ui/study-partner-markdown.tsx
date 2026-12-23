"use client";

import Link from "next/link";
import type { ComponentPropsWithoutRef } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUpRightIcon } from "@/src/features/study-partner/ui/icons";

/**
 * A reply may link to a website or to a page in the app, nothing else. "//x" is
 * another site written like an app path, and "/api/..." is not a page: opening
 * one does something. A refused link shows as plain text.
 */
function safeUrl(url: string) {
  if (/^https?:\/\//i.test(url)) return url;
  if (!/^\/(?!\/)/.test(url)) return undefined;

  try {
    // Read as a browser would, so "/x/../api" and "/%61pi" are seen for what they are.
    const path = decodeURIComponent(new URL(url, "http://app.invalid").pathname);
    return /^\/+api(\/|$)/i.test(path) ? undefined : url;
  } catch {
    return undefined;
  }
}

const markdownComponents: Components = {
  p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  h1: ({ children }) => (
    <h3 className="mb-2 mt-5 text-[15px] font-semibold text-foreground first:mt-0">
      {children}
    </h3>
  ),
  h2: ({ children }) => (
    <h3 className="mb-2 mt-5 text-reading font-semibold text-foreground first:mt-0">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="mb-2 mt-4 text-reading font-semibold text-foreground first:mt-0">
      {children}
    </h4>
  ),
  h4: ({ children }) => (
    <h4 className="mb-2 mt-4 text-ui font-semibold text-foreground first:mt-0">
      {children}
    </h4>
  ),
  ul: ({ children }) => (
    <ul className="mb-3 ml-5 list-disc space-y-1.5 marker:text-faint last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-3 ml-5 list-decimal space-y-1.5 marker:text-faint last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  a: ({ children, href }) => {
    if (!href) return <>{children}</>;

    // Links into the app stay in this tab and route client-side; only
    // genuinely external links open a new one.
    const isInternal = href.startsWith("/");

    if (isInternal) {
      // A pointer to somewhere in the app is a thing to go and do, not a
      // citation — and the model can only reach routes the navigation
      // context listed, so this never dresses up an invented destination.
      return (
        <Link
          href={href}
          className="mx-0.5 inline-flex items-center gap-1 rounded-row border border-border-strong bg-surface-2 px-1.5 font-medium text-foreground transition-colors hover:bg-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {children}
          <ArrowUpRightIcon className="size-3 shrink-0" />
        </Link>
      );
    }

    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-foreground underline decoration-border-stronger underline-offset-2 hover:decoration-foreground"
      >
        {children}
      </a>
    );
  },
  // A picture would load without a click, so only its description is shown.
  img: ({ alt }) => <>{alt}</>,
  blockquote: ({ children }) => (
    <blockquote className="mb-3 border-l-2 border-border-stronger pl-4 text-muted last:mb-0">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-5 border-border" />,
  pre: ({ children }) => (
    <pre className="mb-3 overflow-x-auto rounded-control border border-border bg-surface px-3.5 py-3 font-mono text-[12.5px] leading-[1.6] text-body last:mb-0">
      {children}
    </pre>
  ),
  code: ({ className, children }: ComponentPropsWithoutRef<"code">) => {
    if (className?.includes("language-")) {
      return <code className={className}>{children}</code>;
    }

    return (
      <code className="rounded-[4px] border border-border-strong bg-surface-2 px-[5px] py-px font-mono text-[12.5px] text-foreground">
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="mb-3 overflow-x-auto last:mb-0">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border-strong px-3 py-2 text-meta font-medium text-muted">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border px-3 py-2 align-top">{children}</td>
  ),
};

type MarkdownOptions = Pick<Options, "components" | "rehypePlugins" | "skipHtml">;

export function StudyPartnerMarkdown({ content, components, ...options }: MarkdownOptions & { content: string }) {
  return (
    <ReactMarkdown {...options} urlTransform={safeUrl} remarkPlugins={[remarkGfm]} components={{ ...markdownComponents, ...components }}>
      {content}
    </ReactMarkdown>
  );
}

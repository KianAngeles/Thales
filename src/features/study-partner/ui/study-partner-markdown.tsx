"use client";

import Link from "next/link";
import type { ComponentPropsWithoutRef } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUpRightIcon } from "@/src/features/study-partner/ui/icons";

const markdownComponents: Components = {
  p: ({ children }) => <p className="mb-4 last:mb-0">{children}</p>,
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  h1: ({ children }) => (
    <h3 className="mb-2 mt-5 font-serif text-xl font-semibold text-foreground first:mt-0">
      {children}
    </h3>
  ),
  h2: ({ children }) => (
    <h3 className="mb-2 mt-5 font-serif text-lg font-semibold text-foreground first:mt-0">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="mb-2 mt-4 font-serif text-base font-semibold text-foreground first:mt-0">
      {children}
    </h4>
  ),
  h4: ({ children }) => (
    <h4 className="mb-2 mt-4 text-sm font-semibold uppercase tracking-[0.08em] text-foreground first:mt-0">
      {children}
    </h4>
  ),
  ul: ({ children }) => (
    <ul className="mb-4 ml-5 list-disc space-y-1.5 marker:text-muted last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-4 ml-5 list-decimal space-y-1.5 marker:text-muted last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  a: ({ children, href }) => {
    // Links into the app stay in this tab and route client-side; only
    // genuinely external links open a new one.
    const isInternal = href?.startsWith("/") ?? false;

    if (isInternal) {
      // A pointer to somewhere in the app is a thing to go and do, not a
      // citation — and the model can only reach routes the navigation
      // context listed, so this never dresses up an invented destination.
      return (
        <Link
          href={href!}
          className="mx-0.5 inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-0.5 font-medium text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
        className="font-medium text-primary underline underline-offset-2 hover:text-primary-strong"
      >
        {children}
      </a>
    );
  },
  blockquote: ({ children }) => (
    <blockquote className="mb-4 border-l-2 border-border pl-4 italic text-muted last:mb-0">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-5 border-border/60" />,
  pre: ({ children }) => (
    <pre className="mb-4 overflow-x-auto rounded-2xl bg-surface-strong p-4 font-mono text-[0.85em] leading-6 text-foreground last:mb-0">
      {children}
    </pre>
  ),
  code: ({ className, children }: ComponentPropsWithoutRef<"code">) => {
    if (className?.includes("language-")) {
      return <code className={className}>{children}</code>;
    }

    return (
      <code className="rounded bg-surface-strong px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="mb-4 overflow-x-auto last:mb-0">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border px-3 py-2 text-xs font-semibold uppercase tracking-[0.08em] text-muted">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border/60 px-3 py-2 align-top">{children}</td>
  ),
};

type MarkdownOptions = Pick<Options, "components" | "rehypePlugins" | "skipHtml">;

export function StudyPartnerMarkdown({ content, components, ...options }: MarkdownOptions & { content: string }) {
  return (
    <ReactMarkdown {...options} remarkPlugins={[remarkGfm]} components={{ ...markdownComponents, ...components }}>
      {content}
    </ReactMarkdown>
  );
}

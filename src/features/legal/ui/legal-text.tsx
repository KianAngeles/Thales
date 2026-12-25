import type { Element, ElementContent } from "hast";
import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import styles from "./legal.module.css";

/** The words in a table's header cells, which name the table to a screen reader. */
function headerWords(node: Element | ElementContent): string[] {
  if (node.type === "text") return [node.value];
  if (node.type !== "element" || node.tagName === "tbody") return [];
  return node.children.flatMap(headerWords).filter((text) => text.trim());
}

const components: Components = {
  a: ({ href = "", children }) =>
    href.startsWith("/") ? (
      <Link href={href} prefetch={false}>
        {children}
      </Link>
    ) : (
      <a href={href}>{children}</a>
    ),
  // The box scrolls on a phone. Focus lets the keyboard scroll it too.
  table: ({ node, children }) => (
    <div role="region" aria-label={node && headerWords(node).join(", ")} tabIndex={0} className={styles.tableBox}>
      <table>{children}</table>
    </div>
  ),
  th: ({ children }) => <th scope="col">{children}</th>,
};

export function LegalText({ children }: { children: string }) {
  return (
    <article className={styles.text}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </article>
  );
}

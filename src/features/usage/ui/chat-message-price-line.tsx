const numberFormat = new Intl.NumberFormat("en-US");

/**
 * The guide under a chat box. The box names `id` in its description, and this
 * isn't a live region: the number changes too often to be read out. Its one row
 * is there before the number is, so nothing moves when that changes.
 */
export function ChatMessagePriceLine({
  id,
  credits,
  className = "",
}: {
  id: string;
  /** Null when it isn't known. */
  credits: number | null;
  className?: string;
}) {
  return (
    <p id={id} className={`min-h-[1lh] whitespace-nowrap text-center text-label tabular-nums text-faint ${className}`}>
      {credits === null ? null : `Each message: up to about ${numberFormat.format(credits)} credits`}
    </p>
  );
}

import { writtenByLine } from "@/src/features/research/domain/written-by";

/** Which AI wrote a result. Nothing at all when none was saved. */
export function WrittenBy({ provider, wasBackup, edited, className = "text-meta font-medium text-muted" }: {
  provider: unknown;
  wasBackup?: boolean | null;
  edited?: boolean;
  className?: string;
}) {
  const line = writtenByLine({ provider, wasBackup, edited });

  return line ? <p className={className}>{line}</p> : null;
}

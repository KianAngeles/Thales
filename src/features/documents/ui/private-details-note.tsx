export const PRIVATE_DETAILS_TEXT =
  "Don't add private details about other people, such as names from interviews.";

/** Goes by every box that takes a PDF, a paper or notes, whose `aria-describedby` names it. */
export function PrivateDetailsNote({ id, className = "" }: { id: string; className?: string }) {
  return (
    <p id={id} className={`text-meta leading-5 text-muted ${className}`.trim()}>
      {PRIVATE_DETAILS_TEXT}
    </p>
  );
}

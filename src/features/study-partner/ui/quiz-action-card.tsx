import Link from "next/link";
import {
  ArrowUpRightIcon,
  QuizIcon,
} from "@/src/features/study-partner/ui/icons";
import {
  describeQuizSource,
  type QuizChatAction,
} from "@/src/features/study-partner/domain/quiz-chat-action";

// The one thing in the thread that is not talk: a quiz that now exists.
//
// It reads as a small object handed over rather than another paragraph —
// its own surface, its own border, and one obvious thing to do with it —
// while staying inside the chat's card language (the same radius, border
// and primary tint as AttachmentCard) so it belongs to the conversation
// rather than looking pasted in from the quiz page.

type QuizActionCardProps = {
  quiz: QuizChatAction;
  /** The floating helper is ~380px wide, so it gets a tighter version. */
  compact?: boolean;
};

export function QuizActionCard({ quiz, compact = false }: QuizActionCardProps) {
  return (
    <div
      className={[
        "rounded-card border border-border-stronger bg-surface",
        compact ? "mt-3 max-w-full px-3.5 py-3" : "mt-4 max-w-md px-5 py-4",
      ].join(" ")}
    >
      <p className="flex items-center gap-2 text-label font-medium text-foreground">
        <QuizIcon className="size-3.5 shrink-0" />
        Quiz ready
      </p>

      <p
        className={[
          "mt-2 font-semibold text-foreground",
          compact ? "text-ui leading-5" : "text-reading leading-6",
        ].join(" ")}
      >
        {quiz.sourceLabel ?? quiz.title}
      </p>

      <p
        className={[
          "mt-1 text-muted",
          compact ? "text-label leading-4" : "text-meta leading-5",
        ].join(" ")}
      >
        {describeQuizSource(quiz)}
      </p>

      {/*
        A Link, not a router.push on a button: it prefetches the quiz surface
        while the student is still reading the reply, and keeps
        middle-click and "open in new tab" working the way a destination
        should.
      */}
      <Link
        href={quiz.href}
        data-start-quiz
        className={[
          "mt-3 inline-flex items-center gap-2 rounded-full bg-primary font-semibold text-on-primary transition-colors hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          compact ? "h-8 px-3.5 text-meta" : "h-10 px-5 text-ui",
        ].join(" ")}
      >
        Start quiz
        <ArrowUpRightIcon className={compact ? "size-3" : "size-3.5"} />
      </Link>
    </div>
  );
}


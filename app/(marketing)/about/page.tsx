import Link from "next/link";
import { buttonVariants } from "@/src/ui/button";

const workflow = [
  { title: "Add a document", description: "Upload a PDF or paste your notes into the Library." },
  { title: "Make study material", description: "A summary, flashcards and a quiz, each saved with the document it came from." },
  { title: "Review", description: "Due cards and missed questions come back in Study until they stick." },
  { title: "Ask", description: "Chat about a document, or in general. Research projects answer from your saved sources only." },
];

const principles = [
  "Everything generated stays attached to the document it came from.",
  "Citations are checked in code against your own sources. An answer with no source says so.",
  "Answers from a backup model are labelled, and so are quiz keys nobody has checked.",
  "In Research, your writing and the AI's stay in separate columns, and only your words count.",
];

export default function AboutPage() {
  return (
    <main className="mx-auto w-full max-w-[720px] px-5 py-12 sm:px-8 sm:py-16">
      <h1 className="text-title font-semibold text-foreground">About Thales</h1>
      <p className="mt-2 max-w-xl text-reading text-muted">
        A study workspace built around your own documents: summaries, flashcards,
        quizzes and a chat that reads what you read.
      </p>

      <div className="mt-6 flex flex-wrap gap-2">
        <Link href="/signup" className={buttonVariants({})}>
          Create an account
        </Link>
        <Link href="/home" className={buttonVariants({ variant: "secondary" })}>
          Open Thales
        </Link>
      </div>

      <section aria-labelledby="about-how" className="mt-12">
        <h2 id="about-how" className="text-meta font-medium text-faint">How it works</h2>
        <ol className="mt-3 divide-y divide-border rounded-panel border border-border">
          {workflow.map((step, index) => (
            <li key={step.title} className="flex gap-4 px-4 py-3.5">
              <span className="w-4 shrink-0 font-mono text-meta text-faint">{index + 1}</span>
              <div className="min-w-0">
                <p className="text-ui font-medium text-foreground">{step.title}</p>
                <p className="mt-0.5 text-ui text-muted">{step.description}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="about-rules" className="mt-10">
        <h2 id="about-rules" className="text-meta font-medium text-faint">What it promises</h2>
        <ul className="mt-3 space-y-2.5">
          {principles.map((principle) => (
            <li key={principle} className="flex gap-2.5 text-ui text-body">
              <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 rounded-full bg-foreground" />
              {principle}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

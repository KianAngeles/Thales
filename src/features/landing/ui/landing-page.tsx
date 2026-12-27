import Link from "next/link";
import { BrandSymbol } from "@/src/ui/layout/brand-symbol";
import {
  DraftDrawing,
  FlashcardsDrawing,
  LibraryDrawing,
  QuizzesDrawing,
  ResearchDrawing,
  StudyPartnerDrawing,
} from "./feature-drawings";
import { FilmWithChapters } from "./film-with-chapters";
import { LandingFooter } from "./landing-footer";
import styles from "./landing.module.css";

const features = [
  {
    name: "Library",
    text: "Add a PDF up to 20 MB, or paste your notes. You get a summary you can edit, saved with the document it came from.",
    Drawing: LibraryDrawing,
  },
  {
    name: "Flashcards",
    text: "Choose 10, 20 or 30 cards. Each one keeps the name of its document, and the ones you forget come back in Study.",
    Drawing: FlashcardsDrawing,
  },
  {
    name: "Quizzes",
    text: "Choose 10, 20 or 30 questions. Your scores are saved, so you can see what to go over again.",
    Drawing: QuizzesDrawing,
  },
  {
    name: "Study Partner",
    text: "Ask about a document, or select a short passage and ask about just that. You can ask general questions too.",
    Drawing: StudyPartnerDrawing,
  },
  {
    name: "Research",
    text: "Search published papers, save the ones you need, and ask one question across several of them.",
    Drawing: ResearchDrawing,
  },
  {
    name: "Draft",
    text: "Write next to your sources. Your words and the AI’s suggestions stay in separate columns.",
    Drawing: DraftDrawing,
  },
];

const questions = [
  {
    question: "Is it free?",
    answer:
      "Yes. Thales is a student project and there’s nothing to buy. The free AI it uses has daily limits, so on a busy day it may ask you to come back later.",
  },
  {
    question: "What can I upload?",
    answer: "PDFs up to 20 MB, with 100 MB of space in total. You can also paste your notes.",
  },
  {
    question: "Who can see my documents?",
    answer:
      "Other students can’t. Kian, who runs Thales, can open the database, but only does it to fix problems. The free AI services receive the text they need to answer, and people at Google may read it, so don’t upload anything confidential.",
  },
  {
    question: "Can I use it for my thesis?",
    answer:
      "Yes. Search papers, save your sources and build an outline. You write the draft, with AI suggestions beside it if you want them, and each citation points back to its paper.",
  },
];

// The public home page. The design is docs/brand/home-page/prototype.html.
// Always dark, like the film. Links into the app aren't prefetched, so a first
// visit doesn't download it.
export function LandingPage() {
  return (
    <div className={styles.page}>
      <a href="#main" className={styles.skip}>
        Skip to content
      </a>
      <header className={styles.header}>
        <Link href="/" prefetch={false} className={styles.logo}>
          <BrandSymbol className={styles.logoSymbol} />
          Thales
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          <a href="#features" className={`${styles.navLink} ${styles.navQuiet}`}>
            Features
          </a>
          <a href="#questions" className={`${styles.navLink} ${styles.navQuiet}`}>
            Questions
          </a>
          <Link href="/login" prefetch={false} className={styles.navLink}>
            Sign in
          </Link>
          <Link href="/home" prefetch={false} className={styles.open}>
            Open Thales
          </Link>
        </nav>
      </header>

      <main id="main" tabIndex={-1} className={styles.main}>
        <section className={styles.hero}>
          <div className={styles.intro}>
            <h1 className={styles.title}>Watch a PDF become a study session.</h1>
            <p className={styles.lead}>
              Thales turns your own reading into flashcards, quizzes, answers and a cited draft.
            </p>
            <div className={styles.try}>
              <Link href="/home" prefetch={false} className={`${styles.open} ${styles.openLarge}`}>
                Open Thales
              </Link>
              <span className={styles.note}>Free, by invite. 18 and over.</span>
            </div>
          </div>
          <FilmWithChapters />
        </section>

        <section id="features" className={`${styles.section} ${styles.features}`}>
          <h2 className={styles.heading}>
            One place, from
            <br />
            reading to writing.
          </h2>
          {features.map(({ name, text, Drawing }) => (
            <div key={name} className={styles.feature}>
              <h3 className={styles.featureName}>{name}</h3>
              <p className={styles.featureText}>{text}</p>
              <Drawing />
            </div>
          ))}
        </section>

        <section aria-label="What Thales promises" className={`${styles.section} ${styles.promises}`}>
          <p className={styles.promise}>
            <span className={styles.promiseFirst}>
              Ask your papers a question, and Thales finds the page for each citation itself.
            </span>{" "}
            If it can’t find the page, it leaves it out. When a backup AI answers in Study Partner, it tells you.{" "}
            <span className={styles.promiseLast}>And your writing stays yours.</span>
          </p>
        </section>

        <section id="questions" className={`${styles.section} ${styles.questions}`}>
          <div className={styles.questionsGrid}>
            <h2 className={styles.heading}>Fair questions.</h2>
            <div className={styles.answers}>
              {questions.map(({ question, answer }, index) => (
                <details key={question} open={index === 0} className={styles.question}>
                  <summary className={styles.questionHead}>
                    {question}
                    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
                      <path d="M9 1v16M1 9h16" stroke="currentColor" strokeWidth="1.75" />
                    </svg>
                  </summary>
                  <p className={styles.answer}>{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}

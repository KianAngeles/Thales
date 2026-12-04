import { ResetSchedulingRow } from "@/src/features/settings/ui/reset-scheduling-row";
import {
  SettingsRow,
  SettingsSection,
} from "@/src/features/settings/ui/settings-primitives";
import {
  PreferenceSegmented,
  PreferenceSelect,
  PreferenceToggle,
} from "@/src/features/settings/ui/settings-controls";
import {
  DAILY_REVIEW_TARGET_OPTIONS,
  NEW_CARDS_PER_DAY_OPTIONS,
  QUIZ_LENGTH_OPTIONS,
  QUIZ_MODE_OPTIONS,
  type QuizLength,
  type QuizMode,
} from "@/src/features/settings/domain/defaults";

// The four quiz rows are the choices QuizModeChooser used to put in front of
// you every single time you started a quiz, and then forget. They are answered
// here once instead. The chooser still shows them, so a single quiz can still
// be run differently — what changed is that it opens already answered.
export function StudyReviewSection({
  dailyReviewTarget,
  newCardsPerDay,
  defaultQuizMode,
  defaultQuizLength,
  shuffleQuestions,
  revealAnswers,
  flashcardCount,
}: {
  dailyReviewTarget: number;
  newCardsPerDay: number;
  defaultQuizMode: QuizMode;
  defaultQuizLength: QuizLength;
  shuffleQuestions: boolean;
  revealAnswers: boolean;
  flashcardCount: number;
}) {
  return (
    <SettingsSection
      title="Study & review"
      description="Defaults for flashcard scheduling and for starting a quiz. Both caps are applied on the server, so the queue you are handed is already the size you asked for."
    >
      <SettingsRow
        label="Daily review target"
        description="How many due cards make a finished day. Cards the schedule has asked for fill the queue first."
        control={
          <PreferenceSelect
            field="dailyReviewTarget"
            label="Daily review target"
            value={String(dailyReviewTarget)}
            options={DAILY_REVIEW_TARGET_OPTIONS}
          />
        }
      />

      <SettingsRow
        label="New cards per day"
        description="Caps how many cards you meet for the first time each day, counted across every deck. Spent for the day once you have seen them, so reloading does not hand out more."
        control={
          <PreferenceSelect
            field="newCardsPerDay"
            label="New cards per day"
            value={String(newCardsPerDay)}
            options={NEW_CARDS_PER_DAY_OPTIONS}
          />
        }
      />

      <SettingsRow
        label="Default quiz layout"
        description="All questions shows every question on one page; One at a time goes question by question. The three rows below only apply to One at a time."
        control={
          <PreferenceSegmented
            field="defaultQuizMode"
            label="Default quiz layout"
            value={defaultQuizMode}
            options={QUIZ_MODE_OPTIONS}
          />
        }
      />

      <SettingsRow
        label="Default quiz length"
        description="Anything shorter than the whole quiz is a practice run: not scored, and kept out of your attempt history so saved scores stay comparable."
        control={
          <PreferenceSegmented
            field="defaultQuizLength"
            label="Default quiz length"
            value={defaultQuizLength}
            options={QUIZ_LENGTH_OPTIONS}
          />
        }
      />

      <SettingsRow
        label="Shuffle questions"
        description="Repeating a quiz in a fixed order teaches choice positions rather than the material."
        control={
          <PreferenceToggle
            field="shuffleQuestions"
            label="Shuffle questions"
            checked={shuffleQuestions}
          />
        }
      />

      <SettingsRow
        label="Reveal answers as you go"
        description="Shows the correct choice and its explanation after each answer, instead of only telling you right or wrong."
        control={
          <PreferenceToggle
            field="revealAnswers"
            label="Reveal answers as you go"
            checked={revealAnswers}
          />
        }
      />

      <ResetSchedulingRow cardCount={flashcardCount} />
    </SettingsSection>
  );
}

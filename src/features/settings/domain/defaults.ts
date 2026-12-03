import { isSupportedTimeZone } from "@/src/lib/time/zone";

// The vocabulary of every stored preference: the defaults, the option lists,
// and the guards that keep a stale stored string from reaching a render.
//
// Deliberately Prisma-free, like src/features/usage/domain/limits.ts. Settings sections
// render on the server but their controls are client components, and both need
// the same option lists — importing @prisma/client here would make that
// impossible and force a second copy that drifts. Nothing in this file touches
// the database, so it is safe on either side of the boundary.

export type StartPage = "dashboard" | "documents" | "study-partner";
export type Theme = "system" | "light" | "dark";
export type Density = "comfortable" | "compact";
export type WeekStart = "sun" | "mon";
export type Language = "en";
export type QuizMode = "standard" | "flashcard";
/**
 * How long a quiz runs, in the chooser's own vocabulary rather than as a
 * number. "all" is not a count — it is however many questions this particular
 * quiz has, which is a different number for every quiz — so the preference
 * cannot be an Int without inventing a sentinel that means "ask the quiz".
 */
export type QuizLength = "5" | "10" | "20" | "all";
/**
 * What lights a square on the streak grid.
 *
 * "review" means the two events that are a study session — reviewing cards and
 * completing a quiz — as opposed to the three that only produce material to
 * study later. The split lives in src/features/dashboard/server/snapshot.ts, since it is the only
 * place that has to know which `ProgressEventType` falls on which side.
 */
export type StreakCountsAs = "any" | "review";
/**
 * Which model the Study Partner asks first.
 *
 * The values are `AiProvider` member names, but the enum is deliberately not
 * imported: this module has to stay Prisma-free so the client controls can
 * read the option list. The chain maps the name back to a provider.
 */
export type PreferredProvider = "GEMINI" | "GROQ" | "OPENROUTER";
/**
 * How far a reply may stray from the document it is attached to.
 *
 * Not the same axis as `FallbackGrounding` in src/lib/ai/grounding/fallback.ts, which
 * decides how much document text a provider is handed and whether it is the
 * PDF itself. This decides what the model may say once it has it.
 */
export type GroundingLevel = "strict" | "balanced" | "open";

/**
 * Default citation style for new research projects.
 *
 * The values are `CitationStyle` member names, and the enum is deliberately
 * not imported for the same reason as `PreferredProvider`: this module stays
 * Prisma-free so the client controls can read the option list. A project's own
 * `citationStyle` column is what renders — this only seeds it at creation.
 */
export type ResearchCitationStyle = "APA7" | "MLA9" | "IEEE" | "CHICAGO";

/**
 * The most the AI may write for a student's paper: which `DraftAssistMode`
 * values the section editor offers at all (D4 and its 9 October 2026
 * amendment, docs/research/roadmap.md §11). Each value says what it permits;
 * src/features/research/domain/assist-mode.ts is what enforces it.
 */
export type ResearchDraftMode = "coach_only" | "up_to_structure" | "up_to_draft";

/**
 * What a card cap stores when the user has asked for no cap at all.
 *
 * Zero rather than null: a limit and its own absence live in one non-null Int
 * column, and "review zero cards a day" is not a setting anyone wants, so the
 * value is free to mean the opposite.
 */
export const NO_LIMIT = 0;

export type PreferenceOption<Value extends string> = {
  value: Value;
  label: string;
};

/**
 * What a user with no `UserPreference` row has.
 *
 * These must stay in step with the column defaults in prisma/schema.prisma.
 * They are declared twice on purpose: the database defaults are what a row
 * created by a partial write gets, and these are what a user with no row at all
 * reads. Neither can be derived from the other without a query.
 */
export const PREFERENCE_DEFAULTS = {
  language: "en",
  startPage: "dashboard",
  weekStartsOn: "mon",
  timeZoneAuto: true,
  theme: "system",
  density: "comfortable",
  reduceMotion: false,
  dailyReviewReminder: true,
  reminderHour: 19,
  streakAtRisk: true,
  weeklySummary: false,
  productUpdates: false,
  dailyReviewTarget: 20,
  newCardsPerDay: 10,
  defaultQuizMode: "standard",
  defaultQuizLength: "all",
  shuffleQuestions: true,
  revealAnswers: false,
  weeklyGoalDays: 5,
  streakCountsAs: "any",
  preferredProvider: "GEMINI",
  floatingAskWidget: true,
  askAboutSelection: true,
  grounding: "balanced",
  researchCitationStyle: "APA7",
  // The most permissive rung, for a student who never chose (D4). Not what
  // an unrecognised stored value falls to — see normalizeResearchDraftMode.
  researchDraftMode: "up_to_draft",
} as const satisfies {
  language: Language;
  startPage: StartPage;
  weekStartsOn: WeekStart;
  timeZoneAuto: boolean;
  theme: Theme;
  density: Density;
  reduceMotion: boolean;
  dailyReviewReminder: boolean;
  reminderHour: number;
  streakAtRisk: boolean;
  weeklySummary: boolean;
  productUpdates: boolean;
  dailyReviewTarget: number;
  newCardsPerDay: number;
  defaultQuizMode: QuizMode;
  defaultQuizLength: QuizLength;
  shuffleQuestions: boolean;
  revealAnswers: boolean;
  weeklyGoalDays: number;
  streakCountsAs: StreakCountsAs;
  preferredProvider: PreferredProvider;
  floatingAskWidget: boolean;
  askAboutSelection: boolean;
  grounding: GroundingLevel;
  researchCitationStyle: ResearchCitationStyle;
  researchDraftMode: ResearchDraftMode;
};

export const LANGUAGE_OPTIONS: ReadonlyArray<PreferenceOption<Language>> = [
  { value: "en", label: "English" },
];

/**
 * Where signing in lands you.
 *
 * Every value here is already a valid app path prefix in
 * src/server/auth/redirects.ts, so choosing one introduces no new destination —
 * it only changes which of the existing ones is the fallback. Adding an entry
 * means adding it there too, or `resolveAppNextPath` will drop it.
 */
// The stored values predate the Graphite navigation and are kept as they are,
// so nobody's saved choice changes meaning; only the labels and the paths
// they resolve to (getStartPagePath) follow the new section names.
export const START_PAGE_OPTIONS: ReadonlyArray<PreferenceOption<StartPage>> = [
  { value: "dashboard", label: "Home" },
  { value: "documents", label: "Library" },
  { value: "study-partner", label: "Chat" },
];

/**
 * `system` is the absence of a choice, not a third palette.
 *
 * It renders as no `data-theme` attribute at all, which is what lets the
 * `prefers-color-scheme` media query in globals.css stay in charge. Light and
 * dark stamp the attribute and take it away from the OS.
 */
export const THEME_OPTIONS: ReadonlyArray<PreferenceOption<Theme>> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export const DENSITY_OPTIONS: ReadonlyArray<PreferenceOption<Density>> = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
];

export const WEEK_START_OPTIONS: ReadonlyArray<PreferenceOption<WeekStart>> = [
  { value: "sun", label: "Sun" },
  { value: "mon", label: "Mon" },
];

/** How many days a week start is offset from Sunday, which is what Date reports. */
export const WEEK_START_OFFSET: Record<WeekStart, number> = {
  sun: 0,
  mon: 1,
};

/**
 * Every hour of the day, rather than the four the disabled preview offered.
 *
 * A shortlist made sense while the row was a mock-up of an idea. As a stored
 * setting it does not: "before class" and "after dinner" land at different
 * hours for different people, and a list that cannot express one of them is a
 * list that gets ignored. Twenty-four entries still fit a select.
 *
 * Labelled on a 24-hour clock deliberately. The alternative is guessing
 * whether this user reads 7 PM or 19:00, and the app has no locale to guess
 * from — `language` offers only English, and it is not a region anyway.
 */
export const REMINDER_HOUR_OPTIONS: ReadonlyArray<PreferenceOption<string>> =
  Array.from({ length: 24 }, (_, hour) => ({
    value: String(hour),
    label: `${String(hour).padStart(2, "0")}:00`,
  }));

/**
 * How many due cards make a finished day.
 *
 * Offered as a shortlist rather than every hour's worth of options, unlike the
 * reminder hour: this is a target someone picks once and lives with, and the
 * difference between 20 and 22 is not a difference anybody can feel.
 */
export const DAILY_REVIEW_TARGET_OPTIONS: ReadonlyArray<
  PreferenceOption<string>
> = [
  { value: "10", label: "10 cards" },
  { value: "20", label: "20 cards" },
  { value: "50", label: "50 cards" },
  { value: String(NO_LIMIT), label: "No limit" },
];

/**
 * How many cards may be met for the first time in one day.
 *
 * Smaller numbers than the review target on purpose. A new card is a card you
 * will see again tomorrow, and the day after, so twenty new cards today is a
 * commitment to a much longer queue all week — which is exactly the trap this
 * cap exists to stop.
 */
export const NEW_CARDS_PER_DAY_OPTIONS: ReadonlyArray<PreferenceOption<string>> =
  [
    { value: "5", label: "5 cards" },
    { value: "10", label: "10 cards" },
    { value: "20", label: "20 cards" },
    { value: String(NO_LIMIT), label: "No limit" },
  ];

export const QUIZ_MODE_OPTIONS: ReadonlyArray<PreferenceOption<QuizMode>> = [
  // Labels only: the stored values keep their original names.
  { value: "standard", label: "All questions" },
  { value: "flashcard", label: "One at a time" },
];

export const QUIZ_LENGTH_OPTIONS: ReadonlyArray<PreferenceOption<QuizLength>> = [
  { value: "5", label: "5" },
  { value: "10", label: "10" },
  { value: "20", label: "20" },
  { value: "all", label: "All" },
];

/**
 * How many active days make a complete week.
 *
 * Three, five, or seven, and no "no limit" entry — unlike a card cap, the
 * absence of a goal is not a goal of zero, it is a different feature. Seven is
 * offered but not the default: a week you can only complete perfectly is one
 * that reports failure every time life happens.
 */
export const WEEKLY_GOAL_OPTIONS: ReadonlyArray<PreferenceOption<string>> = [
  { value: "3", label: "3 days" },
  { value: "5", label: "5 days" },
  { value: "7", label: "7 days" },
];

export const STREAK_COUNTS_AS_OPTIONS: ReadonlyArray<
  PreferenceOption<StreakCountsAs>
> = [
  { value: "any", label: "Any activity" },
  { value: "review", label: "Review only" },
];

/**
 * The three providers, in the order the chain used before this was a choice.
 *
 * All three are offered whether or not their key is configured. An absent key
 * makes a provider unreachable, not unchoosable: the chain skips it and moves
 * on, exactly as it does when one is rate limited, so a preference for it is
 * harmless and becomes live the moment the key is added.
 */
export const AI_PROVIDER_OPTIONS: ReadonlyArray<
  PreferenceOption<PreferredProvider>
> = [
  { value: "GEMINI", label: "Gemini" },
  { value: "GROQ", label: "Groq" },
  { value: "OPENROUTER", label: "OpenRouter" },
];

/**
 * The four styles the reference list can render in, in the order a student is
 * most likely to be required to use one. Every style ships whether or not the
 * generator has been written for it yet; R6 is what makes the choice visible.
 */
export const CITATION_STYLE_OPTIONS: ReadonlyArray<
  PreferenceOption<ResearchCitationStyle>
> = [
  { value: "APA7", label: "APA 7" },
  { value: "MLA9", label: "MLA 9" },
  { value: "IEEE", label: "IEEE" },
  { value: "CHICAGO", label: "Chicago" },
];

/**
 * The most the AI may write for a student's paper, strictest first. Each
 * option includes everything the one before it allows, and each stored value
 * is its label spelled as an identifier, so the database reads the same way
 * the settings page does. The labels name the highest editor mode each one
 * reaches, in the editor's own words.
 */
export const RESEARCH_DRAFT_MODE_OPTIONS: ReadonlyArray<
  PreferenceOption<ResearchDraftMode>
> = [
  { value: "coach_only", label: "Coach only" },
  { value: "up_to_structure", label: "Up to Structure" },
  { value: "up_to_draft", label: "Up to Draft" },
];

export const GROUNDING_OPTIONS: ReadonlyArray<
  PreferenceOption<GroundingLevel>
> = [
  { value: "strict", label: "Strict" },
  { value: "balanced", label: "Balanced" },
  { value: "open", label: "Open" },
];

/**
 * The four answers QuizModeChooser opens with, as one value.
 *
 * Bundled rather than passed as four props because they travel together from
 * the quizzes page, through the workspace and the taking surface, to the
 * chooser — and four props threaded through three components that care about
 * none of them is four chances to drop one.
 */
export type QuizDefaults = {
  mode: QuizMode;
  length: QuizLength;
  shuffle: boolean;
  revealAnswers: boolean;
};

/**
 * The sentinel the time zone select uses for "follow the browser".
 *
 * Not a zone, and never stored in `User.timeZone` — picking it sets
 * `timeZoneAuto` back to true and lets TimeZoneSync write the detected zone on
 * the next page view. Prefixed so it can never collide with an IANA name.
 */
export const TIME_ZONE_AUTO = "__auto__";

function isOptionValue<Value extends string>(
  options: ReadonlyArray<PreferenceOption<Value>>,
  value: unknown,
): value is Value {
  return options.some((option) => option.value === value);
}

// One guard per field. Each falls back to the default rather than throwing:
// these read values that were valid when they were written, and a dropped
// option or a hand-edited row should cost the user their setting, not the page.

export function normalizeLanguage(value: unknown): Language {
  return isOptionValue(LANGUAGE_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.language;
}

export function normalizeStartPage(value: unknown): StartPage {
  return isOptionValue(START_PAGE_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.startPage;
}

export function normalizeTheme(value: unknown): Theme {
  return isOptionValue(THEME_OPTIONS, value) ? value : PREFERENCE_DEFAULTS.theme;
}

export function normalizeDensity(value: unknown): Density {
  return isOptionValue(DENSITY_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.density;
}

export function normalizeWeekStart(value: unknown): WeekStart {
  return isOptionValue(WEEK_START_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.weekStartsOn;
}

/**
 * The only numeric preference, so the only one that cannot lean on an option
 * list to validate itself.
 *
 * Takes both shapes on purpose: a number on the way out of Prisma, a string on
 * the way in from a select. `Number` rather than `parseInt`, because parseInt
 * reads "19:00" as 19 and would quietly accept a label where a value belongs.
 */
export function normalizeReminderHour(value: unknown): number {
  const hour =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;

  return Number.isInteger(hour) && hour >= 0 && hour <= 23
    ? hour
    : PREFERENCE_DEFAULTS.reminderHour;
}

/**
 * An Int column whose options are a fixed list rather than any integer.
 *
 * Shares `normalizeReminderHour`'s tolerance of both shapes — a number out of
 * Prisma, a string in from a select — but validates against the option list
 * instead of a range, because 37 cards a day is not a setting the UI can
 * render even though it is a perfectly good number.
 */
function normalizeCountOption(
  options: ReadonlyArray<PreferenceOption<string>>,
  value: unknown,
  fallback: number,
): number {
  const asString = typeof value === "number" ? String(value) : value;

  return isOptionValue(options, asString) ? Number(asString) : fallback;
}

export function normalizeDailyReviewTarget(value: unknown): number {
  return normalizeCountOption(
    DAILY_REVIEW_TARGET_OPTIONS,
    value,
    PREFERENCE_DEFAULTS.dailyReviewTarget,
  );
}

export function normalizeNewCardsPerDay(value: unknown): number {
  return normalizeCountOption(
    NEW_CARDS_PER_DAY_OPTIONS,
    value,
    PREFERENCE_DEFAULTS.newCardsPerDay,
  );
}

export function normalizeWeeklyGoalDays(value: unknown): number {
  return normalizeCountOption(
    WEEKLY_GOAL_OPTIONS,
    value,
    PREFERENCE_DEFAULTS.weeklyGoalDays,
  );
}

export function normalizeStreakCountsAs(value: unknown): StreakCountsAs {
  return isOptionValue(STREAK_COUNTS_AS_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.streakCountsAs;
}

export function normalizePreferredProvider(value: unknown): PreferredProvider {
  return isOptionValue(AI_PROVIDER_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.preferredProvider;
}

/**
 * A stored draft mode, for a row that exists.
 *
 * Unlike every other normalizer here, an unrecognised value does **not** fall
 * back to PREFERENCE_DEFAULTS. That default is the most permissive rung, meant
 * for a student with no row who never chose; a row holding something this code
 * cannot read means something is wrong — a hand edit, a pre-rename spelling,
 * a value from a later release — so it falls to the safest rung instead. The
 * two cases are different branches and must stay that way: a missing row never
 * reaches this function (settings/server/read.ts returns the defaults first).
 */
export function normalizeResearchDraftMode(value: unknown): ResearchDraftMode {
  return isOptionValue(RESEARCH_DRAFT_MODE_OPTIONS, value)
    ? value
    : "coach_only";
}

export function normalizeResearchCitationStyle(
  value: unknown,
): ResearchCitationStyle {
  return isOptionValue(CITATION_STYLE_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.researchCitationStyle;
}

export function normalizeGroundingLevel(value: unknown): GroundingLevel {
  return isOptionValue(GROUNDING_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.grounding;
}

export function normalizeQuizMode(value: unknown): QuizMode {
  return isOptionValue(QUIZ_MODE_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.defaultQuizMode;
}

export function normalizeQuizLength(value: unknown): QuizLength {
  return isOptionValue(QUIZ_LENGTH_OPTIONS, value)
    ? value
    : PREFERENCE_DEFAULTS.defaultQuizLength;
}

/**
 * The stored length as a question count for one specific quiz.
 *
 * Clamped rather than trusted: a stored 20 against a twelve-question quiz is
 * not a short run, it is the whole thing, and starting it as a practice run
 * would keep a full attempt out of the score history for no reason.
 */
export function resolveQuizLength(length: QuizLength, totalQuestions: number) {
  if (length === "all") {
    return totalQuestions;
  }

  return Math.min(Number(length), totalQuestions);
}

/** The path a signed-in user lands on when the URL carries no `next=`. */
export function getStartPagePath(startPage: StartPage) {
  return START_PAGE_PATHS[startPage];
}

const START_PAGE_PATHS: Record<StartPage, string> = {
  dashboard: "/home",
  documents: "/library",
  "study-partner": "/study-partner",
};

/**
 * The zones the select offers.
 *
 * A curated shortlist rather than all ~420 IANA names: this is a settings row,
 * and a dropdown nobody can scan is worse than one that occasionally misses a
 * zone. One entry per populated offset, named for the city most people in it
 * would recognize.
 *
 * Checked with `isSupportedTimeZone` rather than trusted, so a name the IANA
 * database retires drops out on its own and this list can never offer a zone
 * the rest of the app would reject.
 */
const COMMON_TIME_ZONES = [
  "Pacific/Midway",
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/Mexico_City",
  "America/New_York",
  "America/Bogota",
  "America/Halifax",
  "America/Sao_Paulo",
  "America/Argentina/Buenos_Aires",
  "Atlantic/Azores",
  "UTC",
  "Europe/London",
  "Europe/Lisbon",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Rome",
  "Europe/Warsaw",
  "Europe/Athens",
  "Europe/Kyiv",
  "Africa/Lagos",
  "Africa/Cairo",
  "Africa/Johannesburg",
  "Africa/Nairobi",
  "Europe/Istanbul",
  "Europe/Moscow",
  "Asia/Dubai",
  "Asia/Tehran",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Asia/Dhaka",
  "Asia/Bangkok",
  "Asia/Jakarta",
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Singapore",
  "Asia/Manila",
  "Asia/Seoul",
  "Asia/Tokyo",
  "Australia/Perth",
  "Australia/Adelaide",
  "Australia/Brisbane",
  "Australia/Sydney",
  "Pacific/Guadalcanal",
  "Pacific/Auckland",
  "Pacific/Fiji",
];

/**
 * The shortlist above, plus the auto sentinel in front.
 *
 * Built on the server and passed to the control as props: the browser's zone
 * list can differ from Node's, and computing it independently on each side is a
 * hydration mismatch waiting to happen.
 *
 * `selected` is appended when the shortlist does not already contain it, which
 * is what keeps the row honest for anyone outside these fifty — a zone detected
 * from their browser, or stored before the shortlist existed, still shows as
 * chosen rather than being silently swapped for a neighbour.
 */
export function getTimeZoneOptions(selected?: string | null) {
  // Not `Intl.supportedValuesOf`, which lists canonical names only: it omits
  // Asia/Kolkata, Europe/Kyiv, and UTC itself in favour of their older
  // spellings, so filtering on that would drop live zones from the shortlist.
  // isSupportedTimeZone asks the question the app actually cares about — will a
  // formatter accept this — and is the same check the action validates with.
  const zones = COMMON_TIME_ZONES.filter(isSupportedTimeZone);

  if (selected && selected !== TIME_ZONE_AUTO && !zones.includes(selected)) {
    zones.push(selected);
  }

  return [
    { value: TIME_ZONE_AUTO, label: "Auto-detect" },
    ...zones.map((zone) => ({
      value: zone,
      // "America/Argentina/Buenos_Aires" reads as a file path otherwise.
      label: zone.replaceAll("_", " "),
    })),
  ];
}

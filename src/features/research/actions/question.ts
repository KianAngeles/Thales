"use server";

import { revalidatePath } from "next/cache";
import { UsageFeature, type AiProvider } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { readPreferences } from "@/src/features/settings/server/read";
import {
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { runMetered } from "@/src/features/usage/server/meter";
import {
  saveQuestionSchema,
  topicSchema,
  type QuestionCoachResult,
} from "@/src/features/research/domain/question";
import {
  clearCoachRun,
  readOwnedProject,
  saveCoachRun,
  saveQuestion,
  saveTopic,
} from "@/src/features/research/server/projects";
import { coachPrice } from "@/src/features/research/server/prices";
import {
  runQuestionCoach,
  type CoachRun,
} from "@/src/features/research/server/question-coach";
import { isBackupAi } from "@/src/features/research/domain/written-by";
import { getErrorMessage, PublicError } from "@/src/lib/errors";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

// The two entry points of the Question phase: ask the coach, and save what the
// student settled on.
//
// Both re-resolve the session and re-check ownership. A Server Action is a
// public endpoint reachable by direct POST, so the form having rendered for
// this project is not evidence that the caller owns it.

export type QuestionCoachFormState = {
  message?: string;
  fieldErrors?: {
    topic?: string;
  };
  /**
   * Echoed back on every path, including the failures. §4 asks that an honest
   * failure "does not lose the student's typed topic", and after a Server
   * Action the form has already re-rendered from the server.
   */
  topic?: string;
  result?: QuestionCoachResult;
  /**
   * When this run happened, so a fresh result is dated the same way a
   * reloaded one is. Without it the panel would present the run it is holding
   * as timeless and the run it read back as historical, which are the same
   * thing an hour apart.
   */
  generatedAt?: Date;
  /** Shown with the result, matching how the rest of the app attributes output. */
  provider?: AiProvider;
  wasBackup?: boolean;
  model?: string;
  /** Today's price, sent back when it is above the one the student was shown. */
  quote?: number;
};

export async function runQuestionCoachAction(
  _prevState: QuestionCoachFormState,
  formData: FormData,
): Promise<QuestionCoachFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const parsedTopic = topicSchema.safeParse(String(formData.get("topic") ?? ""));
  // Kept before validation as well, so even a rejected topic comes back.
  const topic = parsedTopic.success
    ? parsedTopic.data
    : String(formData.get("topic") ?? "").trim();

  if (!projectId) {
    return { topic, message: "Project reference is missing." };
  }

  if (!parsedTopic.success) {
    return {
      topic,
      fieldErrors: { topic: parsedTopic.error.issues[0]?.message },
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      topic,
      message: aiNotSetUp("question-coach").message,
    };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    // Same answer for "no such project" and "not yours", as everywhere else.
    return { topic, message: "That project could not be found." };
  }

  // Written before the run, not after it. The topic box is the one thing the
  // student typed themselves, and a failed generation must not be what loses
  // it. It is also not a save: saveTopic touches nothing else, so nothing
  // about the project's progress moves here.
  await saveTopic(appUser.id, project.id, topic);

  const coachInput = {
    topic,
    field: project.field,
    paperType: project.paperType,
    level: project.level,
  };
  const estimate = coachPrice(coachInput);

  if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
    return { topic, message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
  }

  let run: (CoachRun & { wasBackup: boolean }) | undefined;

  try {
    await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        startedAt,
        feature: UsageFeature.RESEARCH_WRITING,
        // Priced from the prompt the run sends (#101). ADVICE level means only
        // project metadata is in context, but the rules around it are already
        // longer than the flat scaffolding `documents: []` used to assume.
        estimate,
        storeChargedCredits: true,
        waiveOnFailure: true,
      },
      // Inside the callback, not beside it. Called next to runMetered, the
      // allowance would be checked while the request was already away, which
      // is the one thing obligation 6 in §2 exists to prevent.
      async () => {
        const preferred = (await readPreferences(appUser.id)).preferredProvider;
        const answer = await runQuestionCoach(coachInput, preferred);
        run = { ...answer, wasBackup: isBackupAi(answer.provider, preferred) };

        // Kept so a reload does not spend another generation getting it back:
        // one run is one of the day's Gemini requests, which risk 1 in §12
        // warns about. The topic goes in with it, which is what lets the panel
        // later say these were proposals for a topic that has since changed.
        //
        // In here, so a run that couldn't be kept costs nothing.
        const saved = { topic, ...run.value, provider: run.provider, wasBackup: run.wasBackup };

        if (!(await saveCoachRun(appUser.id, project.id, saved))) {
          throw new PublicError("That project could not be found.", "NOT_FOUND");
        }
      },
    );
  } catch (error) {
    // Refusing to show what was generated because it could not be filed would
    // cost the student the run, so it is shown, free. Not when the project was
    // deleted: shown then, the coach would be free as often as they like.
    if (run && !(error instanceof PublicError)) {
      console.error("[research.coach] could not persist a completed run:", error);
      return coachAnswer(topic, run);
    }

    // A usage limit arrives here like any other failure and leaves as the
    // form's normal { message }. It is not an exception the page should crash
    // on — the meter already wrote the sentence a student needs.
    return {
      topic,
      message: getErrorMessage(
        error,
        "The coach could not answer just now. Your topic is still here — try again in a moment.",
      ),
    };
  }

  return coachAnswer(topic, run!);
}

function coachAnswer(topic: string, run: CoachRun & { wasBackup: boolean }): QuestionCoachFormState {
  return {
    topic,
    result: run.value,
    generatedAt: new Date(),
    provider: run.provider,
    wasBackup: run.wasBackup,
    model: run.model,
  };
}

// --- Saving the question ---------------------------------------------------

export type SaveQuestionFormState = {
  message?: string;
  fieldErrors?: {
    researchQuestion?: string;
  };
  /** Set only on a completed write; a bare {} is also the initial state. */
  saved?: boolean;
};

/**
 * The editor holds sub-questions, scope, variables and hypotheses as arrays in
 * client state, so they arrive as one JSON field each rather than as dozens of
 * indexed inputs. Unreadable JSON is treated as absent, which the schema then
 * defaults — a malformed hidden field should not cost the student the question
 * they typed in the box next to it.
 */
function readJsonField(formData: FormData, name: string): unknown {
  const raw = formData.get(name);

  if (typeof raw !== "string" || raw.length === 0) {
    return undefined;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export async function saveQuestionAction(
  _prevState: SaveQuestionFormState,
  formData: FormData,
): Promise<SaveQuestionFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  const parsed = saveQuestionSchema.safeParse({
    researchQuestion: String(formData.get("researchQuestion") ?? ""),
    subQuestions: readJsonField(formData, "subQuestions"),
    scope: readJsonField(formData, "scope"),
    variables: readJsonField(formData, "variables"),
    hypotheses: readJsonField(formData, "hypotheses"),
  });

  if (!parsed.success) {
    const issue = parsed.error.issues.find(
      (entry) => entry.path[0] === "researchQuestion",
    );

    return issue
      ? { fieldErrors: { researchQuestion: issue.message } }
      : { message: "That question could not be saved." };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  const saved = await saveQuestion(appUser.id, {
    projectId: project.id,
    ...parsed.data,
    // Anything but an explicit "coach" is a hand edit. The stamp records that
    // a human changed the text, so defaulting the other way would let a forged
    // or missing field erase the record of an edit rather than invent one.
    source: formData.get("source") === "coach" ? "coach" : "manual",
    // Read from the row, never from the form: the phase decides whether the
    // project advances, and the client does not get to say where it is.
    currentPhase: project.phase,
  });

  if (!saved) {
    return { message: "That project could not be found." };
  }

  // All three surfaces, per revalidateProjectRoutes next door: the phase may
  // have moved, and the library row and dashboard card both read it.
  revalidatePath(`/research/${project.id}`);
  revalidatePath("/research");
  revalidatePath("/home");

  return { saved: true };
}

// --- Discarding a run ------------------------------------------------------

export type DiscardCoachRunFormState = {
  message?: string;
};

/**
 * Throw the saved run away.
 *
 * Explicit rather than automatic. The alternatives were expiring it on a
 * timer, which would delete something the student paid for while they were
 * reading it, and clearing it whenever the topic changed, which would punish
 * a typo. Saving a question retires it; otherwise it goes when they say so.
 */
export async function discardCoachRunAction(
  _prevState: DiscardCoachRunFormState,
  formData: FormData,
): Promise<DiscardCoachRunFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  await clearCoachRun(appUser.id, project.id);
  revalidatePath(`/research/${project.id}`);

  return {};
}

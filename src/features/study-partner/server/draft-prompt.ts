import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { groundingRule } from "@/src/lib/ai/grounding/level";
import {
  resolveFallbackGrounding,
  type AiDocumentContext,
  type FallbackGrounding,
} from "@/src/lib/ai/grounding/fallback";
import { requestFits } from "@/src/lib/ai/grounding/provider-fit";
import { studentNameRule } from "@/src/lib/ai/prompt/student-name";
import { NO_PAGE_NUMBERS_RULE } from "@/src/lib/ai/unchecked-pages";
import type { ChatCompletionMessage, OpenAiCompatibleProvider } from "@/src/lib/ai/providers/index";
import type { GroundingLevel } from "@/src/features/settings/domain/defaults";

// The prompt a text-only provider answers a chat turn from. Apart from the
// chain so a caller can measure a request before the turn starts.

export type DraftPromptInput = {
  message: string;
  history: ReadonlyArray<{ role: "USER" | "ASSISTANT"; content: string }>;
  document?: AiDocumentContext | undefined;
  navigation?: string | undefined;
  grounding?: GroundingLevel | undefined;
  displayName?: string | null | undefined;
};

export const houseStyleRules = [
  "- Use **bold** only for key terms or the direct answer, never for whole sentences.",
  "- Use a bullet or numbered list for enumerations of 3 or more items; keep short answers as plain prose.",
  "- Use ### headings only when the answer has multiple genuinely distinct sections; never use a heading for a short answer.",
  "- Use a fenced code block only for real code, commands, or formulas, never for prose.",
  "- Never nest lists more than one level deep.",
];

// Small models follow a demonstrated style far more reliably than a list of
// rules, so the draft call gets one worked example of the house voice.
const houseStyleExample = {
  question: "What is the difference between mitosis and meiosis?",
  answer: [
    "**Mitosis** produces two genetically identical diploid cells, while **meiosis** produces four genetically distinct haploid cells.",
    "",
    "The differences that matter most for exams:",
    "",
    "- **Number of divisions** — mitosis runs one division; meiosis runs two.",
    "- **Daughter cells** — 2 identical cells versus 4 non-identical cells.",
    "- **Chromosome number** — stays diploid versus halving to haploid.",
    "- **Purpose** — growth and tissue repair versus producing gametes.",
    "",
    "Crossing over occurs only in meiosis I, which is what makes the resulting cells genetically distinct.",
  ].join("\n"),
};

export function buildFallbackDraftMessages(
  input: DraftPromptInput,
  grounding: FallbackGrounding,
): ChatCompletionMessage[] {
  const nameRule = studentNameRule(input.displayName);
  const systemLines = [
    "You are Thales Study Partner, an AI study assistant inside a document-centered workspace.",
    "Be clear, practical, and academically grounded.",
    ...(input.document?.hasOwnRules ? [] : [STUDY_MATERIAL_RULE]),
    "",
    "Rules:",
    "- If document material is provided below, stay grounded in it and say plainly when the answer is not supported by that material.",
    "- If no document material is provided, answer in general study mode and do not claim to have read a document.",
    "- Never invent citations or facts.",
    ...(input.document?.hasOwnRules ? [] : [NO_PAGE_NUMBERS_RULE]),
    // The student's own choice about how far a reply may stray. Only stated
    // when there is a document to stray from; with nothing attached it would
    // be an instruction about a source that does not exist.
    ...(grounding.kind === "text" ? [groundingRule(input.grounding)] : []),
    // Unlike grounding, this holds whether or not a document is attached.
    ...(nameRule ? [nameRule] : []),
    "",
    "Your reply is rendered as Markdown. Match the formatting of the example exchange:",
    ...houseStyleRules,
  ];

  if (grounding.kind === "text") {
    systemLines.push(
      "",
      "The following material is from the document the student attached. Treat it as the source of truth.",
      "",
      grounding.text,
    );
  }

  if (input.navigation) {
    systemLines.push("", input.navigation);
  }

  return [
    { role: "system", content: systemLines.join("\n") },
    { role: "user", content: houseStyleExample.question },
    { role: "assistant", content: houseStyleExample.answer },
    ...input.history.map<ChatCompletionMessage>((entry) => ({
      role: entry.role === "USER" ? "user" : "assistant",
      content: entry.content,
    })),
    { role: "user", content: input.message },
  ];
}

/** Whether `provider` can be sent this turn with nothing cut from it. */
export function turnFits(provider: Pick<OpenAiCompatibleProvider, "maxRequestTokens">, input: DraftPromptInput) {
  return !provider.maxRequestTokens ||
    requestFits(provider.maxRequestTokens, buildFallbackDraftMessages(input, resolveFallbackGrounding(input.document)));
}

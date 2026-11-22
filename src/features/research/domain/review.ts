import { z } from "zod";

export const REVIEW_FINDING_KINDS = ["alignment", "methodology", "evidence"] as const;
export const DEFENSE_GROUPS = ["scope", "methods", "evidence", "interpretation", "limitations"] as const;
export const MIN_DEFENSE_QUESTIONS = 10;
export const MAX_DEFENSE_QUESTIONS = 15;

export const reviewFindingSchema = z.object({
  kind: z.enum(REVIEW_FINDING_KINDS),
  sectionId: z.string().min(1),
  note: z.string().min(1).max(480),
});

export const defenseQuestionSchema = z.object({
  group: z.enum(DEFENSE_GROUPS),
  sectionId: z.string().min(1),
  question: z.string().min(1).max(340),
});

export const savedReadinessSchema = z.object({
  revision: z.string().min(1),
  findings: z.array(reviewFindingSchema).max(12),
  excerptedSections: z.number().int().nonnegative(),
});

export const savedDefenseSchema = z.object({
  revision: z.string().min(1),
  questions: z.array(defenseQuestionSchema).min(MIN_DEFENSE_QUESTIONS).max(MAX_DEFENSE_QUESTIONS),
});

export type ReviewFinding = z.infer<typeof reviewFindingSchema>;
export type DefenseQuestion = z.infer<typeof defenseQuestionSchema>;

"use client";

import { useId, useState } from "react";
import {
  RECOMMENDED_STUDY_SET_COUNT,
  STUDY_SET_COUNTS,
  type StudySetCount,
  type StudySetKind,
  type StudySetPrices,
} from "@/src/features/documents/domain/study-set-size";
import {
  usePricedAction,
  type PricedFormState,
} from "@/src/features/documents/ui/priced-form";
import { Segmented } from "@/src/ui/segmented";

// How many cards or questions to make. The submit button carries the price of
// the number chosen here, and both are posted, so the server can check that
// the student is charged no more than they were shown.

const options = STUDY_SET_COUNTS.map((count) => ({
  value: count,
  label: count === RECOMMENDED_STUDY_SET_COUNT ? `${count} · Recommended` : String(count),
}));

type StudySetPickerProps = {
  kind: StudySetKind;
  prices: StudySetPrices;
  value: StudySetCount;
  onChange: (count: StudySetCount) => void;
  disabled?: boolean;
};

export function StudySetPicker({ kind, prices, value, onChange, disabled }: StudySetPickerProps) {
  const labelId = useId();

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p id={labelId} className="text-ui font-medium text-foreground">
        {kind === "flashcards" ? "How many cards?" : "How many questions?"}
      </p>
      <Segmented<StudySetCount>
        labelledBy={labelId}
        options={options}
        value={value}
        onChange={onChange}
        size="lg"
        block
        disabled={disabled}
        className="max-w-sm"
      />
      <input type="hidden" name="count" value={value} />
      <input type="hidden" name="quotedCredits" value={prices[value]} />
    </div>
  );
}

/** The number chosen, its price, and the action that makes the set. */
export function useStudySetForm(
  action: (state: PricedFormState, formData: FormData) => Promise<PricedFormState>,
  pagePrices: StudySetPrices,
) {
  const [count, setCount] = useState<StudySetCount>(RECOMMENDED_STUDY_SET_COUNT);

  return { count, setCount, ...usePricedAction(action, pagePrices, count) };
}

export type StudySetForm = ReturnType<typeof useStudySetForm>;

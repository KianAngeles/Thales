"use client";

import { startTransition, useActionState, useId, useState, type KeyboardEvent } from "react";
import {
  setPartFormatAction,
  type PartFormatFormState,
} from "@/src/features/research/actions/draft";
import {
  BENEFICIARY_SUGGESTIONS,
  MAX_BENEFICIARIES,
  MAX_BENEFICIARY_LENGTH,
  type PartFormat,
} from "@/src/features/research/domain/part-formats";

// A part's Format, and for Per beneficiary who it covers (research piece 2b).
//
// Controlled by the editor, which owns the current choice so the mode picker
// and the "Outdated" note follow it at once. Every change is saved straight
// away, like the mode picker's confirmations: no AI call, nothing metered, so
// no cost line. Nothing here touches either text column.

export function PartFormatControl({
  projectId,
  sectionId,
  formats,
  current,
  beneficiaries,
  onChange,
}: {
  projectId: string;
  sectionId: string;
  /** The part's formats, default first (formatsFor). Never empty here. */
  formats: readonly PartFormat[];
  /** The resolved format: the stored one if valid, else the default. */
  current: PartFormat;
  beneficiaries: readonly string[];
  onChange: (next: { format: string; beneficiaries: string[] }) => void;
}) {
  const [state, save] = useActionState<PartFormatFormState, FormData>(setPartFormatAction, {});

  function commit(format: string, groups: string[], sendGroups: boolean) {
    onChange({ format, beneficiaries: groups });
    const data = new FormData();
    data.set("projectId", projectId);
    data.set("sectionId", sectionId);
    data.set("format", format);
    if (sendGroups) {
      data.set("setBeneficiaries", "1");
      for (const group of groups) data.append("beneficiary", group);
    }
    startTransition(() => save(data));
  }

  return (
    <div className="space-y-3 border-b border-border px-5 py-[18px]">
      <PartFormatFields formats={formats} current={current} beneficiaries={beneficiaries} onCommit={commit} />

      {state.message ? (
        <p role="alert" className="text-meta text-warning">{state.message}</p>
      ) : null}
    </div>
  );
}

/**
 * The Format choice and the beneficiary chips, without saving: the editor's
 * control saves each change, the chat's section card posts them with its run.
 * `sendGroups` says whether the beneficiaries changed in this commit.
 */
export function PartFormatFields({
  formats,
  current,
  beneficiaries,
  onCommit: commit,
  touch = false,
}: {
  formats: readonly PartFormat[];
  current: PartFormat;
  beneficiaries: readonly string[];
  onCommit: (format: string, groups: string[], sendGroups: boolean) => void;
  /** 44px chips and input, for the chat card on phones. */
  touch?: boolean;
}) {
  const ids = useId();
  const [draft, setDraft] = useState("");

  function toggle(group: string) {
    const picked = beneficiaries.some((entry) => entry.toLowerCase() === group.toLowerCase());
    const next = picked
      ? beneficiaries.filter((entry) => entry.toLowerCase() !== group.toLowerCase())
      : [...beneficiaries, group];
    commit(current.key, next.slice(0, MAX_BENEFICIARIES), true);
  }

  function addTyped(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const group = draft.trim().replace(/\s+/g, " ");
    if (!group || group.length > MAX_BENEFICIARY_LENGTH) return;
    setDraft("");
    if (beneficiaries.some((entry) => entry.toLowerCase() === group.toLowerCase())) return;
    commit(current.key, [...beneficiaries, group].slice(0, MAX_BENEFICIARIES), true);
  }

  // The suggestions, then anything the student added that is not one of them.
  const chips = [
    ...BENEFICIARY_SUGGESTIONS,
    ...beneficiaries.filter(
      (entry) => !BENEFICIARY_SUGGESTIONS.some((suggestion) => suggestion.toLowerCase() === entry.toLowerCase()),
    ),
  ];
  const isPicked = (group: string) => beneficiaries.some((entry) => entry.toLowerCase() === group.toLowerCase());

  return (
    <>
      <fieldset className="space-y-1.5">
        <legend className="mb-2.5 text-meta font-medium text-faint">Format</legend>
        {formats.map((format) => {
          const inputId = `${ids}-${format.key}`;
          const checked = format.key === current.key;

          return (
            <label
              key={format.key}
              htmlFor={inputId}
              className={[
                "flex cursor-pointer gap-2.5 rounded-panel border px-3 py-2.5 transition-colors hover:border-border-stronger",
                checked ? "border-faint bg-surface" : "border-border",
              ].join(" ")}
            >
              <input
                id={inputId}
                type="radio"
                name={`${ids}-format`}
                value={format.key}
                checked={checked}
                onChange={() => commit(format.key, [...beneficiaries], false)}
                className="mt-0.5 size-3.5 shrink-0 accent-[var(--foreground)]"
              />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-ui font-medium text-foreground">{format.label}</span>
                <span className="block text-meta text-muted">{format.description}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {current.needsBeneficiaries ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-meta font-medium text-faint">Who benefits?</legend>
          <div className="flex flex-wrap gap-1.5">
            {chips.map((group) => {
              const picked = isPicked(group);

              return (
                <button
                  key={group}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => toggle(group)}
                  disabled={!picked && beneficiaries.length >= MAX_BENEFICIARIES}
                  className={[
                    touch ? "min-h-11 px-3.5" : "px-2.5 py-1",
                    "rounded-full border text-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:text-disabled",
                    picked
                      ? "border-border-stronger bg-active font-medium text-foreground"
                      : "border-border text-muted hover:bg-surface-2 hover:text-foreground",
                  ].join(" ")}
                >
                  {group}
                </button>
              );
            })}
            <input
              type="text"
              aria-label="Add a beneficiary"
              placeholder="Add…"
              value={draft}
              maxLength={MAX_BENEFICIARY_LENGTH}
              disabled={beneficiaries.length >= MAX_BENEFICIARIES}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={addTyped}
              className={(touch ? "h-11 w-32" : "h-7 w-28") + " rounded-full border border-dashed border-border bg-transparent px-2.5 text-meta text-foreground placeholder:text-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"}
            />
          </div>
        </fieldset>
      ) : null}
    </>
  );
}

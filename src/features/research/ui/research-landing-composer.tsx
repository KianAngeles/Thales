"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import { sendPdf, type UploadStep } from "@/src/features/documents/ui/send-pdf";
import { UPLOAD_INTERRUPTED_MESSAGE } from "@/src/lib/storage/pdf-rules";
import { UploadBar, uploadStepText } from "@/src/features/documents/ui/upload-progress";
import { addUploadedSourceAction, type SourceFormState } from "@/src/features/research/actions/sources";
import { MAX_SOURCES_PER_PROJECT, maxResearchChatMessageCharacters } from "@/src/features/research/domain/limits";
import { researchAnalysisActions, researchReviewActions } from "@/src/features/research/domain/landing-actions";
import { scholarSearchLengths } from "@/src/features/research/domain/scholar";
import { saveComposerHandoff } from "@/src/features/research/ui/composer-handoff";
import { detectDraftRequest, draftHandoffHref, WRITE_HANDOFF_INTENT } from "@/src/features/research/domain/write-handoff";
import { ResolveScholarUpload } from "@/src/features/research/ui/resolve-scholar-upload";
import { maxStudyPartnerMessageCharacters, validateStudyPartnerMessage } from "@/src/features/study-partner/domain/message";
import { Button } from "@/src/ui/button";
import { Menu, MenuItem } from "@/src/ui/menu";
import { ComposerSendButton, composerControlClass, composerSurfaceClass, composerTextareaClass, submitComposerOnEnter } from "@/src/features/research/ui/composer-controls";
import { RESEARCH_ASK_SUGGESTIONS } from "@/src/features/research/domain/chat-source-selection";

const modes = {
  ask: {
    label: "Ask", destination: "Project chat",
    placeholder: "Ask your sources anything…",
    suggestions: RESEARCH_ASK_SUGGESTIONS,
  },
  search: {
    label: "Search", destination: "Find scholarly sources",
    placeholder: "Topic, keywords, DOI or arXiv ID…",
    suggestions: ["Papers on school start times", "Recent reviews on adolescent sleep", "Look up a DOI"],
  },
  analyze: { label: "Analyze", destination: "Synthesis", picker: "Synthesis action" },
  write: { label: "Write", destination: "Draft", picker: "Section" },
  review: { label: "Review", destination: "Review", picker: "Review action" },
} as const;

type Mode = keyof typeof modes;
const projectTabs = { analyze: "synthesis", review: "review" } as const;
const control = composerControlClass;
const menuPanel = "max-h-[min(24rem,50dvh)] w-[min(17rem,calc(100vw-2rem))] overflow-y-auto";

export type ComposerProject = {
  id: string;
  title: string;
  phaseLabel: string;
  sourceCount: number;
  groundedCount: number;
  sections: { id: string; title: string }[];
};

function ComposerIcon({ type, className = "size-4" }: {
  type: "add" | "down" | "file" | "close";
  className?: string;
}) {
  const paths = {
    add: "M12 5v14M5 12h14",
    down: "m6 9 6 6 6-6",
    file: "M6 3h8l4 4v14H6zM14 3v4h4",
    close: "m6 6 12 12M6 18 18 6",
  };
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d={paths[type]} />
    </svg>
  );
}

function searchInput(draft: string, identifierMode: boolean) {
  const identifier = identifierMode || /^(?:doi\s*:|10\.\d{4,9}\/|https?:\/\/(?:dx\.)?doi\.org\/|arxiv\s*:|https?:\/\/(?:www\.)?arxiv\.org\/|\d{4}\.\d{4,5}(?:v\d+)?$|[a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?$)/i.test(draft);
  const value = (identifier ? draft.replace(/^doi\s*:\s*/i, "") : draft).trim();
  return { identifier, value };
}

export function ResearchLandingComposer({ projects }: { projects: ComposerProject[] }) {
  const router = useRouter();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [mode, setMode] = useState<Mode>("ask");
  const [draft, setDraft] = useState("");
  const [writeDraft, setWriteDraft] = useState("");
  const [actionId, setActionId] = useState("");
  const [identifierMode, setIdentifierMode] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [merge, setMerge] = useState<{ projectId: string; offer: NonNullable<SourceFormState["mergeOffers"]>[number] } | null>(null);
  const [menu, setMenu] = useState<"add" | "mode" | "project" | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [opening, startTransition] = useTransition();
  const [uploadStep, setUploadStep] = useState<UploadStep | null>(null);
  const sending = useRef<AbortController | null>(null);
  const pending = opening || uploadStep !== null;
  const project = projects.find((entry) => entry.id === projectId);
  const currentMode = modes[mode];
  const textMode = mode === "ask" || mode === "search";
  const attachment = textMode ? file : null;
  const actions = mode === "write" ? project?.sections.map(({ id, title }) => ({ id, label: title })) ?? []
    : mode === "analyze" ? researchAnalysisActions
    : mode === "review" ? researchReviewActions : [];
  const action = actions.find(({ id }) => id === actionId);
  const writeRequest = mode === "write" ? detectDraftRequest(writeDraft, project?.sections) : { kind: "none" } as const;
  const matchedSection = writeRequest.kind === "section" ? writeRequest.section : null;
  const writeSection = matchedSection?.id ?? action?.id;
  const wholePaper = writeRequest.kind === "whole-paper";
  const needsProject = !project && (Boolean(attachment) || !textMode);
  const atSourceCap = Boolean(attachment && project && project.sourceCount >= MAX_SOURCES_PER_PROJECT);
  const hasNoCards = mode === "ask" && Boolean(project && !project.groundedCount);
  const text = draft.trim();
  const askLimit = project ? maxResearchChatMessageCharacters : maxStudyPartnerMessageCharacters;
  const askLength = project ? text.length : Array.from(text).length;
  const studyPartnerValidation = mode === "ask" && !project ? validateStudyPartnerMessage(text) : null;
  const askLimitError = mode === "ask" && project && askLength > askLimit
    ? "Keep project messages to " + askLimit.toLocaleString() + " characters or less."
    : studyPartnerValidation?.ok === false && studyPartnerValidation.reason === "too-large"
      ? studyPartnerValidation.message
      : null;
  const overAskLimit = Boolean(askLimitError);
  const showAskCounter = mode === "ask" && (askLength >= askLimit - 200 || overAskLimit);
  const search = searchInput(text, identifierMode);
  const searchLimits = search.identifier ? scholarSearchLengths.identifier : scholarSearchLengths.query;
  const searchTooShort = mode === "search" && search.value.length < searchLimits.min;
  const searchTooLong = mode === "search" && search.value.length > searchLimits.max;
  const limitError = askLimitError ?? (searchTooLong
    ? (search.identifier ? "Keep identifiers to " : "Keep search queries to ") + searchLimits.max + " characters or less."
    : null);
  const disabled = pending || needsProject || atSourceCap ||
    (textMode ? !text || Boolean(limitError) || searchTooShort || Boolean(merge)
      : mode === "write" ? writeDraft.trim().length > maxResearchChatMessageCharacters || (!wholePaper && !writeSection)
      : !action);
  const groundedLabel = project?.groundedCount === 1 ? "1 source card" : (project?.groundedCount ?? 0) + " source cards";
  const hint = needsProject ? (attachment ? "Choose a project to save this PDF." : currentMode.label + " needs a project. Choose one to continue.")
    : atSourceCap ? "This project has reached its source limit. Choose another project or remove the attachment."
    : mode === "ask" ? project
      ? (hasNoCards ? "Generate a source card before asking about this project." : "Grounded on " + groundedLabel + " · Cites saved sources only")
      : "Opens a general Study Partner chat without project sources."
    : mode === "search" ? "Opens Find scholarly sources · Save a result before citing it."
    : mode === "analyze" ? "Synthesis uses " + groundedLabel + " · Cost is shown before generation."
    : mode === "write" ? wholePaper ? "Opens chat to help you choose one section."
      : actions.length ? "Choose a section or name it in a writing request." : "Add a section in Outline before opening Draft."
    : "Checks readiness and coverage · AI review is optional.";

  useEffect(() => () => sending.current?.abort(), []);

  const openingNotice = wholePaper ? "Opening project chat…" : "Opening " + currentMode.destination + "…";

  function focusInput() {
    requestAnimationFrame(() => textarea.current?.focus());
  }

  function prefill(text: string, identifier = false) {
    setDraft(text);
    setIdentifierMode(identifier);
    setNotice("");
    setError("");
    focusInput();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;

    setError("");
    setMenu(null);
    setNotice(attachment ? "Adding your PDF…" : openingNotice);
    if (attachment && project) void sendAttachment(attachment, project.id);
    else open(null);
  }

  /** Outside a transition, because one would keep the student on this page until the file was sent. */
  async function sendAttachment(pdf: File, toProject: string) {
    if (sending.current) return;
    const { signal } = (sending.current = new AbortController());
    try {
      const sent = await sendPdf(pdf, {
        onStep: (step) => {
          setUploadStep(step);
          // The hint below is a live region, so it never gets the percentage.
          if (step.phase === "reading") setNotice(uploadStepText(step));
        },
        signal,
      });
      if (signal.aborted) return;
      if ("message" in sent) {
        setUploadStep(null);
        setError(sent.message);
        setNotice("");
        return;
      }
      const data = new FormData();
      data.set("projectId", toProject);
      data.set("uploadId", sent.uploadId);
      data.set("fileName", pdf.name);
      open(data);
    } catch (error) {
      // A redirect to sign in. Only a throw in a transition reaches the page.
      startTransition(() => { throw error; });
    } finally {
      sending.current = null;
    }
  }

  function open(upload: FormData | null) {
    startTransition(async () => {
      let saving = upload !== null;
      try {
        if (upload && project) {
          const result = await addUploadedSourceAction({}, upload);
          saving = false;
          setUploadStep(null);
          if (result.mergeOffers?.[0]) {
            setMerge({ projectId: project.id, offer: result.mergeOffers[0] });
            setFile(null);
            setNotice("");
            return;
          }
          if (!result.saved && !result.sourceId) {
            setError(result.message ?? "The PDF could not be added.");
            setNotice("");
            return;
          }
          setFile(null);
          setNotice(openingNotice);
        }

        const root = project ? "/research/" + project.id : "/research";
        const params = new URLSearchParams();
        let anchor = "";
        if (mode === "search") {
          // Prefill the scholar form; it searches only when the user submits it.
          if (project) {
            params.set("panel", "sources");
            params.set("find", "1");
          }
          params.set("scholarIntent", saveComposerHandoff(root + "#scholar-search", search.value));
          if (search.identifier) params.set("lookup", "1");
          anchor = "#scholar-search";
        } else if (mode === "ask") {
          if (!project) {
            params.set("launch", saveComposerHandoff("/study-partner", text));
            setNotice("Opening Study Partner…");
            router.push("/study-partner?" + params);
            return;
          }
          if (hasNoCards) {
            params.set("panel", "sources");
            params.set("askPreview", saveComposerHandoff(root, text));
          } else {
            params.set("ask", saveComposerHandoff(root, text));
            anchor = "#research-chat";
          }
        } else if (mode === "write" && project) {
          if (wholePaper) {
            // The chat answers with the parts to choose from; Draft opens beside it.
            params.set("panel", "draft");
            params.set("ask", saveComposerHandoff(root, writeDraft.trim(), WRITE_HANDOFF_INTENT));
            anchor = "#research-chat";
          } else if (writeSection) {
            router.push(draftHandoffHref(project.id, writeSection));
            return;
          }
        } else if ((mode === "analyze" || mode === "review") && action) {
          params.set("panel", projectTabs[mode]);
          if (mode === "analyze") params.set("view", action.id);
          anchor = "#" + action.id;
        }
        router.push(root + "?" + params + anchor);
      } catch (error) {
        unstable_rethrow(error);
        setUploadStep(null);
        setError(saving ? UPLOAD_INTERRUPTED_MESSAGE : "Couldn’t open that research view. Try again.");
        setNotice("");
      }
    });
  }

  return (
    <section aria-label="Start from a question" className="space-y-3">
      <form onSubmit={submit} className={composerSurfaceClass}>
        <input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (!selected) return;
            if ((!/\.pdf$/i.test(selected.name) && selected.type !== "application/pdf") || !selected.size) {
              setError("Choose a readable PDF file.");
              return;
            }
            setError("");
            setNotice("");
            setFile(selected);
            focusInput();
          }}
        />
        {attachment ? (
          <div className="inline-flex max-w-full items-center gap-2 self-start rounded-panel border border-border-strong bg-surface-2 py-0.5 pl-2.5 pr-1 text-ui">
            <ComposerIcon type="file" className="size-4 shrink-0 text-muted" />
            <span className="truncate" title={attachment.name}>{attachment.name}</span>
            {uploadStep ? <>
              <span aria-hidden="true" className="shrink-0 text-meta tabular-nums text-muted">{uploadStepText(uploadStep)}</span>
              <UploadBar step={uploadStep} className="w-12 shrink-0" />
            </> : null}
            <Button type="button" variant="ghost" size="sm" className="size-7 shrink-0 px-0"
              aria-label="Remove attached PDF" disabled={pending} onClick={() => setFile(null)}>
              <ComposerIcon type="close" />
            </Button>
          </div>
        ) : null}
        {mode === "write" && (
          <textarea ref={textarea} aria-label="Writing request (optional)" aria-describedby="research-composer-hint"
            rows={2} maxLength={maxResearchChatMessageCharacters} value={writeDraft}
            placeholder="What would you like to write?" className={composerTextareaClass}
            disabled={pending || needsProject} onKeyDown={submitComposerOnEnter}
            onChange={(event) => { setWriteDraft(event.target.value); setNotice(""); setError(""); }} />
        )}
        {"placeholder" in currentMode ? <textarea
          ref={textarea}
          aria-label="Research prompt"
          aria-describedby={showAskCounter ? "research-composer-hint research-composer-count" : "research-composer-hint"}
          aria-invalid={Boolean(limitError) || undefined}
          rows={2}
          placeholder={mode === "ask" && !project ? "Ask Study Partner a question…" : currentMode.placeholder}
          value={draft}
          disabled={pending}
          // Editing hands the topic-or-identifier decision back to what the
          // box holds: searchInput still spots doi:, DOIs and arXiv forms, so
          // only a topic typed over "Look up a DOI" changes, and it now
          // searches instead of failing as a lookup.
          onChange={(event) => { setDraft(event.target.value); setIdentifierMode(false); setNotice(""); setError(""); }}
          onKeyDown={submitComposerOnEnter}
          className={composerTextareaClass}
        /> : !(mode === "write" && (wholePaper || matchedSection)) && (
          <label className="block space-y-1.5 py-0.5 text-meta font-medium text-muted">
            <span>{currentMode.picker}</span>
            <select value={actionId} disabled={pending || needsProject || actions.length === 0}
              aria-describedby="research-composer-hint"
              onChange={(event) => { setActionId(event.target.value); setNotice(""); setError(""); }}
              className="block h-9 w-full rounded-control border border-border-strong bg-background px-2.5 text-ui font-normal text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:text-faint">
              <option value="">{mode === "write" ? "Choose a section" : "Choose an action"}</option>
              {actions.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {textMode ? <Menu trigger={<ComposerIcon type="add" />} triggerLabel="Add to research prompt"
            triggerClassName={control + " w-[30px] justify-center px-0 text-muted"} panelClassName={menuPanel}
            header={<PrivateDetailsNote id="research-composer-private" className="px-2.5 pb-1 pt-1.5" />}
            align="start" portal open={menu === "add"} onOpenChange={(open) => setMenu(open ? "add" : null)}>
            <MenuItem onSelect={() => { setMenu(null); fileInput.current?.click(); }} disabled={pending || Boolean(merge)}
              describedBy="research-composer-private">
              <ComposerIcon type="file" /> Upload a PDF
            </MenuItem>
            <MenuItem onSelect={() => { setMenu(null); setMode("search"); prefill("doi:", true); }} disabled={pending}>
              Look up a DOI or arXiv ID
            </MenuItem>
          </Menu> : null}
          <Menu trigger={<>{currentMode.label}<ComposerIcon type="down" /></>} triggerLabel={"Research mode: " + currentMode.label}
            triggerClassName={control} panelClassName={menuPanel} align="start" portal
            open={menu === "mode"} onOpenChange={(open) => setMenu(open ? "mode" : null)}>
            {(Object.keys(modes) as Mode[]).map((choice) => (
              <MenuItem key={choice} className={mode === choice ? "bg-active" : undefined} disabled={pending}
                onSelect={() => { setMenu(null); setMode(choice); setActionId(""); setIdentifierMode(false); setNotice(""); setError(""); focusInput(); }}>
                <span className="grid gap-0.5">
                  <span>{modes[choice].label}{mode === choice ? <span className="sr-only"> (selected)</span> : null}</span>
                  <span className="text-meta font-normal text-faint">{modes[choice].destination}</span>
                </span>
              </MenuItem>
            ))}
          </Menu>
          <Menu trigger={<><span aria-hidden="true" className={"size-[7px] shrink-0 rounded-full " + (project ? "bg-foreground" : "border-[1.5px] border-faint")} /><span className="truncate">{project?.title ?? "No project"}</span><ComposerIcon type="down" className="size-4 shrink-0" /></>}
            triggerLabel={"Project: " + (project?.title ?? "No project")} triggerClassName={control + " max-w-[min(46vw,15rem)]"}
            wrapperClassName="min-w-0" panelClassName={menuPanel} align="start" portal
            open={menu === "project"} onOpenChange={(open) => setMenu(open ? "project" : null)}>
            {projects.map((entry) => (
              <MenuItem key={entry.id} className={entry.id === project?.id ? "bg-active" : undefined} disabled={pending}
                onSelect={() => { setMenu(null); setProjectId(entry.id); setActionId(""); setNotice(""); setError(""); focusInput(); }}>
                <span className="grid min-w-0 gap-0.5">
                  <span className="break-words">{entry.title}{entry.id === project?.id ? <span className="sr-only"> (selected)</span> : null}</span>
                  <span className="text-meta font-normal text-faint">{entry.sourceCount} {entry.sourceCount === 1 ? "source" : "sources"} · {entry.phaseLabel}</span>
                </span>
              </MenuItem>
            ))}
            <MenuItem disabled={pending} className={!project ? "bg-active" : undefined}
              onSelect={() => { setMenu(null); setProjectId(""); setActionId(""); setNotice(""); setError(""); focusInput(); }}>
              No project{!project ? <span className="sr-only"> (selected)</span> : null}
            </MenuItem>
          </Menu>
          <div className="ml-auto flex items-center gap-2">
            {showAskCounter ? (
              <span id="research-composer-count" className={"whitespace-nowrap font-mono text-label tabular-nums " + (overAskLimit ? "text-warning" : "text-faint")}>
                {askLength.toLocaleString()} / {askLimit.toLocaleString()}
              </span>
            ) : null}
            <ComposerSendButton pending={pending} disabled={disabled} label={(textMode ? "Send" : "Open") + " (" + currentMode.label + ")"} />
          </div>
        </div>
      </form>
      <p id="research-composer-hint" role="status" className={"px-1 text-meta " + (limitError || needsProject || atSourceCap ? "text-warning" : "text-faint")}>
        {limitError || notice || hint}
      </p>
      {error ? <p role="alert" className="px-1 text-meta text-warning">{error}</p> : null}
      {textMode && merge ? (
        <div className="space-y-2 px-1">
          <ResolveScholarUpload projectId={merge.projectId} offer={merge.offer} />
          <Button variant="ghost" size="sm" onClick={() => setMerge(null)}>Return to composer</Button>
        </div>
      ) : null}
      {"suggestions" in currentMode ? <div role="group" aria-label="Suggested prompts" className="flex flex-wrap gap-1.5 pt-1">
        {currentMode.suggestions.map((text) => (
          <button key={text} type="button" disabled={pending}
            className="min-h-7 rounded-full border border-border-strong px-3 py-1 text-meta text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-55"
            onClick={() => prefill(text === "Look up a DOI" ? "doi:" : text, text === "Look up a DOI")}>
            {text}
          </button>
        ))}
      </div> : null}
    </section>
  );
}

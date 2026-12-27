"use client";

import { useSearchParams } from "next/navigation";
import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  addManualSourceAction,
  addUploadedSourceAction,
  type SourceFormState,
} from "@/src/features/research/actions/sources";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import {
  UploadProgress,
  usePdfUpload,
  type FormUploadStep,
} from "@/src/features/documents/ui/upload-progress";
import { MAX_SOURCE_UPLOAD_BATCH } from "@/src/features/research/domain/limits";
import { withSendFailures } from "@/src/features/research/domain/upload-summary";
import { addFromLibraryAction, type LibraryAddState } from "@/src/features/research/actions/library-sources";
import { FillDetailsWithAi } from "@/src/features/research/ui/fill-details-with-ai";
import { AddFromLibrary } from "@/src/features/research/ui/add-from-library";
import { ResolveScholarUpload } from "@/src/features/research/ui/resolve-scholar-upload";
import { ManualSourceForm } from "@/src/features/research/ui/manual-source-form";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Segmented } from "@/src/ui/segmented";
import { UploadCloudIcon } from "@/src/ui/icons";
import { Spinner } from "@/src/ui/spinner";
import { useFileDragAndDrop } from "@/src/ui/hooks/use-file-drag-and-drop";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";
import { readPanelSearch } from "@/src/features/research/domain/panel-param";

// The three ways in, one of which is not built yet.
//
// Both action states live up here rather than inside their forms, which is
// what lets `useOpenUntilSaved` close the dialog. The first version had each
// form call an `onSaved` callback while rendering — setting a parent's state
// during a child's render, which React warns about and which is the exact
// thing that hook exists to avoid. It is the same fix the question coach
// already carries, applied for the same reason.
//
// One hook per route rather than one for the dialog: each only ever *closes*,
// on its own action's identity change, so a stale `saved` on the route the
// student is not using cannot slam the dialog shut behind them.

type Route = "upload" | "manual" | "library";

type AddSourceProps = {
  projectId: string;
  atCap: boolean;
  sourceCount: number;
  maxSources: number;
};

export function ProjectSourceUpload({ archived, ...props }: AddSourceProps & { archived: boolean }) {
  const params = useSearchParams();
  const requested = !archived && readPanelSearch(params) === "sources" && params.get("upload") === "1";
  return <AddSourceDialog {...props} openRequested={requested} />;
}

export function AddSourceDialog({
  projectId,
  atCap,
  sourceCount,
  maxSources,
  openRequested = false,
}: AddSourceProps & {
  /** The address asks for the upload form. Turning true opens it. */
  openRequested?: boolean;
}) {
  const {
    state: uploadState,
    submit: submitUpload,
    pending: uploading,
    step: uploadStep,
  } = usePdfUpload<SourceFormState>(addUploadedSourceAction, {}, withSendFailures);
  const [manualState, manualAction, savingManual] = useActionState<
    SourceFormState,
    FormData
  >(addManualSourceAction, {});
  const [libraryState, libraryAction, addingLibrary] = useActionState<LibraryAddState, FormData>(addFromLibraryAction, {});

  // An upload that landed files shows what it found instead of closing; Done
  // closes it. Handing the hook a stable copy without `saved` keeps that
  // from re-running every render.
  // Any close (Done, Escape, the close button) dismisses the result it showed,
  // so the next open lands on the upload form; a new upload is a new state
  // object and shows its own result.
  const [dismissed, setDismissed] = useState<SourceFormState | null>(null);
  const showsResult = Boolean(uploadState.uploads?.length) && uploadState !== dismissed;
  const closingState = useMemo(
    () => (showsResult ? { ...uploadState, saved: false } : uploadState),
    [showsResult, uploadState],
  );
  const [uploadOpen, setUploadOpen] = useOpenUntilSaved(closingState, openRequested && !atCap);
  const [libraryOpen, setLibraryOpen] = useOpenUntilSaved(libraryState);
  const [manualOpen, setManualOpen] = useOpenUntilSaved(manualState);
  const [route, setRoute] = useState<Route>("upload");

  const open = uploadOpen || manualOpen || libraryOpen;

  useEffect(() => {
    // Consume the request when the existing dialog closes, so the same link
    // can open it again without losing the workspace URL. Again when an upload
    // ends: a link clicked meanwhile puts the parameter back, unseen here.
    if (!openRequested || open) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("upload");
    window.history.replaceState(null, "", url);
  }, [openRequested, open, uploading]);

  // Followed here instead of with a `key`: a new dialog would stop an upload
  // that is still running and lose what the last one found.
  const [seenRequest, setSeenRequest] = useState(openRequested);
  if (openRequested !== seenRequest) {
    setSeenRequest(openRequested);
    if (openRequested && !atCap) show("upload");
  }

  function show(next: Route) {
    setRoute(next);
    setUploadOpen(next === "upload");
    setManualOpen(next === "manual");
    setLibraryOpen(next === "library");
  }

  function close() {
    setDismissed(uploadState);
    setUploadOpen(false);
    setManualOpen(false);
    setLibraryOpen(false);
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => show("upload")}
        disabled={atCap}
        title={
          atCap
            ? `This project already has ${maxSources} sources, which is the limit.`
            : undefined
        }
      >
        Add a source
      </Button>

      {atCap ? (
        <p className="w-full text-ui leading-6 text-warning">
          {`${sourceCount} of ${maxSources} sources — this project is full. Remove one before adding another.`}
        </p>
      ) : null}

      <Dialog open={open} onClose={close} title="Add a source" size="lg">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="How to add this source"
            value={route}
            onChange={show}
            options={[
              { value: "upload", label: "Upload a PDF" },
              { value: "manual", label: "Enter it by hand" },
              { value: "library", label: "Add from Library" },
            ]}
          />
        </div>

        <div className="mt-5">
          {route === "upload" && showsResult ? (
            <UploadResult projectId={projectId} state={uploadState} onDone={close} />
          ) : route === "upload" ? (
            <UploadSourceForm
              projectId={projectId}
              state={uploadState}
              onSubmit={submitUpload}
              pending={uploading}
              step={uploadStep}
              maxAtOnce={Math.min(
                MAX_SOURCE_UPLOAD_BATCH,
                Math.max(maxSources - sourceCount, 1),
              )}
            />
          ) : route === "library" ? (
            <AddFromLibrary
              projectId={projectId}
              state={libraryState}
              formAction={libraryAction}
              pending={addingLibrary}
            />
          ) : (
            <ManualSourceForm
              projectId={projectId}
              state={manualState}
              formAction={manualAction}
              pending={savingManual}
            />
          )}

          {route === "upload" && uploadState.mergeOffers?.length ? (
            <div className="mt-5 space-y-3">
              {uploadState.mergeOffers.map((offer) => (
                <ResolveScholarUpload key={offer.documentId} projectId={projectId} offer={offer} />
              ))}
            </div>
          ) : null}
        </div>
      </Dialog>
    </>
  );
}

const DETAIL_LINES = {
  doi: "details found from its DOI",
  arxiv: "details found from its arXiv ID",
  none: "details not confirmed",
} as const;

/**
 * What the upload found, one line per file that landed. Free details came from
 * an identifier in the PDF; the rest can be filled in with AI, but only after
 * the student sees a price.
 */
function UploadResult({
  projectId,
  state,
  onDone,
}: {
  projectId: string;
  state: SourceFormState;
  onDone: () => void;
}) {
  const uploads = state.uploads ?? [];
  const unconfirmed = uploads.filter((file) => file.details === "none").map((file) => file.sourceId);

  return (
    <div className="space-y-4">
      {state.message ? (
        <p role="alert" className="break-words rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          {state.message}
        </p>
      ) : null}

      <ul className="max-h-60 space-y-2 overflow-y-auto text-ui">
        {uploads.map((file) => (
          <li key={file.sourceId} className="min-w-0">
            <span className="block break-words font-medium text-foreground">{file.name}</span>
            <span className="block text-meta leading-5 text-muted">{DETAIL_LINES[file.details]}</span>
          </li>
        ))}
      </ul>

      {unconfirmed.length > 0 ? <FillDetailsWithAi projectId={projectId} sourceIds={unconfirmed} /> : null}

      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/**
 * The upload route, which takes up to `maxAtOnce` PDFs at a time.
 *
 * `maxAtOnce` is the smaller of the batch limit and the room left in the
 * project, so the count on screen is the number that will actually go
 * through rather than a ceiling the server then refuses half of. The
 * over-limit case is caught here *and* in the action: this one exists to
 * stop the student uploading twenty files and waiting for a no, and the
 * one in the action exists because a form control is not a guard.
 *
 * The drop target is the whole form, not just the dashed zone. A PDF let go
 * two centimetres outside the zone would otherwise reach the browser's own
 * handler, which navigates the tab to the file — closing the dialog and
 * losing whatever was already picked. The zone is where dropping is
 * advertised; the form is where it works.
 */
function UploadSourceForm({
  projectId,
  state,
  onSubmit,
  pending,
  step,
  maxAtOnce,
}: {
  projectId: string;
  state: SourceFormState;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  pending: boolean;
  step: FormUploadStep | null;
  maxAtOnce: number;
}) {
  const inputId = useId();
  const headingId = useId();
  const privateNoteId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileNames, setFileNames] = useState<string[]>([]);
  const tooMany = fileNames.length > maxAtOnce;

  const handleDropFiles = useCallback((dropped: File[]) => {
    const input = inputRef.current;

    // Off while files are being sent, so the list keeps showing those.
    if (!input || input.disabled) {
      return;
    }

    // A FileList can only be written through a DataTransfer, and this is what
    // puts dropped files onto the real input — so the form submits them
    // through the same `file` field the picker uses, and the action needs to
    // know nothing about how they arrived.
    //
    // jsdom does not implement DataTransfer, so this is guarded: without it
    // the zone degrades to click-to-browse rather than throwing on a drop.
    try {
      const transfer = new DataTransfer();

      for (const file of dropped) {
        transfer.items.add(file);
      }

      input.files = transfer.files;
    } catch {
      return;
    }

    // Read back off the input rather than from `dropped`. The names on screen
    // are then a report of what the form is actually carrying, and cannot
    // claim a file the assignment did not take.
    setFileNames(Array.from(input.files ?? [], (file) => file.name));
  }, []);

  const { isDraggingOver, dragHandlers } = useFileDragAndDrop({
    onDropFiles: handleDropFiles,
  });

  return (
    <form
      onSubmit={(event) => {
        // The button is off as well, but nothing may be sent for a batch that
        // is going to be refused.
        if (tooMany) {
          event.preventDefault();
          return;
        }
        onSubmit(event);
      }}
      className="space-y-4"
      {...dragHandlers}
    >
      <input type="hidden" name="projectId" value={projectId} />

      <div className="space-y-2">
        <span
          id={headingId}
          className="block text-label font-medium text-faint"
        >
          The PDFs
        </span>

        <div
          data-dragging={isDraggingOver}
          className={[
            "file-drop-zone rounded-panel border-2",
            "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
            isDraggingOver
              ? "border-solid border-faint bg-active"
              : "border-dashed border-border bg-surface-2 hover:border-border-stronger hover:bg-surface",
          ].join(" ")}
        >
          {/* Visually hidden rather than `hidden`: it stays in the tab order,
              so the zone is reachable and operable from the keyboard exactly
              as the bare input was. The label makes the whole panel a click
              target, and aria-labelledby holds the accessible name at "The
              PDFs" while the visible prompt changes under the drag. */}
          <input
            ref={inputRef}
            id={inputId}
            aria-labelledby={headingId}
            aria-describedby={privateNoteId}
            type="file"
            name="file"
            accept="application/pdf"
            multiple
            required
            disabled={pending}
            onChange={(event) =>
              setFileNames(
                Array.from(event.target.files ?? [], (file) => file.name),
              )
            }
            className="sr-only"
          />

          <label
            htmlFor={inputId}
            className={[
              "flex flex-col items-center gap-3 px-6 py-8 text-center",
              pending ? "cursor-not-allowed" : "cursor-pointer",
            ].join(" ")}
          >
            <span
              className={[
                "file-drop-zone-plate flex size-12 items-center justify-center rounded-full",
                isDraggingOver
                  ? "bg-active text-foreground"
                  : "bg-surface-2 text-muted",
              ].join(" ")}
            >
              <UploadCloudIcon className="size-6" />
            </span>

            <span className="text-ui font-medium leading-6 text-foreground">
              {isDraggingOver
                ? "Release to add them"
                : "Drop PDFs here, or click to browse"}
            </span>

            <span className="text-meta leading-5 text-muted">
              {maxAtOnce === MAX_SOURCE_UPLOAD_BATCH
                ? `Up to ${MAX_SOURCE_UPLOAD_BATCH} at a time, 20 MB each`
                : `Room for ${maxAtOnce} more in this project, 20 MB each`}
            </span>
          </label>
        </div>

        <PrivateDetailsNote id={privateNoteId} />
      </div>

      {fileNames.length > 0 ? (
        <div className="space-y-1">
          <p className="text-label font-medium text-faint">
            {`Selected ${fileNames.length} of ${maxAtOnce}`}
          </p>
          {/* Every name, not the first few and a count. Which file was left
              out of a batch is the one thing a student cannot reconstruct
              afterwards, so the list scrolls rather than truncating. */}
          <ul className="max-h-40 space-y-0.5 overflow-y-auto text-ui text-foreground">
            {fileNames.map((name, index) => (
              <li key={`${name}-${index}`} className="truncate">
                {name}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {tooMany ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          {maxAtOnce === MAX_SOURCE_UPLOAD_BATCH
            ? `That is ${fileNames.length} files. Add up to ${MAX_SOURCE_UPLOAD_BATCH} at a time.`
            : `That is ${fileNames.length} files, and this project has room for ${maxAtOnce} more. Remove some, or add them in smaller batches.`}
        </p>
      ) : null}

      {/* A duplicate is reported here rather than as an error: the PDF is
          already in the project, which is information, not a failure. The
          same box carries a partly-successful batch's summary, for the same
          reason — some of it worked, and the student needs to read which. */}
      <UploadProgress step={step} message={pending ? undefined : state.message} />

      <p className="text-meta leading-5 text-muted">
        The citation is filled in automatically where it can be, and shows as
        unconfirmed until you check it. A scanned PDF is still added — you can
        cite it, but nothing here can read it.
      </p>

      <Button type="submit" disabled={pending || tooMany}>
        {pending ? <Spinner className="size-4 animate-spin" /> : null}
        {pending
          ? `Uploading ${fileNames.length > 1 ? `${fileNames.length} PDFs` : "PDF"}...`
          : fileNames.length > 1
            ? `Add ${fileNames.length} sources`
            : "Add source"}
      </Button>
    </form>
  );
}

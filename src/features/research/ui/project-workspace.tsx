"use client";

import { sectionTitleLabels } from "@/src/features/research/domain/section-text";
import { groupOutline, OPENING_TITLE, resolveDraftSelection } from "@/src/features/research/domain/outline-tree";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import { ResearchPhase } from "@prisma/client";
import { researchChatHref, type ProjectResearchChat } from "@/src/features/research/domain/chats";
import { getPhases } from "@/src/features/research/domain/phases";
import { phaseToPanel, readPanelSearch } from "@/src/features/research/domain/panel-param";
import { ResearchChatList } from "@/src/features/research/ui/research-chat-list";
import { ResearchChat, type ResearchChatProps } from "@/src/features/research/ui/research-chat";
import {
  ContextPanelToggle, ProjectContextPanel, ProjectContextProvider, useResearchContextPanel, type ProjectContextData,
} from "@/src/features/research/ui/project-context-panel";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

type ProjectNavigation = {
  id: string;
  title: string;
  meta: string;
  details: string[];
  phase: ResearchPhase;
  archived: boolean;
};

/** The Draft tab's sections, as the project column lists them. */
export type DraftNavigation = {
  /** Chapters and their parts, in outline order. A chapter's `words` is 0. */
  sections: { id: string; parentId: string | null; title: string; words: number; wordTarget: number | null }[];
  /** The student's words across the paper. AI text is never counted. */
  paperWords: number;
  /** The sum of the chapters that have a target; null when none do. */
  paperTarget: number | null;
};

const numberFormat = new Intl.NumberFormat("en-US");
const columnLabel = "px-1.5 pb-1.5 text-label font-medium text-faint";

function DraftSections({ draft, sectionHref, outlineHref, activeSectionId, onNavigate }: {
  draft: DraftNavigation;
  sectionHref: (id: string) => string;
  outlineHref: string;
  activeSectionId: string | null;
  onNavigate?: () => void;
}) {
  const percent = draft.paperTarget ? Math.min(100, (draft.paperWords / draft.paperTarget) * 100) : 0;
  // Parts, grouped under their chapters; a chapter is a heading, not a link.
  // Two parts with one title read as the same link; number them by their place
  // in the outline. Display only: the stored titles stay as written.
  const groups = groupOutline(draft.sections.map((section, order) => ({ ...section, order })));
  const shown = (title: string) => title === OPENING_TITLE ? "Opening" : title;
  // Numbered within each chapter, since the chapter heading sits above them.
  const labels = new Map(groups.flatMap(({ parts }) => [
    ...sectionTitleLabels(parts.map((part) => ({ id: part.id, title: shown(part.title) }))),
  ]));
  return (
    <>
      <nav aria-label="Sections" className="flex flex-col gap-px">
        <h3 className={columnLabel}>Sections</h3>
        {groups.map(({ chapter, parts }) => (
          <div key={chapter.id} className="flex flex-col gap-px pb-1.5">
            <p className="truncate px-1.5 pt-1 text-meta font-medium text-foreground">{chapter.title}</p>
            {parts.length === 0 ? (
              <Link href={sectionHref(chapter.id)} scroll={false} onNavigate={onNavigate}
                aria-current={chapter.id === activeSectionId ? "true" : undefined}
                className="flex min-h-[30px] items-center rounded-row py-1 pl-4 pr-1.5 text-meta text-faint transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=true]:bg-active">
                No parts yet
              </Link>
            ) : parts.map((section) => (
              <Link key={section.id} href={sectionHref(section.id)} scroll={false} onNavigate={onNavigate}
                aria-current={section.id === activeSectionId ? "true" : undefined}
                className="flex min-h-[30px] items-center gap-2 rounded-row py-1 pl-4 pr-1.5 text-ui text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=true]:bg-active aria-[current=true]:font-medium aria-[current=true]:text-foreground">
                <span className="min-w-0 flex-1 truncate">{labels.get(section.id) ?? shown(section.title)}</span>
                <span className="shrink-0 font-mono text-label text-faint">
                  {numberFormat.format(section.words)}w<span className="sr-only"> written</span>
                </span>
              </Link>
            ))}
          </div>
        ))}
        <Link href={outlineHref} onNavigate={onNavigate} aria-label="Add a chapter or part in Outline"
          className="flex min-h-[30px] items-center gap-1.5 rounded-row px-1.5 text-ui text-faint transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-3.5">
            <path d="M12 5v14M5 12h14" />
          </svg>
          Add a chapter or part
        </Link>
      </nav>
      <section aria-label="Paper word count" className="mt-auto space-y-1.5 rounded-panel border border-border p-3">
        <p className="flex justify-between gap-2 text-meta">
          <span className="text-faint">Paper</span>
          <span className="font-mono text-foreground">
            {numberFormat.format(draft.paperWords)}{draft.paperTarget ? ` / ${numberFormat.format(draft.paperTarget)}` : ""} words
          </span>
        </p>
        {draft.paperTarget ? (
          <div className="h-1 overflow-hidden rounded-full bg-border-strong">
            <div className="h-full bg-foreground" style={{ width: percent + "%" }} />
          </div>
        ) : null}
        <p className="text-label text-faint">Your words only. AI text is not counted.</p>
      </section>
    </>
  );
}

function ProjectColumn({ project, phase, phaseHref, chats, activeSessionId, nextStep, draft, sectionHref, activeSectionId, onNavigate, onRename, onDelete }: {
  project: ProjectNavigation;
  phase: ResearchPhase | null;
  phaseHref: (phase: ResearchPhase) => string;
  chats: ProjectResearchChat[];
  activeSessionId?: string;
  nextStep?: { message: string; href: string; label: string } | null;
  draft?: DraftNavigation;
  sectionHref: (id: string) => string;
  activeSectionId: string | null;
  onNavigate?: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  const guidanceId = useId();
  const [showGuidance, setShowGuidance] = useState(false);
  const phases = getPhases();
  const currentIndex = phases.findIndex((item) => item.phase === project.phase);
  const drafting = phase === ResearchPhase.DRAFT && draft !== undefined && draft.sections.length > 0;

  return (
    <div className="flex min-h-full min-w-0 flex-col gap-[18px]">
      <Link href="/research" onNavigate={onNavigate}
        className="inline-flex items-center gap-1 self-start px-1.5 text-meta text-faint transition-colors hover:text-foreground">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="size-3">
          <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        All projects
      </Link>

      <header className="space-y-1 px-1.5">
        <h2 className="wrap-anywhere text-[15px] font-semibold leading-tight text-foreground">{project.title}</h2>
        <p className="wrap-anywhere text-meta text-faint">{project.meta}</p>
        {project.archived ? <Badge size="sm">Archived</Badge> : null}
        {project.details.length ? (
          <details className="text-meta text-faint">
            <summary className="cursor-pointer underline-offset-4 hover:text-foreground hover:underline">Project details</summary>
            <p className="mt-1 wrap-anywhere">{project.details.join(" · ")}</p>
          </details>
        ) : null}
        {phase ? (
          <Link href={researchChatHref(project.id, activeSessionId)} onNavigate={onNavigate}
            className="inline-block pt-1 text-meta text-muted underline decoration-border-stronger underline-offset-4 hover:text-foreground">
            Back to chat
          </Link>
        ) : null}
      </header>

      <nav aria-label="Project phases" className="flex flex-col gap-px">
        <h3 className={columnLabel}>Phases</h3>
        {phases.map((item, index) => {
          const current = project.phase === item.phase;
          return (
            <div key={item.phase}>
              <div className={"flex min-h-[30px] items-center rounded-row transition-colors " +
                (phase === item.phase ? "bg-active" : "hover:bg-surface-2")}>
                <Link href={phaseHref(item.phase)} onNavigate={onNavigate}
                  aria-current={phase === item.phase ? "page" : undefined}
                  className="flex min-h-[30px] min-w-0 flex-1 items-center gap-2 rounded-row px-1.5 text-ui text-muted focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:font-medium aria-[current=page]:text-foreground">
                  <span aria-hidden="true" className="w-3.5 shrink-0 font-mono text-label text-faint">{index + 1}</span>
                  <span className="truncate">{item.label}</span>
                </Link>
                {current ? (
                  <button type="button" aria-label={"Current project phase: " + item.label}
                    aria-expanded={showGuidance} aria-controls={guidanceId} aria-describedby={guidanceId}
                    onFocus={(event) => {
                      if (event.currentTarget.matches(":focus-visible")) setShowGuidance(true);
                    }}
                    onClick={() => setShowGuidance((shown) => !shown)}
                    className="inline-flex h-[30px] shrink-0 items-center gap-0.5 rounded-row px-1.5 text-label text-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                    Current
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                      className={showGuidance ? "size-3 rotate-180" : "size-3"}>
                      <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                ) : index < currentIndex ? (
                  <span className="shrink-0 px-1.5 text-label text-faint">Done</span>
                ) : null}
              </div>
              {current ? (
                <p id={guidanceId} hidden={!showGuidance} className="px-1.5 pb-2 pl-7 pt-1 text-meta text-faint">{item.nextStep}</p>
              ) : null}
            </div>
          );
        })}
      </nav>

      {drafting ? (
        <DraftSections draft={draft} sectionHref={sectionHref} activeSectionId={activeSectionId}
          outlineHref={phaseHref(ResearchPhase.OUTLINE)} onNavigate={onNavigate} />
      ) : (
        <>
          <ResearchChatList projectId={project.id} chats={chats} activeSessionId={activeSessionId}
            onNavigate={onNavigate} onRename={onRename} onDelete={onDelete} />

          {nextStep ? (
            <section aria-label="Next step" className="mt-auto space-y-1 rounded-panel border border-border p-3">
              <h3 className="text-label text-faint">Next step</h3>
              <p className="wrap-anywhere text-ui text-foreground">{nextStep.message}</p>
              <Link href={nextStep.href} onNavigate={onNavigate}
                className="inline-block text-meta text-muted underline decoration-border-stronger underline-offset-4 hover:text-foreground">
                {nextStep.label}
              </Link>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

type ProjectWorkspaceProps = {
  project: ProjectNavigation;
  panels: Record<ResearchPhase, ReactNode>;
  chat: Omit<ResearchChatProps, "projectId" | "projectTitle" | "title" | "onChatCreated">;
  chats: ProjectResearchChat[];
  nextStep?: { message: string; href: string; label: string } | null;
  context?: ProjectContextData;
  draft?: DraftNavigation;
};

export function ProjectWorkspace(props: ProjectWorkspaceProps) {
  const workspace = <ProjectWorkspaceBody {...props} />;
  return props.context ? (
    <ProjectContextProvider key={props.context.userId} userId={props.context.userId}>{workspace}</ProjectContextProvider>
  ) : workspace;
}

function ProjectWorkspaceBody({ project, panels, chat, chats, nextStep, context, draft }: ProjectWorkspaceProps) {
  const params = useSearchParams();
  const path = usePathname();
  const contextPanel = useResearchContextPanel();
  const contextDocked = Boolean(contextPanel?.open && contextPanel.docked);
  const drawerId = useId();
  const location = path + "?" + params.toString();
  const [drawerLocation, setDrawerLocation] = useState<string | null>(null);
  const [localChats, setLocalChats] = useState({ original: chats, rows: chats, createdId: undefined as string | undefined });
  if (localChats.original !== chats) setLocalChats({ original: chats, rows: chats, createdId: undefined });
  const drawerOpen = drawerLocation === location;
  if (drawerLocation && !drawerOpen) setDrawerLocation(null);

  useEffect(() => {
    if (!drawerOpen) return;
    const wide = window.matchMedia?.("(min-width: 64rem)");
    const closeOnDesktop = () => {
      if (wide?.matches) setDrawerLocation(null);
    };
    wide?.addEventListener("change", closeOnDesktop);
    return () => wide?.removeEventListener("change", closeOnDesktop);
  }, [drawerOpen]);

  const panelTab = readPanelSearch(params);
  const phase = getPhases().find((item) => phaseToPanel(item.phase) === panelTab)?.phase ?? null;
  const activeSessionId = params.get("chat") ?? localChats.createdId;
  const activeChat = localChats.rows.find(({ id }) => id === activeSessionId);
  const activeSectionId = draft
    ? resolveDraftSelection(draft.sections.map((section, order) => ({ ...section, order })), params.get("section"))?.id ?? null
    : null;
  const columnProps = {
    project, phase, chats: localChats.rows, nextStep, activeSessionId, draft, activeSectionId,
    sectionHref: (id: string) => path + "?panel=draft&section=" + encodeURIComponent(id),
    onRename: (id: string, title: string) => setLocalChats((current) => ({
      ...current, rows: current.rows.map((row) => row.id === id ? { ...row, title } : row),
    })),
    onDelete: (id: string) => setLocalChats((current) => ({
      ...current, rows: current.rows.filter((row) => row.id !== id),
      createdId: current.createdId === id ? undefined : current.createdId,
    })),
    phaseHref: (next: ResearchPhase) => {
      const query = new URLSearchParams(params.toString());
      query.delete("tab");
      query.delete("source");
      query.set("panel", phaseToPanel(next));
      query.delete("ask");
      query.delete("find");
      query.delete("upload");
      query.delete("mode");
      return path + "?" + query;
    },
  };
  const closeDrawer = () => setDrawerLocation(null);

  const chatTitle = activeChat?.title ?? "New chat";
  const phaseLabel = phase ? getPhases().find((item) => item.phase === phase)?.label : null;

  return (
    <div className="min-w-0 lg:-mx-8 lg:-my-8 lg:grid lg:min-h-dvh lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside aria-label="Project" className="hidden w-60 shrink-0 self-start border-r border-border px-3 py-4 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:overflow-y-auto">
        <ProjectColumn {...columnProps} />
      </aside>

      <div ref={contextPanel?.measureDock} className="flex min-w-0">
        {/* The dock leaves 36rem for this column, including two 0.5rem gutters. */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className={"sticky top-0 z-10 -mx-6 mb-4 flex min-h-[52px] min-w-0 items-center gap-2.5 border-b border-border bg-background px-6 lg:mx-0 lg:mb-0" +
            (contextDocked ? " lg:px-4" : " lg:px-5")}>
            <Button size="sm" variant="secondary" className="lg:hidden" aria-haspopup="dialog" aria-expanded={drawerOpen}
              aria-controls={drawerOpen ? drawerId : undefined} onClick={() => setDrawerLocation(location)}>
              Project menu
            </Button>
            {phase === null ? (
              <h1 className="min-w-0 flex-1 truncate text-reading font-medium text-foreground">{chatTitle}</h1>
            ) : (
              <p className="min-w-0 flex-1 truncate text-reading font-medium text-foreground">
                {phaseLabel}
                <Link href={researchChatHref(project.id, activeSessionId)}
                  className="ml-3 text-meta font-normal text-muted underline decoration-border-stronger underline-offset-4 hover:text-foreground lg:hidden">
                  Back to chat
                </Link>
              </p>
            )}
            {phase === null ? (
              <span className="hidden h-[26px] shrink-0 items-center gap-1.5 rounded-full border border-border-strong px-2.5 text-meta text-muted sm:flex">
                <span aria-hidden="true" className={"size-[7px] rounded-full " + (chat.sourceCount ? "bg-foreground" : "border-[1.5px] border-faint")} />
                {chat.sourceCount
                  ? `Using your ${chat.sourceCount} ${chat.sourceCount === 1 ? "source" : "sources"}`
                  : "No source cards yet"}
              </span>
            ) : null}
            {context && <ContextPanelToggle />}
          </header>

          <div className={"min-w-0 flex-1" + (contextDocked ? " lg:px-4" : " lg:px-7")}>
            <div id="research-chat" hidden={phase !== null} className="min-w-0 scroll-mt-16">
              <ResearchChat key={chat.sessionId ?? chat.launchToken ?? "new"} {...chat}
                projectId={project.id} projectTitle={project.title} title={activeChat?.title}
                onChatCreated={(row) => setLocalChats((current) => ({
                  ...current, createdId: row.id, rows: [row, ...current.rows.filter(({ id }) => id !== row.id)],
                }))} />
            </div>
            {/* Keep editors mounted when switching views so local drafts survive. */}
            {getPhases().map((item) => (
              <section key={item.phase} aria-label={item.label} hidden={item.phase !== phase} className="min-w-0 py-6">
                <h1 className="sr-only">{item.label} · {project.title}</h1>
                {panels[item.phase]}
              </section>
            ))}
          </div>
        </div>
        {context && <ProjectContextPanel data={context} />}
      </div>

      <Dialog id={drawerId} variant="drawer" open={drawerOpen} title="Project workspace" onClose={closeDrawer}>
        <div className="mb-3 flex justify-end">
          <Button size="sm" variant="ghost" onClick={closeDrawer}>Close project menu</Button>
        </div>
        <ProjectColumn {...columnProps} onNavigate={closeDrawer} />
      </Dialog>
    </div>
  );
}

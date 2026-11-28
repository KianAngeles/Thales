"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { ResearchPhase } from "@prisma/client";
import { researchChatHref, type ProjectResearchChat } from "@/src/features/research/domain/chats";
import { getPhases, parsePhaseParam, toPhaseParam } from "@/src/features/research/domain/phases";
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

function ProjectColumn({ project, phase, phaseHref, chats, activeSessionId, nextStep, onNavigate, onRename, onDelete }: {
  project: ProjectNavigation;
  phase: ResearchPhase | null;
  phaseHref: (phase: ResearchPhase) => string;
  chats: ProjectResearchChat[];
  activeSessionId?: string;
  nextStep?: { message: string; href: string; label: string } | null;
  onNavigate?: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  const guidanceId = useId();
  const [showGuidance, setShowGuidance] = useState(false);

  return (
    <div className="min-w-0 space-y-5">
      <header className="space-y-2">
        <Link href="/research" onNavigate={onNavigate} className="inline-flex text-sm font-medium text-primary underline-offset-4 hover:underline">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="mr-1 size-4">
            <path d="m14 6-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Research
        </Link>
        <h2 className="wrap-anywhere font-serif text-xl leading-tight text-foreground">{project.title}</h2>
        <p className="wrap-anywhere text-xs leading-5 text-muted">{project.meta}</p>
        {phase ? (
          <Link href={researchChatHref(project.id, activeSessionId)} onNavigate={onNavigate}
            className="block text-sm font-medium text-primary underline-offset-4 hover:underline">
            Back to chat
          </Link>
        ) : null}
        {project.archived ? <Badge size="sm" tone="warning">Archived</Badge> : null}
        {project.details.length ? (
          <details className="text-xs text-muted">
            <summary className="cursor-pointer underline-offset-4 hover:underline">Project details</summary>
            <p className="mt-1.5 wrap-anywhere">{project.details.join(" · ")}</p>
          </details>
        ) : null}
      </header>

      <nav aria-label="Project phases" className="space-y-1">
        <h3 className="px-2 text-xs font-semibold text-muted">Workspace</h3>
        {getPhases().map((item) => (
          <div key={item.phase}>
            <div className="flex items-center gap-1">
              <Link href={phaseHref(item.phase)} onNavigate={onNavigate}
                aria-current={phase === item.phase ? "page" : undefined}
                className="flex min-h-9 min-w-0 flex-1 items-center rounded-xl px-2 py-1.5 text-sm hover:bg-surface-strong focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-primary/10 aria-[current=page]:font-semibold">
                {item.label}
              </Link>
              {project.phase === item.phase ? (
                <button type="button" aria-label={"Current project phase: " + item.label}
                  aria-expanded={showGuidance} aria-controls={guidanceId} aria-describedby={guidanceId}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) setShowGuidance(true);
                  }}
                  onClick={() => setShowGuidance((shown) => !shown)}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl px-2 text-xs font-medium text-primary hover:bg-surface-strong focus-visible:outline-2 focus-visible:outline-ring">
                  Current
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                    className={showGuidance ? "size-3 rotate-180" : "size-3"}>
                    <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              ) : null}
            </div>
            {project.phase === item.phase ? (
              <p id={guidanceId} hidden={!showGuidance} className="px-2 pb-2 pt-1 text-xs leading-5 text-muted">{item.nextStep}</p>
            ) : null}
          </div>
        ))}
      </nav>

      <ResearchChatList projectId={project.id} chats={chats} activeSessionId={activeSessionId}
        onNavigate={onNavigate} onRename={onRename} onDelete={onDelete} />

      {nextStep ? (
        <section aria-label="Next step" className="space-y-1.5 rounded-2xl border border-border bg-surface px-3 py-2.5 text-sm">
          <h3 className="text-xs font-semibold text-muted">Next step</h3>
          <p className="wrap-anywhere leading-5">{nextStep.message}</p>
          <Link href={nextStep.href} onNavigate={onNavigate} className="inline-block font-medium text-primary underline-offset-4 hover:underline">
            {nextStep.label}
          </Link>
        </section>
      ) : null}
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
};

export function ProjectWorkspace(props: ProjectWorkspaceProps) {
  const workspace = <ProjectWorkspaceBody {...props} />;
  return props.context ? (
    <ProjectContextProvider key={props.context.userId} userId={props.context.userId}>{workspace}</ProjectContextProvider>
  ) : workspace;
}

function ProjectWorkspaceBody({ project, panels, chat, chats, nextStep, context }: ProjectWorkspaceProps) {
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

  const tabs = params.getAll("tab");
  const phase = tabs.length ? parsePhaseParam(tabs.length === 1 ? tabs[0] : tabs) : null;
  const activeSessionId = params.get("chat") ?? localChats.createdId;
  const activeChat = localChats.rows.find(({ id }) => id === activeSessionId);
  const columnProps = {
    project, phase, chats: localChats.rows, nextStep, activeSessionId,
    onRename: (id: string, title: string) => setLocalChats((current) => ({
      ...current, rows: current.rows.map((row) => row.id === id ? { ...row, title } : row),
    })),
    onDelete: (id: string) => setLocalChats((current) => ({
      ...current, rows: current.rows.filter((row) => row.id !== id),
      createdId: current.createdId === id ? undefined : current.createdId,
    })),
    phaseHref: (next: ResearchPhase) => {
      const query = new URLSearchParams(params.toString());
      query.set("tab", toPhaseParam(next));
      query.delete("ask");
      query.delete("find");
      query.delete("upload");
      query.delete("mode");
      return path + "?" + query;
    },
  };
  const closeDrawer = () => setDrawerLocation(null);

  return (
    <div className="min-w-0 lg:-mx-8 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside aria-label="Project" className="hidden w-60 shrink-0 self-start border-r border-border px-4 pb-6 lg:sticky lg:top-0 lg:block lg:max-h-dvh lg:overflow-y-auto lg:pt-2">
        <ProjectColumn {...columnProps} />
      </aside>

      <div ref={contextPanel?.measureDock} className="flex min-w-0">
        {/* The dock leaves 36rem for this column, including two 0.5rem gutters. */}
        <div className={"min-w-0 flex-1 lg:px-8" + (contextDocked ? " xl:px-2" : " xl:px-5 2xl:px-8")}>
          <header className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 lg:hidden">
              <Button size="sm" variant="secondary" aria-haspopup="dialog" aria-expanded={drawerOpen}
                aria-controls={drawerOpen ? drawerId : undefined} onClick={() => setDrawerLocation(location)}>
                Project menu
              </Button>
              {phase ? (
                <Link href={researchChatHref(project.id, activeSessionId)} className="text-sm font-medium text-primary">
                  Back to chat
                </Link>
              ) : null}
            </div>
            {context && <div className="ml-auto"><ContextPanelToggle /></div>}
          </header>

          <div id="research-chat" hidden={phase !== null} className="min-w-0 scroll-mt-4">
            <ResearchChat key={chat.sessionId ?? chat.launchToken ?? "new"} {...chat}
              projectId={project.id} projectTitle={project.title} title={activeChat?.title}
              onChatCreated={(row) => setLocalChats((current) => ({
                ...current, createdId: row.id, rows: [row, ...current.rows.filter(({ id }) => id !== row.id)],
              }))} />
          </div>
          {/* Keep editors mounted when switching views so local drafts survive. */}
          {getPhases().map((item) => (
            <section key={item.phase} aria-label={item.label} hidden={item.phase !== phase} className="min-w-0">
              <h1 className="sr-only">{item.label} · {project.title}</h1>
              {panels[item.phase]}
            </section>
          ))}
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

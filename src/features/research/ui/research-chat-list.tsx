"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { researchChatHref, type ProjectResearchChat } from "@/src/features/research/domain/chats";
import {
  deleteStudyPartnerSessionAction,
  renameStudyPartnerSessionAction,
} from "@/src/features/study-partner/actions/study-partner";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { Menu, MenuItem } from "@/src/ui/menu";

const updatedDate = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

export function ResearchChatList({ projectId, chats, activeSessionId, onNavigate, onRename, onDelete }: {
  projectId: string;
  chats: ProjectResearchChat[];
  activeSessionId?: string;
  onNavigate?: () => void;
  onRename?: (id: string, title: string) => void;
  onDelete?: (id: string) => void;
}) {
  const headingId = useId();
  const router = useRouter();
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [deleting, setDeleting] = useState<ProjectResearchChat | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renaming || pending) return;
    const { id, title } = renaming;
    setError("");
    startTransition(async () => {
      try {
        const result = await renameStudyPartnerSessionAction(id, title, projectId);
        if (!result.success) {
          setError(result.message);
          return;
        }
        onRename?.(id, result.title);
        setRenaming(null);
        router.refresh();
      } catch {
        setError("Could not rename this chat. Try again.");
      }
    });
  }

  function remove() {
    if (pending || !deleting) return;
    const chat = deleting;
    setError("");
    startTransition(async () => {
      try {
        const result = await deleteStudyPartnerSessionAction(chat.id, projectId);
        if (!result.success) {
          setError(result.message);
          return;
        }
        setDeleting(null);
        onDelete?.(chat.id);
        if (chat.id === activeSessionId) {
          onNavigate?.();
          router.replace(researchChatHref(projectId), { scroll: false });
        } else {
          router.refresh();
        }
      } catch {
        setError("Could not delete this chat. Try again.");
      }
    });
  }

  function closeDelete() {
    if (pending) return;
    setDeleting(null);
    setError("");
  }

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-px">
      <div className="flex items-center justify-between gap-2 pb-1 pl-1.5">
        <h3 id={headingId} className="text-label font-medium text-faint">Project chats</h3>
        <Link href={researchChatHref(projectId)} onNavigate={onNavigate} aria-label="New chat" title="New chat"
          className="flex size-6 items-center justify-center rounded-row text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="size-[13px]">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </Link>
      </div>
      {error && !deleting ? <p role="alert" className="px-1.5 text-meta text-warning">{error}</p> : null}
      {chats.length ? (
        <ul className="flex flex-col gap-px">
          {chats.map((chat) => (
            <li key={chat.id}>
              {renaming?.id === chat.id ? (
                <form onSubmit={rename} className="space-y-2 p-1" onKeyDown={(event) => {
                  if (event.key === "Escape" && !pending) setRenaming(null);
                }}>
                  <Input aria-label="Conversation title" autoFocus required maxLength={120} disabled={pending}
                    value={renaming.title} className="h-9" onChange={(event) => setRenaming({ id: chat.id, title: event.target.value })} />
                  <div className="flex flex-wrap gap-1">
                    <Button type="submit" size="sm" disabled={pending}>Save</Button>
                    <Button variant="ghost" size="sm" disabled={pending} onClick={() => setRenaming(null)}>Cancel</Button>
                  </div>
                </form>
              ) : (
                <div className="flex min-w-0 items-center gap-1">
                  <Link href={researchChatHref(projectId, chat.id)} onNavigate={onNavigate} aria-current={chat.id === activeSessionId ? "page" : undefined}
                    title={`${chat.title} · ${chat.messageCount} ${chat.messageCount === 1 ? "message" : "messages"} · ${updatedDate.format(chat.updatedAt)}`}
                    className="min-w-0 flex-1 truncate rounded-row px-1.5 py-1.5 text-ui text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-active aria-[current=page]:font-medium aria-[current=page]:text-foreground">
                    {chat.title}
                  </Link>
                  <Menu triggerLabel={"More actions for " + chat.title} portal={!onNavigate}
                    triggerClassName="flex size-7 items-center justify-center rounded-row text-faint hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    trigger={<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-4">
                      <circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" />
                    </svg>}>
                    <MenuItem disabled={pending} onSelect={() => { setError(""); setRenaming({ id: chat.id, title: chat.title }); }}>Rename</MenuItem>
                    <MenuItem disabled={pending} tone="danger" onSelect={() => { setError(""); setDeleting(chat); }}>Delete</MenuItem>
                  </Menu>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="px-1.5 py-1 text-meta text-faint">Chats appear here after you send a message.</p>}
      <Dialog open={deleting !== null} onClose={closeDelete} title="Delete this chat?"
        description="The messages will be permanently deleted. This cannot be undone.">
        {error ? <p role="alert" className="mb-4 text-meta text-warning">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={closeDelete} disabled={pending}>Cancel</Button>
          <Button variant="danger" onClick={remove} disabled={pending}>{pending ? "Deleting…" : "Delete"}</Button>
        </div>
      </Dialog>
    </section>
  );
}

"use client";

import { startTransition, useActionState, useState } from "react";
import {
  addPartAction,
  addStandardPartsAction,
  type OutlineFormState,
} from "@/src/features/research/actions/outline";
import type { ChapterMenu } from "@/src/features/research/domain/template-parts";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { Menu, MenuItem, MenuSeparator } from "@/src/ui/menu";

// Adding parts to one chapter (piece 2a): "+ Add part" offers the chapter's
// template parts it does not have yet — Objectives among them, which is never
// created on its own — then a custom part; "Add standard parts" adds every
// missing starting part at once. Both are free: no AI call, so no cost line.

export function ChapterPartControls({
  projectId,
  chapterId,
  chapterTitle,
  menu,
}: {
  projectId: string;
  chapterId: string;
  chapterTitle: string;
  menu: ChapterMenu;
}) {
  const [partState, addPart, addingPart] = useActionState<OutlineFormState, FormData>(addPartAction, {});
  const [standardState, addStandard, addingStandard] = useActionState<OutlineFormState, FormData>(
    addStandardPartsAction,
    {},
  );
  const [naming, setNaming] = useState(false);

  function submitSlot(slot: string) {
    const data = new FormData();
    data.set("projectId", projectId);
    data.set("chapterId", chapterId);
    data.set("slot", slot);
    startTransition(() => addPart(data));
  }

  const message = partState.message ?? standardState.message;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Menu
          triggerLabel={`Add part to ${chapterTitle}`}
          align="start"
          triggerClassName="inline-flex h-9 items-center gap-1.5 rounded-control border border-border-strong px-3 text-ui text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:text-disabled"
          trigger={<span aria-hidden>{addingPart ? "Adding…" : "+ Add part"}</span>}
        >
          {menu.menu.map((part) => (
            <MenuItem key={part.slot} onSelect={() => submitSlot(part.slot)}>
              {part.title}
            </MenuItem>
          ))}
          {menu.menu.length > 0 ? <MenuSeparator /> : null}
          <MenuItem onSelect={() => setNaming(true)}>Custom part…</MenuItem>
        </Menu>

        {menu.missingStandard > 0 ? (
          <form action={addStandard}>
            <input type="hidden" name="projectId" value={projectId} />
            <input type="hidden" name="chapterId" value={chapterId} />
            <Button type="submit" variant="ghost" size="sm" disabled={addingStandard}>
              {addingStandard ? "Adding" : "Add standard parts"}
            </Button>
          </form>
        ) : null}
      </div>

      {message ? <p role="alert" className="text-meta leading-5 text-warning">{message}</p> : null}

      <Dialog open={naming} onClose={() => setNaming(false)} title={`Add a part to ${chapterTitle}`}>
        <form
          action={addPart}
          className="space-y-4"
          onSubmit={() => setNaming(false)}
        >
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="chapterId" value={chapterId} />
          <div className="space-y-1.5">
            <label htmlFor={`new-part-${chapterId}`} className="block text-ui font-semibold text-foreground">
              Title
            </label>
            <Input id={`new-part-${chapterId}`} name="title" required placeholder="Local Studies" />
          </div>
          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => setNaming(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={addingPart}>
              {addingPart ? "Adding" : "Add part"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

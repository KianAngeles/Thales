import { useCallback, useRef, useState, type DragEvent } from "react";

type UseFileDragAndDropOptions = {
  /**
   * Every file in the drop, in the order the browser reports them.
   *
   * All of them rather than the first, because the caller is the only thing
   * that knows how many it can take — the research source dialog accepts ten,
   * the document forms one. A hook that decided for them would silently
   * discard nine files on the way to a surface built to hold them.
   */
  onDropFiles: (files: File[]) => void;
};

function isFileDrag(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

export function useFileDragAndDrop({
  onDropFiles,
}: UseFileDragAndDropOptions) {
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragDepthRef = useRef(0);

  const onDragEnter = useCallback((event: DragEvent) => {
    if (!isFileDrag(event)) {
      return;
    }

    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingOver(true);
  }, []);

  const onDragOver = useCallback((event: DragEvent) => {
    if (!isFileDrag(event)) {
      return;
    }

    event.preventDefault();
  }, []);

  const onDragLeave = useCallback((event: DragEvent) => {
    if (!isFileDrag(event)) {
      return;
    }

    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);

    if (dragDepthRef.current === 0) {
      setIsDraggingOver(false);
    }
  }, []);

  const onDrop = useCallback(
    (event: DragEvent) => {
      if (!isFileDrag(event)) {
        return;
      }

      event.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingOver(false);

      const files = Array.from(event.dataTransfer?.files ?? []);

      if (files.length > 0) {
        onDropFiles(files);
      }
    },
    [onDropFiles],
  );

  return {
    isDraggingOver,
    dragHandlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
  };
}

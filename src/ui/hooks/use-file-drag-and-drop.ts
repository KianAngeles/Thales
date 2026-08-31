import { useCallback, useRef, useState, type DragEvent } from "react";

type UseFileDragAndDropOptions = {
  onDropFile: (file: File) => void;
};

function isFileDrag(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

export function useFileDragAndDrop({ onDropFile }: UseFileDragAndDropOptions) {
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

      const file = event.dataTransfer?.files?.[0];

      if (file) {
        onDropFile(file);
      }
    },
    [onDropFile],
  );

  return {
    isDraggingOver,
    dragHandlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
  };
}

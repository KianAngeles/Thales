"use client";

import { useFormStatus } from "react-dom";
import { deleteDocumentAction } from "@/app/_actions/documents";
import { Button } from "@/app/_components/ui/button";

function DeleteDocumentButton() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="danger" disabled={pending}>
      {pending ? "Deleting..." : "Delete document"}
    </Button>
  );
}

type DeleteDocumentFormProps = {
  documentId: string;
};

export function DeleteDocumentForm({
  documentId,
}: DeleteDocumentFormProps) {
  return (
    <form action={deleteDocumentAction}>
      <input type="hidden" name="documentId" value={documentId} />
      <DeleteDocumentButton />
    </form>
  );
}

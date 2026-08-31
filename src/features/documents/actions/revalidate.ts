import "server-only";

import { revalidatePath } from "next/cache";

/**
 * Every route that shows a document, invalidated together.
 *
 * Written twice — once in the document actions and once in the upload action —
 * because uploading a PDF and editing a document both change the same three
 * surfaces. Two copies of a cache-invalidation list is how one of them ends up
 * missing a route that was added later, and a stale page is a bug nobody
 * reports because it looks like the page simply has not changed.
 */
export function revalidateDocumentRoutes(documentId?: string) {
  revalidatePath("/documents");
  revalidatePath("/dashboard");

  if (documentId) {
    revalidatePath(`/documents/${documentId}`);
  }
}

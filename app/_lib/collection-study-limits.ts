// Kept apart from collection-grounding.ts so the client can read them: that
// module reaches Prisma and the PDF extractor, and importing a constant from
// it would pull all of that into the browser bundle.

/** Beyond this, one action would download and extract too much in one request. */
export const MAX_COLLECTION_DOCUMENTS = 12;

/** A "collection" quiz drawn from one document is just a document quiz. */
export const MIN_COLLECTION_DOCUMENTS = 2;

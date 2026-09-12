import "server-only";

export const maxStudyPartnerRequestBytes = 64 * 1024;

export type StudyPartnerRequestBody =
  | { tooLarge: true; value: null }
  | { tooLarge: false; value: unknown };

/**
 * Reads JSON through a byte ceiling instead of letting request.json allocate
 * up to the app-wide 20 MB limit. Content-Length is only an early shortcut;
 * the streamed count is authoritative for chunked or forged requests.
 */
export async function readStudyPartnerRequestBody(
  request: Request,
): Promise<StudyPartnerRequestBody> {
  const contentLength = request.headers.get("content-length");
  const declaredLength = contentLength === null ? null : Number(contentLength);

  if (
    declaredLength !== null &&
    Number.isFinite(declaredLength) &&
    declaredLength > maxStudyPartnerRequestBytes
  ) {
    return { tooLarge: true, value: null };
  }

  if (!request.body) {
    return { tooLarge: false, value: null };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    byteLength += value.byteLength;

    if (byteLength > maxStudyPartnerRequestBytes) {
      await reader.cancel("Study Partner request body exceeded its limit").catch(
        () => undefined,
      );
      return { tooLarge: true, value: null };
    }

    chunks.push(value);
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return {
      tooLarge: false,
      value: JSON.parse(new TextDecoder().decode(bytes)) as unknown,
    };
  } catch {
    return { tooLarge: false, value: null };
  }
}

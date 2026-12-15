// How a paper is named in the chat prompt: the "Also in this project" list
// (`label`) and a stored citation written into history (`cite`).
//
// Pure, and shared: the history rewriting reuses `cite`.

export type LabelledSource = {
  title: string;
  firstAuthorFamily: string | null;
  year: number | null;
};

const LABEL_MAX_LENGTH = 80;
const CITE_TITLE_MAX_LENGTH = 30;

function authorYear(source: LabelledSource): string {
  return [source.firstAuthorFamily?.trim(), source.year ? String(source.year) : null]
    .filter((part): part is string => Boolean(part))
    .join(" ");
}

/** `Author Year · title`, parts omitted when missing, cut to 80 characters. */
export function chatSourceLabel(source: LabelledSource): string {
  const title = source.title.trim().replace(/\s+/g, " ");
  const label = [authorYear(source), title].filter((part) => part.length > 0).join(" · ");

  return label.length > LABEL_MAX_LENGTH ? `${label.slice(0, LABEL_MAX_LENGTH - 1).trimEnd()}…` : label;
}

/**
 * `(Okano 2019)`. With no author, `(Title words… 2019)`: the title cut on a
 * word boundary to at most 30 characters, "…" only when it was cut.
 */
export function chatSourceCite(source: LabelledSource): string {
  const family = source.firstAuthorFamily?.trim();

  if (family) {
    return `(${authorYear(source)})`;
  }

  const title = source.title.trim().replace(/\s+/g, " ");
  let shown = title;

  if (title.length > CITE_TITLE_MAX_LENGTH) {
    const head = title.slice(0, CITE_TITLE_MAX_LENGTH + 1);
    // Cut at the last space within reach; one unbroken word is cut hard.
    const space = head.lastIndexOf(" ");
    shown = `${(space > 0 ? head.slice(0, space) : title.slice(0, CITE_TITLE_MAX_LENGTH)).trimEnd()}…`;
  }

  return `(${[shown, source.year ? String(source.year) : null].filter(Boolean).join(" ") || "Untitled"})`;
}

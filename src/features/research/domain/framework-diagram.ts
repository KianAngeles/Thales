// The Conceptual Framework diagram (research piece 2b; docs/superpowers/specs/
// 2026-12-04-research-chat-workspace-design.md §2, "Conceptual Framework").
//
// Structured output from the same Structure or Draft run that writes the
// part's AI text — no extra call, no extra cost — stored in aiDiagram beside
// it and read only through `readFrameworkDiagram`. Defensive because it is
// model output: citation markers are stripped (a diagram label cites nothing),
// labels and box sizes are capped, and a diagram missing a required box, or of
// a kind the part did not ask for, reads as no diagram at all. Pure.

export type FrameworkDiagram =
  | { kind: "ipo"; input: string[]; process: string[]; output: string[] }
  | { kind: "variables"; independent: string[]; dependent: string[]; moderating: string[] };

export const MAX_DIAGRAM_ITEMS = 6;
export const MAX_DIAGRAM_LABEL = 80;

/** `[S1]`, `[ s2 ]`, `[@sourceId]`: a citation in any form the prompt or store uses. */
const MARKER = /\[\s*(?:S\d+|@[^\]\s]*)\s*\]/gi;

function labels(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.replace(MARKER, " ").replace(/\s+/g, " ").trim().slice(0, MAX_DIAGRAM_LABEL).trim())
    .filter((entry) => entry.length > 0)
    .slice(0, MAX_DIAGRAM_ITEMS);
}

/** The stored or returned diagram, or null when it is not a usable one of `kind`. */
export function readFrameworkDiagram(value: unknown, kind: "ipo" | "variables"): FrameworkDiagram | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;

  if (record.kind !== kind) {
    return null;
  }

  if (kind === "ipo") {
    const diagram = { kind, input: labels(record.input), process: labels(record.process), output: labels(record.output) };
    return diagram.input.length && diagram.process.length && diagram.output.length ? diagram : null;
  }

  const diagram = {
    kind,
    independent: labels(record.independent),
    dependent: labels(record.dependent),
    moderating: labels(record.moderating),
  };
  return diagram.independent.length && diagram.dependent.length ? diagram : null;
}

/** The boxes of a diagram, in reading order, with their headings. */
export function diagramBoxes(diagram: FrameworkDiagram): { title: string; items: string[] }[] {
  return diagram.kind === "ipo"
    ? [
        { title: "Input", items: diagram.input },
        { title: "Process", items: diagram.process },
        { title: "Output", items: diagram.output },
      ]
    : [
        { title: "Independent variables", items: diagram.independent },
        { title: "Dependent variables", items: diagram.dependent },
        ...(diagram.moderating.length ? [{ title: "Moderating variables", items: diagram.moderating }] : []),
      ];
}

/** The diagram as plain text, one box per line, for copying into a paper. */
export function diagramAsText(diagram: FrameworkDiagram): string {
  return diagramBoxes(diagram).map((box) => `${box.title}: ${box.items.join("; ")}`).join("\n");
}

/** What the prompt asks the model to return for each diagram kind. */
export const DIAGRAM_REQUEST: Record<"ipo" | "variables", string> = {
  ipo: 'Also return "diagram": {"kind":"ipo","input":[…],"process":[…],"output":[…]}',
  variables: 'Also return "diagram": {"kind":"variables","independent":[…],"dependent":[…],"moderating":[…]}',
};

export const DIAGRAM_RULE =
  "Diagram labels are short noun phrases, no citations, and use the student's variables when given.";

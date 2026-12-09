import { scholarSearchLengths } from "./scholar";

// The no-sources card's suggested search ("Find papers on …"). The student's own
// words come first: what they asked is what they want papers on. Leading
// question words and the question mark are stripped, since a paper search
// matches words, not questions. Too short or too long after that, the research
// question; with none, the title, cut at a word so the query stays readable.

const TITLE_QUERY_MAX = 120;

// One leading word at a time, repeated: "how does …", "what is …".
const QUESTION_WORD = /^(?:what|how|why|when|where|which|who|whom|whose|is|are|was|were|do|does|did|can|could|should|would|will|may|might)\b[\s,]*/i;

function stripQuestion(message: string) {
  let text = message.trim().replace(/\s+/g, " ");
  for (let previous = ""; previous !== text;) {
    previous = text;
    text = text.replace(QUESTION_WORD, "");
  }
  return text.replace(/[\s?!.]+$/, "").trim();
}

function cutAtWord(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : text.slice(0, max)).trim();
}

export function suggestSearchQuery(message: string, project: { title: string; researchQuestion?: string | null }) {
  const { min, max } = scholarSearchLengths.query;
  const own = stripQuestion(message);
  if (own.length >= min && own.length <= max) return own;
  const question = project.researchQuestion?.trim();
  if (question) return question.slice(0, max);
  return cutAtWord(project.title.trim(), TITLE_QUERY_MAX);
}

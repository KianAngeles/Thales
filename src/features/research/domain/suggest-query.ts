import { scholarSearchLengths } from "./scholar";

// The no-sources card's suggested search ("Find papers on …"). The student's own
// words come first: what they asked is what they want papers on. Leading
// question words and the question mark are stripped, since a paper search
// matches words, not questions. When what is left is not a topic (too short or
// too long, a greeting or small talk, fewer than 2 meaningful words), the
// research question; with none, the title, cut at a word so it stays readable.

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

// Words that carry no topic: greetings, small talk, and the glue between
// words. A message made only of these, plus one real word at most, is not a
// search ("hello", "thanks!", "can you help me", "caffeine").
const NOT_A_TOPIC = new Set([
  // greetings and small talk
  "hello", "hi", "hey", "hiya", "yo", "greetings", "good", "morning", "afternoon", "evening", "night",
  "thanks", "thank", "thx", "ty", "cheers", "ok", "okay", "k", "yes", "yeah", "yep", "no", "nope", "sure",
  "cool", "great", "nice", "awesome", "fine", "bye", "goodbye", "test", "testing", "help", "please", "pls",
  "sorry", "hmm", "um", "uh", "lol", "wow", "oh", "there", "again", "anything", "something", "stuff",
  // glue words
  "a", "an", "the", "of", "and", "or", "but", "to", "in", "on", "for", "with", "at", "by", "from", "about",
  "it", "its", "this", "that", "these", "those", "i", "me", "my", "you", "your", "we", "us", "our",
  "they", "them", "he", "she", "be", "been", "am", "so", "very", "just", "much", "some", "any", "out",
  "up", "get", "give", "tell", "know", "want", "need", "like", "let", "lets", "s",
]);

/** The words in a message that could name a topic. */
function meaningfulWords(text: string) {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? [])
    .map((word) => word.replace(/['’]s$/, ""))
    .filter((word) => !NOT_A_TOPIC.has(word));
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
  if (own.length >= min && own.length <= max && meaningfulWords(own).length >= 2) return own;
  const question = project.researchQuestion?.trim();
  if (question) return question.slice(0, max);
  return cutAtWord(project.title.trim(), TITLE_QUERY_MAX);
}

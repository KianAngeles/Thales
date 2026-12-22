// How a paper search is run, by meaning or by keywords, and which keywords it
// uses. Plain text rules: no AI call, so the client can import them too.

const WORD = /[\p{L}\p{N}]+(?:[-\/'’][\p{L}\p{N}]+)*/gu;
const QUESTION_START = /^(?:what|how|why|when|where|which|who|whom|whose|is|are|was|were|do|does|did|can|could|should|would|will|may|might|has|have|paano|ano|bakit)\b/i;

// Words that say nothing about the topic (English and some Filipino).
const DROP = new Set(("a an the of and or not but to in on for with at by from about as into onto than then between among amongst across within without during after before over under through versus vs via per is are was were be been being am do does did done can could should would will may might must shall has have had having there here it its this that these those they them their we us our you your i me my he she his her who whom whose which what when where why how if whether while because so such more most less least very well much many some any all each every both other others new studies research paper papers article articles review analysis investigation investigating exploring examining understanding toward towards using use used uses user effect effects affect affects affected effective effectiveness impact impacts impacted influence influences influenced influencing role relationship relationships relation relations related association associations associated correlation correlations correlate link links linked factor factors cause causes caused lead leads changes compare compared comparison comparative difference differences differ level levels rates number amount daily hours hour frequency significant significantly case based approach start ang ng sa mga ay para paano ano bakit kung epekto nakakaapekto find show looking please i'm").split(" "));
// Who was studied: the first words to leave out when a search needs widening.
const PEOPLE = new Set("student students pupil pupils learner learners teenager teenagers teen teens adolescent adolescents youth children child adults adult people person senior high school college university undergraduate undergraduates grade philippines filipino".split(" "));

// Composed form (NFC), so an accent typed as its own mark doesn't split a word.
const wordsIn = (text: string): string[] => text.normalize("NFC").match(WORD) ?? [];
const withoutPeople = (words: string[]) => words.filter((word) => !PEOPLE.has(word.toLowerCase()));

// Quotes and capital AND, OR, NOT mean the student is steering the search.
// In all-capitals text the capitals say nothing, so only quotes count there.
const isSteered = (query: string) =>
  /["“”]/.test(query) || (/\p{Ll}/u.test(query) && /\b(?:AND|OR|NOT)\b/.test(query));

export function searchesByMeaning(query: string): boolean {
  return wordsIn(query).length > 3 && !isSteered(query);
}

export function looksLikeTitle(query: string): boolean {
  return searchesByMeaning(query) && !query.includes("?") && !QUESTION_START.test(query.trim());
}

/** The words that name the topic, at most 8; none when there are too few. */
function topicWords(query: string): string[] {
  if (wordsIn(query).length <= 3) return [];
  // A one-word label before a colon is a project's name, not its topic.
  const colon = query.indexOf(":");
  const named = colon >= 0 && !query.slice(0, colon).trim().includes(" ");
  const seen = new Set<string>();
  const words: string[] = [];
  for (const found of wordsIn(named ? query.slice(colon + 1) : query)) {
    const word = found.replace(/['’]s$/i, "");
    const key = word.toLowerCase().replace("’", "'");
    // A lone capital can be a name ("Vitamin D"), except the words A and I.
    if (word.length === 1 && !/^(?![AI])\p{Lu}$/u.test(word)) continue;
    // Negated words ("don't", "doesn’t") are filler too.
    if (/n['’]t$/.test(key) || DROP.has(key) || seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return words.length < 2 ? [] : words.slice(0, 8);
}

/** Word lists to try in order; none when the text should be searched as typed. */
export function keywordSteps(query: string): string[][] {
  const all = topicWords(query);
  if (all.length === 0) return [];
  const steps = [all];
  const topic = withoutPeople(all);
  if (topic.length >= 2 && topic.length < all.length) steps.push(topic);
  const last = steps[steps.length - 1];
  if (last.length > 3) steps.push(last.slice(0, Math.max(3, last.length - 2)));
  return steps;
}

export function arxivKeywords(query: string): string[] {
  if (isSteered(query)) return [];
  const all = topicWords(query);
  const topic = withoutPeople(all);
  return (topic.length >= 2 ? topic : all).slice(0, 5);
}

/** Words joined by a hyphen or slash are searched as one phrase. */
export function toKeywordQuery(words: readonly string[]): string {
  return words.map((word) => (/[-\/]/.test(word) ? `"${word}"` : word)).join(" ");
}

const plainTitle = (title: string) =>
  title
    .normalize("NFC")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export function sameTitle(a: string, b: string): boolean {
  const first = plainTitle(a);
  return first !== "" && first === plainTitle(b);
}

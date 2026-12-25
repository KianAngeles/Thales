// How a paper search is run, by meaning or by keywords, and which keywords it
// uses. Plain text rules: no AI call, so the client can import them too.

const WORD = /[\p{L}\p{N}]+(?:[-\/'’][\p{L}\p{N}]+)*/gu;
const QUESTION_START = /^(?:what|how|why|when|where|which|who|whom|whose|is|are|was|were|do|does|did|can|could|should|would|will|may|might|has|have|paano|ano|bakit)\b/i;

// Words that say nothing about the topic (English and some Filipino).
const DROP = new Set(("a an the of and or not but to in on for with at by from about as into onto than then between among amongst across within without during after before over under through versus vs via per is are was were be been being am do does did done can could should would will may might must shall has have had having there here it its this that these those they them their we us our you your i me my he she his her who whom whose which what when where why how if whether while because so such more most less least very well much many some any all each every both other others new studies research paper papers article articles review analysis investigation investigating exploring examining understanding toward towards using use used uses user effect effects affect affects affected effective effectiveness impact impacts impacted influence influences influenced influencing role relationship relationships relation relations related association associations associated correlation correlations correlate link links linked factor factors cause causes caused lead leads changes compare compared comparison comparative difference differences differ level levels rates number amount daily hours hour frequency significant significantly case based approach start ang ng sa mga ay para paano ano bakit kung epekto nakakaapekto find show looking please i'm").split(" "));
// Typed in capitals, these name something: IT students, US schools, the WHO.
const ACRONYMS = new Set(["IT", "US", "WHO"]);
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
  const text = query.trim();
  // "WHO guidelines on ..." names the organisation; in all capitals it could be either.
  const asksSomething = QUESTION_START.test(text) && !(/^WHO\b/.test(text) && /\p{Ll}/u.test(text));
  return searchesByMeaning(query) && !query.includes("?") && !asksSomething;
}

/** Where the text after a one-word name and its colon starts ("PORAC-SDSS: ..."); 0 without one. */
function afterName(query: string): number {
  const colon = query.indexOf(":");
  return query.slice(0, Math.max(0, colon)).trim().includes(" ") ? 0 : colon + 1;
}

const withoutPossessive = (word: string) => word.replace(/['’]s$/i, "");
const keyOf = (word: string) => withoutPossessive(word).toLowerCase().replace("’", "'");

/** The words that name the topic, at most 8; none when there are too few. */
function topicWords(query: string, start = 0): string[] {
  if (wordsIn(query).length <= 3) return [];
  const mixedCase = /\p{Ll}/u.test(query);
  const seen = new Set<string>();
  const words: string[] = [];
  for (const found of wordsIn(query.slice(start))) {
    const word = withoutPossessive(found);
    const key = keyOf(word);
    // A lone capital can be a name ("Vitamin D"), except the words A and I.
    if (word.length === 1 && !/^(?![AI])\p{Lu}$/u.test(word)) continue;
    // Negated words ("don't", "doesn’t") are filler too.
    const filler = DROP.has(key) && !(mixedCase && ACRONYMS.has(word));
    if (/n['’]t$/.test(key) || filler || seen.has(key)) continue;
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
  // A name before a colon can be the topic ("Burnout: ..."), so only the last search leaves it out.
  const start = afterName(query);
  const name = wordsIn(query.slice(0, start)).map(keyOf);
  const rest = name.includes(keyOf(all[0]))
    ? withoutPeople(topicWords(query, start)).filter((word) => !name.includes(keyOf(word)))
    : last;
  const fewest = rest.slice(0, Math.max(3, rest.length - 2));
  if (fewest.length >= 3 && fewest.join(" ") !== last.join(" ")) steps.push(fewest);
  return steps;
}

export function arxivKeywords(query: string): string[] {
  if (isSteered(query)) return [];
  const all = topicWords(query, afterName(query));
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

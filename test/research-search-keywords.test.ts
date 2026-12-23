import { expect, it } from "vitest";
import {
  arxivKeywords,
  keywordSteps,
  looksLikeTitle,
  sameTitle,
  searchesByMeaning,
  toKeywordQuery,
} from "@/src/features/research/domain/search-keywords";

const joined = (query: string) => keywordSteps(query).map((words) => words.join(" "));

it.each([
  ["Does social media use affect how well college students sleep?",
    ["social media college students sleep", "social media sleep"]],
  ["Is there a relationship between daily hours of social media use and Go/No-Go performance among senior high school students?",
    ["social media Go/No-Go performance senior high school students", "social media Go/No-Go performance", "social media Go/No-Go"]],
  ["What are the effects of remote work on employee productivity?",
    ["remote work employee productivity", "remote work employee"]],
  ["PORAC-SDSS: A Spatial Decision Support System for Municipal Infrastructure Maintenance and Topographical Hazard Triage in Porac, Pampanga",
    ["PORAC-SDSS Spatial Decision Support System Municipal Infrastructure Maintenance", "Spatial Decision Support System Municipal Infrastructure"]],
  ["Cyberbullying: Its effects on the mental health of Filipino teenagers",
    ["Cyberbullying mental health Filipino teenagers", "Cyberbullying mental health"]],
  ["Epekto ng social media sa pagtulog ng mga estudyante",
    ["social media pagtulog estudyante", "social media pagtulog"]],
  ["How does climate change affect rice farming in the Philippines?",
    ["climate change rice farming Philippines", "climate change rice farming", "climate change rice"]],
  ["What are the study habits of nursing students?", ["study habits nursing students", "study habits nursing"]],
  ["Vitamin D and COVID-19 outcomes: a review", ["Vitamin D COVID-19 outcomes", "Vitamin D COVID-19"]],
  ["Students’ sleep and students' grades in grade 7", ["Students sleep grades grade", "sleep grades"]],
  ["Attention Is All You Need", ["Attention Need"]],
])("builds keywords for %s", (query, expected) => { expect(joined(query)).toEqual(expected); });

it("leaves short text and text with no topic words as typed", () => {
  for (const query of ["retrieval practice", "graph neural networks", "what is it about them", "Why?", "学生の睡眠と記憶に関する研究"]) {
    expect(keywordSteps(query)).toEqual([]);
  }
});

it("searches by meaning over 3 words, unless the student is steering the search", () => {
  expect(searchesByMeaning("social media sleep students")).toBe(true);
  expect(searchesByMeaning("social media sleep")).toBe(false);
  expect(searchesByMeaning('"study habits" AND recall in teens')).toBe(false);
  expect(searchesByMeaning("“study habits” of nursing students")).toBe(false);
  expect(searchesByMeaning("sleep and memory or attention")).toBe(true);
});

it("tells a title from a question", () => {
  expect(looksLikeTitle("Attention Is All You Need")).toBe(true);
  expect(looksLikeTitle("Teens plus heavy screen time equals ADHD")).toBe(true);
  expect(looksLikeTitle("How does screen time affect attention in teenagers")).toBe(false);
  expect(looksLikeTitle("Screen time and attention: is there a link?")).toBe(false);
  expect(looksLikeTitle("retrieval practice")).toBe(false);
  // The health organisation, not the question word.
  expect(looksLikeTitle("WHO guidelines on hand hygiene in health care")).toBe(true);
  expect(looksLikeTitle("Who benefits from hand hygiene in health care")).toBe(false);
  expect(looksLikeTitle("WHO BENEFITS FROM HAND HYGIENE IN HEALTH CARE")).toBe(false);
});

it("searches joined words as one phrase", () => {
  expect(toKeywordQuery(["social", "media", "Go/No-Go"])).toBe('social media "Go/No-Go"');
});

it("gives arXiv up to 5 topic words, and nothing for short text", () => {
  expect(arxivKeywords("How can machine learning be used to predict rice crop yield?")).toEqual(["machine", "learning", "predict", "rice", "crop"]);
  expect(arxivKeywords("graph neural networks")).toEqual([]);
});

it("compares titles without case, punctuation or markup", () => {
  expect(sameTitle("Screen-time &amp; sleep: A <i>review</i>", "screen time & sleep, a review")).toBe(true);
  expect(sameTitle("Sleep and memory", "Sleep and memory in teens")).toBe(false);
  expect(sameTitle("", "")).toBe(false);
});

it("gives arXiv nothing when the student is steering the search", () => {
  for (const query of [
    '"study habits" AND recall in teens',
    "“study habits” of nursing students",
    "sleep NOT insomnia in adolescents",
    "sleep AND memory consolidation research",
  ]) {
    expect(arxivKeywords(query)).toEqual([]);
  }
  expect(arxivKeywords("sleep and memory consolidation research")).toEqual(["sleep", "memory", "consolidation"]);
});

it.each([
  "Why don't teens get enough sleep?",
  "Why doesn’t teens get enough sleep?",
  "Why DON'T teens get enough sleep?",
])("drops the negated word in %s", (query) => {
  expect(joined(query)).toEqual(["teens get enough sleep", "get enough sleep"]);
});

it("leaves people words out for arXiv unless fewer than 2 words would remain", () => {
  expect(arxivKeywords("Does screen time affect sleep in high school students?")).toEqual(["screen", "time", "sleep"]);
  expect(arxivKeywords("the sleep of college students")).toEqual(["sleep", "college", "students"]);
});

it("keeps several words before a colon", () => {
  expect(joined("Deep learning: detecting crop disease")).toEqual(["Deep learning detecting crop disease", "Deep learning detecting"]);
});

it("leaves longer text with only one topic word as typed", () => {
  expect(keywordSteps("what is the effect of sleep")).toEqual([]);
});

it("does not take an all-capitals title for a steered search", () => {
  const title = "THE EFFECTS OF SOCIAL MEDIA USE AND SLEEP QUALITY ON STUDENTS";
  expect(searchesByMeaning(title)).toBe(true);
  expect(looksLikeTitle(title)).toBe(true);
  expect(arxivKeywords(title)).toEqual(["SOCIAL", "MEDIA", "SLEEP", "QUALITY"]);
});

it.each(["sleep NOT insomnia in adolescents", "study habits AND recall in teens"])("still takes %s as steered", (query) => {
  expect(searchesByMeaning(query)).toBe(false);
  expect(arxivKeywords(query)).toEqual([]);
});

it.each([
  "I'm looking for papers about teen vaping and lung health",
  "I’m looking for papers about teen vaping and lung health",
  "Find papers about teen vaping and lung health",
  "Please show me papers about teen vaping and lung health",
])("drops the request words in %s", (query) => {
  expect(joined(query)[0]).toBe("teen vaping lung health");
});

it("treats composed and decomposed letters as the same text", () => {
  const composed = "Flooding in Para\u00f1aque City homes";
  const decomposed = "Flooding in Paran\u0303aque City homes";
  expect(joined(decomposed)[0]).toBe("Flooding Para\u00f1aque City homes");
  expect(sameTitle(composed, decomposed)).toBe(true);
});

it("drops a lone A or I but keeps another lone capital", () => {
  expect(joined("Can I take A supplement of vitamin D for bone health?")[0]).toBe("take supplement vitamin D bone health");
});

it("keeps a one-word topic before a colon, then drops people words, then the topic itself", () => {
  expect(joined("Burnout: predictors of job turnover intention among nurses and hospital students")).toEqual([
    "Burnout predictors job turnover intention nurses hospital students",
    "Burnout predictors job turnover intention nurses hospital",
    "predictors job turnover intention",
  ]);
});

it("never goes under 3 words without the name, and never repeats a search", () => {
  expect(joined("Burnout: predictors of job turnover")).toEqual(["Burnout predictors job turnover", "predictors job turnover"]);
  expect(joined("Teenagers: social media and sleep")).toEqual(["Teenagers social media sleep", "social media sleep"]);
  expect(joined("Burnout : predictors of job turnover")).toEqual(["Burnout predictors job turnover", "predictors job turnover"]);
});

it("leaves the name out of the last search even when the text repeats it", () => {
  expect(joined("Burnout: how burnout predicts job turnover intention")).toEqual(["Burnout predicts job turnover intention", "predicts job turnover"]);
});

it("still leaves a one-word name out for arXiv", () => {
  expect(arxivKeywords("PORAC-SDSS: A Spatial Decision Support System for Municipal Infrastructure Maintenance")).toEqual(["Spatial", "Decision", "Support", "System", "Municipal"]);
  expect(arxivKeywords("Burnout: how burnout predicts job turnover intention")).toEqual(["burnout", "predicts", "job", "turnover", "intention"]);
});

it("leaves out a name that ends in 's", () => {
  expect(joined("Alzheimer's: memory loss and sleep quality")).toEqual(["Alzheimer memory loss sleep quality", "memory loss sleep"]);
});

it("ignores a filler word before a colon", () => {
  expect(joined("Review: remote work and employee productivity")).toEqual(["remote work employee productivity", "remote work employee"]);
  expect(joined("Review: senior high school students and grades")).toEqual(["senior high school students grades", "senior high school"]);
});

it.each([
  ["Study habits of IT students in college", "Study habits IT students college"],
  ["Vaccine policy in the US and Japan", "Vaccine policy US Japan"],
  ["How does the WHO's guidance shape hospital policy?", "WHO guidance shape hospital policy"],
])("keeps the acronym in %s", (query, expected) => {
  expect(joined(query)[0]).toBe(expected);
});

it("keeps the acronyms for arXiv too", () => {
  expect(arxivKeywords("Study habits of IT students in college")).toEqual(["Study", "habits", "IT"]);
});

it("drops it, us and who as ordinary words, and in text that is all capitals", () => {
  expect(joined("Does it help us know who needs sleep support?")[0]).toBe("help know needs sleep support");
  expect(joined("WHO HELPS US MAKE IT THROUGH COLLEGE STRESS")[0]).toBe("HELPS MAKE COLLEGE STRESS");
});

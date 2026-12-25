# Paper search that understands questions: short design

Date: 2026-12-22. Status: approved by kian in chat ("looks good"). Points 3 and 4 were updated on 2026-12-23 after a check in the running app. The parts marked **My call** were added while writing this up.

## Why

Students type questions and titles, and Thales itself suggests searching with the whole research question. OpenAlex's keyword search only returns papers that contain every word typed, so a question returns junk or nothing. "Does social media use affect how well college students sleep?" returns "Why Violence Against Doctors?". Typed as keywords, the same topic is 10 of 10 on topic.

**Success:** a question, a pasted title or a few keywords all bring back papers on that topic, and an off-topic list is never used to fill a gap.

## Approaches considered

- **A. Keywords in code.** Simple and fast. Misses papers that use other words.
- **B. OpenAlex search by meaning (`search.semantic`).** On topic or partly for 72 of 80 results, against 44 for A and 37 today. Median citations 47, against 2 and 1. Free users are refused when OpenAlex is busy.
- **C. Both, merged.** Costs two searches every time, and paging gets complicated.

**Picked: B, with A as the backup.**

## What we measured on 2026-12-22

- Meaning search was refused 5 of 22 times in the first test. Later that day about 15 tries over 10 minutes were refused, with waits of 30 to 40 seconds asked for. **The backup will get real use, so it has to be good.**
- A better version of A was tried on 10 new questions, judged from the first 8 titles. Seven gave strong lists. Two were mixed (peer pressure and smoking, online shopping). "Lived experiences of single mothers raising children with autism" stayed weak. The Go/No-Go and PORAC queries also went from nothing useful to good lists.
- Keeping "Go/No-Go" together as a phrase finds papers that use Go/No-Go tasks. None of the three methods found one before.
- Today's search put a pasted exact title first in 6 of 6 tries. Meaning search could not be tested on this because it was refused.
- arXiv found 0 papers for a whole question and 16 for its keywords.

## Design

1. **More than 3 words: search by meaning.** The text is sent as the student typed it.
2. **3 words or fewer: today's search, unchanged.** Also text with "quotes" or capital AND, OR, NOT, because the student is steering the search. (**My call**)
3. **If the meaning search is refused, fails, finds nothing or takes over 5 seconds: keywords.**
   - Filler and question words are dropped. Up to 8 words stay, in the student's order.
   - IT, US and WHO stay when they are typed in capitals and the text also has lowercase letters.
   - Words joined by a hyphen or slash are searched as one phrase.
   - Fewer than 5 results: drop the words for who was studied (students, teenagers, senior high school), then the last two words. Never fewer than 2 words, at most 3 searches.
   - A one-word name before a colon can be the topic ("Cyberbullying: ..."), so it stays until the last search. That search leaves out the name, the words for who was studied and the last two words, keeps at least 3 words, and runs only if at least 3 topic words are left without the name. "Cyberbullying: Its effects on the mental health of Filipino teenagers" tries "Cyberbullying mental health Filipino teenagers", then "Cyberbullying mental health".
   - The student sees "Searched for: social media college students sleep".
4. **A pasted exact title comes first.** For long text that isn't a question, today's search runs alongside and asks for a full page. If a paper on that page has the same title, it goes first. If the meaning search also brought nothing back and the page has 5 or more papers, that page is the answer: no keyword search runs and there is no "Searched for" line. With fewer than 5, the keywords in point 3 are used. (**My call**: costs one extra search for titles only.)
5. **A refused meaning search never blocks normal searches.** It has its own back-off and its own limit on simultaneous requests.
6. **Crossref only when OpenAlex can't be reached,** not when OpenAlex finds nothing. Choosing Crossref in the Provider list still works as today.
7. **Paging.** One meaning search brings 50 papers, kept for a day. "Show more" and "Load more" read from those. Keyword pages continue with the same keywords. Cards saved before this change keep working.
8. **arXiv** gets up to 5 keywords for text over 3 words, instead of the whole question as one phrase. A one-word name before a colon is always left out. IT, US and WHO stay under the same rule as in point 3.
9. The search box label becomes "Question, title or keywords".

## Constraints

- Searching stays free for students: no AI model and no credits.
- The app works with no OpenAlex key. The key never appears in logs, errors, cache keys or test output.
- No database migration.
- One meaning search costs the same as a normal one ($0.001 of the $1 free daily allowance shared by all students).

## Known limits

- Meaning search always returns its closest 50 papers. An unusual topic gets loosely related papers, not an empty list.
- The same question can give different papers depending on whether meaning search was available.
- Filipino questions depend on meaning search. The backup usually finds nothing for them, and Thales says so.
- Meaning search stops at 50 papers.

## Not in this change

Ranking of our own, AI rewriting of queries, translation, a paid OpenAlex plan, retrying a refused meaning search.

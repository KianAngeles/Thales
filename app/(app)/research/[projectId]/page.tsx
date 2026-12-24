import { notFound, redirect } from "next/navigation";
import { ResearchArtifactKind, ResearchPhase } from "@prisma/client";
import {
  CITATION_STYLE_LABELS,
  RESEARCH_LEVEL_LABELS,
  RESEARCH_PAPER_TYPE_LABELS,
  RESEARCH_TEMPLATE_LABELS,
} from "@/src/features/research/domain/labels";
import { getPhases } from "@/src/features/research/domain/phases";
import { readPanelParam } from "@/src/features/research/domain/panel-param";
import {
  readCoachRun,
  readSavedQuestion,
} from "@/src/features/research/domain/question";
import { researchChatHref } from "@/src/features/research/domain/chats";
import { findingLocation, type FindingLocation } from "@/src/features/research/domain/finding-location";
import { readSourceCard } from "@/src/features/research/domain/source-card";
import { countChatSources } from "@/src/features/research/server/research-chat";
import { readResearchMessagePrice } from "@/src/features/research/server/message-price";
import { listProjectResearchChats, readProjectResearchChat } from "@/src/features/research/server/chats";
import { ResearchLaunchNote } from "@/src/features/research/ui/research-launch-note";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  listSources,
  listSourceIdsNeedingCards,
} from "@/src/features/research/server/sources";
import { listNotes } from "@/src/features/research/server/notes";
import { listArtifacts } from "@/src/features/research/server/artifacts";
import { listSections } from "@/src/features/research/server/sections";
import { listDraftSections } from "@/src/features/research/server/section-draft";
import { groupOutline, partLabel, resolveDraftSelection } from "@/src/features/research/domain/outline-tree";
import { chapterMenu, partContext } from "@/src/features/research/domain/template-parts";
import { readThemeMap } from "@/src/features/research/domain/synthesis";
import { draftFormat } from "@/src/features/research/domain/part-formats";
import { questionLines } from "@/src/features/research/domain/question-feed";
import { describeSectionAssist, readSectionAssist } from "@/src/features/research/server/draft-assist";
import { readInitialAssistMode } from "@/src/features/research/domain/assist-mode";
import { readSectionBrief } from "@/src/features/research/domain/outline";
import { packFromSources } from "@/src/features/research/server/source-pack";
import { coachPrice, outlinePrices, synthesisPrice } from "@/src/features/research/server/prices";
import { synthesisInputFor } from "@/src/features/research/server/run-inputs";
import { MIN_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";
import { defaultWordTarget } from "@/src/features/research/domain/templates";
import { countSectionWords } from "@/src/features/research/domain/section-text";
import { OutlineBoard } from "@/src/features/research/ui/outline-board";
import { buildMatrix, qualifiesForSynthesis } from "@/src/features/research/domain/matrix";
import { readQuestionFields } from "@/src/features/research/domain/project-fields";
import { formatAuthorList, readAuthors } from "@/src/features/research/domain/source-fields";
import { getUsageSnapshotForUser } from "@/src/features/usage/server/period";
import { readSynthesisStatus } from "@/src/features/research/server/synthesis-status";
import { SynthesisTab } from "@/src/features/research/ui/synthesis-tab";
import { DraftTab } from "@/src/features/research/ui/draft-tab";
import { ProjectNotes, SourceTools } from "@/src/features/research/ui/source-list";
import { buildAiUseAppendix } from "@/src/features/research/domain/ai-use-appendix";
import { prepareProjectReview } from "@/src/features/research/server/readiness";
import { buildProjectReferences } from "@/src/features/research/server/references";
import { ReviewTab } from "@/src/features/research/ui/review-tab";
import { QuestionCoach } from "@/src/features/research/ui/question-coach";
import { QuestionSummaryCard } from "@/src/features/research/ui/question-summary-card";
import { ProjectWorkspace } from "@/src/features/research/ui/project-workspace";
import { readProjectContextSource } from "@/src/features/research/server/context-panel";
import { ContextCitations, ContextOutputs, ContextProject, ContextSourceDetail } from "@/src/features/research/ui/project-context-content";
import { readPreferences } from "@/src/features/settings/server/read";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import type { ReactNode } from "react";

// The workspace for one project.
//
// The URL selects the chat, phase view, and open Draft section.

export default async function ResearchProjectPage(props: {
  params: Promise<{ projectId: string }>;
  // Repeated section parameters arrive as an array.
  searchParams: Promise<{
    section?: string | string[]; mode?: string | string[]; scholarIntent?: string; lookup?: string;
    tab?: string | string[]; askPreview?: string; ask?: string;
    chat?: string | string[]; session?: string | string[]; view?: string;
    panel?: string | string[]; source?: string | string[]; finding?: string | string[]; find?: string;
  }>;
}) {
  const [{ projectId }, searchParams, appUser] = await Promise.all([
    props.params,
    props.searchParams,
    requireOnboardedAppUser(),
  ]);

  const project = await readOwnedProject(appUser.id, projectId);

  // Covers "no such project" and "someone else's project" alike. Answering
  // 403 to the second would confirm the id exists, so both get the same 404
  // a stranger would see.
  if (!project) {
    notFound();
  }

  const archived = project.archivedAt !== null;
  // `?panel=`, or an old phase link (tab=) read as its alias.
  const panel = readPanelParam(searchParams);

  // The workspace keeps rendered panels mounted while the view changes.
  const saved = readSavedQuestion(project);
  const savedRun = readCoachRun(project);

  // Both owner-scoped, and both needed by the Sources panel: the rows, and
  // how many of them the batch action would actually run for.
  const legacySession = searchParams.session;
  const chatId = legacySession ?? searchParams.chat;
  if (chatId !== undefined && (typeof chatId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(chatId))) {
    notFound();
  }
  const initialChat = chatId ? await readProjectResearchChat(appUser.id, project.id, chatId) : null;
  if (chatId && !initialChat) notFound();
  if (legacySession !== undefined && initialChat) {
    redirect(researchChatHref(project.id, initialChat.id));
  }

  const [sources, needingCards, notes, artifacts, sections, draftSections, usage, chats, chatAvailableCount, chatMessagePrice] =
    await Promise.all([
      listSources(appUser.id, project.id),
      listSourceIdsNeedingCards(appUser.id, project.id),
      listNotes(appUser.id, project.id),
      listArtifacts(appUser.id, project.id),
      listSections(appUser.id, project.id),
      // The outline's rows carry no text. The Draft tab's carry both columns,
      // kept apart, and only the open section's reaches the browser.
      listDraftSections(appUser.id, project.id),
      getUsageSnapshotForUser(appUser.id, appUser.timeZone),
      listProjectResearchChats(appUser.id, project.id),
      countChatSources(appUser.id, project.id),
      // The chat is on every project URL, whatever panel is beside it. A guide
      // that can't be worked out is left out: it must not take the page with it.
      readResearchMessagePrice({ user: appUser, project, chat: initialChat }).catch((error: unknown) => {
        console.error("[research.chat] could not price a message:", error);
        return null;
      }),
    ]);

  // The matrix and the coverage warnings are derived here, on the server,
  // from rows already fetched. No AI call, no second query — which is the
  // property architecture.md §3 asks R3 to hold.
  const matrixRows = buildMatrix(sources);
  const qualifyingSourceIds = sources
    .filter(qualifiesForSynthesis)
    .map((source) => source.id);
  const synthesisStatus = readSynthesisStatus({
    projectId: project.id,
    rows: matrixRows,
    subQuestions: readQuestionFields(project).subQuestions,
    themeArtifact: artifacts.find(({ kind }) => kind === ResearchArtifactKind.THEME_MAP),
    qualifyingSourceIds,
  });
  const chatHref = researchChatHref(project.id, initialChat?.id);

  // The chip label for a claim: short enough to sit inline, and resolved
  // from the sources already in hand rather than by a second query.
  const sourceLabels = new Map(
    sources.map((source) => {
      const people = readAuthors(source.authors);
      const authors = formatAuthorList(people);
      const label =
        [authors, source.year ? String(source.year) : null]
          .filter((entry): entry is string => Boolean(entry))
          .join(" ") || source.title;

      return [source.id, { id: source.id, label, title: source.title, family: people[0]?.family ?? null, year: source.year }];
    }),
  );

  // Verified locations for chat citations, from the cards already fetched. A
  // chip resolves its finding against this, so an edited card cannot make an
  // old chip show another finding's page.
  const findingLocations: Record<string, Record<string, FindingLocation>> = {};
  for (const source of sources) {
    const card = readSourceCard(source.sourceCard);
    if (!card) continue;
    const located: Record<string, FindingLocation> = {};
    for (const finding of card.findings) {
      const location = findingLocation(source, card, finding);
      if (location) located[finding.id] = location;
    }
    findingLocations[source.id] = located;
  }

  // The note rows carry a sourceId, not a title. Resolved from the sources
  // already fetched rather than by a join, so the project-level list can say
  // which paper a note came from without a second query.
  const sourceTitles = new Map(sources.map((entry) => [entry.id, entry.title]));

  // The same trick for sections: a note row carries a sectionId, and the Outline
  // tab has to be able to say which section a note is currently filed under
  // without a join.
  // A part is named with its chapter, as everywhere outside the outline.
  const chapterTitles = new Map(
    sections.filter((entry) => entry.parentId === null).map((entry) => [entry.id, entry.title]),
  );
  const sectionTitles = new Map(
    sections.map((entry) => [
      entry.id,
      entry.parentId ? partLabel(chapterTitles.get(entry.parentId) ?? "", entry.title) : entry.title,
    ]),
  );
  const notesWithSource = notes.map((note) => ({
    ...note,
    sourceTitle: note.sourceId ? (sourceTitles.get(note.sourceId) ?? null) : null,
  }));

  // The Draft tab's open section, and what its assist-mode picker offers. Read
  // for the one section in view only: the picker prices that section's own
  // request, and nothing on the tab generates for any other (D4).
  const requestedSection =
    [searchParams.section].flat().find((entry) => entry !== undefined) ?? null;
  // Only a part opens in the editor: a chapter id opens its first part, and an
  // empty chapter opens nothing to price (resolveDraftSelection).
  const selection = resolveDraftSelection(draftSections, requestedSection);
  const openSection =
    selection?.kind === "part"
      ? (draftSections.find((section) => section.id === selection.id) ?? null)
      : null;
  // Other tabs keep the editor mounted for unsaved text, but end its
  // assist-mode visit by removing the picker.
  const draftOpen = panel === "draft";
  const [assist, preferences, contextSource] = await Promise.all([
    draftOpen && openSection ? readSectionAssist(appUser.id, project, openSection.id) : null,
    readPreferences(appUser.id),
    panel === "sources"
      ? readProjectContextSource(appUser.id, project.id, sources, searchParams.source, searchParams.finding) : null,
  ]);
  const initialMode = readInitialAssistMode(searchParams.mode, searchParams.section, openSection?.id ?? null, assist);
  const outlineById = new Map(sections.map((section) => [section.id, section]));
  // Price the handoff choices from the existing owner-scoped rows. Each
  // section sees exactly its own assigned sources, as the editor gate does.
  const questionFields = readQuestionFields(project);
  // Parts only: a chapter holds no writing.
  // The chat is on every project URL, so its write handoff always is too.
  const writeSections = draftSections.flatMap((draft) => {
    const outline = outlineById.get(draft.id);
    if (!outline || outline.parentId === null) return [];
    const assigned = new Set(outline.sourceIds);
    const assignedSources = sources.filter(({ id }) => assigned.has(id));
    return [{
      id: draft.id,
      title: sectionTitles.get(draft.id) ?? draft.title,
      partTitle: draft.title,
      chapterTitle: chapterTitles.get(outline.parentId) ?? "",
      assist: describeSectionAssist(project, {
        title: draft.title,
        slot: outline.slot,
        wordTarget: draft.wordTarget,
        studentContent: draft.studentContent,
        brief: readSectionBrief(outline.brief),
        ...draftFormat(outline.slot, draft.format, draft.formatOptions),
        questionLines: questionLines(outline.slot, questionFields),
      },
        { ...packFromSources(assignedSources), assignedCount: assignedSources.length }, preferences.researchDraftMode),
    }];
  });

  // The student's own words per part, for chapter totals and delete warnings.
  const partWords = new Map(
    draftSections
      .filter((section) => section.parentId !== null)
      .map((section) => [section.id, countSectionWords(section.studentContent)]),
  );
  // With the Synthesis themes, so the literature chapter can offer "Refresh from Synthesis".
  const themeArtifact = artifacts.find(({ kind }) => kind === ResearchArtifactKind.THEME_MAP);
  const context = {
    ...partContext(project),
    themeNames: themeArtifact ? readThemeMap(themeArtifact.content).themes.map((theme) => theme.name) : [],
  };
  const chapterMenus = new Map(
    groupOutline(sections).map(({ chapter, parts }) => [
      chapter.id,
      chapterMenu(project.template, chapter.slot, parts, context),
    ]),
  );

  const review = prepareProjectReview(project, sections, draftSections, sources, artifacts);
  // Each price is worked out with the tab that shows it, from the rows above.
  const synthesisCredits = panel === "synthesis" && qualifyingSourceIds.length >= MIN_SYNTHESIS_SOURCES
    ? synthesisPrice(synthesisInputFor(project, packFromSources(sources))).credits : null;
  const references = buildProjectReferences(project.citationStyle, sources, draftSections);
  const root = "/research/" + project.id;

  // The phase views, moved as they are into the side panel's tabs.
  const phasePanels = Object.fromEntries(
    getPhases().filter(({ phase }) => phase !== ResearchPhase.SOURCES).map((descriptor) => [
      descriptor.phase,
      descriptor.phase === ResearchPhase.SYNTHESIS ? (
        <SynthesisTab
          key={descriptor.phase}
          projectId={project.id}
          projectTitle={project.title}
          rows={matrixRows}
          themeMap={synthesisStatus.themeMap}
          warnings={synthesisStatus.warnings}
          staleness={synthesisStatus.staleness}
          artifacts={artifacts}
          sourceLabels={sourceLabels}
          qualifyingSourceIds={qualifyingSourceIds}
          chatHref={chatHref}
          view={typeof searchParams.view === "string" ? searchParams.view : undefined}
          hasResearchQuestion={Boolean(project.researchQuestion)}
          price={synthesisCredits}
          remainingCredits={usage.remainingCredits}
          allowanceCredits={usage.allowanceCredits}
        />
      ) : descriptor.phase === ResearchPhase.OUTLINE ? (
        <OutlineBoard
          key={descriptor.phase}
          projectId={project.id}
          template={project.template}
          partContext={context}
          sections={sections}
          partWords={partWords}
          // The assignment dialog lists every source, qualifying or not: a
          // student may legitimately plan around a paper they have not finished
          // reading, and the row says so rather than hiding it.
          sources={sources.map((source) => ({
            id: source.id,
            label: sourceLabels.get(source.id)?.label ?? source.title,
            qualifies: qualifyingSourceIds.includes(source.id),
          }))}
          // Every note, wherever it is filed: a note sits under one section at a
          // time, so each row has to be able to show that it would be moving one
          // rather than adding it.
          notes={notesWithSource.map((note) => ({
            id: note.id,
            kind: note.kind,
            // Trimmed here rather than in the client: a note runs to four
            // thousand characters and the dialog shows a row per note.
            preview:
              note.content.length > 140
                ? `${note.content.slice(0, 140).trimEnd()}…`
                : note.content,
            sectionId: note.sectionId,
            sectionTitle: note.sectionId
              ? (sectionTitles.get(note.sectionId) ?? null)
              : null,
            sourceTitle: note.sourceTitle,
          }))}
          sourceLabels={sourceLabels}
          qualifyingSourceIds={qualifyingSourceIds}
          hasResearchQuestion={Boolean(project.researchQuestion)}
          // The two artifacts a brief actually grounds on, not "any artifact".
          // This is the pre-flight estimate the banner shows; the truth for a
          // brief already written is its own `generic` flag, which the server
          // sets from the digest it could build.
          hasSynthesis={artifacts.some(
            (artifact) =>
              artifact.kind === ResearchArtifactKind.THEME_MAP ||
              artifact.kind === ResearchArtifactKind.GAP_ANALYSIS,
          )}
          wordTarget={defaultWordTarget(project.level, project.paperType)}
          prices={panel === "outline" ? outlinePrices(project, sections, sources, artifacts) : null}
          remainingCredits={usage.remainingCredits}
          allowanceCredits={usage.allowanceCredits}
        />
      ) : descriptor.phase === ResearchPhase.DRAFT ? (
        <DraftTab
          key={descriptor.phase}
          projectId={project.id}
          sections={draftSections}
          selectedSectionId={selection?.id ?? null}
          chapterMenus={chapterMenus}
          sourceLabels={sourceLabels}
          timeZone={appUser.timeZone}
          assist={assist}
          initialMode={initialMode}
          critiquePrice={assist?.critiquePrice ?? null}
          remainingCredits={usage.remainingCredits}
          allowanceCredits={usage.allowanceCredits}
        />
      ) : descriptor.phase === ResearchPhase.QUESTION ? (
        <QuestionCoach
          key={descriptor.phase}
          projectId={project.id}
          topic={project.topic ?? ""}
          saved={saved}
          savedRun={savedRun}
          price={panel === "question" ? coachPrice(project).credits : null}
          // Rendered here so the saved question stays server markup: it is
          // read far more often than it is edited, and the client bundle has
          // no reason to carry the markup for it.
          summary={saved ? <QuestionSummaryCard saved={saved} /> : null}
        />
      ) : (
        <ReviewTab
          key={descriptor.phase}
          projectId={project.id}
          style={project.citationStyle}
          review={review}
          references={references.entries}
          appendix={buildAiUseAppendix(draftSections, appUser.timeZone)}
          sources={sourceLabels}
          remaining={usage.remainingCredits}
          archived={archived}
        />
      ),
    ]),
  ) as Record<Exclude<ResearchPhase, "SOURCES">, ReactNode>;

  // The Sources tab keeps its own list; the phase's tools sit above it.
  const sourceTools = (
    <div className="space-y-5">
      {typeof searchParams.askPreview === "string" && panel === "sources" ? (
        <ResearchLaunchNote key={searchParams.askPreview} token={searchParams.askPreview} projectId={project.id} />
      ) : null}
      <SourceTools
        projectId={project.id}
        sources={sources}
        missingCardCount={needingCards.length}
        scholarIntent={typeof searchParams.scholarIntent === "string" && searchParams.scholarIntent
          ? { token: searchParams.scholarIntent, identifier: searchParams.lookup === "1" }
          : undefined}
        archived={archived}
        findOnOpen={panel === "sources" && searchParams.find === "1"}
      />
    </div>
  );

  // Counted from the student's text only: aiContent is a separate column and
  // never reaches these numbers.
  const draftNavigation = draftSections.map((section) => ({
    id: section.id,
    parentId: section.parentId,
    title: section.title,
    words: section.parentId === null ? 0 : countSectionWords(section.studentContent),
    wordTarget: section.wordTarget,
  }));
  // The paper's target is its chapters' targets: a part's target is a share of
  // its chapter's, so summing both would count every word twice.
  const targets = draftNavigation.flatMap(({ parentId, wordTarget }) =>
    parentId !== null || wordTarget === null ? [] : [wordTarget]);

  const launchToken = !initialChat && typeof searchParams.ask === "string"
    ? searchParams.ask
    : undefined;
  return (
    <ProjectWorkspace
      project={{
        id: project.id,
        title: project.title,
        phase: project.phase,
        archived,
        meta: [
          sources.length + (sources.length === 1 ? " source" : " sources"),
          RESEARCH_LEVEL_LABELS[project.level],
          CITATION_STYLE_LABELS[project.citationStyle],
        ].join(" · "),
        details: [
          RESEARCH_PAPER_TYPE_LABELS[project.paperType],
          project.field,
          RESEARCH_TEMPLATE_LABELS[project.template],
        ].filter((entry): entry is string => Boolean(entry)),
      }}
      chats={chats}
      nextStep={synthesisStatus.nextStep}
      draft={{
        sections: draftNavigation,
        paperWords: draftNavigation.reduce((total, { words }) => total + words, 0),
        paperTarget: targets.length ? targets.reduce((total, target) => total + target, 0) : null,
      }}
      context={{
        userId: appUser.id,
        projectId: project.id,
        archived,
        sources: sources.map((source) => ({
          id: source.id, title: source.title, authors: source.authors, year: source.year,
          publication: source.publication, access: source.access, state: source.state,
          metadataVerified: source.metadataVerified, exclusionReason: source.exclusionReason,
          documentId: source.documentId, document: source.document, cardGeneratedAt: source.cardGeneratedAt,
          cardDegradedGrounding: source.cardDegradedGrounding, cardPartialRead: source.cardPartialRead,
          hasCard: Boolean(source.sourceCard),
        })),
        sourceTools,
        sourceNotes: <ProjectNotes projectId={project.id} notes={notesWithSource} />,
        sourceDetail: contextSource ? {
          id: contextSource.id,
          content: <ContextSourceDetail source={contextSource} notes={notes.filter(({ sourceId }) => sourceId === contextSource.id)}
            finding={contextSource.finding}
            askAboutSelection={preferences.askAboutSelection} />,
        } : null,
        content: {
          question: phasePanels.QUESTION,
          synthesis: phasePanels.SYNTHESIS,
          outline: phasePanels.OUTLINE,
          draft: phasePanels.DRAFT,
          review: phasePanels.REVIEW,
          outputs: <ContextOutputs root={root} drafts={draftSections} artifacts={artifacts} rows={matrixRows}
            qualifyingIds={qualifyingSourceIds} review={review} remaining={usage.remainingCredits}
            allowance={usage.allowanceCredits} archived={archived} />,
          citations: <ContextCitations root={root} project={project} references={references.entries} uncited={references.uncited} />,
          project: <ContextProject root={root} project={project} rows={matrixRows} writingMode={preferences.researchDraftMode} />,
        },
      }}
      chat={{
        sourceCount: qualifyingSourceIds.length,
        totalSourceCount: sources.length,
        availableCount: chatAvailableCount,
        messagePrice: chatMessagePrice,
        launchToken,
        sessionId: initialChat?.id,
        initialTurns: initialChat?.turns,
        sources: sourceLabels,
        findingLocations,
        writeSections,
        timeZone: appUser.timeZone,
      }}
    />
  );
}

import { PageIntro } from "@/app/_components/app/page-intro";
import { PlaceholderPanel } from "@/app/_components/app/placeholder-panel";

export default function FlashcardsPage() {
  return (
    <div className="space-y-8">
      <PageIntro
        eyebrow="Flashcards"
        title="A dedicated review surface is already in place."
        description="This route is ready for generated flashcard sets, card navigation, and per-document grouping once the Phase 6 workflow is implemented."
      />
      <PlaceholderPanel
        meta="Future surface"
        title="Flashcard sets will appear here."
        description="The protected shell supports a focused study mode with room for card stacks, answer reveals, and revisit actions."
      />
    </div>
  );
}

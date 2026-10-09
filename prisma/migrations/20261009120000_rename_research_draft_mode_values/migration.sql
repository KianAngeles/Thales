-- Renames the researchDraftMode values so each says what it permits:
--
--   coach    -> coach_only
--   off      -> up_to_structure
--   assisted -> up_to_draft
--
-- The D4 amendment of 9 October 2026 (docs/research/roadmap.md §11). The old
-- values did not read in order: "off" turned off full drafting, not the AI,
-- so it sat between "coach" and "assisted" and was misread as the strictest.
-- Each new value is its settings label spelled as an identifier. The
-- permissions are unchanged, and so is the substance of the default: the most
-- permissive rung, with Draft still opted into per section.
--
-- Hand-written. The ALTER is from a schema-to-schema diff (no shadow database,
-- roadmap.md §12 risk 13); the UPDATE is a data migration no diff can produce.
-- The R5 migration that added the column is not edited — it is applied, and
-- Prisma checksums applied migrations.
--
-- Verified by executing it over rows that predate it:
-- test/research-draft-mode-rename-sql.test.ts (testing.md §7).

-- AlterTable
ALTER TABLE "UserPreference" ALTER COLUMN "researchDraftMode" SET DEFAULT 'up_to_draft';

-- Rename the stored values. Nothing writes this column before R5-3, so every
-- row holds R5-1's "assisted" default; the other two old values are mapped as
-- well, so a hand-set one lands on the name that means the same thing rather
-- than reading as unrecognised. A value that was never one of the three is
-- left exactly as it is — the WHERE is what keeps the CASE from writing NULL
-- into it — and the code reads it as coach_only.
UPDATE "UserPreference"
SET "researchDraftMode" = CASE "researchDraftMode"
    WHEN 'coach' THEN 'coach_only'
    WHEN 'off' THEN 'up_to_structure'
    WHEN 'assisted' THEN 'up_to_draft'
END
WHERE "researchDraftMode" IN ('coach', 'off', 'assisted');

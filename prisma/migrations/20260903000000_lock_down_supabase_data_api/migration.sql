-- The Supabase URL and anon key are intentionally public browser values.
-- Application data must therefore never be reachable through PostgREST using
-- either the `anon` or `authenticated` database role. Prisma connects with
-- the server database role and is unaffected by these revocations.

-- Close the currently exposed public-schema tables, including any legacy
-- tables that are not represented by the current Prisma schema.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

-- Make the direct Data API fail closed if a grant is ever introduced later.
-- This intentionally covers every application table, including
-- `_prisma_migrations`; the Prisma connection role owns those tables and can
-- continue to run migrations.
DO $$
DECLARE
  table_record RECORD;
BEGIN
  FOR table_record IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',
      table_record.tablename
    );
  END LOOP;
END $$;

-- Prisma creates future tables as this migration role. Prevent the Supabase
-- API roles from receiving privileges on those tables or their sequences.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL PRIVILEGES ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL PRIVILEGES ON SEQUENCES FROM anon, authenticated;

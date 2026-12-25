-- The file storage rules, for setting up a new Supabase project.
--
-- Run once in the project's SQL editor. Prisma does not run this file: its
-- migrations cover the public schema only. Safe to run again.
--
-- One private bucket, PDFs only, 20 MB each (`maxPdfUploadBytes` in
-- src/lib/storage/pdf-rules.ts). Every path starts with the student's auth user
-- id, and each student may read only what is under their own. They can't add,
-- change or delete a file directly, on purpose: a new file needs a one-time
-- address from the server, and an address works again once its file is gone. The
-- server does all of this with its service role key, which skips these rules.
--
-- Two rules from before that are removed here and not made again.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('documents', 'documents', false, 20971520, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Users can upload their own document files" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own document uploads" ON storage.objects;

DROP POLICY IF EXISTS "Users can view their own document uploads" ON storage.objects;
CREATE POLICY "Users can view their own document uploads"
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'documents' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

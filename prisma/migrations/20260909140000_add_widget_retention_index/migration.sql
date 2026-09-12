-- Support the bounded global sweep that physically removes expired widget chats.
CREATE INDEX "ChatSession_surface_updatedAt_id_idx"
ON "ChatSession"("surface", "updatedAt", "id");

-- Organisation-level flags have no workspace (NULL). Postgres treats NULLs as distinct in a
-- unique index, so two Admins saving at once could store two rows for the same flag. Prisma
-- can't express NULLS NOT DISTINCT, so the index keeps its name and columns and only gains it.
DROP INDEX "feature_flags_org_id_workspace_id_key_key";
CREATE UNIQUE INDEX "feature_flags_org_id_workspace_id_key_key" ON "feature_flags"("org_id", "workspace_id", "key") NULLS NOT DISTINCT;

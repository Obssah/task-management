-- CreateEnum
CREATE TYPE "ApproverMode" AS ENUM ('REPORTER', 'MANAGER', 'EITHER');

-- CreateEnum
CREATE TYPE "RecurrenceMode" AS ENUM ('SCHEDULE', 'COMPLETION');

-- CreateEnum
CREATE TYPE "CustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'SELECT', 'MULTI_SELECT', 'DATE', 'PERSON', 'URL', 'CHECKBOX');

-- CreateEnum
CREATE TYPE "TemplateKind" AS ENUM ('TASK', 'PROJECT', 'WORKSPACE');

-- CreateEnum
CREATE TYPE "FavoriteKind" AS ENUM ('PROJECT', 'TASK');

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "archived_at" TIMESTAMP(3),
ADD COLUMN     "blocked_reason" TEXT,
ADD COLUMN     "completed_at" TIMESTAMP(3),
ADD COLUMN     "deleted_batch_id" UUID,
ADD COLUMN     "description_text" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "first_active_at" TIMESTAMP(3),
ADD COLUMN     "is_required" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "next_occurrence_at" TIMESTAMP(3),
ADD COLUMN     "overrun_reason" TEXT,
ADD COLUMN     "progress_manual" INTEGER,
ADD COLUMN     "recurrence_mode" "RecurrenceMode",
ADD COLUMN     "recurrence_rule" JSONB,
ADD COLUMN     "recurrence_series_id" UUID,
ADD COLUMN     "search_vector" tsvector;

-- AlterTable
ALTER TABLE "workspaces" ADD COLUMN     "approver_mode" "ApproverMode" NOT NULL DEFAULT 'EITHER',
ADD COLUMN     "max_subtask_depth" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "review_required" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "status_moves" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "from_status_id" UUID NOT NULL,
    "to_status_id" UUID NOT NULL,

    CONSTRAINT "status_moves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "labels" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "labels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_labels" (
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "label_id" UUID NOT NULL,

    CONSTRAINT "task_labels_pkey" PRIMARY KEY ("task_id","label_id")
);

-- CreateTable
CREATE TABLE "checklist_items" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,

    CONSTRAINT "checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_dependencies" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "blocking_task_id" UUID NOT NULL,
    "blocked_task_id" UUID NOT NULL,

    CONSTRAINT "task_dependencies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_relations" (
    "org_id" UUID NOT NULL,
    "task_a_id" UUID NOT NULL,
    "task_b_id" UUID NOT NULL,

    CONSTRAINT "task_relations_pkey" PRIMARY KEY ("task_a_id","task_b_id")
);

-- CreateTable
CREATE TABLE "custom_fields" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "CustomFieldType" NOT NULL,
    "options" JSONB NOT NULL DEFAULT '[]',
    "position" INTEGER NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "custom_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_field_values" (
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "value" JSONB NOT NULL,

    CONSTRAINT "task_field_values_pkey" PRIMARY KEY ("task_id","field_id")
);

-- CreateTable
CREATE TABLE "templates" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "kind" "TemplateKind" NOT NULL,
    "name" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_views" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "project_id" UUID,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_views_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "favorites" (
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "FavoriteKind" NOT NULL,
    "target_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id","kind","target_id")
);

-- CreateTable
CREATE TABLE "recent_tasks" (
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "visited_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recent_tasks_pkey" PRIMARY KEY ("user_id","task_id")
);

-- CreateIndex
CREATE INDEX "status_moves_workspace_id_idx" ON "status_moves"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "status_moves_from_status_id_to_status_id_key" ON "status_moves"("from_status_id", "to_status_id");

-- CreateIndex
CREATE UNIQUE INDEX "labels_workspace_id_name_key" ON "labels"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "task_labels_label_id_idx" ON "task_labels"("label_id");

-- CreateIndex
CREATE INDEX "checklist_items_task_id_position_idx" ON "checklist_items"("task_id", "position");

-- CreateIndex
CREATE INDEX "task_dependencies_blocked_task_id_idx" ON "task_dependencies"("blocked_task_id");

-- CreateIndex
CREATE UNIQUE INDEX "task_dependencies_blocking_task_id_blocked_task_id_key" ON "task_dependencies"("blocking_task_id", "blocked_task_id");

-- CreateIndex
CREATE INDEX "task_relations_task_b_id_idx" ON "task_relations"("task_b_id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_fields_workspace_id_name_key" ON "custom_fields"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "task_field_values_field_id_idx" ON "task_field_values"("field_id");

-- CreateIndex
CREATE INDEX "templates_workspace_id_kind_idx" ON "templates"("workspace_id", "kind");

-- CreateIndex
CREATE INDEX "saved_views_owner_id_idx" ON "saved_views"("owner_id");

-- CreateIndex
CREATE INDEX "saved_views_project_id_shared_idx" ON "saved_views"("project_id", "shared");

-- CreateIndex
CREATE INDEX "recent_tasks_user_id_visited_at_idx" ON "recent_tasks"("user_id", "visited_at");

-- CreateIndex
CREATE INDEX "tasks_search_vector_idx" ON "tasks" USING GIN ("search_vector");

-- CreateIndex
CREATE INDEX "tasks_deleted_at_idx" ON "tasks"("deleted_at");

-- CreateIndex
CREATE INDEX "tasks_recurrence_mode_next_occurrence_at_idx" ON "tasks"("recurrence_mode", "next_occurrence_at");

-- AddForeignKey
ALTER TABLE "status_moves" ADD CONSTRAINT "status_moves_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_moves" ADD CONSTRAINT "status_moves_from_status_id_fkey" FOREIGN KEY ("from_status_id") REFERENCES "statuses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_moves" ADD CONSTRAINT "status_moves_to_status_id_fkey" FOREIGN KEY ("to_status_id") REFERENCES "statuses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labels" ADD CONSTRAINT "labels_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_labels" ADD CONSTRAINT "task_labels_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_labels" ADD CONSTRAINT "task_labels_label_id_fkey" FOREIGN KEY ("label_id") REFERENCES "labels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_items" ADD CONSTRAINT "checklist_items_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_blocking_task_id_fkey" FOREIGN KEY ("blocking_task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_blocked_task_id_fkey" FOREIGN KEY ("blocked_task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_relations" ADD CONSTRAINT "task_relations_task_a_id_fkey" FOREIGN KEY ("task_a_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_relations" ADD CONSTRAINT "task_relations_task_b_id_fkey" FOREIGN KEY ("task_b_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_field_values" ADD CONSTRAINT "task_field_values_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_field_values" ADD CONSTRAINT "task_field_values_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "custom_fields"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "templates" ADD CONSTRAINT "templates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- §3.3 full-text search: title (weight A) and description text (weight B), language-neutral.
CREATE OR REPLACE FUNCTION tasks_search_vector_update() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('simple', coalesce(NEW.title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(NEW.description_text, '')), 'B');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tasks_search_vector
  BEFORE INSERT OR UPDATE OF title, description_text ON "tasks"
  FOR EACH ROW EXECUTE FUNCTION tasks_search_vector_update();

UPDATE "tasks" SET title = title; -- fill the vector for existing rows

-- §4.2 default allowed moves for existing workspaces (new workspaces get them in code).
INSERT INTO "status_moves" (id, org_id, workspace_id, from_status_id, to_status_id)
SELECT gen_random_uuid(), f.org_id, f.workspace_id, f.id, t.id
FROM (VALUES
  ('Backlog','To do'), ('Backlog','Cancelled'),
  ('To do','Backlog'), ('To do','In progress'), ('To do','Blocked'), ('To do','On hold'), ('To do','Cancelled'),
  ('In progress','To do'), ('In progress','In review'), ('In progress','Done'), ('In progress','Blocked'), ('In progress','On hold'), ('In progress','Cancelled'),
  ('In review','In progress'), ('In review','Done'), ('In review','Blocked'), ('In review','On hold'), ('In review','Cancelled'),
  ('Blocked','Cancelled'), ('On hold','Cancelled'),
  ('Done','To do'), ('Done','In progress'),
  ('Cancelled','Backlog'), ('Cancelled','To do')
) AS m(from_name, to_name)
JOIN "statuses" f ON f.name = m.from_name
JOIN "statuses" t ON t.name = m.to_name AND t.workspace_id = f.workspace_id
ON CONFLICT DO NOTHING;

-- Done tasks get a completion time so reports have something to work with.
UPDATE "tasks" t SET completed_at = t.updated_at
FROM "statuses" s WHERE s.id = t.status_id AND s.category = 'DONE' AND t.completed_at IS NULL;

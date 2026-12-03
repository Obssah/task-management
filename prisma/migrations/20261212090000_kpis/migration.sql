-- CreateEnum
CREATE TYPE "ExportFormat" AS ENUM ('CSV', 'XLSX', 'PDF');

-- CreateEnum
CREATE TYPE "ExportState" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "ReportCadence" AS ENUM ('WEEKLY', 'MONTHLY');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "scorecard_min_sample" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "scorecard_weights" JSONB NOT NULL DEFAULT '{"onTime":1,"accuracy":1,"throughput":1,"reopen":1,"responsiveness":1}';

-- CreateTable
CREATE TABLE "task_status_changes" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "from_status_id" UUID,
    "to_status_id" UUID NOT NULL,
    "from_category" "StatusCategory",
    "to_category" "StatusCategory" NOT NULL,
    "to_name" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "backfilled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "task_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_task_facts" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "task_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "user_id" UUID,
    "priority" "Priority" NOT NULL,
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "completed_at" TIMESTAMP(3) NOT NULL,
    "due_at" TIMESTAMP(3),
    "lead_min" INTEGER NOT NULL,
    "cycle_min" INTEGER,
    "cycle_active_min" INTEGER,
    "baseline_min" INTEGER,
    "estimate_min" INTEGER,
    "logged_min" INTEGER NOT NULL,
    "supersedes_id" UUID,
    "superseded_at" TIMESTAMP(3),
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kpi_task_facts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_time_facts" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "minutes" INTEGER NOT NULL,
    "supersedes_id" UUID,
    "superseded_at" TIMESTAMP(3),
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kpi_time_facts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_snapshot_days" (
    "org_id" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kpi_snapshot_days_pkey" PRIMARY KEY ("org_id","day")
);

-- CreateTable
CREATE TABLE "scorecard_notes" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scorecard_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "export_jobs" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "schedule_id" UUID,
    "format" "ExportFormat" NOT NULL,
    "params" JSONB NOT NULL,
    "state" "ExportState" NOT NULL DEFAULT 'QUEUED',
    "file_name" TEXT,
    "data" BYTEA,
    "error" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "export_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_schedules" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "format" "ExportFormat" NOT NULL,
    "cadence" "ReportCadence" NOT NULL,
    "next_run_at" TIMESTAMP(3) NOT NULL,
    "last_run_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_status_changes_task_id_at_idx" ON "task_status_changes"("task_id", "at");

-- CreateIndex
CREATE INDEX "task_status_changes_org_id_at_idx" ON "task_status_changes"("org_id", "at");

-- CreateIndex
CREATE INDEX "kpi_task_facts_org_id_day_idx" ON "kpi_task_facts"("org_id", "day");

-- CreateIndex
CREATE INDEX "kpi_task_facts_task_id_idx" ON "kpi_task_facts"("task_id");

-- CreateIndex
CREATE INDEX "kpi_time_facts_org_id_day_idx" ON "kpi_time_facts"("org_id", "day");

-- CreateIndex
CREATE INDEX "kpi_time_facts_user_id_day_idx" ON "kpi_time_facts"("user_id", "day");

-- CreateIndex
CREATE INDEX "scorecard_notes_subject_id_period_idx" ON "scorecard_notes"("subject_id", "period");

-- CreateIndex
CREATE INDEX "export_jobs_user_id_created_at_idx" ON "export_jobs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "export_jobs_state_created_at_idx" ON "export_jobs"("state", "created_at");

-- CreateIndex
CREATE INDEX "report_schedules_next_run_at_idx" ON "report_schedules"("next_run_at");

-- CreateIndex
CREATE INDEX "report_schedules_user_id_idx" ON "report_schedules"("user_id");


-- §9 status history: every status change, from every code path, recorded by the database.
CREATE FUNCTION record_task_status_change() RETURNS trigger AS $$
DECLARE
  c_from "StatusCategory";
  c_to "StatusCategory";
  n_to text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status_id IS NOT DISTINCT FROM OLD.status_id THEN
    RETURN NEW;
  END IF;
  SELECT category, name INTO c_to, n_to FROM statuses WHERE id = NEW.status_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT category INTO c_from FROM statuses WHERE id = OLD.status_id;
  END IF;
  INSERT INTO task_status_changes (id, org_id, task_id, from_status_id, to_status_id, from_category, to_category, to_name, at)
  VALUES (gen_random_uuid(), NEW.org_id, NEW.id,
          CASE WHEN TG_OP = 'UPDATE' THEN OLD.status_id END,
          NEW.status_id, c_from, c_to, n_to, now());
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER task_status_history
AFTER INSERT OR UPDATE OF status_id ON tasks
FOR EACH ROW EXECUTE FUNCTION record_task_status_change();

-- Backfill existing tasks from the audit log (rows marked backfilled).
-- 1. Creation: the status before the first recorded move, else the current status.
INSERT INTO task_status_changes (id, org_id, task_id, to_status_id, to_category, to_name, at, backfilled)
SELECT gen_random_uuid(), t.org_id, t.id, s.id, s.category, s.name, t.created_at, true
FROM tasks t
JOIN projects p ON p.id = t.project_id
LEFT JOIN LATERAL (
  SELECT a.changes->>'from' AS name FROM audit_log a
  WHERE a.entity_type = 'task' AND a.entity_id = t.id AND a.action = 'task.move'
  ORDER BY a.created_at LIMIT 1
) first_move ON true
JOIN statuses s ON s.id = COALESCE(
  (SELECT s2.id FROM statuses s2 WHERE s2.workspace_id = p.workspace_id AND s2.name = first_move.name),
  t.status_id);

-- 2. Every recorded move whose target status still exists in the task's workspace.
INSERT INTO task_status_changes (id, org_id, task_id, to_status_id, to_category, to_name, at, backfilled)
SELECT gen_random_uuid(), t.org_id, t.id, s.id, s.category, s.name, a.created_at, true
FROM audit_log a
JOIN tasks t ON a.entity_type = 'task' AND t.id = a.entity_id
JOIN projects p ON p.id = t.project_id
JOIN statuses s ON s.workspace_id = p.workspace_id AND s.name = a.changes->>'to'
WHERE a.action = 'task.move';

-- 3. Work that started before any recorded move to an active status.
INSERT INTO task_status_changes (id, org_id, task_id, to_status_id, to_category, to_name, at, backfilled)
SELECT gen_random_uuid(), t.org_id, t.id, s.id, s.category, s.name, t.first_active_at, true
FROM tasks t
JOIN projects p ON p.id = t.project_id
JOIN LATERAL (
  SELECT id, category, name FROM statuses
  WHERE workspace_id = p.workspace_id AND category = 'ACTIVE' ORDER BY position LIMIT 1
) s ON true
WHERE t.first_active_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM task_status_changes c
                  WHERE c.task_id = t.id AND c.to_category = 'ACTIVE' AND c.at <= t.first_active_at);

-- 4. The current status, when the history doesn't end there.
INSERT INTO task_status_changes (id, org_id, task_id, to_status_id, to_category, to_name, at, backfilled)
SELECT gen_random_uuid(), t.org_id, t.id, s.id, s.category, s.name,
       GREATEST(COALESCE(t.completed_at, t.updated_at), last.at), true
FROM tasks t
JOIN statuses s ON s.id = t.status_id
JOIN LATERAL (
  SELECT c.to_status_id, c.at FROM task_status_changes c
  WHERE c.task_id = t.id ORDER BY c.at DESC, c.id LIMIT 1
) last ON true
WHERE last.to_status_id <> t.status_id;

-- "From" of each backfilled row is the row before it.
UPDATE task_status_changes c SET from_status_id = prev.from_id, from_category = prev.from_cat
FROM (
  SELECT id,
         lag(to_status_id) OVER (PARTITION BY task_id ORDER BY at, backfilled DESC) AS from_id,
         lag(to_category) OVER (PARTITION BY task_id ORDER BY at, backfilled DESC) AS from_cat
  FROM task_status_changes
) prev
WHERE prev.id = c.id AND c.backfilled AND prev.from_id IS NOT NULL;

-- Status history is append-only, like the audit log.
CREATE FUNCTION task_status_changes_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'task_status_changes is append-only';
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER task_status_changes_no_update
BEFORE UPDATE OR DELETE ON task_status_changes
FOR EACH ROW
EXECUTE FUNCTION task_status_changes_append_only();

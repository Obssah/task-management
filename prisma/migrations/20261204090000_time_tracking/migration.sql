-- CreateEnum
CREATE TYPE "TrackingMode" AS ENUM ('ON', 'OFF');

-- CreateEnum
CREATE TYPE "TaskTracking" AS ENUM ('REQUIRED', 'NOT_REQUIRED');

-- CreateEnum
CREATE TYPE "TimerState" AS ENUM ('RUNNING', 'PAUSED');

-- CreateEnum
CREATE TYPE "TimerPrompt" AS ENUM ('LONG_RUN', 'END_OF_DAY');

-- CreateEnum
CREATE TYPE "AutoPauseReason" AS ENUM ('IDLE', 'LONG_RUN', 'END_OF_DAY', 'MAX_RUN');

-- CreateEnum
CREATE TYPE "EntryState" AS ENUM ('APPROVED', 'PENDING', 'REJECTED');

-- CreateEnum
CREATE TYPE "TimesheetState" AS ENUM ('SUBMITTED', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "idle_minutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "long_run_minutes" INTEGER NOT NULL DEFAULT 120,
ADD COLUMN     "max_run_minutes" INTEGER NOT NULL DEFAULT 600,
ADD COLUMN     "timesheet_approval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tracking_default" "TrackingMode" NOT NULL DEFAULT 'ON';

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "estimate_locked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "estimate_version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tracking" "TaskTracking";

-- AlterTable
ALTER TABLE "time_entries" ADD COLUMN     "approval_id" UUID,
ADD COLUMN     "created_by_id" UUID,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "state" "EntryState" NOT NULL DEFAULT 'APPROVED',
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "tracking" "TrackingMode";

-- AlterTable
ALTER TABLE "workspaces" ADD COLUMN     "manual_approval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "manual_lock_days" INTEGER,
ADD COLUMN     "tracking" "TrackingMode";

-- CreateTable
CREATE TABLE "timers" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "state" "TimerState" NOT NULL,
    "run_started_at" TIMESTAMP(3),
    "last_confirmed_at" TIMESTAMP(3) NOT NULL,
    "prompt_kind" "TimerPrompt",
    "prompt_at" TIMESTAMP(3),
    "eod_prompt_date" TEXT,
    "auto_paused_at" TIMESTAMP(3),
    "auto_pause_reason" "AutoPauseReason",
    "review_pending" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "timers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "estimate_changes" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "from_min" INTEGER,
    "to_min" INTEGER,
    "actor_id" UUID,
    "approval_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "estimate_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheets" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "week_start" TEXT NOT NULL,
    "state" "TimesheetState" NOT NULL,
    "approver_ids" UUID[],
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "comment" TEXT,
    "total_min" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "timesheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "date" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "timers_state_idx" ON "timers"("state");

-- CreateIndex
CREATE UNIQUE INDEX "timers_user_id_task_id_key" ON "timers"("user_id", "task_id");

-- CreateIndex
CREATE INDEX "estimate_changes_task_id_created_at_idx" ON "estimate_changes"("task_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "timesheets_user_id_week_start_key" ON "timesheets"("user_id", "week_start");

-- CreateIndex
CREATE UNIQUE INDEX "holidays_org_id_date_key" ON "holidays"("org_id", "date");


-- §5.3: one RUNNING timer per user, also at the state level (the open segment index already
-- guarantees it for time; this keeps the state rows consistent with it).
CREATE UNIQUE INDEX "timers_one_running_per_user" ON "timers" ("user_id") WHERE "state" = 'RUNNING';

-- §5.6: no overlapping entries for one person, enforced by the database so two tabs, two
-- devices or a manual entry racing a timer can never both win. An open segment runs to
-- infinity. Deleted and rejected entries don't count.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_no_overlap"
  EXCLUDE USING gist (
    "user_id" WITH =,
    tsrange("started_at", COALESCE("ended_at", 'infinity'::timestamp), '[)') WITH &&
  ) WHERE ("deleted_at" IS NULL AND "state" <> 'REJECTED');

-- §5.2: estimates are positive minutes.
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_estimate_positive"
  CHECK ("estimate_current_min" IS NULL OR "estimate_current_min" > 0);

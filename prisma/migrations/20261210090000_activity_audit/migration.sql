-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "activity_retention_days" INTEGER NOT NULL DEFAULT 365,
ADD COLUMN     "audit_retention_days" INTEGER NOT NULL DEFAULT 3650,
ADD COLUMN     "login_activity" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "read_receipts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "stale_no_time_days" INTEGER DEFAULT 5,
ADD COLUMN     "stale_no_update_days" INTEGER DEFAULT 7,
ADD COLUMN     "stale_not_opened_days" INTEGER DEFAULT 5,
ADD COLUMN     "view_tracking" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "erased_at" TIMESTAMP(3),
ADD COLUMN     "privacy_notice_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "task_views" (
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "first_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "views" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "task_views_pkey" PRIMARY KEY ("task_id","user_id")
);

-- CreateTable
CREATE TABLE "user_activity" (
    "user_id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "last_login_at" TIMESTAMP(3),
    "last_active_at" TIMESTAMP(3),

    CONSTRAINT "user_activity_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "task_activity" (
    "task_id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "last_update_at" TIMESTAMP(3) NOT NULL,
    "last_update_by" UUID,
    "last_update" TEXT NOT NULL,

    CONSTRAINT "task_activity_pkey" PRIMARY KEY ("task_id")
);

-- CreateTable
CREATE TABLE "description_revisions" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "author_id" UUID,
    "doc" JSONB,
    "text" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "description_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "start_date" TEXT NOT NULL,
    "end_date" TEXT NOT NULL,
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_views_user_id_last_at_idx" ON "task_views"("user_id", "last_at");

-- CreateIndex
CREATE INDEX "task_views_org_id_last_at_idx" ON "task_views"("org_id", "last_at");

-- CreateIndex
CREATE INDEX "user_activity_org_id_idx" ON "user_activity"("org_id");

-- CreateIndex
CREATE INDEX "task_activity_org_id_last_update_at_idx" ON "task_activity"("org_id", "last_update_at");

-- CreateIndex
CREATE INDEX "description_revisions_task_id_created_at_idx" ON "description_revisions"("task_id", "created_at");

-- CreateIndex
CREATE INDEX "leave_org_id_user_id_idx" ON "leave"("org_id", "user_id");


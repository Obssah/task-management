-- CreateEnum
CREATE TYPE "CommentKind" AS ENUM ('REGULAR', 'MANAGER');

-- CreateEnum
CREATE TYPE "CommentVisibility" AS ENUM ('EVERYONE', 'PRIVATE');

-- CreateEnum
CREATE TYPE "NotificationPriority" AS ENUM ('URGENT', 'NORMAL', 'LOW');

-- CreateEnum
CREATE TYPE "DigestFrequency" AS ENUM ('NONE', 'DAILY', 'WEEKLY');

-- CreateEnum
CREATE TYPE "FollowUpState" AS ENUM ('SCHEDULED', 'SENT', 'RESPONDED', 'MISSED', 'RESPONDED_LATE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ApprovalKind" AS ENUM ('TASK_COMPLETION', 'ESTIMATE_CHANGE', 'MANUAL_TIME', 'TIMESHEET');

-- CreateEnum
CREATE TYPE "ApprovalState" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "approval_reminder_days" INTEGER NOT NULL DEFAULT 2;

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "parent_id" UUID,
    "author_id" UUID NOT NULL,
    "kind" "CommentKind" NOT NULL DEFAULT 'REGULAR',
    "visibility" "CommentVisibility" NOT NULL DEFAULT 'EVERYONE',
    "body" JSONB NOT NULL,
    "body_text" TEXT NOT NULL,
    "mention_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "edited_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "resolved_by_id" UUID,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comment_revisions" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "body" JSONB NOT NULL,
    "body_text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comment_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comment_reactions" (
    "org_id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "emoji" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comment_reactions_pkey" PRIMARY KEY ("comment_id","user_id","emoji")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "priority" "NotificationPriority" NOT NULL DEFAULT 'NORMAL',
    "workspace_id" UUID,
    "task_id" UUID,
    "comment_id" UUID,
    "follow_up_request_id" UUID,
    "approval_id" UUID,
    "actor_id" UUID,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "url" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "read_at" TIMESTAMP(3),
    "snoozed_until" TIMESTAMP(3),
    "emailed_at" TIMESTAMP(3),
    "pushed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_settings" (
    "user_id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "channels" JSONB NOT NULL DEFAULT '{}',
    "quiet_start_min" INTEGER,
    "quiet_end_min" INTEGER,
    "digest" "DigestFrequency" NOT NULL DEFAULT 'NONE',
    "sound" BOOLEAN NOT NULL DEFAULT false,
    "work_days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "work_start_min" INTEGER NOT NULL DEFAULT 540,
    "work_end_min" INTEGER NOT NULL DEFAULT 1050,
    "away_until" TIMESTAMP(3),
    "last_digest_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "org_notification_defaults" (
    "org_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "push" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT false,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "org_notification_defaults_pkey" PRIMARY KEY ("org_id","kind")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_success_at" TIMESTAMP(3),

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "follow_ups" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "assignee_id" UUID NOT NULL,
    "once_at" TIMESTAMP(3),
    "recur_time_min" INTEGER,
    "recur_days" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "window_min" INTEGER NOT NULL DEFAULT 240,
    "note" TEXT,
    "next_at" TIMESTAMP(3),
    "consecutive_misses" INTEGER NOT NULL DEFAULT 0,
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "follow_up_requests" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "follow_up_id" UUID NOT NULL,
    "assignee_id" UUID NOT NULL,
    "state" "FollowUpState" NOT NULL DEFAULT 'SCHEDULED',
    "due_at" TIMESTAMP(3) NOT NULL,
    "sent_at" TIMESTAMP(3),
    "respond_by" TIMESTAMP(3),
    "responded_at" TIMESTAMP(3),
    "progress" INTEGER,
    "notes" TEXT,
    "blockers" TEXT,
    "escalated_to_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follow_up_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "workspace_id" UUID,
    "task_id" UUID,
    "kind" "ApprovalKind" NOT NULL,
    "state" "ApprovalState" NOT NULL DEFAULT 'PENDING',
    "requester_id" UUID NOT NULL,
    "approver_ids" UUID[],
    "level" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT,
    "decided_by_id" UUID,
    "decision_comment" TEXT,
    "decided_at" TIMESTAMP(3),
    "reminded_at" TIMESTAMP(3),
    "escalated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comments_task_id_created_at_idx" ON "comments"("task_id", "created_at");

-- CreateIndex
CREATE INDEX "comments_parent_id_idx" ON "comments"("parent_id");

-- CreateIndex
CREATE INDEX "comment_revisions_comment_id_created_at_idx" ON "comment_revisions"("comment_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_updated_at_idx" ON "notifications"("user_id", "read_at", "updated_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_task_id_updated_at_idx" ON "notifications"("user_id", "task_id", "updated_at");

-- CreateIndex
CREATE INDEX "notifications_priority_read_at_emailed_at_idx" ON "notifications"("priority", "read_at", "emailed_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_notification_id_idx" ON "notification_deliveries"("notification_id");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");

-- CreateIndex
CREATE INDEX "follow_ups_next_at_idx" ON "follow_ups"("next_at");

-- CreateIndex
CREATE INDEX "follow_ups_task_id_idx" ON "follow_ups"("task_id");

-- CreateIndex
CREATE INDEX "follow_up_requests_state_due_at_idx" ON "follow_up_requests"("state", "due_at");

-- CreateIndex
CREATE INDEX "follow_up_requests_state_respond_by_idx" ON "follow_up_requests"("state", "respond_by");

-- CreateIndex
CREATE INDEX "follow_up_requests_assignee_id_state_idx" ON "follow_up_requests"("assignee_id", "state");

-- CreateIndex
CREATE INDEX "approvals_state_created_at_idx" ON "approvals"("state", "created_at");

-- CreateIndex
CREATE INDEX "approvals_task_id_state_idx" ON "approvals"("task_id", "state");

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "comments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment_revisions" ADD CONSTRAINT "comment_revisions_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment_reactions" ADD CONSTRAINT "comment_reactions_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_requests" ADD CONSTRAINT "follow_up_requests_follow_up_id_fkey" FOREIGN KEY ("follow_up_id") REFERENCES "follow_ups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- §7.1 comment search, same 'simple' config as tasks. Generated, so it can never drift.
ALTER TABLE "comments" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', coalesce("body_text", ''))) STORED;
CREATE INDEX "comments_search_vector_idx" ON "comments" USING GIN ("search_vector");

-- §8.1 at most one open (unread) collapse row per person and task is not enforced here:
-- collapsing is a 2-minute window chosen by the worker, which runs rows one at a time per user.

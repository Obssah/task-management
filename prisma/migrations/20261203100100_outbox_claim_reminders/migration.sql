-- Workers claim outbox rows before slow deliveries (push, email), so no transaction stays open
-- across network calls. Claimed rows not finished in 5 minutes go back to PENDING.
ALTER TYPE "OutboxStatus" ADD VALUE 'PROCESSING';
ALTER TABLE "outbox" ADD COLUMN "claimed_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "task_reminders" (
    "task_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "due_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_reminders_pkey" PRIMARY KEY ("task_id","kind","due_at")
);

-- CreateEnum
CREATE TYPE "PunchType" AS ENUM ('CLOCK_IN', 'LUNCH_OUT', 'LUNCH_IN', 'CLOCK_OUT');

-- CreateEnum
CREATE TYPE "PunchSource" AS ENUM ('PHONE', 'FIELD', 'CORRECTION', 'AUTO_CLOSE');

-- CreateEnum
CREATE TYPE "PunchReview" AS ENUM ('NONE', 'PENDING', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AttendanceDayState" AS ENUM ('OPEN', 'COMPLETE', 'INCOMPLETE', 'ABSENT', 'LEAVE', 'HOLIDAY');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "attendance_accuracy_m" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN     "attendance_auto_close_min" INTEGER NOT NULL DEFAULT 360,
ADD COLUMN     "attendance_grace_min" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "attendance_lunch_max_min" INTEGER NOT NULL DEFAULT 90,
ADD COLUMN     "attendance_lunch_min" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "attendance_photo_days" INTEGER NOT NULL DEFAULT 90;

-- CreateTable
CREATE TABLE "offices" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radius_m" INTEGER NOT NULL,
    "timezone" TEXT NOT NULL,
    "qr_secret" TEXT NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "office_displays" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "office_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "last_seen_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "office_displays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_days" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "date" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "state" "AttendanceDayState" NOT NULL DEFAULT 'OPEN',
    "scheduled_start" TIMESTAMP(3),
    "scheduled_end" TIMESTAMP(3),
    "late_min" INTEGER NOT NULL DEFAULT 0,
    "early_leave_min" INTEGER NOT NULL DEFAULT 0,
    "lunch_min" INTEGER NOT NULL DEFAULT 0,
    "worked_min" INTEGER NOT NULL DEFAULT 0,
    "overtime_min" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_punches" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "day_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "PunchType" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "source" "PunchSource" NOT NULL,
    "office_id" UUID,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracy_m" DOUBLE PRECISION,
    "distance_m" DOUBLE PRECISION,
    "ip" TEXT,
    "user_agent" TEXT,
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "review_state" "PunchReview" NOT NULL DEFAULT 'NONE',
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMP(3),
    "superseded_by_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_punches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "offices_org_id_idx" ON "offices"("org_id");

-- CreateIndex
CREATE UNIQUE INDEX "office_displays_token_hash_key" ON "office_displays"("token_hash");

-- CreateIndex
CREATE INDEX "office_displays_office_id_idx" ON "office_displays"("office_id");

-- CreateIndex
CREATE INDEX "attendance_days_org_id_date_idx" ON "attendance_days"("org_id", "date");

-- CreateIndex
CREATE INDEX "attendance_days_state_scheduled_end_idx" ON "attendance_days"("state", "scheduled_end");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_days_user_id_date_key" ON "attendance_days"("user_id", "date");

-- CreateIndex
CREATE INDEX "attendance_punches_day_id_idx" ON "attendance_punches"("day_id");

-- CreateIndex
CREATE INDEX "attendance_punches_user_id_at_idx" ON "attendance_punches"("user_id", "at");

-- CreateIndex
CREATE INDEX "attendance_punches_org_id_review_state_idx" ON "attendance_punches"("org_id", "review_state");

-- AddForeignKey
ALTER TABLE "office_displays" ADD CONSTRAINT "office_displays_office_id_fkey" FOREIGN KEY ("office_id") REFERENCES "offices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_day_id_fkey" FOREIGN KEY ("day_id") REFERENCES "attendance_days"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written from here (SPEC.md §15.1, D79): Prisma's schema cannot express these.

-- One live punch of each kind per day: a double tap or two phones at once record one punch.
CREATE UNIQUE INDEX "attendance_punches_one_live_per_type" ON "attendance_punches" ("day_id", "type")
  WHERE "superseded_by_id" IS NULL;

-- Punches are append-only. Who, when and which punch never change, and a punch is never
-- deleted, except by the erasure of a person's data, which sets app.attendance_erase for its
-- own transaction.
CREATE FUNCTION attendance_punches_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.attendance_erase', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'attendance punches cannot be deleted';
  END IF;
  IF NEW."user_id" IS DISTINCT FROM OLD."user_id"
     OR NEW."org_id" IS DISTINCT FROM OLD."org_id"
     OR NEW."day_id" IS DISTINCT FROM OLD."day_id"
     OR NEW."type" IS DISTINCT FROM OLD."type"
     OR NEW."at" IS DISTINCT FROM OLD."at"
     OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."latitude" IS DISTINCT FROM OLD."latitude"
     OR NEW."longitude" IS DISTINCT FROM OLD."longitude"
     OR NEW."accuracy_m" IS DISTINCT FROM OLD."accuracy_m"
     OR NEW."office_id" IS DISTINCT FROM OLD."office_id" THEN
    RAISE EXCEPTION 'attendance punches cannot be changed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER attendance_punches_append_only
  BEFORE UPDATE OR DELETE ON "attendance_punches"
  FOR EACH ROW EXECUTE FUNCTION attendance_punches_append_only();

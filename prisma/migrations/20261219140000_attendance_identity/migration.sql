-- CreateEnum
CREATE TYPE "AttendanceDeviceState" AS ENUM ('PENDING', 'ACTIVE', 'REVOKED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "attendance_notice_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "attendance_punches" ADD COLUMN     "device_id" UUID;

-- CreateTable
CREATE TABLE "attendance_devices" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "credential_id" TEXT NOT NULL,
    "public_key" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "synced" BOOLEAN NOT NULL DEFAULT false,
    "label" TEXT NOT NULL,
    "user_agent" TEXT,
    "state" "AttendanceDeviceState" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_challenges" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_photos" (
    "punch_id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "data" BYTEA NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_photos_pkey" PRIMARY KEY ("punch_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_devices_credential_id_key" ON "attendance_devices"("credential_id");

-- CreateIndex
CREATE INDEX "attendance_devices_user_id_state_idx" ON "attendance_devices"("user_id", "state");

-- CreateIndex
CREATE INDEX "attendance_devices_org_id_state_idx" ON "attendance_devices"("org_id", "state");

-- CreateIndex
CREATE INDEX "attendance_challenges_user_id_purpose_idx" ON "attendance_challenges"("user_id", "purpose");

-- CreateIndex
CREATE INDEX "attendance_challenges_expires_at_idx" ON "attendance_challenges"("expires_at");

-- CreateIndex
CREATE INDEX "attendance_photos_expires_at_idx" ON "attendance_photos"("expires_at");

-- CreateIndex
CREATE INDEX "attendance_photos_user_id_idx" ON "attendance_photos"("user_id");


-- Hand-written (SPEC.md §15.3): one active attendance phone per person.
CREATE UNIQUE INDEX "attendance_devices_one_active_per_user" ON "attendance_devices" ("user_id")
  WHERE "state" = 'ACTIVE';

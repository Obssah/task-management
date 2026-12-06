-- The first Super Admin's invitation comes from the bootstrap command, not a person.
-- AlterTable
ALTER TABLE "invitations" ALTER COLUMN "invited_by_id" DROP NOT NULL;

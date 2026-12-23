-- AlterTable
ALTER TABLE "account" ADD COLUMN     "session_version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "clause_version" ADD COLUMN     "na_reason" TEXT,
ADD COLUMN     "structured_data" JSONB;

-- CreateTable
CREATE TABLE "revoked_session" (
    "id" UUID NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "revoked_session_pkey" PRIMARY KEY ("id")
);


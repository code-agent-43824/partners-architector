-- CreateTable
CREATE TABLE "earlier_protocol" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "document" JSONB NOT NULL,
    "completed_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "earlier_protocol_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "earlier_protocol_session_id_idx" ON "earlier_protocol"("session_id");

-- AddForeignKey
ALTER TABLE "earlier_protocol" ADD CONSTRAINT "earlier_protocol_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

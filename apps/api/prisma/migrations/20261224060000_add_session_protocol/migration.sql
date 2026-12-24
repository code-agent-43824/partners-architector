-- CreateTable
CREATE TABLE "session_protocol" (
    "session_id" UUID NOT NULL,
    "document" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "session_protocol_pkey" PRIMARY KEY ("session_id")
);

-- AddForeignKey
ALTER TABLE "session_protocol" ADD CONSTRAINT "session_protocol_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;


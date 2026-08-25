-- CreateEnum
CREATE TYPE "questionnaire_importance" AS ENUM ('low', 'medium', 'high');

-- AlterTable
ALTER TABLE "questionnaire_answer" ADD COLUMN     "importance" "questionnaire_importance";

-- AlterTable
ALTER TABLE "questionnaire_invite" ADD COLUMN     "opened_at" TIMESTAMP(3),
ADD COLUMN     "submitted_at" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "questionnaire_answer_invite_id_question_id_key" ON "questionnaire_answer"("invite_id", "question_id");

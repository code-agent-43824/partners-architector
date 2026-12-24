-- Cases that exist already are filled with mvp-draft-2 by the default: the
-- questionnaire appeared when it was the current set.

-- AlterTable
ALTER TABLE "partnership" ADD COLUMN     "question_set_version" TEXT NOT NULL DEFAULT 'mvp-draft-2';

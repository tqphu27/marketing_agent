-- Plan 9c: instructions for model tasks live in the knowledge store (kind `prompt`), and each model call records the
-- instructions' version and the context blocks it read. The default text is loaded by the API on start.
ALTER TYPE "KnowledgeKind" ADD VALUE 'prompt';

ALTER TABLE "ai_calls" ADD COLUMN     "context_reads" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "prompt_version" TEXT;

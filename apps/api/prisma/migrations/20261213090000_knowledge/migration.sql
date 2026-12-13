-- CreateEnum
CREATE TYPE "KnowledgeLevel" AS ENUM ('system', 'industry', 'sub_industry', 'brand');

-- CreateEnum
CREATE TYPE "KnowledgeKind" AS ENUM ('rule', 'question_set', 'script_template', 'rubric', 'exemplar', 'principle', 'concept_pattern');

-- CreateEnum
CREATE TYPE "KnowledgeStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "KnowledgeMerge" AS ENUM ('override', 'additive', 'locked');

-- AlterTable
ALTER TABLE "brands" ADD COLUMN     "channel_type" TEXT NOT NULL DEFAULT 'business',
ADD COLUMN     "sub_industry" TEXT;

-- AlterTable
ALTER TABLE "job_runs" ADD COLUMN     "knowledge_refs" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "knowledge_items" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "scope" TEXT NOT NULL,
    "level" "KnowledgeLevel" NOT NULL,
    "scope_code" TEXT,
    "brand_id" UUID,
    "kind" "KnowledgeKind" NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "merge_policy" "KnowledgeMerge" NOT NULL DEFAULT 'override',
    "applies_to_channel_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "KnowledgeStatus" NOT NULL DEFAULT 'draft',
    "source" JSONB,
    "change_note" TEXT,
    "created_by_id" UUID,
    "published_by_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "is_demo" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "knowledge_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledge_items_status_kind_idx" ON "knowledge_items"("status", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_items_scope_key_version_key" ON "knowledge_items"("scope", "key", "version");

-- AddForeignKey
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- One live version and one draft per piece of knowledge.
CREATE UNIQUE INDEX "knowledge_items_published_key" ON "knowledge_items"("scope", "key") WHERE "status" = 'published';
CREATE UNIQUE INDEX "knowledge_items_draft_key" ON "knowledge_items"("scope", "key") WHERE "status" = 'draft';
CREATE INDEX "knowledge_items_brand_id_idx" ON "knowledge_items"("brand_id");
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_scope_matches" CHECK (
  ("level" = 'system' AND "scope" = 'system' AND "scope_code" IS NULL AND "brand_id" IS NULL) OR
  ("level" = 'industry' AND "scope" = 'industry:' || "scope_code" AND "brand_id" IS NULL) OR
  ("level" = 'sub_industry' AND "scope" = 'sub_industry:' || "scope_code" AND "brand_id" IS NULL) OR
  ("level" = 'brand' AND "scope" = 'brand:' || "brand_id"::text AND "scope_code" IS NULL)
);
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_version_positive" CHECK ("version" > 0);
ALTER TABLE "brands" ADD CONSTRAINT "brands_channel_type_known" CHECK ("channel_type" IN ('personal', 'business'));

-- The F&B story playbook that used to live in code becomes the first published knowledge, so every
-- environment generates the same content as before until staff publish a new version.
INSERT INTO "knowledge_items" ("id", "updated_at", "scope", "level", "scope_code", "kind", "key", "version", "title", "payload", "merge_policy", "status", "published_at", "change_note") VALUES
(gen_random_uuid(), CURRENT_TIMESTAMP, 'industry:fnb', 'industry', 'fnb', 'script_template', 'story_video.script', 1,
 'Video kể chuyện quán 30 giây',
 '{"format":"story_video","beats":[{"section":"hook","seconds":3,"line":"Bạn có tò mò vì sao quán giữ cách làm {dish_lower} này không?"},{"section":"story","seconds":20,"line":"Mình là {persona}. {story}"},{"section":"visit","seconds":7,"line":"Ghé {address} thử {dish} giá {price} nhé."}],"duration":{"min":25,"max":35},"caption":"{key_message}\n\nGhé {address} thử {dish} giá {price} nhé.","hashtags":["#BepViet","#ChuyenCuaQuan"],"shots":[{"description":"Cận cảnh món vừa ra bếp.","onScreen":"dish"},{"description":"Quay nhân vật kể chuyện tại quán và xen cảnh thao tác trong bếp.","onScreen":"persona"},{"description":"Đặt món lên bàn, giữ chữ địa chỉ đến hết cảnh.","onScreen":"address"}]}',
 'override', 'published', CURRENT_TIMESTAMP, 'Chuyển từ playbook trong code.'),
(gen_random_uuid(), CURRENT_TIMESTAMP, 'industry:fnb', 'industry', 'fnb', 'question_set', 'story_video.question', 1,
 'Câu hỏi xin câu chuyện thật của quán',
 '{"questions":[{"id":"story","text":"Vì sao bạn chọn cách làm món này? Kể một chuyện thật đã xảy ra tại quán mà bạn muốn đưa vào video.","hint":"Không cần ghi giá hay địa chỉ. Bấm Bỏ qua sẽ dừng bài này và không trừ credit."}]}',
 'override', 'published', CURRENT_TIMESTAMP, 'Chuyển từ playbook trong code.'),
(gen_random_uuid(), CURRENT_TIMESTAMP, 'system', 'system', NULL, 'rule', 'ads.no-superlatives', 1,
 'Không so sánh tuyệt đối khi chưa có bằng chứng',
 '{"text":"Luật Quảng cáo không cho dùng các từ như nhất, số 1 khi không có tài liệu chứng minh.","bannedPhrases":["ngon nhất","rẻ nhất","tốt nhất","số 1","số một","nhất Việt Nam","nhất Sài Gòn","nhất Hà Nội"]}',
 'locked', 'published', CURRENT_TIMESTAMP, 'Bản đầu.');

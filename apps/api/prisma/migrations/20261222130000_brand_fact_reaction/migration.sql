-- How customers took a post, as the owner tells it (design section 4).
ALTER TABLE "brand_facts" DROP CONSTRAINT "brand_facts_topic_check";
ALTER TABLE "brand_facts" ADD CONSTRAINT "brand_facts_topic_check" CHECK ("topic" IN ('hours', 'tone', 'avoid', 'audience', 'promotion', 'branch', 'reaction', 'other'));

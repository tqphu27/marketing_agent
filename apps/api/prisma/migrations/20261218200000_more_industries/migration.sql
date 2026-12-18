-- The product serves every kind of brand, not only food and drink: add the industries a saved list does not have yet.
UPDATE "settings" SET "value" = jsonb_set("value", '{industries}', ("value"->'industries') || COALESCE((
  SELECT jsonb_agg(added.item ORDER BY added.n)
  FROM jsonb_array_elements('[{"id": "retail", "label": "Bán lẻ, cửa hàng"}, {"id": "fashion", "label": "Thời trang"}, {"id": "beauty", "label": "Làm đẹp, spa"}, {"id": "health", "label": "Sức khoẻ, thể thao"}, {"id": "education", "label": "Giáo dục, đào tạo"}, {"id": "home", "label": "Nhà cửa, xây dựng, bất động sản"}, {"id": "travel", "label": "Du lịch, lưu trú"}, {"id": "services", "label": "Dịch vụ, tư vấn"}, {"id": "creative", "label": "Sáng tạo, giải trí"}, {"id": "other", "label": "Ngành khác"}]'::jsonb) WITH ORDINALITY AS added(item, n)
  WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements("settings"."value"->'industries') AS kept WHERE kept->>'id' = added.item->>'id')
), '[]'::jsonb)), "updated_at" = CURRENT_TIMESTAMP
WHERE "key" = 'META' AND jsonb_typeof("value"->'industries') = 'array';

# Hiện trạng so với spec và thiết kế

Cập nhật 16/12/2026. Ai làm xong một phần ở đây thì sửa lại dòng tương ứng trong cùng commit.

## Tài liệu nào nói gì

Khi các tài liệu nói khác nhau, tin theo thứ tự này:

1. **`DECISIONS.md`**: những gì đã quyết định và đã làm. Đây là nguồn đúng nhất về hành vi hiện tại.
2. **`docs/spec-doi-marketing-ai.md`**: spec gốc của chủ dự án cho giai đoạn đội marketing AI (9/12/2026). Mục 0–9 mô tả sản phẩm cần có. Các chỗ đã làm khác spec được ghi ở mục "Lệch so với spec" bên dưới.
3. **`reports/Hệ thống agent viết kịch bản.md`**: báo cáo nghiên cứu và **đề xuất** kiến trúc cho luồng viết nội dung. Mục 7 là kiến trúc gốc; mục 8 là bản mở rộng từ tài liệu tham khảo (chiến lược, kho ý tưởng, nhân vật, chất liệu, `needs_input`, loại kênh). Chưa phải quyết định: chỉ phần nào đã ghi trong `DECISIONS.md` mới là đã chốt.
4. **`reports/Giao diện quan sát pipeline agent.md`**: đề xuất trang quan sát cho admin (sơ đồ, cảnh báo, nhật ký sự kiện) và lộ trình 5 giai đoạn. Giai đoạn 1–2 đã làm; phần sau thay bằng `docs/ke-hoach-bo-nao.md`.
5. **`docs/ke-hoach-bo-nao.md`**: kế hoạch tiếp theo của bộ não (15/12/2026), gồm nguyên tắc giao diện tối giản, danh sách 52 mục nạp từ tài liệu Content OS V3, phanh và cá nhân hoá.
6. **`docs/ui-theme.md`**: token màu, badge, quy ước CSS. Từ 18/12/2026 toàn web dùng kiểu kính, không còn thanh trên; mọi điều hướng nằm ở thanh bên trái. Tên tạm của sản phẩm là BriefFlock. Admin có hai chế độ Trò chuyện (Quán của tôi) / Làm việc như chủ quán. Bảng cuộn trong khung và có phân trang dùng chung (`Pagination` trong `components/ui.tsx`).
7. Spec cũ của chợ creator (mục 0–18) nằm ngoài repo; phần đó đã xong và đang ẩn sau cờ.

## Theo thứ tự dựng của spec (mục 9.1)

| Bước | Spec yêu cầu | Hiện trạng |
|---|---|---|
| 1. Ẩn creator | Cờ `FEATURE_CREATOR_MARKET=false`, không còn đường vào | **Xong.** Có test `feature-flags` |
| 2. Khung chat và thẻ | Chat SSE, `chat_messages`, `action_cards`, Cần bạn làm | **Xong phần khung.** Câu trả lời trong chat vẫn là câu cố định gửi qua SSE, **chưa có vòng lặp mô hình**, chưa có tool, chưa có trần token (`CHAT_DAILY_TOKEN_CAP`). Đủ 10 loại thẻ, thẻ xử lý đúng một lần, hết hạn sau `CARD_TTL_HOURS` (24 giờ) |
| 3. Hồ sơ từ link | Job `brand_extract`, thẻ link_input/question/brand_review, màn Thương hiệu | **Chưa làm phần chạy thật.** Thẻ có trong giao diện nhưng không có job đọc link. Hồ sơ, món và chi nhánh hiện chỉ có từ seed (bảng `menu_items`, `branches` dùng chung với base). Màn Thương hiệu cho ops/admin đã có (`/admin/brands`) |
| 4. Kế hoạch | Playbook, `plan_draft`, thẻ plan_review, màn Kế hoạch, sổ credit (giữ, trừ, trả) | **Một phần.** Có `plans`, `plan_items`, job `plan_draft`, thẻ duyệt theo từng mục, màn Kế hoạch. Playbook thành kho kiến thức phân tầng. **Chưa có** giữ credit lúc duyệt kế hoạch (xem phần lệch). Nút **Làm bài mới** trong chat (16/12) tạo một ý tưởng bài và bắt đầu `plan_draft`; chưa có màn quản lý món, chi nhánh hay danh sách ý tưởng |
| 5. Nội dung văn bản và kiểm tra | `script_write`, `caption_write`, chuỗi kiểm tra, thẻ asset_review | **Có luồng chạy cho video kể chuyện.** Gồm script, caption và brief quay/dựng (`edit_spec_write`); kiểm tra cấu trúc, luật cứng, khớp dữ kiện, cụm từ bị cấm. **Bước viết vẫn điền khung từ dữ kiện**; đã có lớp gọi mô hình và cờ chọn người viết cho `script_write` (GĐ5a, 16/12), chưa bật cho quán nào. **Chưa có** chấm giọng điệu (spec 4.5 bước 4) và nhãn quảng cáo khi là bài quảng cáo. **Chưa có** yêu cầu sửa tạo phiên bản mới |
| 6. Ảnh và slide | `image_make`, `slide_render` | **Chưa làm** |
| 7. Thư viện và video | Tải clip, `clip_analyze`, `edit_spec_write`, worker dựng, `npm run doctor` | **Chưa làm phần chạy thật.** Có bảng `library_items`, `content_assets` và màn Thư viện, nhưng file chỉ từ seed (video demo dựng sẵn bằng `apps/api/scripts/demo-media.sh`). Chưa tải clip, chưa phân tích, chưa dựng bằng ffmpeg |
| 8. Gói đăng, số liệu, bài học, báo cáo tuần | Thẻ publish_pack, metrics_request, bài học từ 5 bài, báo cáo tuần | **Một phần.** Thẻ đăng và nhập số liệu thủ công đã chạy, bảng `content_metrics` và `brand_lessons` có. Màn Kết quả có. Bài học và báo cáo tuần hiện từ seed, chưa có job tự sinh. Chưa nhập số liệu bằng ảnh chụp |
| 9. Hoàn thiện | Trạng thái rỗng, lỗi, điện thoại, bàn phím | **Làm dần.** Đã biết: trên điện thoại, bấm dòng trong hàng đợi `/admin/runs` không mở bảng chi tiết |

## Luồng làm nội dung đang chạy

```
content_ideas (nút "Làm bài mới" trong chat, hoặc seed)
  → plan_draft → [chủ quán duyệt mục kế hoạch]
  → script_write ──(thiếu câu chuyện thật)──► chờ chủ quán kể, tối đa 7 ngày, hết hạn thì dừng, không trừ credit
  → caption_write + edit_spec_write
  → gom bộ: kiểm tra lại, trừ credit đúng một lần (thiếu credit thì chờ nạp, tối đa 7 ngày)
  → [chủ quán duyệt bộ nội dung]
```

- Trạng thái job: `queued`, `waiting_user`, `needs_review`, `waiting_credit`, `committed`, `cancelled_no_charge`. Bài trượt kiểm tra vào `needs_review`; nhân viên cho chạy lại ở bảng chi tiết bước.
- Mỗi job đọc kiến thức đã gộp từ 4 tầng (Hệ thống → Ngành → Ngành phụ → Quán) và ghi lại phiên bản đã dùng.
- Mọi đổi trạng thái và thao tác được ghi vào `pipeline_events`, mỗi lần chạy vào `job_attempts`.
- Admin xem ở:
  - `/admin/brain` (làm lại 15/12, giai đoạn 2 kế hoạch bộ não): chấm trạng thái đầu trang (Ổn, Cần xem, Cần xử lý) và ô chọn quán dùng chung cho ba tab. **Đội agent**: 5 bước làm bài kèm tỉ lệ đạt 30 ngày; bấm một bước ra khung Vào, Đọc, Kiểm, Ra, mục gập rẽ nhánh, và "Xem một bài thật" với giá trị thật của từng lần chạy, kể cả lần trượt (`job_attempts.context_snapshot`, `output`). **Kiến thức**: cây theo tầng và duyệt theo module, hoặc khi chọn quán thì gom theo việc. **Vận hành**: Cần xử lý (cảnh báo, hàng đợi đứng, bộ quét dừng, nháp kiến thức quá 7 ngày), Ngay lúc này (số bài mỗi bước), 30 ngày. Bản thiết kế ở `packages/shared/src/blueprint.ts`, có test giữ khớp với code.
  - `/admin/knowledge`: kho kiến thức.
  - `/admin/runs`: hàng đợi và chi tiết từng bước, có dòng thời gian của bài.
- Bộ quét chạy mỗi phút, có 13 luật cảnh báo (`pipelineAlertRules` trong `packages/shared/src/pipeline.ts`), lưu ở `pipeline_alerts` và `pipeline_sweeps`.

## Ý tưởng bài: hiện trạng và hướng đi

- **Hiện có:** bảng `content_ideas` gồm `topic`, `key_message`, `persona_name`, `material_key`, `menu_item_id`, `branch_id`, `scheduled_at`, `credits`. Mỗi ý tưởng có đúng một video kể chuyện. Câu chuyện thật nằm ở `brand_materials` theo `material_key`, chủ quán kể qua thẻ câu hỏi.
- **Spec nói:** chủ quán nói mục tiêu trong chat, hệ thống tự lập kế hoạch (spec mục 1 bước 3, mục 4.3).
- **Báo cáo đề xuất (mục 8.3):** chiến lược thương hiệu (trụ cột, tỉ lệ) → kho ý tưởng `idea_bank` (topic, góc, trụ cột, công thức, một key message, chất liệu cần có, khả thi) → chủ quán gắn sao hoặc loại → kế hoạch chọn bài từ kho.
- **Đã có (16/12):** nút "Làm bài mới" trong chat cho mọi thành viên quán: mặc định bấm "Lên bài giúp mình" là đội tự đọc hồ sơ và lịch sử rồi chọn món, góc, thông điệp (làm lại 18/12; chọn theo luật, hoặc bằng mô hình khi bật việc `idea_suggest`); chỉ hỏi món, địa chỉ khi hồ sơ chưa có. "Mình có ý riêng" thì chọn món và viết một câu. Chat cũng nhận việc này qua `tu_len_bai` khi bật mô hình chat. Bài nào cũng cần một món và một địa chỉ, kể cả kênh cá nhân. Tạo một `content_ideas` (giá credit lấy từ Cấu hình `VIDEO_IDEA_CREDITS`, mặc định 10, chốt lúc tạo; đăng 7:30 sáng hôm sau, giờ Việt Nam) rồi gọi `VideoWorkflow.enqueue(..., 'plan_draft')`. Có câu chuyện thì lưu vào `brand_materials` với khoá `idea.<id>`, không có thì bước viết hỏi như cũ. Thẻ duyệt kế hoạch chỉ ghi "video đầu tiên" với bài đầu của quán, các bài sau ghi tên chủ đề (17/12).
- **Chưa chốt** giữa hai hướng chủ quán nói mục tiêu và kho ý tưởng; nút trên chỉ là đường vào tối thiểu. Agent làm khâu đầu vào thì dựng trên `content_ideas` hiện có, gọi `VideoWorkflow.enqueue(tx, brandId, ideaId, 'plan_draft')` để bắt đầu. Không tự dựng bảng chiến lược hay `idea_bank` khi chưa được yêu cầu.

## Quyền theo thành viên quán

- Ai là thành viên quán (`brand_members`) thì có đủ quyền ở quán đó (chat, bấm thẻ, nạp credit trong thẻ, làm bài mới), bất kể vai trò toàn hệ thống. Admin và ops ở quán không phải của mình chỉ xem; gửi thao tác thì nhận 403 `NOT_BRAND_MEMBER`.
- Admin và ops tạo quán riêng ở menu **Quán của tôi** (`/admin/my-brand`, `POST /me/brands`), thành chủ quán của nó, dùng chat như chủ quán mà không rời khu admin. Có nhiều quán thì chọn ở đầu trang.
- Chọn thương hiệu (17/12/2026): web gửi quán đang chọn trong header `X-Brand-Id` cho mọi lời gọi; `BrandsService.requireMembership` đọc nó, kiểm người gọi là thành viên (không phải thì 404), không gửi thì dùng quán duy nhất, có nhiều quán mà không gửi thì 400 `BRAND_REQUIRED`. Từ 17/12/2026 không còn ô chọn thương hiệu ở thanh bên. Màn Chat có danh sách đoạn chat (mỗi thương hiệu một đoạn, kèm loại và số việc đang chờ); trên điện thoại danh sách và đoạn chat thay nhau, có nút quay lại. Cần bạn làm, Kế hoạch, Nội dung, Thư viện, Kết quả, Chi phí hiện mọi thương hiệu, có bộ lọc "Tất cả thương hiệu / từng thương hiệu" (`?brand=`) ở cuối hàng đầu của từng màn, bên phải (Kế hoạch: trong thanh lịch); Kết quả và Chi phí khi xem tất cả là bảng mỗi thương hiệu một dòng. Cài đặt vẫn từng thương hiệu một, chọn bằng bộ lọc trong màn (gửi `X-Brand-Id`). Thanh trên của khu chủ quán (máy tính) có hai chế độ Chat / Làm việc: Chat là màn chat (danh sách đoạn chat, khung chat, bảng Tổng quan), không menu; Làm việc là các màn còn lại có menu, không có mục Chat. Nút đóng/mở bảng Tổng quan nằm ở đầu khung chat, cạnh credit. Màn Quán của tôi của admin/ops dùng cùng danh sách đoạn chat, nút Thêm quán ở đầu danh sách. `GET /me/brands` trả `channelType`, `pendingCount`.
- Các màn `/brand/*` (Kế hoạch, Nội dung, Chi phí...) vẫn chỉ cho vai `brand_owner`, `brand_member`; trong Quán của tôi các liên kết tới đó bị ẩn.

## Lệch so với spec (đã quyết định)

- **Credit:** spec mục 8.6 giữ credit lúc duyệt kế hoạch, trừ khi giao, trả khi huỷ. Hiện tại không giữ; trừ một lần lúc gom đủ bộ nội dung đã qua kiểm tra, thiếu thì chờ nạp. Huỷ trước đó thì không trừ gì (`DECISIONS.md`, mục luồng video P0).
- **Playbook** (spec 4.2) thành kho kiến thức phân tầng có phiên bản và phát hành, do ops soạn và admin phát hành.
- **Thêm trạng thái chờ câu chuyện thật** (`waiting_user`) theo báo cáo mục 8.4; spec không có.
- **Thanh 5 bước** ở đầu chat gộp thành một nút "Bước x/5" (bố cục chat v2).
- **MCP** (spec để sau, cờ `FEATURE_MCP`): đã làm sớm nhưng cho **nhân viên**, không cho khách. Admin, ops nối Claude Code (token cá nhân) hoặc ChatGPT, Claude app (OAuth) để làm thay bước viết kịch bản, caption, brief quay dựng; bài nộp vẫn qua cùng kiểm tra. Executor của khách vẫn chưa làm. Theo kế hoạch bộ não mục 9.9.

## Vùng bộ não

Luồng làm nội dung và trang quan sát do một session riêng phụ trách; các file thuộc vùng này liệt kê trong `CLAUDE.md`. Theo `reports/Giao diện quan sát pipeline agent.md`, giai đoạn 1 (nhật ký sự kiện), 2 (sơ đồ Đang chạy, cảnh báo) và chế độ Thiết kế đã xong. Tiếp theo theo `docs/ke-hoach-bo-nao.md`:

1. ~~Nạp tài liệu Content OS V3~~ **Xong 15/12:** 52 bản nháp trên DB dev (lệnh `knowledge:import`, file nạp trong `reports/sources/`), duyệt theo module ở `/admin/knowledge` tab "Theo tài liệu". Chưa module nào được duyệt; chưa bước nào đọc các mục này. **Giai đoạn 1b xong:** kho chia theo mảng (Video ngắn, Bài ảnh, Quảng cáo, Chăm sóc khách, sửa ở Cài đặt → Danh mục), bước video chỉ đọc mục của mảng Video ngắn và mục dùng chung; tài liệu nguồn và tên module cũng nằm trong Cài đặt.
2. ~~Làm lại `/admin/brain` thành 3 tab tối giản~~ **Xong 15/12.**
3. ~~Phanh~~ **Xong 15/12 (giai đoạn 3):** 20 bài mẫu (`npm run eval:seed -w apps/api`), mỗi bản nháp kiến thức phải Thử trên bộ bài mẫu và không kém bản đang dùng mới đăng được (hoặc ghi lý do), "Về bản trước", tỉ lệ trượt 7 ngày sau khi đăng kèm cảnh báo `release_regression`, Tạm dừng cả hệ thống / một bước / một quán. Xem `docs/ke-hoach-bo-nao.md` mục 6.4.
4. ~~Giao diện Bộ não dạng sơ đồ~~ **Xong 16/12:** tab Đội agent là sơ đồ các ô có chi tiết bên dưới, tab Vận hành có 5 ô số liệu kèm xu hướng 14 ngày (`GET /admin/brain/trend`), kết quả thử kiến thức là lưới ô bài mẫu.
5. Cá nhân hoá: ~~giọng quán~~ (**xong 17/12**: loại kiến thức `voice`, mã `brand.voice`, admin nhập; khung có ô `{greeting}`, `{pronoun}`; mô hình viết và người chấm đọc giọng; kế hoạch mục 7.5), ~~cho bộ viết đọc bài học, nâng bài học lên tầng ngành~~ (**xong 17/12**: bài học có trạng thái đề xuất hoặc đã xác nhận, chủ quán bấm "Đúng" ở trang Kết quả; mô hình đọc tối đa 3 bài đã xác nhận; bài học giống nhau ở 3 quán cùng ngành thành bản nháp nguyên tắc tầng Ngành; kế hoạch mục 7.6), ~~đo độ khác nhau giữa hai quán~~ (**xong 17/12**: 2 bài mẫu "Hai quán cùng món", phần Thử hiện độ trùng cụm 3 từ; khung 27–29%, mô hình 6–7%; kế hoạch mục 7.7), ghi nhớ điều chủ quán dặn (`brand_facts`, kế hoạch mục 7.4; **phần nhân viên nhập xong 17/12**: nhân viên đề xuất, admin xác nhận, mô hình đọc tối đa 10 ghi nhớ đã xác nhận; rút ghi nhớ từ chat và thẻ "Đúng không?" cho chủ quán chờ GĐ6; kế hoạch mục 7.8).
6. Người viết dùng mô hình (giai đoạn 5, kế hoạch mục 8). **5a xong 16/12:** lớp gọi mô hình (`knowledge/model-client.ts`, Claude Opus 5.5, structured outputs, cache phần cố định), cờ người viết cho từng bước và từng quán (nay là tuyến trong `ai_routes`, xem dòng 7), lời gọi mô hình nằm ngoài transaction, mỗi lần chạy ghi người viết, token và chi phí (`job_attempts.writer`, `cost_micro_usd`…). Thiếu `ANTHROPIC_API_KEY` thì bước chọn mô hình vẫn viết theo khung. **5b xong 17/12:** chuỗi kiểm tra có chế độ riêng cho bài do mô hình viết (không đòi đúng chữ của khung; nhịp câu chuyện phải giữ chi tiết thật, không bịa giá, số điện thoại hay con số), prompt đọc thêm nguyên tắc, mẫu concept và tối đa 2 bài mẫu, thêm 5 bài mẫu bẫy (tổng 25). Chưa chạy với mô hình thật. **5c đã dựng 17/12:** người chấm `script_qc` cho kịch bản đã qua kiểm tra, chỉ ghi điểm 0–100 vào `job_attempts`, bật ở tab Mô hình (việc Chấm kịch bản); điểm trung bình 7 ngày ở ô Kịch bản của tab Đội agent. Chờ khoá và 2 tuần số liệu trước khi cho chặn bài (5e). **5d xong 17/12:** caption và brief quay/dựng cũng định tuyến được sang mô hình (cùng phanh Thử); mô hình chỉ viết chữ, khung giữ hashtag của đội, số giây và chữ trên hình; có chế độ kiểm tra riêng. Brief chưa đọc ảnh, video của quán. **5e đã dựng 17/12:** đã chạy thật với OpenAI, cả ba việc viết đạt 25/25 bài mẫu. Người chấm có ngưỡng chặn tuỳ chọn; chỉ đặt được khi số liệu 30 ngày của mọi quán cho thấy điểm thấp đi cùng việc chủ quán bắt sửa, hoặc admin ghi lý do. Có dòng tỉ lệ chủ quán duyệt ngay theo người viết. Còn chờ: bật mô hình cho mọi quán và đủ số liệu để đặt ngưỡng. Còn chờ Q6 (khoá API) và Q7 (giá credit).
7. Nền chung cho mọi chỗ dùng mô hình (5a', kế hoạch mục 9, làm trước 5b). **9a xong 16/12:** `knowledge/model-gateway.ts` gọi Anthropic (SDK của hãng), OpenAI và Gemini (Vercel AI SDK), ghi mọi lời gọi vào `ai_calls`, tính giá từ bảng `ai_model_prices`; chưa gọi thử thật với OpenAI, Gemini. **9b xong 16/12:** danh sách việc (`packages/shared/src/ai-tasks.ts`), bảng `ai_routes` thay `writer_settings`, admin chọn hãng, mô hình, effort cho từng việc và từng quán qua `GET/POST /admin/ai-routes` (chưa có màn, chưa có phanh Thử khi đổi tuyến, mới bắt ghi lý do); hiện chỉ `script_write` định tuyến được. **9c xong 16/12:** lời dặn là loại kiến thức `prompt` (bản mặc định nạp khi API khởi động), `knowledge/context-builder.ts` lắp prompt theo khối có tên, mỗi lời gọi ghi phiên bản lời dặn và các khối đã đọc. **9d xong 17/12:** tab Mô hình trên trang Bộ não (đang dùng gì, chi phí và tỉ lệ qua kiểm tra 7 ngày, đổi tuyến), thử tuyến trên bộ bài mẫu, và phanh: bật mô hình cần lần thử mới, không kém hơn, hoặc lý do. **9.9a xong 17/12:** MCP server `POST /api/v1/mcp` sau cờ `FEATURE_MCP` (`apps/api/src/modules/mcp/`, `assistant/app-executor.ts`), bốn tool `lay_viec_tiep_theo`, `xem_brief`, `nop_ket_qua`, `bao_loi`; route `executor = mcp` cho kịch bản, caption, brief quay dựng; token cá nhân cho admin, ops ở tab Mô hình; giữ việc 30 phút. Bài nộp qua cùng kiểm tra như bài mô hình viết. **9.9b xong 17/12:** OAuth cho ChatGPT, Claude app (`apps/api/src/modules/mcp/oauth.ts`): app tự đăng ký, admin hoặc ops cho phép ở trang `/mcp-authorize`, PKCE S256, token 1 giờ và refresh 30 ngày, thu hồi ở tab Mô hình; địa chỉ công khai lấy từ `MCP_PUBLIC_URL`. Đã chạy thật với ChatGPT qua đường hầm cloudflared. Còn lại: địa chỉ công khai cố định khi triển khai thật.
8. Chat với chủ quán bằng mô hình (GĐ6, kế hoạch mục 10; **6a xong 17/12**: admin chọn mô hình cho "Trả lời chủ quán" (Claude, GPT hoặc Gemini, không qua app ngoài); 5 hàm đọc và 1 hàm tạo thẻ nạp, mỗi lần gọi ghi `chat_tool_calls`; trần token mỗi quán mỗi ngày ở `chat_usage_daily`; mỗi dòng `ai_calls` có `job_run_id` hoặc `chat_message_id` để tính chi phí theo bài hoặc theo lượt chat; tab **Chi phí** ở Bộ não: chi phí theo quán, theo bài, theo lượt chat, chat hôm nay so với trần, các lần chat đọc dữ liệu và câu bị chặn; admin đặt trần token và số bước chung hoặc riêng từng quán (`chat_limits`, ghi Nhật ký); câu trả lời lộ từ nội bộ, mã hay khẳng định đã nạp/duyệt/đăng thì viết lại một lần rồi thay bằng câu an toàn; không có tuyến thì vẫn câu cố định. **6b xong 18/12**: chat giao bài mới, ghi sẵn yêu cầu sửa vào thẻ, tạo thẻ ghi nhớ; chip "Đang nói về"; hỏi lại khi nhắn nhầm thương hiệu hoặc khi câu mơ hồ; câu trả lời hiện dần. Bấm "Yêu cầu sửa" hiện chỉ lưu ghi chú, **chưa có bước viết lại bài**. **Còn**: 6c–6e, chạy thử với mô hình thật): một luồng mỗi thương hiệu (quán hoặc kênh cá nhân, một người có thể có nhiều), chip "Đang nói về" trên ô nhập, hỏi lại khi nhắn nhầm thương hiệu, liên kết đọc giữa thương hiệu (`brand_links`), người tiếp tách việc qua công cụ và tạo thẻ, hội thoại lưu trong Postgres qua `ChatStore`, nén hội thoại, trần token, bộ hội thoại mẫu.
9. Chiến dịch (GĐ7, kế hoạch mục 11, **chưa làm**).
10. Hồ sơ và khai thác thương hiệu (GĐ8, kế hoạch mục 14, **làm tiếp theo, trước 6c–6e**): hồ sơ 6 phần theo Content OS và spec, khảo sát khi thêm thương hiệu, bài không bắt buộc món và địa chỉ. **8a xong 18/12:** làm bài về món, sản phẩm, dịch vụ hoặc chủ đề; giá và địa chỉ được để trống, không có thì bài không nhắc. Tiếp theo: 8b (hồ sơ 6 phần).

Kho kiến thức đang dùng vẫn chỉ có 3 mục do seed tạo (1 luật, 1 khung video, 1 bộ câu hỏi); 52 mục Content OS đang ở bản nháp. Chưa có mục nào ở tầng ngành con hay tầng quán. DB khác (test, máy khác) không có các mục này cho tới khi chạy lệnh nạp. `brand_lessons` có dữ liệu nhưng bộ viết chưa đọc.

## Còn mở, chưa ai nhận

Danh sách đầy đủ trước khi chạy thật (bảo mật, kho file, sao lưu, trang admin, chọn thương hiệu, giao diện chat), có mức P0–P2 và vùng phụ trách: `docs/ra-soat.md`.

- Khâu đầu vào: danh sách ý tưởng bài (nút Làm bài mới và màn Hồ sơ để sửa món, địa chỉ, chuyện thật đã có).
- Màn Hồ sơ (**xong 18/12**, nút ở đầu khung chat, dùng chung cho chủ quán và Quán của tôi): tên, loại kênh, ngành, loại hình, món, địa chỉ, chuyện thật. **Còn**: nhân viên chưa có màn xem hồ sơ của quán khác (API đã cho đọc); chọn theo luật chưa dùng chuyện thật nhập sẵn, chỉ mô hình mới dùng.
- Vòng lặp chat có mô hình thật, tool, trần token: đã lên kế hoạch ở vùng bộ não (mục 8 ở trên), chờ chủ dự án đồng ý chuyển vùng (Q9).
- Gắn mô hình cho các bước viết, chấm theo `script_qc`: vùng bộ não đang làm (giai đoạn 5, mục 6 ở trên).
- Hồ sơ từ link (`brand_extract`, kế hoạch bộ não bước 8e), tải và dựng video, ảnh và slide.
- Yêu cầu sửa tạo phiên bản mới và tính lượt sửa.

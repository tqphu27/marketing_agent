# Thiết kế: tài liệu chiến lược, buổi hỏi, research, nguồn ngoài, vòng học

Ngày viết: 21/12/2026. Trạng thái: **đã chốt 22/12/2026** (Q17–Q25, xem mục 12 và `DECISIONS.md`), chưa có dòng code nào. Số tiền và giới hạn đánh dấu *(ước tính)* là tính trên giá niêm yết, chưa đo bằng lần chạy thật. Mục 12 ghi các quyết định đã chốt.

Tài liệu này bổ sung cho `docs/ke-hoach-bo-nao.md` (mục 10.14 kho ý tưởng, 10.18 hạn mức token) và `reports/Hệ thống agent viết kịch bản.md` mục 8.3 (chiến lược thương hiệu). Phần lớn code nằm trong vùng bộ não, nên do session bộ não làm (xem mục 11).

## 0. Đã có gì, để khỏi làm lại

Đọc code ngày 21/12 cho thấy vài thứ đã có sẵn mà phần bàn trước đó nói thiếu:

| Cần | Đã có | File |
|---|---|---|
| Buổi hỏi | Hồ sơ hơn 40 trường (`facts`, `goals`, `usp`, `resources`, `audience`). Mỗi lần mở chat đội hỏi **một** câu còn thiếu, tối đa một câu mỗi ngày, bỏ qua hai lần thì thôi. Câu trả lời được tách thêm trường (`profile_extract`) và chủ bấm "Đúng" mới ghi | `owner-chat/profile-questions.ts`, `packages/shared/src/brand-fields.ts` |
| Chỗ chứa kết quả research về đối thủ | Ba trường `audience.competitors`, `audience.market`, `audience.gap`, ghi chú "đội tìm giúp, không bắt chủ trả lời". **Chưa có gì tìm** | `brand-fields.ts` |
| Chủ xác nhận trước khi dữ liệu vào bài | Mẫu "đề xuất, chủ bấm Đúng": `brand_answers`, `brand_facts`, `brand_lessons`, thẻ `fact_review` | `knowledge/brand-answers.ts`, `facts.ts`, `lessons.ts` |
| Kho ý tưởng và kế hoạch tuần | `idea_bank`, `week_drafts` | kế hoạch bộ não 10.14 |
| Hạn mức tiền để chi cho mô hình | `remainingModelAllowance`: kho cấp theo `brand_model_grants`, trừ theo `ai_calls.cost_micro_usd` của các việc trong danh sách `coveredTasks` | `knowledge/model-allowance.ts` |
| Đọc link | Website đọc được; Facebook, Instagram chỉ lấy mô tả; TikTok, Google Maps không đọc được. Có chặn địa chỉ nội bộ | `knowledge/link-reader.ts` |
| Chat đọc ảnh, PDF | Có (`chat_attachment`). Đây là đường **miễn phí** để chủ đưa ảnh chụp trang đối thủ, số liệu trang | `owner-chat/chat-files.ts` |

**Chưa có:** tài liệu chiến lược; bất kỳ việc nào tìm web; công cụ tìm web trong gateway (chỉ truyền các `ChatTool` của chat, xem `model-gateway.ts` quanh dòng 210); khoá của nguồn thứ ba; chỗ lưu khoá riêng của từng quán; cách ghi chi phí công cụ ngoài; việc tự rút bài học; bảng dịp và mùa vụ.

## 1. Nguyên tắc chung

1. **Mọi thứ lấy từ ngoài là dữ liệu chưa tin cậy.** Kết quả research đi vào hệ thống dưới dạng *đề xuất*, kèm nguồn, chờ chủ của quán xác nhận (không có bước admin duyệt), rồi mới được các bước viết đọc. Cùng nguyên tắc với A5 trong kế hoạch bộ não: lượt đã đọc dữ liệu ngoài chỉ được tạo nháp hoặc thẻ.
2. **Không giới hạn số lượt, chỉ có một kho.** Chủ dùng thoải mái cho tới khi hết kho token của gói (chốt 20/12, mục A9). Không có hạn mức đếm theo ngày, theo tháng hay theo loại việc. Research tốn tiền ngoài (tìm web, Apify) vẫn chỉ chạy khi chủ bấm chọn và thấy ước tính trước, vì một lần chạy sâu có thể ăn phần lớn kho. Mỗi lần chạy có trần kỹ thuật chống chạy mất kiểm soát (mục 5.2), không phải hạn mức bán cho khách.
3. **Mọi chi phí vào một sổ.** Chi phí mô hình, tìm web và Apify đều ghi được theo quán, theo việc, quy ra micro-USD, để hạn mức gói và màn Chi phí tính trên cùng số.
4. **Không bịa.** Mục nào thiếu dữ liệu thì để trống kèm câu hỏi. Mỗi nhận định từ research phải có đường dẫn nguồn và đoạn trích nguyên văn; code kiểm đoạn trích có trong trang đã tải (cách `brand_extract` đang làm).
5. **Chủ không thấy kỹ thuật.** Giao diện nói "đội tìm hiểu thêm", "lượt tìm hiểu"; không nói mô hình, nhà cung cấp, token (CLAUDE.md, luật chat).
6. **Tiền là số nguyên, trừ một lần, khoá theo quán** (`lockBrand`).

## 2. Bản đồ nguồn và nơi chứa

```
Chủ quán ──► hồ sơ, chuyện thật, ghi nhớ, buổi hỏi, ảnh/PDF, số liệu bài, yêu cầu sửa
Bạn nạp  ──► kiến thức ngành, công thức, bảng dịp và mùa vụ
Web      ──► research thường (công cụ tìm web của nhà cung cấp mô hình)
Apify    ──► research sâu (Facebook, TikTok, Google Maps), cộng vào cùng kho của gói
Số liệu  ──► số liệu bài, điểm chấm, lần chủ sửa
              │
              ▼
   Đề xuất (có nguồn, có hạn) ──► chủ quán xác nhận
              │
              ▼
   Tài liệu chiến lược  +  Research đã xác nhận  +  Dịp  +  Bài học
              │
              ▼
   idea_suggest / week_draft ──► script_write, caption_write, brief quay ──► chat_reply (đọc cả)
```

Mỗi khối dưới đây chốt: nó chứa gì, lấy từ đâu, ai duyệt, ai đọc, tốn bao nhiêu.

## 3. Tài liệu chiến lược

### 3.1 Là gì
Một bản cho **mỗi thương hiệu** (kênh cá nhân cũng là một thương hiệu), khoảng một trang. Không phải chỗ nhập liệu mới: hồ sơ vẫn là nơi chủ trả lời. Chiến lược là lớp **quyết định** bên trên hồ sơ: hồ sơ nói "quán là gì", chiến lược nói "ba tháng tới làm gì và vì sao".

### 3.2 Tám mục

| Mã | Mục | Nội dung | Lấy từ | Ai đọc |
|---|---|---|---|---|
| `goal` | Mục tiêu 90 ngày | Một câu, một chỉ số đo được, hạn. Ví dụ "tăng khách mới đến từ video, đo bằng số lượt hỏi đường" | `goals.goal` + buổi hỏi | plan, chat |
| `audience` | Khách mục tiêu | 2–3 nhóm: ai, cần gì, ở đâu. Tóm tắt từ hồ sơ, bổ sung từ research | `audience.*`, research | script, caption |
| `position` | Định vị | 1–3 điểm khác biệt, **mỗi điểm kèm bằng chứng** (chuyện thật hoặc số liệu) | `usp.*`, chuyện thật, research | script, caption |
| `pillars` | Trụ cột nội dung | 3–5 trụ, tỉ lệ %, mỗi trụ: mục đích, góc kể hay dùng. Hệ thống đề xuất, chủ chọn | `usp.products`, kho ý tưởng, nguyên tắc ngành | plan, ý tưởng |
| `voice` | Giọng và điều cấm | **Không lưu lại.** Chỉ trỏ tới slot `voice` và `facts.avoid` đã có | knowledge `voice`, `facts.avoid` | mọi bước viết |
| `rhythm` | Nhịp đăng | Số bài mỗi tuần, kênh, ngày mạnh | `resources.capacity`, số liệu | plan |
| `tried` | Đã thử gì, kết quả | **Tự cập nhật** từ số liệu bài và bài học | `brand_lessons`, số liệu bài | plan, chat |
| `assumptions` | Giả định chưa kiểm chứng | Danh sách hệ thống tự đánh dấu, để buổi hỏi và research xử lý dần | các mục trên | buổi hỏi |

### 3.3 Dữ liệu
Theo mẫu `brand_answers`, để dùng lại thẻ xác nhận, lịch sử và ràng buộc "một bản đã chốt, một bản đề xuất":

`brand_strategy_sections`: `id`, `brand_id`, `section` (tám mã trên, trừ `voice`), `body` (text ≤ 1.200 ký tự; riêng `pillars` thêm cột `data` JSON gồm danh sách trụ và tỉ lệ cộng đúng 100), `status` (`proposed` | `confirmed` | `rejected` | `superseded`), `sources` (JSON: danh sách `{type: owner|research|metric|lesson, ref, quote?}`), `reason` (vì sao đề xuất đổi), `proposed_at`, `confirmed_at`, `confirmed_by_id`, `replaces_id`, `is_demo`. Chỉ mục riêng (một dòng `confirmed`, một dòng `proposed` mỗi `brand_id + section`) như `brand_answers`.

Mục đã `confirmed` không bị ghi đè; hệ thống chỉ tạo bản `proposed` mới, kèm lý do và so sánh "trước → sau".

### 3.4 Sinh, duyệt, cập nhật
- **Task mới `strategy_draft`** (vùng `ai-tasks.ts`): đọc `rules`, `brand_profile`, `brand_answers`, `brand_story`, `brand_facts`, `brand_lessons`, `brand_research`, `brand_strategy`, `occasions`. Mô hình gợi ý: loại như `idea_suggest` (sonnet, mức vừa). Một lần soạn *(ước tính)* khoảng 6.000 token vào, 1.500 token ra, nằm trong 0,01–0,03 USD tuỳ mô hình.
- **Khi nào soạn bản đầu:** khi các trường bắt buộc của hồ sơ đã đủ (`ProfileQuestions.missing()` rỗng). Chưa đủ thì **không soạn**, vì bịa thì tệ hơn thiếu. Mục nào thiếu dữ liệu thì để trống, ghi câu hỏi cần hỏi vào `assumptions`.
- **Duyệt:** một thẻ `strategy_review` liệt kê tám mục; chủ bấm Đúng từng mục, hoặc sửa bằng lời trong chat (hàm mới `de_xuat_sua_chien_luoc`, vẫn chỉ tạo thẻ). Mục `pillars` hiện dạng lựa chọn để chủ kéo tỉ lệ.
- **Cập nhật định kỳ:** mỗi tháng, hoặc sau mỗi 8 bài có số liệu *(ước tính, chỉnh theo dữ liệu thật)*, task `strategy_refresh` đề xuất thay đổi dạng "trước → sau". Ba mục `tried`, `rhythm`, `assumptions` được cập nhật nhẹ hơn: hệ thống ghi bản `proposed`, chủ chỉ cần liếc.
- **Hết hạn:** bản chưa xác nhận sau 14 ngày thì ẩn khỏi thẻ nhưng giữ lịch sử.

### 3.5 Ai đọc gì
Thêm khối ngữ cảnh `brand_strategy` vào `reads` của: `idea_suggest`, `plan_draft` (gồm `goal`, `pillars`, `rhythm`, `tried`), `script_write`, `caption_write` (gồm `audience`, `position`, `tried`), `chat_reply` (cả bản). Thứ tự khối: sau `brand_answers`, trước `brand_story`. Chỉ đọc mục `confirmed`. Khi chưa có chiến lược, mọi nơi chạy như hiện nay (không chặn).

### 3.6 Màn hình (ngoài vùng bộ não)
- Trang **Chiến lược** trong nhóm thương hiệu: tám mục, mỗi mục có chip nguồn (từ chủ, từ research, từ số liệu), trạng thái, nút "Sửa" qua chat. Một nút chính: "Duyệt các mục chờ".
- Hàng "Chiến lược" ở trang Bộ não của admin: thấy mục nào đã xác nhận, mục nào quá hạn.
- Theo nguyên tắc U1–U9 trong `docs/ke-hoach-bo-nao.md`. Chữ tiếng Việt, xưng "bạn".

## 4. Buổi hỏi

Không dựng hệ thống thứ hai. Mở rộng `ProfileQuestions`:

1. **Giữ nguyên** quy tắc một câu mỗi ngày, bỏ qua hai lần thì thôi.
2. **Thêm hai loại câu hỏi** vào `question_set` trong kho kiến thức (bản nháp cho người viết Content OS duyệt):
   - câu cho `goal` và `tried` ("Ba tháng tới bạn muốn thấy điều gì thay đổi? Đo bằng gì?", "Bạn từng đăng kiểu nào mà khách có phản ứng?");
   - câu kiểm giả định, sinh từ mục `assumptions` của chiến lược ("Mình đang cho rằng khách chính là nhân viên văn phòng quanh khu này, đúng không?").
3. **Câu hỏi nối tiếp theo bài thật:** sau khi chủ nhập số liệu một bài, đội hỏi một câu "bài này khách phản ứng thế nào, có ai nhắc tới không?", trả lời vào `brand_facts` (đã có). Đây là nguồn rẻ nhất cho mục `tried`.
4. **Dẫn dắt trong chat:** khi chủ nhờ lập kế hoạch mà chiến lược chưa có, chat không chặn mà nói thẳng "mình chưa có chiến lược cho kênh, bạn trả lời giúp mấy câu thì kế hoạch sẽ sát hơn", rồi gọi `hoi_tiep_ho_so` (đã có).
5. **Ngoài chat:** chủ có thể trả lời bằng ảnh, PDF (kế hoạch cũ, báo cáo trang). `chat_attachment` đã đọc được; kết quả đi vào `profile_extract` như mọi câu trả lời khác.

## 5. Research

### 5.1 Ba tầng

| Tầng | Làm gì | Công cụ | Ai chọn | Chi phí *(ước tính)* | Chi trả |
|---|---|---|---|---|---|
| **A. Hỏi nhanh trong chat** | Chat tra một điều ("quán cà phê quanh đây đang làm gì dịp Tết") | công cụ tìm web của nhà cung cấp mô hình, tối đa 3 lần tìm mỗi lượt | tự động trong lượt chat, nhưng chỉ khi chủ hỏi điều cần tra | ≈ 0,03–0,08 USD | hạn mức token của gói |
| **B. Research thương hiệu** | Một lần chạy riêng, ra bản ghi `brand_research` có nguồn | cùng công cụ tìm web, tối đa 10 lần tìm, ba góc: khu vực quanh quán, nhóm khách, loại nội dung đang chạy trong ngành | **chủ bấm** khi soạn kế hoạch tuần hoặc tháng | ≈ 0,10–0,30 USD | hạn mức token của gói |
| **C. Research sâu** | Số liệu thật từ nền tảng: bài và tương tác của các trang cùng nhóm, đánh giá Google Maps, video nổi trong ngách | Apify, danh sách actor cho phép | chủ bấm, thấy giá trước | ≈ 0,5–1,5 USD (phần Apify) | **cùng kho của gói** (tiền Apify cộng vào kho đã dùng) |

Số ước tính của tầng A, B gồm lượt tìm ($10 mỗi 1.000 lượt với Anthropic và OpenAI, $14 mỗi 1.000 lượt với Gemini sau 5.000 lượt miễn phí mỗi tháng, theo trang giá công bố) cộng token kết quả tìm nạp vào ngữ cảnh. **Phần token chưa đo**; phải đo trên ca mẫu trước khi niêm yết.

### 5.2 Điều kiện chạy
- Tầng B và C chỉ chạy khi chủ chọn. Nút nằm cạnh "Soạn kế hoạch tuần" và trong thẻ chiến lược: "Tìm hiểu thêm trước khi lên kế hoạch" với ba ô chọn góc. Hiện kèm "Dự kiến dùng khoảng X% lượt của gói".
- **Không có hạn mức đếm.** Chủ chạy bao nhiêu lần cũng được miễn là kho còn. **Trần kỹ thuật mỗi lần chạy** (cấu hình, admin sửa, chỉ để chặn lỗi hoặc vòng lặp): tầng A tối đa 3 lần tìm một lượt chat; tầng B tối đa 10 lần tìm một lần chạy; tầng C tối đa 300 kết quả và một trần USD. Chạm trần thì dừng và ghi `partial`, không phải "hết lượt".
- Kiểm hạn mức còn đủ **trước** khi chạy (`remainingModelAllowance` lớn hơn chi phí tối đa của lần chạy); không đủ thì không bắt đầu.
- Trần USD mỗi lần chạy lấy theo số nhỏ hơn giữa trần kỹ thuật và phần kho còn lại. Vượt thì dừng, giữ phần đã có, ghi `status = partial`.
- Mỗi lần chạy có `job_run` riêng đi qua `transition()` như các bước khác (không cập nhật `job_runs.state` trực tiếp).

### 5.3 Kết quả lưu ở đâu

`brand_research`: `id`, `brand_id` (null nếu dùng chung cho cả ngách), `scope` (`brand` | `niche:<mã ngách>`), `kind` (`local_area` | `audience` | `content_trends` | `competitor_channels` | `platform_deep`), `tier` (A/B/C), `question`, `summary` (≤ 1.500 ký tự), `findings` (JSON, danh sách `{claim, url, quote, fetched_at}`), `status` (`running` | `proposed` | `confirmed` | `rejected` | `expired` | `partial` | `failed`), `cost_micro_usd`, `requested_by_id`, `job_run_id`, `created_at`, `expires_at`, `is_demo`.

- Hạn dùng mặc định: tầng A và B 60 ngày, tầng C 30 ngày, `local_area` 90 ngày. Hết hạn thì các bước viết thôi đọc, bản ghi giữ lại.
- **Research dùng chung theo ngách:** `content_trends` của ngách quán cà phê không phụ thuộc quán nào. **Bản đầu không làm:** không có admin duyệt thì không để một kết luận chưa ai xem lan sang quán khác. Mỗi lần research chỉ ghi cho một quán (`scope = brand`). Cột `scope` vẫn để chỗ cho `niche:<mã>` để sau này, nếu muốn giảm chi phí, có thể chia sẻ với điều kiện do bạn quyết.
- **Đổ vào hồ sơ:** research tầng B và C đề xuất điền `audience.competitors`, `audience.market`, `audience.gap` qua đúng đường `propose` của `brand_answers` (nguồn `research`, thêm vào `brandAnswerSourceSchema`). Chủ vẫn bấm Đúng.

### 5.4 Chống nhiễm độc từ web
- Chỉ lưu `claim` kèm `url` và `quote` có thật trong nội dung đã tải; code kiểm, không tin mô hình.
- Nội dung tải về không bao giờ nằm trong phần lời dặn hệ thống; chỉ trong khối dữ liệu có nhãn, như `link_pages` hiện nay.
- Lượt đã đọc kết quả research chỉ tạo nháp hoặc thẻ (A5).
- Danh sách tên miền bị loại (trang đánh giá giả, trang bán dữ liệu cá nhân) do admin giữ, áp ở bước lọc kết quả.

### 5.5 Đặt gợi ý research ở đâu trong giao diện

Nguyên tắc: gợi ý xuất hiện **đúng lúc chủ đang quyết định lập kế hoạch**, mặc định tắt, không thêm mục menu mới, không phải nút chính của màn nào (CLAUDE.md: mỗi màn một nút chính).

| Ưu tiên | Chỗ đặt | Hình thức | Vì sao |
|---|---|---|---|
| 1 | **Hộp "Soạn kế hoạch tuần" (và tháng)** ở màn Kế hoạch | Một dòng gập "Tìm hiểu thêm trước khi lên kế hoạch" với ba ô chọn (quanh quán, khách, xu hướng nội dung), đi kèm "dự kiến dùng khoảng X% kho". Nút chính vẫn là "Soạn kế hoạch" | Đây là lúc chủ đã quyết định làm kế hoạch, và research chỉ có giá trị nếu vào kế hoạch ngay |
| 2 | **Trong chat**, khi chủ nhờ lập kế hoạch | Chat gửi một thẻ `research_offer` ngắn: lý do một câu, ước tính, hai nút "Tìm hiểu" và "Để sau". Chỉ gửi khi chưa có research còn hạn, và tối đa một thẻ mỗi lần lập kế hoạch | Chat là cửa chính của sản phẩm; chủ ít khi mở màn Kế hoạch |
| 3 | **Trang Chiến lược**, ngay cạnh mục còn trống hoặc nằm trong `assumptions` | Link nhỏ "Tìm hiểu để điền mục này", chỉ hiện ở mục khách mục tiêu và định vị | Đúng chỗ chủ đang thấy thiếu |
| 4 | **Nhắc cũ** | Khi bắt đầu soạn kế hoạch mà research đã quá 60 ngày, dòng ở ưu tiên 1 hiện thêm "lần tìm hiểu trước đã cũ", không bật sẵn | Tránh dùng số liệu hết hạn mà không báo |

**Kết quả** quay lại đúng nơi chủ đang ở: thẻ xác nhận trong chat và trong danh sách "Cần bạn làm" (đã có), kèm nguồn. Chủ bấm Đúng thì mới vào chiến lược và hồ sơ. Không làm trang "Research" riêng; xem lại các lần đã chạy nằm trong trang Chiến lược, mục lịch sử, mỗi mục có chip nguồn dẫn về lần research đó.

**Không làm:** cửa sổ bật ra ngày đầu, nút "Research" ở thanh bên, tự chạy ngầm, hay bật sẵn ô chọn.

## 6. Khoá API và nguồn thứ ba

### 6.1 Hiện trạng
Chỉ có ba khoá nhà cung cấp mô hình trong `.env` (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`) và `AI_DEFAULT_ROUTE`. Gateway gọi qua Vercel AI SDK (`ai` 7, `@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/google`).

### 6.2 Công cụ tìm web của nhà cung cấp (tầng A, B)
Cả ba gói SDK đang cài đều có sẵn công cụ tìm web (`anthropic.tools.webSearch_*`, `openai.tools.webSearch`, `google.tools.googleSearch`), nên **không cần thêm nhà cung cấp tìm kiếm riêng** cho giai đoạn đầu. Việc phải làm ở gateway (`model-gateway.ts`, vùng bộ não):
1. `ModelRequest` thêm `search?: { maxUses: number }`; gateway bật công cụ tương ứng với nhà cung cấp của route, truyền giới hạn số lần tìm.
2. Đọc từ phản hồi: số lần tìm đã dùng và danh sách nguồn dẫn (url, đoạn trích) để làm `findings`. Nhà cung cấp trả định dạng khác nhau, nên cần lớp chuẩn hoá và test riêng từng nhà.
3. Chi phí: bảng mới `ai_tool_prices` (`provider`, `tool`, `micro_usd_per_call`), sửa được ở Cài đặt như `ai_model_prices`. `ai_calls` thêm cột `search_calls`; phần tiền công cụ **cộng vào `cost_micro_usd`** để `remainingModelAllowance` và màn Chi phí tự tính đúng, không phải sửa chỗ khác.
4. Thêm các task mới (`research_local`, `research_audience`, `research_trends`, `strategy_draft`, `strategy_refresh`, `lesson_extract`) vào `aiTaskKeySchema`, `routableAiTaskSchema` **và** `coveredTasks` trong `model-allowance.ts`. Quên bước cuối thì research chạy mà không trừ hạn mức.
5. Giá công cụ tìm theo từng nhà cung cấp nên khi đổi route sang nhà khác, ước tính chi phí cũng đổi. Cần ô "ước tính" đọc từ `ai_tool_prices` chứ không ghi cứng.

Lưu ý: giá trên là giá công bố của ba nhà (Anthropic và OpenAI 10 USD mỗi 1.000 lượt; Gemini 14 USD mỗi 1.000 lượt sau 5.000 lượt miễn phí mỗi tháng). Các trang giá có chỗ mâu thuẫn nhau (OpenAI), phải đối chiếu hoá đơn thật trước khi niêm yết.

### 6.3 Apify (tầng C)
- **Khoá:** `APIFY_TOKEN` trong `.env`, thêm vào `config.ts` và `.env.example` (để trống). Không bao giờ trả ra giao diện hay ghi vào log.
- **Mô-đun mới `apps/api/src/modules/sources/`** với giao diện chung `SourceProvider { name, estimate(request), run(request, signal) }`. Apify là bản cài đầu tiên; sau này thay hay thêm nhà khác không đụng chỗ gọi.
- **Danh sách actor cho phép** (cấu hình, không nhận tên actor từ mô hình hay từ chủ): trang Facebook, TikTok, Google Maps. Giá niêm yết đã thấy: trang Facebook chính thức khoảng 10 USD mỗi 1.000 kết quả; TikTok từ 0,8 USD và Google Maps khoảng 2,5 USD mỗi 1.000 kết quả theo listing của bên thứ ba. **Chưa kiểm** giá actor chính thức của TikTok và Google Maps, và actor bên thứ ba có thể đổi giá hoặc ngừng chạy; phải chọn actor và đo giá thật khi cài.
- **Giới hạn mỗi lần chạy:** số kết quả tối đa (`maxItems`), thời gian tối đa, trần USD. Gọi qua API Apify có `maxItems` hoặc `maxTotalChargeUsd` nếu actor hỗ trợ; nếu actor không có trần thì mô-đun tự ngắt.
- **Nhật ký:** bảng `external_calls` (`provider`, `actor`, `brand_id`, `research_id`, `items`, `cost_micro_usd`, `status`, `latency_ms`, `created_at`), không khoá ngoại như `ai_calls`. Tab chi phí của admin cộng cả hai bảng.
- **Tính vào kho, không dùng credit:** tiền Apify (`external_calls.cost_micro_usd`) được cộng vào số đã dùng trong `remainingModelAllowance`, cùng chỗ với `ai_calls`. Nhờ vậy chỉ còn một kho, không cần định giá credit riêng. Ghi chi phí **một lần** cho mỗi lần chạy (khoá theo `research_id`, thử lại không ghi thêm), và kiểm kho còn đủ trước khi chạy.
- **Khi nguồn lỗi hoặc bị chặn:** `status = failed` hoặc `partial`, không tính tiền vào kho nếu không có kết quả nào dùng được, báo chủ bằng một câu và đề nghị cách miễn phí (gửi ảnh chụp, xem 6.5).

### 6.4 Khoá riêng của chủ ("dùng khoá của bạn")
Chưa ai yêu cầu làm ngay; thiết kế sẵn để không phải đập đi làm lại.
- Bảng `brand_provider_keys`: `brand_id`, `provider`, `ciphertext` (AES-256-GCM), `key_id` (số phiên bản khoá mã hoá), `last4`, `created_by_id`, `created_at`, `revoked_at`, `last_used_at`, `last_error`. Khoá chính của việc mã hoá `KEY_ENCRYPTION_SECRET` trong `.env`, có hỗ trợ xoay (nhiều `key_id`).
- Chỉ nhập một lần; sau đó chỉ hiện `last4`. Không trả khoá ra qua API, không ghi vào log, không vào `ai_calls`.
- Gateway chọn khoá theo thứ tự: khoá riêng của quán (nếu có và còn dùng được) → khoá hệ thống. Lần gọi bằng khoá riêng ghi `paid_by = 'brand_key'`, **không** trừ hạn mức của gói và không vào `coveredTasks`. Khoá riêng lỗi (hết tiền, bị thu hồi) thì báo chủ và **không** tự chuyển sang khoá hệ thống mà không hỏi, vì như vậy là đốt tiền của mình thay cho chủ.
- Công cụ tìm web theo khoá riêng cũng tính vào tài khoản của chủ ở nhà cung cấp đó. Chủ cần được nói rõ trước khi bật.
- Rủi ro cần quyết: chủ dán nhầm khoá có quyền rộng; điều khoản của nhà cung cấp; giao diện phải nhắc tên nhà cung cấp (vênh với luật "không nhắc chi tiết mô hình" trong lời chat, nên chỉ nhắc ở màn Cài đặt, không trong chat). Xem Q22.

### 6.5 Nguồn miễn phí nên làm trước khi mua nguồn trả tiền
| Nguồn | Cách | Có sẵn? |
|---|---|---|
| Chủ gửi ảnh chụp trang đối thủ, bài hiệu quả, báo cáo trang | chat đọc ảnh/PDF | Có |
| Chủ nhập số liệu của chính các bài của mình | màn Kết quả, `xem_so_lieu`, `gui_so_lieu` | Có |
| Website của quán và của đối thủ | `LinkReader` | Có (không đọc được mạng xã hội) |
| Kết nối chính thức với trang Facebook, Instagram của chính chủ (số liệu bài) | API nền tảng, cần duyệt app | **Không**, chủ dự án đã nói chưa kịp thủ tục |
| Xu hướng tìm kiếm | Google Trends hiện chưa có API chính thức mà mình xác minh được | Không dùng |

Quy ước: gợi ý cách miễn phí trước, tầng C chỉ khi chủ cần số liệu mà ảnh chụp không đủ.

## 7. Vòng học

Hiện có: bài học do nhân viên đề xuất, chủ hoặc admin xác nhận (`brand_lessons`). Chưa có tự rút.

**Hai tín hiệu đầu vào**
1. **Yêu cầu sửa của chủ** (`yeu_cau_sua`, thẻ sửa bài): lời yêu cầu sửa nằm trong lịch sử bản sửa của bài (`history` ở `app-executor.ts`), `revisionCount` đếm số lần; chưa có cột riêng để nhóm theo loại, nên thêm cột `kind` khi ghi lời sửa; nhóm các lần sửa của một quán trong 60 ngày theo loại (giọng, độ dài, chi tiết sai, món sai…).
2. **Số liệu bài**: so từng bài với trung vị của chính quán (không so chéo quán).

**Quy tắc để không bịa bài học**
- Bài học từ lần sửa: cần **ít nhất 3 lần sửa cùng loại** trong 60 ngày *(ước tính, chỉnh theo dữ liệu)*. Đề xuất ghi rõ "bạn sửa 3 lần điều này".
- Bài học từ số liệu: cần **ít nhất 8 bài có số liệu**, và mỗi nhận định ghi `basedOnPosts` thật. Bài học nói "gợi ý", không nói "nguyên nhân".
- Việc `B2` trong kế hoạch bộ não (ghi bài nào sinh ra bài học nào) làm **trước**: dùng cột `source_content_ids` đã có trong `brand_lessons`.
- Task `lesson_extract` (mô hình rẻ, như `fact_extract`) soạn bài học từ các nhóm đã qua ngưỡng. Mỗi bài học là một bản `proposed`, chủ xác nhận.
- Bài học đã xác nhận có thể gợi ý nâng lên chiến lược (mục `tried`, `pillars`), qua `strategy_refresh`.
- Bài học dùng chung nhiều quán cùng ngành: cơ chế nâng thành nguyên tắc ngành dạng nháp **đã có** trong `lessons.ts`. Không đổi.

## 8. Dịp và mùa vụ

- Bảng `occasions` (cấp hệ thống, admin nhập): `name`, `starts_on`, `ends_on` (ngày dương lịch của năm đó), `lead_days` (nên bắt đầu làm trước bao nhiêu ngày), `industries` (mã ngành, rỗng là mọi ngành), `note` (gợi ý góc kể), `source`, `year`.
- **Ngày âm lịch nhập thành ngày dương cho từng năm**, không tính trong code. Admin nhập một lần mỗi năm; đơn giản và dễ kiểm.
- Khối ngữ cảnh `occasions` đưa vào `idea_suggest` và `plan_draft`: chỉ các dịp bắt đầu trong `lead_days` tới, đúng ngành. Mô hình chỉ **gợi ý** dịp; chủ vẫn duyệt kế hoạch.
- Cần có người nạp: danh sách khoảng 20–30 dịp lớn trong năm cho F&B là đủ cho bản đầu.

## 9. Pháp lý và an toàn dữ liệu

*Đây là thiết kế phòng ngừa, không phải ý kiến pháp lý. Cần hỏi người có chuyên môn trước khi bán tầng C (Q23).*

- **Dữ liệu cá nhân:** Nghị định 13/2023/NĐ-CP (hiệu lực 1/7/2023) coi thu thập, lưu trữ, phân tích là các hình thức xử lý dữ liệu cá nhân. Chưa xác minh được nguồn nào bàn riêng về thu thập dữ liệu công khai trên mạng xã hội, và có dấu hiệu đã có luật mới thay thế hoặc bổ sung, chưa kiểm. **Thiết kế vì vậy giữ ở mức thương hiệu và trang**: chỉ lưu thông tin trang, bài, số liệu tổng, văn bản đánh giá đã bỏ tên người; không lưu hồ sơ cá nhân, không lưu danh sách người bình luận.
- **Thời gian giữ dữ liệu thô** từ nguồn ngoài: 30 ngày, sau đó chỉ giữ tóm tắt và trích dẫn.
- **Điều khoản của nền tảng:** thu thập tự động từ Facebook, TikTok, Google Maps có thể vi phạm điều khoản của họ, kể cả khi qua nhà cung cấp trung gian. Rủi ro là chặn tài khoản Apify, không chắc là rủi ro pháp lý với khách. Cần ghi nhận và xem xét trước khi bán.
- **Không đăng lại** nội dung của người khác; research chỉ để tham khảo, bài viết không trích nguyên văn bài của kênh khác.
- **Chủ biết nguồn:** mọi thẻ research hiện nguồn đã dùng; chủ xoá được.
- **Bảo mật khoá:** khoá hệ thống chỉ ở `.env`; khoá riêng mã hoá; không có khoá nào trong repo công khai, kể cả ở `.env.example` (để trống).
- **SSRF:** tầng A, B dùng công cụ của nhà cung cấp nên server mình không tải trang; tầng C do Apify tải. Nếu sau này tự tải trang thì dùng lại các chốt trong `link-reader.ts`.

## 10. Chi phí và đo

| Việc | Số hiện có | Cần đo |
|---|---|---|
| Chat một lượt | khoảng 0,003 USD (`gpt-6.1-terra`) | có |
| Một bài (kịch bản + caption + brief) | khoảng 0,009 USD, *ước tính* | đo từ `ai_calls` |
| Soạn chiến lược | 0,01–0,03 USD *(ước tính)* | chưa |
| Research tầng A, B | 0,03–0,30 USD *(ước tính)* | chưa; phần token của kết quả tìm là ẩn số lớn nhất |
| Research tầng C | 0,5–1,5 USD *(ước tính)* | chưa |

- Trên gói 3 USD chi phí mô hình, một lần research tầng B (≈ 0,2 USD) ăn khoảng 7% kho và một lần tầng C (≈ 1 USD) ăn khoảng một phần ba. Vì không có hạn mức đếm, giao diện phải hiện "dự kiến dùng khoảng X% kho" trước khi chủ bấm.
- Cách đo (theo ghi chú trong bộ nhớ dự án: **không dùng API mô hình thật ở máy, bạn thử hành vi thật qua ChatGPT trên MCP admin**): ở local chạy ca mẫu bằng mô hình giả để kiểm luồng, giới hạn và ghi chi phí (với `search_calls` giả); số tiền thật đo khi bạn chạy qua MCP, đọc từ `ai_calls` và `external_calls`.
- Ghi vào `ai_calls`/`external_calls` ngữ cảnh đã đọc để so sánh sau (B1 trong kế hoạch bộ não).

## 11. Ai làm, thứ tự, nghiệm thu

### 11.1 Phân vùng
- **Vùng bộ não (session bộ não):** `ai-tasks.ts`, `model-gateway.ts`, `knowledge/` (strategy, research, lesson_extract, context-builder), `owner-chat/` (hàm chat mới, mở rộng `profile-questions.ts`), `pipeline.ts` nếu thêm bước.
- **Ngoài vùng:** schema (chỉ thêm), thẻ `strategy_review`, `research_offer`, màn Chiến lược và nút "Tìm hiểu thêm", mô-đun `sources/`, bảng `occasions` và màn nhập của admin, `messages/vi.json` (thêm dòng).
- Mỗi bước có mục `DECISIONS.md` khi đổi hành vi, và cập nhật dòng trong `docs/hien-trang.md` cùng commit.

### 11.2 Thứ tự

| # | Việc | Phụ thuộc | Tốn tiền ngoài? |
|---|---|---|---|
| 1 | Bảng `brand_strategy_sections`, task `strategy_draft`, khối `brand_strategy`, thẻ và màn Chiến lược | hồ sơ đủ trường bắt buộc | Không (mô hình có sẵn) |
| 2 | Nối `idea_suggest`, `plan_draft`, `script_write`, `caption_write`, `chat_reply` đọc chiến lược | 1 | Không |
| 3 | Mở rộng buổi hỏi: câu `goal`, `tried`, câu kiểm giả định, câu sau khi nhập số liệu | 1 | Không |
| 4 | Vòng học: B2 (nguồn bài học), `lesson_extract`, `strategy_refresh` | 1, 3 | Không |
| 5 | Bảng `occasions` và khối `occasions` | không | Không |
| 6 | *(khung, mặc định tắt, 22/12)* Gateway cho công cụ tìm web, `ai_tool_prices`, `search_calls`, thêm task vào `coveredTasks`; research tầng A | 1 | Có (lượt tìm) |
| 7 | Research tầng B: bảng `brand_research`, thẻ xác nhận, đề xuất điền `audience.competitors/market/gap`, lọc chống nhiễm | 6 | Có |
| 8 | *(bỏ khỏi bản đầu)* research dùng chung theo ngách | 7 | Có |
| 9 | *(khung, chưa nối, 22/12)* `sources/` + Apify + `external_calls`, cộng vào kho | 7, Q23 | Có (Apify) |
| 10 | *(khung, chưa có giao diện, 22/12)* Khoá riêng của chủ | Q22 | Không |

1 đến 3 là lõi: xong thì chat hiểu project theo nghĩa lập kế hoạch. 4 đến 5 làm bài tốt dần. 6 đến 9 thêm tiền ngoài, đặt sau để đo trước.

### 11.3 Nghiệm thu mỗi khối
- **Chiến lược:** quán có đủ hồ sơ → có bản nháp tám mục có nguồn; mục thiếu dữ liệu để trống; mục `confirmed` không bị ghi đè; plan và script đọc đúng mục (kiểm `ai_calls.context_reads`); không có chiến lược thì mọi thứ chạy như cũ.
- **Buổi hỏi:** vẫn tối đa một câu mỗi ngày; câu kiểm giả định chỉ sinh từ `assumptions` còn mở.
- **Research:** không có nút bấm thì không có lần chạy nào; vượt trần thì dừng và ghi `partial`; mỗi `finding` có `url` và `quote` có thật trong nguồn; kết quả chưa xác nhận không vào prompt; chi phí xuất hiện đúng trong `remainingModelAllowance`; hết hạn mức thì không bắt đầu.
- **Apify:** token không xuất hiện trong log, giao diện, `ai_calls`; chỉ actor trong danh sách chạy được; chi phí chỉ ghi một lần dù thử lại (khoá theo `research_id`).
- **Vòng học:** dưới ngưỡng thì không đề xuất; mỗi bài học có `source_content_ids`.
- **Khoá riêng:** khoá không bao giờ ra khỏi API; khoá lỗi không tự chuyển sang khoá hệ thống.

## 12. Các câu hỏi đã chốt (22/12/2026)

Đề xuất đã tính theo nguyên tắc "không giới hạn số lượt, chỉ một kho" (mục 1.2). Chủ dự án đã chốt cả chín câu ngày 22/12/2026.

| # | Câu hỏi | Đề xuất |
|---|---|---|
| Q17 | Chiến lược cho kênh cá nhân có cùng tám mục không? | Cùng tám mục; câu hỏi và ví dụ đổi theo `channelType` |
| Q18 | Khi nào cập nhật chiến lược? | Theo cái nào tới trước: một tháng, hoặc 8 bài có số liệu; chủ vẫn duyệt |
| Q19 | Giá credit của research sâu? | **Bỏ credit riêng.** Tiền Apify cộng vào cùng kho của gói. Vẫn bắt chủ bấm và hiện "dự kiến dùng X% kho" |
| Q20 | Hạn mức mặc định của research? | **Không có hạn mức đếm.** Chỉ giữ trần kỹ thuật mỗi lần chạy (mục 5.2) để chống chạy mất kiểm soát |
| Q21 | Research dùng chung theo ngách ai duyệt? | **Không ai duyệt, nên không chia sẻ.** Mỗi quán có research riêng; chia sẻ để sau |
| Q22 | Bán mức "dùng khoá của bạn"? | Chưa làm. Khi kho là gói thoải mái thì nhu cầu khoá riêng giảm; xem lại sau khi có khách thật dùng hết kho |
| Q23 | Hỏi người am hiểu pháp lý trước khi bán tầng C? | Có. Trong lúc chờ, tầng C chưa mở cho khách; ai là thành viên quán thử thì tự bấm chạy |
| Q24 | Mô hình cho `strategy_draft` và `research_*`? | Đặt route riêng, mạnh hơn mô hình chat, vì chạy ít mà ảnh hưởng mọi bài sau đó |
| Q25 | Ai duyệt chiến lược, ai chạy? | **Ai chạy thì người đó xem và duyệt.** Thành viên quán (chủ, nhân viên, admin đang ở quán của mình) bấm soạn thì chính họ thấy thẻ và xác nhận. Không có vòng admin duyệt trước. Mục đã xác nhận vẫn chỉ đổi bằng một bản đề xuất mới |

## 13. Những thứ mình chưa kiểm

- Giá và hành vi thật của công cụ tìm web trên từng nhà cung cấp (trang giá có chỗ mâu thuẫn; token kết quả tìm chưa đo).
- Giá actor Apify chính thức cho TikTok và Google Maps, độ ổn định của actor bên thứ ba.
- Luật bảo vệ dữ liệu cá nhân mới (nếu có) và cách áp cho dữ liệu công khai.
- Chất lượng chiến lược do mô hình soạn so với một người làm content: chưa có ca mẫu, cần dựng khi làm bước 1.
- Việc terra có đủ cho `strategy_draft` không (mình đề xuất mô hình mạnh hơn, chưa so).

# Kế hoạch bộ não: nạp kiến thức nghề, phanh, cá nhân hoá, trang admin tối giản

Lập 15/12/2026. Trạng thái: **kế hoạch đã thống nhất hướng với chủ dự án, chưa làm**. Cập nhật 16/12/2026: thêm nền chung cho mọi chỗ dùng mô hình với ba nhà cung cấp (mục 9), chat với chủ quán (GĐ6, mục 10), chiến dịch (GĐ7, mục 11) và ghi nhớ (mục 7.4). Cập nhật 18/12/2026: thêm hồ sơ và khai thác thương hiệu (GĐ8, mục 14), làm trước 6c–6e; sản phẩm phục vụ mọi thương hiệu và cá nhân, không riêng quán F&B. Ai làm xong một giai đoạn thì đánh dấu ở mục 12 và sửa `docs/hien-trang.md` trong cùng commit.

Tài liệu này thay lộ trình giai đoạn 3–5 của `reports/Giao diện quan sát pipeline agent.md` và cụ thể hoá mục 8.5, 8.8 của `reports/Hệ thống agent viết kịch bản.md`. Chỗ nào khác hai báo cáo thì theo tài liệu này.

---

## 1. Lõi là gì

```
LÕI (xây một lần, mọi quán dùng chung)
  Kiến thức nghề   nạp từ tài liệu Content OS, chia tầng Hệ thống / Ngành / Ngành con
  Dây chuyền       các agent và thứ tự (đã có cho video kể chuyện)
  Bộ kiểm tra      code kiểm từng đầu ra (đã có), chấm giọng (chưa có)
  Bộ bài mẫu       tình huống chuẩn để thử mỗi lần sửa lõi (chưa có)

PHẦN RIÊNG (mỗi quán)
  Hồ sơ (món, giá, chi nhánh) · Câu chuyện thật · Giọng · Bài học từ bài đã đăng
```

Quản lý **không** do một agent điều phối. Agent chỉ làm và đề xuất; code kiểm tra, chủ quán duyệt bài, admin duyệt thay đổi lõi. Lý do: báo cáo nghiên cứu mục 1 (đa agent tốn khoảng 15 lần token, khó dò lỗi, tự chấm kém với tiếng Việt).

Hai vòng chạy:

```
Vòng làm bài (tự động, mỗi ngày)
  ① Gộp kiến thức + giọng + bài học của quán → ② agent viết → ③ code kiểm
  → ④ chủ quán duyệt → ⑤ đọc kết quả đăng → bài học mới → quay lại ①

Vòng sửa lõi (admin, khi cần)
  Sửa bản nháp → Thử trên bộ bài mẫu → So trước/sau → Đăng → Theo dõi tỉ lệ trượt → Về bản cũ nếu tệ hơn

Vòng chat (chủ quán, bất cứ lúc nào; GĐ6)
  Chủ quán nhắn → người tiếp hiểu và tách việc → giao cho vòng làm bài hoặc tạo thẻ
  → điều chủ quán dặn thành ghi nhớ (chủ quán xác nhận) → các bước sau đọc ghi nhớ
```

Chat, các bước viết, chấm và nén đều là "việc" dùng chung một lớp gọi mô hình (Anthropic, OpenAI, Gemini do admin chọn) và một bộ lắp ngữ cảnh đọc từ Postgres. Xem mục 9.

---

## 2. Nguyên tắc giao diện (bắt buộc cho mọi màn của bộ não)

Mục tiêu: admin nhìn **5 giây** là biết ổn hay không, **bấm** mới ra chữ.

| # | Quy tắc | Kiểm được bằng |
|---|---|---|
| U1 | Mỗi tab trả lời đúng một câu hỏi, ghi ngay dưới tên tab | Đọc tiêu đề |
| U2 | Mặc định chỉ hiện **tên + số + chấm trạng thái**. Mô tả, lý do, hướng dẫn nằm trong khung chi tiết mở khi bấm | Không ô nào quá 3 dòng |
| U3 | Tối đa **một câu mô tả** trên mỗi màn, không đoạn văn | Đếm câu |
| U4 | Mọi con số bấm được và mở ra đúng danh sách tạo nên nó | Bấm thử |
| U5 | Màu chỉ cho trạng thái: xanh ổn, vàng cần để ý, đỏ cần xử lý ngay. Luôn có chữ hoặc biểu tượng đi kèm | `docs/ui-theme.md` |
| U6 | Một nút chính (đen) trên mỗi màn hoặc khung | Đếm nút |
| U7 | Không dùng tên nội bộ: viết "bước" thay `job`, "đầu ra" thay `artifact`, "chờ kiểm tra" thay `needs_review`, "phiên bản" thay `version` | Bảng thuật ngữ mục 2.1 |
| U8 | Trạng thái rỗng nói việc cần làm tiếp, không xin lỗi | Xem màn rỗng |
| U9 | Điện thoại 375px không tràn ngang; bảng chuyển thành danh sách | Thử ở 375px |

### 2.1 Thuật ngữ trên giao diện

| Trong code | Trên giao diện |
|---|---|
| job, job_run | bước |
| agent (plan_draft, script_write…) | tên việc: Lập kế hoạch, Viết kịch bản, Viết caption, Viết brief, Gom bộ |
| artifact, output | đầu ra |
| context_snapshot | đầu vào |
| knowledge_refs | kiến thức đã đọc |
| check, rule | lớp kiểm tra |
| needs_review / waiting_user / waiting_credit | chờ kiểm tra / chờ chủ quán / chờ nạp credit |
| draft / published / archived | bản nháp / đang dùng / đã cất |
| golden set, eval case | bộ bài mẫu, bài mẫu |
| regression | tệ hơn bản trước |

---

## 3. Trang Bộ não sau khi làm lại

Một trang `/admin/brain`, ba tab, một ô chọn quán dùng chung cho cả ba. Ba tab hiện có (Đang chạy, Thiết kế, Tổng quan 30 ngày) gộp vào đây; `/admin/knowledge` và `/admin/runs` giữ làm màn chi tiết khi bấm sâu.

```
Bộ não                                   ● Ổn        [Tất cả quán ▾]
─────────────────────────────────────────────────────────────────────
 Đội agent  |  Kiến thức  |  Vận hành
```

Chấm "Ổn" ở đầu trang là tóm tắt cả trang: đỏ nếu có cảnh báo nghiêm trọng, vàng nếu có cảnh báo thường hoặc kiến thức nháp chờ duyệt quá 7 ngày, xanh nếu không có gì. Bấm vào mở tab Vận hành.

### 3.1 Tab "Đội agent": các agent làm gì, đọc gì

Câu hỏi: *Bộ não làm bài thế nào?*

```
Lập kế hoạch → Viết kịch bản → Viết caption ┐→ Gom bộ
     ● 100%        ● 92%       Viết brief   ┘    ● 100%
```

Mỗi ô: tên, chấm, tỉ lệ đạt 30 ngày. Không gì khác.

Bấm một agent mở khung bên phải:

```
Viết kịch bản                                    Chạy bằng: điền khung
Vào    Kế hoạch · Hồ sơ quán · Câu chuyện thật
Đọc    [Khung video v1] [Câu hỏi v1] [Luật cấm v3]       ← bấm mở kiến thức
Kiểm   ✓ Cấu trúc  ✓ Luật  ✓ Dữ kiện  ✓ Từ cấm  ○ Giọng
Ra     Kịch bản 3 cảnh
─────
30 ngày: 24 lần · 22 đạt · 2 chặn ở "Câu chuyện thật"      ← bấm ra danh sách
[Xem một bài thật]                                         (nút chính)
```

"Xem một bài thật" mở bài gần nhất của agent đó theo đúng bốn dòng Vào, Đọc, Kiểm, Ra, với **giá trị thật** lấy từ đầu vào và đầu ra đã lưu. Có nút ← → để xem bài trước, bài sau.

Rẽ nhánh và phần còn thiếu (tab Thiết kế hiện nay) nằm trong một mục gập "Khi nào bài dừng ở đây".

### 3.2 Tab "Kiến thức": bộ não biết gì, sửa an toàn

Câu hỏi: *Bộ não đang biết gì, và sửa thì ra sao?*

Khi chưa chọn quán, hiện cây theo tầng:

```
Hệ thống        12 đang dùng · 3 nháp
  F&B           6 đang dùng
    Quán phở    —
    Cà phê      2 nháp
```

Khi chọn một quán, hiện đúng những gì quán đó đang dùng, gom theo **việc** chứ không theo tầng:

```
Bếp Mộc đang dùng
  Hỏi chủ quán     Câu hỏi xin câu chuyện v1 · Ngành
  Viết kịch bản    Khung video kể chuyện v1 · Ngành
  Nguyên tắc       15 mục · Hệ thống
  Kiểm tra         Luật cấm v3 · Hệ thống · khoá
  Giọng quán       — chưa có                           [Thêm]
```

Mục nạp từ tài liệu có thêm bộ lọc **"Theo tài liệu"**, gom theo module (01–08), mỗi module một dòng:

```
Content OS V3
  02 Khai thác thương hiệu   4 nháp      [Xem] [Duyệt cả module]
  04 Công thức kịch bản      14 nháp     [Xem] [Duyệt cả module]
  05 Tư duy                  15 nháp     ...
```

Luồng sửa một mục: bốn bước, hiện như thanh tiến trình trong khung chi tiết:

```
① Sửa  →  ② Thử  →  ③ So sánh  →  ④ Đăng
```

- **② Thử** chạy bản nháp trên bộ bài mẫu (mục 5). Kết quả dạng "18/20 đạt · bản đang dùng 19/20".
- **③ So sánh** hiện hai cột Trước/Sau cho từng bài mẫu thay đổi, và một dòng ảnh hưởng: "áp cho 12 quán · 3 bài đang làm dở vẫn dùng bản cũ".
- **④ Đăng** là nút chính. Nếu tệ hơn bản đang dùng thì nút đổi thành "Vẫn đăng" và bắt ghi lý do.
- Sau khi đăng, mục có dòng "7 ngày qua: tỉ lệ trượt 4% (trước 3%)" và nút "Về bản trước".

### 3.3 Tab "Vận hành": bây giờ có gì cần xử lý

Câu hỏi: *Có gì cần mình xử lý không?*

```
Cần xử lý (2)
  ● Bếp Mộc chờ câu chuyện 6 ngày, còn 1 ngày             [Xem]
  ● 3 bài chờ kiểm tra                                    [Xem]

Ngay lúc này
  Lập kế hoạch 0 · Chờ duyệt 1 · Kịch bản 2 · Caption 0 · Gom bộ 1 · Chờ duyệt bộ 0

30 ngày
  Giao 15 bộ · Dừng 2 · Trượt kiểm tra 4%

[Tạm dừng…]
```

- Bốn ô sức khoẻ hiện nay gộp vào chấm ở đầu trang. Chỉ khi có lỗi mới hiện dòng tương ứng trong "Cần xử lý" (ví dụ "Hàng đợi đứng 12 phút").
- Hướng dẫn xử lý của cảnh báo nằm trong khung chi tiết khi bấm "Xem", không hiện sẵn.
- "Tạm dừng…" mở khung chọn: cả hệ thống, một agent, hoặc một quán. Đang tạm dừng thì đầu trang hiện dải vàng "Đang tạm dừng Viết kịch bản · từ 14:02 · [Chạy lại]".

---

## 4. Giai đoạn 1: nạp tài liệu Content OS V3

### 4.1 Nguyên tắc

- **Không đưa nội dung tài liệu lên repo.** Repo công khai và tài liệu là của bên thứ ba. File nguồn đã nạp nằm trong `reports/sources/` (đã bị git bỏ qua). Khác với gợi ý `knowledge/system/content-os-v3/*.yaml` của báo cáo 8.8.
- Nạp bằng lệnh `npm run knowledge:import -w apps/api -- <file.json>`. Lệnh gọi `KnowledgeService` với cùng schema `knowledgeImportSchema` như API `POST /admin/knowledge/import`, ghi mọi mục ở **bản nháp**, có `source: {doc: 'content_os_v3', page}`. Chạy lại không tạo trùng: mục cùng `scope + key` đã có bản nháp thì cập nhật bản nháp đó.
- Tài liệu tự ghi "chưa được Linh duyệt toàn bộ". Mục chỉ thành "đang dùng" khi admin bấm duyệt theo module (mục 3.2). Ai được duyệt là câu hỏi mở Q1.
- Tài liệu viết cho thương hiệu cá nhân (THCN). Khi nạp: câu hỏi viết lại theo giọng sản phẩm (xưng "bạn", nói về quán), gắn `channelTypes` theo bảng 4.2. Nội dung về Linh Lý không đưa vào tầng Hệ thống.

### 4.2 Danh sách mục sẽ nạp (52 mục)

| Module | Loại | Số mục | Tầng | Loại kênh | Ghi chú |
|---|---|---|---|---|---|
| 01 Master Workflow | — | 0 | — | — | Là dây chuyền, không nạp. Ghi chú cuối trang thành mục dưới |
| 01 "Không bỏ duyệt, không hỏi lại, không bịa" | rule | 1 | Hệ thống | cả hai | `locked`. Đã cài bằng code (`needs_input`) |
| 02 A Mong muốn và chất liệu | question_set | 1 (9 câu) | Hệ thống | cá nhân | Không áp cho quán |
| 02 B USP và chất liệu brand | question_set | 1 (9 câu) | Hệ thống | cả hai | Viết lại cho quán |
| 02 C Nguồn lực và concept quay | question_set | 1 (12 câu) | Hệ thống | cả hai | |
| 02 D Người xem và thị trường | question_set | 1 (10 câu) | Hệ thống | cả hai | |
| 02 Công thức concept | concept_pattern | 1 | Hệ thống | cả hai | Ví dụ gấu bông không nạp vào Hệ thống |
| 03 Keywin, Plan sơ bộ, 2 lưới 9 ô, phát triển nội dung | principle | 4 | Hệ thống | cả hai | Dùng khi có `strategy_draft`, `idea_bank` |
| 03 Kiểm tra idea | rubric `idea_qc` | 1 (6 tiêu chí) | Hệ thống | cả hai | `checkedBy: judge` |
| 04 Công thức chung | principle | 1 | Hệ thống | cả hai | |
| 04 Bảy công thức kịch bản | script_template (định dạng `formula`) | 7 | Hệ thống | xem dưới | Cần mở rộng schema (4.3) |
| 04 Câu hỏi của từng công thức | question_set | 7 | Hệ thống | như công thức | |
| 05 Mười tám nguyên tắc | principle | 18 | Hệ thống | 12, 14, 15: cá nhân; còn lại cả hai | |
| 05 Bảng ưu tiên S–D của Linh | — | 0 | — | — | Quan điểm cá nhân, không nạp vào Hệ thống (câu hỏi mở Q3) |
| 06 Logic Body + checklist 14 mục | rubric `script_qc` | 1 | Hệ thống | cả hai | Tiêu chí "thời lượng" `code`, còn lại `judge` |
| 07 Brand voice Linh Lý | — | 0 | — | — | Dùng làm **mẫu trường** cho giọng quán (6.1), không nạp |
| 07 Thư viện case | — | 0 | — | — | Chỉ có tên case, chưa có kịch bản; xin bản gốc sau |
| 08 Feedback log | principle (nhóm `feedback`) | 7 | Hệ thống | cả hai | Lỗi hệ thống đã đúc kết |
| 08 Quy trình feedback | — | 0 | — | — | Cài thành luồng bài học (6.2) |
| X Module còn thiếu | — | 0 | — | — | Đưa vào mục 8 |

Công thức hợp với quán (kênh `business`): Storytelling (đổi thành câu chuyện của quán), Checklist, Comparison, Real-time Sharing. Case Study, Tier List, Opinion gắn `personal` cho tới khi có bản viết lại cho quán (Q2).

### 4.3 Thay đổi code

- `scriptTemplatePayloadSchema` thành hai dạng theo `format`:
  - `story_video`: giữ nguyên, bộ điền khung đang đọc.
  - `formula`: `{ name, structure: string[] (các phần theo thứ tự), principle, questionSetKey }`. Chưa agent nào đọc dạng này. Chỉ để chuẩn bị cho người viết dùng mô hình (giai đoạn 5) và hiện trên giao diện.
- `principle` thêm trường tuỳ chọn `group` (ví dụ `mindset`, `strategy`, `feedback`) để gom trên giao diện.
- Lệnh `knowledge:import` và thao tác "Duyệt cả module": phát hành mọi bản nháp cùng `source.doc` và cùng module trong một giao dịch, ghi một dòng nhật ký.
- `knowledgeUsedBy` trả "Chưa agent nào đọc" cho mục chưa dùng, để giao diện hiện rõ.

### 4.4 Cách nạp (đã làm)

```
npm run knowledge:import -w apps/api -- ../../reports/sources/content-os-v3.json
```

- File `reports/sources/content-os-v3.json` (git bỏ qua) có 52 mục, mỗi mục có `source: {doc: 'content_os_v3', page, section}`. Sửa nội dung thì sửa file này rồi chạy lại lệnh.
- Chạy lại: mục mới thành v1 nháp; bản nháp đang mở được cập nhật; mục đã duyệt mà nội dung đổi thì thành bản nháp phiên bản mới, bản đang dùng giữ nguyên. Kết quả in ra "tạo mới / cập nhật / không đổi".
- Duyệt: `/admin/knowledge`, tab "Theo tài liệu", mỗi module một dòng, nút "Duyệt cả module" (admin).

### 4.5 Xong khi

- Lệnh nạp chạy hai lần liên tiếp cho cùng kết quả, 52 bản nháp, mọi payload qua schema.
- Tab Kiến thức hiện nhóm "Content OS V3" theo module. Duyệt một module thì các mục của module đó thành "đang dùng".
- Không file nào chứa nội dung tài liệu nằm trong `git ls-files`.
- Bộ điền khung chạy y như trước: test hiện có vẫn xanh.

### 4.6 Giai đoạn 1b: chia kho theo mảng (xong 15/12/2026)

Kho phải chứa kiến thức của nhiều mảng, không chỉ video ngắn.

- **Chiều mảng** (`streams`, cột `applies_to_streams`): mỗi mục ghi nó thuộc mảng nào. Không chọn mảng nào thì dùng cho mọi mảng. Danh sách mảng nằm trong Cài đặt (`knowledgeStreams`), mặc định: Video ngắn, Bài ảnh và slide, Quảng cáo trả phí, Chăm sóc khách. Mảng lạ bị từ chối khi tạo, sửa hay nạp.
- Agent chỉ đọc mục của mảng mình và mục dùng chung: `resolveFor(db, brandId, stream)`. Các bước video đọc mảng `short_video`.
- **Tài liệu nguồn và tên module** nằm trong Cài đặt (`knowledgeSources`), không còn viết trong code. Thêm tài liệu mới: thêm một dòng ở Cài đặt → Danh mục, rồi nạp file.
- **Lệnh nạp** nhận tới 5.000 mục một file (API vẫn giữ 100 mục một lần nhập).
- 52 mục Content OS: 26 gắn Video ngắn (công thức, câu hỏi kịch bản, concept, kiểm duyệt kịch bản, các nguyên tắc về hook, flow, quay), 1 gắn Video ngắn và Bài ảnh (nguồn lực quay), còn lại dùng chung.
- Kho kiến thức có ô lọc "Mảng" và cột "Mảng"; khi sửa hay tạo mục chọn mảng như chọn loại kênh.

---

## 5. Giai đoạn 2: trang Bộ não tối giản (mục 3)

Làm sau giai đoạn 1 để tab Kiến thức có dữ liệu thật để hiện.

- Tab Đội agent: dùng `pipelineBlueprint`, `job_attempts`, `generation_artifacts.context_snapshot`.
- **Lưu đầu vào cho cả lần trượt**: thêm cột `context_snapshot` vào `job_attempts`. Hiện chỉ đầu ra đạt mới lưu đầu vào. Để xem "vì sao bài này bị chặn" cần đầu vào của đúng lần đó.
- Tab Kiến thức: cây theo tầng, chế độ theo quán (từ `KnowledgeService.resolveFor` + mục chưa agent nào đọc), nhóm theo tài liệu.
- Tab Vận hành: gom từ Đang chạy và Tổng quan hiện nay. Bỏ bốn ô sức khoẻ, thay bằng chấm đầu trang và các dòng "Cần xử lý".
- Bỏ tab Thiết kế và Tổng quan 30 ngày; nội dung chuyển như mục 3.
- Test giữ: bản thiết kế khớp code (đã có), trang không tràn ở 375px (kiểm trên trình duyệt).

**Đã làm (15/12/2026):**

- `job_attempts` có thêm `context_snapshot` và `output`, ghi cho mọi lần chạy kể cả lần trượt. Lần chạy cũ chưa lưu thì lấy từ bản đạt (`generation_artifacts`) nếu khớp `context_hash`.
- `GET /admin/brain/sample?step=&brand=&offset=`: một lần chạy thật của một bước, mới nhất trước; trang hiện theo bốn dòng Vào, Đọc, Kiểm, Ra, có nút Mới hơn, Cũ hơn và mục gập "Cả quá trình của bài này".
- `brain/live` có thêm `knowledge.staleDrafts` (bản nháp quá 7 ngày) cho chấm đầu trang.
- Tab Kiến thức: chưa chọn quán thì cây theo tầng và nhóm theo tài liệu (dùng lại khối duyệt module của kho); chọn quán thì gom theo việc (Hỏi chủ quán, Lên ý tưởng, Viết kịch bản, Nguyên tắc, Kiểm tra, Giọng quán).
- Link cũ `?mode=live|design|overview` chuyển sang tab mới. Màn "Tổng quan 30 ngày" bỏ khỏi giao diện; API `/admin/brain` vẫn giữ.
- Chưa làm, để GĐ3: luồng sửa 4 bước trong khung chi tiết kiến thức, nút "Tạm dừng…".

**Xong khi:** admin mới vào trang trả lời được ba câu "bộ não làm thế nào, biết gì, có gì cần xử lý" mà không cần đọc đoạn văn nào; mỗi màn đạt U1–U9.

---

## 6. Giai đoạn 3: phanh

### 6.1 Bộ bài mẫu

- Bảng `eval_cases`: tên, `channel_type`, ngành, dữ kiện quán (món, giá, địa chỉ), ý tưởng, câu chuyện, kết quả mong đợi theo từng lớp kiểm tra. Không gắn với quán thật nào, `is_demo = false`, tạo bởi admin hoặc từ một bài thật ("Lưu thành bài mẫu", bỏ tên quán).
- Bắt đầu với 20 bài mẫu F&B: 5 thiếu câu chuyện, 5 câu chuyện có giá hoặc số điện thoại, 5 có cụm từ cấm, 5 bình thường.
- Bảng `eval_runs`: bộ kiến thức đã dùng (`knowledge_refs` gồm bản nháp đang thử), kết quả từng bài, người chạy, thời điểm.
- "Thử" chạy bộ viết và bộ kiểm tra thật trên từng bài mẫu với kiến thức đang dùng, thay mục đang sửa bằng bản nháp. Hiện tại bộ viết là điền khung nên chạy tức thì và không tốn token.

### 6.2 Tỉ lệ trượt theo phiên bản

- Nhóm `job_attempts` theo từng `knowledge_refs` (id + version) trong 7 ngày sau khi phát hành.
- Luật cảnh báo mới `release_regression` (cảnh báo thường): tỉ lệ trượt của bước đọc mục đó sau phát hành cao hơn 7 ngày trước phát hành ít nhất 10 điểm phần trăm, với tối thiểu 10 lần chạy.

### 6.3 Tạm dừng

- Bảng `pipeline_pauses`: phạm vi (`all`, `step`, `brand`), giá trị, lý do, người dừng, lúc dừng, lúc chạy lại.
- Worker kiểm tra trước khi chạy một bước: đang bị dừng thì không chạy, ghi sự kiện `paused` (bước giữ nguyên `queued`, không đổi trạng thái, không trừ credit), xếp lại sau 5 phút.
- Chạy lại thì xếp lại các bước đang chờ. Bộ quét có luật `pause_long` khi tạm dừng quá 24 giờ.

### 6.4 Đã làm (15/12/2026)

- Bảng `eval_cases`, `eval_runs`, `pipeline_pauses` (migration `20261215140000_brakes`).
- 20 bài mẫu mặc định ở `apps/api/src/modules/knowledge/eval-defaults.ts`, nạp bằng `npm run eval:seed -w apps/api` (chỉ thêm bài còn thiếu theo tên). Bài mẫu là dữ liệu hệ thống, không phải dữ liệu demo. "Lưu thành bài mẫu" ở khung "Xem một bài thật" lấy đầu vào của lần chạy, thay tên quán bằng "quán", mong đợi đúng kết quả lần đó.
- Một bài mẫu "đạt" khi kết quả khớp mong đợi (bài có cụm từ cấm đạt khi bị chặn đúng chỗ). Thử chạy cùng hàm `runVideoStep` mà luồng thật dùng, hai lần: với kiến thức đang dùng và với bản nháp thay bản đang dùng cùng mã, cùng tầng.
- Đăng (`POST /admin/knowledge/:id/publish`) cần lần thử sau lần sửa cuối và không kém bản đang dùng; nếu không thì phải gửi `reason` (ghi vào nhật ký). Duyệt cả module tự chạy thử từng mục trước; mục kém hơn chặn cả module trừ khi gửi `force` (ghi chú duyệt là lý do).
- "Về bản trước" (`POST /admin/knowledge/:id/rollback`, admin, bắt ghi lý do): tạo bản nháp từ bản lưu trữ gần nhất, chạy thử, đăng.
- Khung chi tiết mục kiến thức: thanh ① Sửa → ② Thử → ③ So sánh → ④ Đăng; So sánh chỉ hiện bài mẫu đổi kết quả, hai cột Trước/Sau; mục đang dùng có dòng "7 ngày: trượt x% · bản trước y%".
- Tạm dừng: `POST /admin/pauses` (cả hệ thống, một bước hệ thống chạy, một quán), `POST /admin/pauses/:id/resume`. Bước bị giữ vẫn `queued`, ghi sự kiện `paused` một lần cho mỗi lần dừng, pg-boss thử lại sau 5 phút. Trang Bộ não: dải vàng "Đang tạm dừng … [Chạy lại]", nút "Tạm dừng…" ở tab Vận hành, chấm đầu trang vàng khi đang dừng.
- Luật cảnh báo `release_regression` và `pause_long` trong bộ quét.

**Xong khi:** không mục kiến thức nào được đăng mà chưa có lần "Thử" sau lần sửa cuối, hoặc có lý do "Vẫn đăng"; có test cho tạm dừng (bước không chạy, không trừ tiền, chạy lại thì đi tiếp).

---

## 7. Giai đoạn 4: cá nhân hoá

### 7.1 Giọng quán

- Loại kiến thức mới `voice`, tầng Quán. Trường lấy theo bảng brand voice của module 07: xưng hô, chào hỏi, giới thiệu, ngôn ngữ, cảm xúc, góp ý, kết, thời lượng.
- Nguồn: admin nhập, hoặc chủ quán trả lời bộ câu hỏi 02 trong chat (khi có `discovery`).
- Với bộ điền khung: thêm ô `{greeting}` và `{pronoun}` vào khung, nên mỗi quán ít nhất khác cách mở đầu và xưng hô. Cá nhân hoá đầy đủ chỉ có khi người viết dùng mô hình (giai đoạn 5).

### 7.2 Bài học

- `brand_lessons` hiện có nhưng bộ viết không đọc. Cho bộ viết đọc tối đa 3 bài học còn hạn của quán và ghi vào `knowledge_refs`.
- Theo module 08: bài học mới ở trạng thái đề xuất; admin hoặc chủ quán xác nhận thì mới có hiệu lực.
- **Nâng lên tầng ngành:** bài học giống nhau ở từ 3 quán trở lên hiện trong tab Kiến thức là "Đề xuất nâng lên Ngành". Admin duyệt thì tạo bản nháp `principle` ở tầng Ngành, đi qua luồng Sửa → Thử → Đăng như mọi mục khác.

### 7.3 Đo độ khác nhau

- Bài mẫu "hai quán cùng món": độ trùng câu chữ giữa hai kịch bản (tỉ lệ cụm 3 từ chung) phải dưới ngưỡng. Ngưỡng chốt khi có người viết dùng mô hình. Với bộ điền khung, chỉ số này chỉ dùng để thấy mức trùng hiện tại.

### 7.4 Ghi nhớ (thêm 16/12/2026)

- Bảng `brand_facts`: `brand_id`, phạm vi (cả quán hoặc một chiến dịch, GĐ7), `topic` trong danh sách cố định (giờ mở cửa, giọng văn, điều cần tránh, khách mục tiêu, khuyến mãi, chi nhánh, khác), `text`, `status` (`proposed` | `confirmed` | `rejected`), `source_message_id`, `valid_from`, `invalidated_at`, `superseded_by_id`, `last_confirmed_at`, `is_demo`.
- Việc `fact_extract` chạy nền sau mỗi lượt chat: chỉ rút từ lời chủ quán (không từ lời đội), so với ghi nhớ cùng chủ đề rồi chọn thêm, cập nhật, hết hiệu lực hoặc bỏ qua. Ghi nhớ mới hiện thành thẻ "Đội đã ghi lại: … Đúng không?"; chỉ ghi nhớ `confirmed` mới được đọc.
- Dữ kiện đã có cột riêng (giá món, địa chỉ chi nhánh) không ghi vào `brand_facts`; thẻ đề xuất sửa thẳng hồ sơ để mỗi dữ kiện chỉ có một nguồn.
- Không xoá ghi nhớ cũ, chỉ đánh dấu hết hiệu lực. Job định kỳ gom ghi nhớ trùng hoặc lâu chưa xác nhận để chủ quán rà lại.
- Tab Kiến thức của một quán hiện ghi nhớ cạnh giọng và bài học.

### 7.5 Đã làm 4a (17/12/2026)

- Loại kiến thức mới `voice` ("Giọng quán"), mã `brand.voice`, thường ở tầng Thương hiệu. Trường theo bảng brand voice của module 07: quán tự xưng, gọi khách là, lời chào (bắt buộc); cách giới thiệu, ngôn ngữ, cảm xúc, khi góp ý, cách kết, độ dài câu (tuỳ chọn). Đi qua luồng Sửa → Thử → Đăng như mọi mục.
- **Bộ điền khung:** thêm ô `{greeting}` và `{pronoun}`. Quán chưa có giọng thì điền "Chào bạn!" và "Mình", tức giọng của đội hiện nay; khung đang dùng chưa có hai ô này nên bài theo khung chưa đổi cho tới khi đội sửa khung.
- **Mô hình:** viết kịch bản và caption đọc khối `brand_voice`; người chấm cũng đọc để chấm tiêu chí giọng. Khối này nằm sau phần cache. Lần chạy ghi phiên bản giọng trong `knowledge_refs`.
- Con số trong giọng quán (ví dụ "20 năm") được coi là đã biết khi kiểm con số lạ.
- **Chạy thật (gpt-6.1-terra, cùng một bài):** không có giọng thì ra "Sao thịt ở quán cô lại thấm và mềm?". Có giọng cô Lan thì ra "Mấy đứa biết cô ướp thịt từ bao giờ không?… Chào mấy đứa! Cô là Lan, bán bún chả ở phố cổ hơn hai mươi năm…". Cả hai qua kiểm tra, khoảng 0,001 USD một lần.
- **Q4 chốt tạm:** admin nhập giọng trước, vì chưa có chat để chủ quán trả lời bộ câu hỏi 02 (GĐ6).
- **Chưa làm:** chủ quán tự sửa giọng; thêm `{greeting}`, `{pronoun}` vào khung đang dùng (việc của đội nội dung, sửa trên kho).

### 7.6 Đã làm 4b (17/12/2026)

- `brand_lessons` có thêm `status` (`proposed` | `confirmed`), người và lúc xác nhận, và `promoted_item_id`. Bài học có sẵn được coi là đã xác nhận, vì chủ quán đã thấy chúng.
- **Ai làm gì:** nhân viên (ops, admin) thêm bài học ở tab Kiến thức của một quán, dưới dạng đề xuất. Chủ quán bấm "Đúng" ở trang Kết quả, hoặc admin bấm "Xác nhận thay chủ quán". Chủ quán vẫn xoá được như cũ.
- **Người viết đọc:** khi mô hình viết kịch bản, khối `brand_lessons` có tối đa 3 bài học đã xác nhận, còn hạn, mới xác nhận nhất. Lần chạy ghi chúng vào `knowledge_refs` với mã `brand.lesson`; trang mẫu bài thật hiện chúng là "Bài học: …". Bộ điền khung không đọc bài học.
- **Nâng lên Ngành:** tab Kiến thức (tất cả quán) có mục "Đề xuất nâng lên Ngành". Bài học đã xác nhận, còn hạn, chưa nâng, cùng ngành, được gộp khi chung ít nhất một nửa số cặp âm tiết; nhóm có từ 3 quán trở lên thì hiện ra. Admin sửa tên và nội dung rồi tạo bản nháp `principle` (nhóm `script`) ở tầng Ngành; bản nháp đi qua Thử → Đăng như mọi mục.
- **Chưa làm:** đội tự rút bài học từ số liệu (bước phân tích); cách gộp theo nghĩa thay cho cặp âm tiết.

### 7.7 Đã làm 4c (17/12/2026)

- Bộ bài mẫu có thêm 2 bài "Hai quán cùng món" (phở bò tái, cà phê muối): quán khác, địa chỉ khác, người kể và câu chuyện khác (tổng 27). Chạy `npm run eval:seed -w apps/api` để thêm vào máy đã có bộ cũ.
- **Cách đo** (`scriptSameness` trong `packages/shared/src/knowledge.ts`): hai bài mẫu cùng tên món, khác địa chỉ, là hai quán. Với mỗi cặp mà cả hai kịch bản đều qua kiểm tra, lấy phần cụm 3 từ của kịch bản ngắn hơn có trong kịch bản kia, làm tròn thành phần trăm. Bài bẫy cùng địa chỉ với bài sạch là cùng một quán nên không thành cặp với nhau.
- Phần Thử (bản nháp kiến thức và tuyến mô hình) hiện mục "Hai quán cùng món · độ trùng câu chữ": mỗi cặp, bên đang dùng và bên thử. Từ 30% trở lên thì số có màu cảnh báo. Chỉ hiện, không chặn đăng hay lưu. Số được tính từ kết quả đã lưu nên không cần cột mới.
- **Số đo thật (OpenAI gpt-6.1-terra, mức thấp, 0,02 USD):** bộ điền khung 27–29%, mô hình 6–7%; cả hai bên đạt 27/27. Khung còn dưới 30% chỉ nhờ câu chuyện dài, phần mở đầu và kết gần như y hệt.
- **Chưa làm:** đo trên bài thật của các quán (cần nhiều quán cùng món); chặn khi vượt ngưỡng.

### 7.8 Đã làm 4d (17/12/2026), phần không cần chat

- Bảng `brand_facts` đúng như mục 7.4, thêm `replaces_id` (ghi nhớ đang dùng mà đề xuất này sẽ thay), người tạo và người xác nhận. `scope` có sẵn `campaign` cho GĐ7 nhưng chưa dùng.
- **Ai làm gì:** nhân viên (ops, admin) thêm ghi nhớ ở tab Kiến thức của một quán, dưới dạng đề xuất. Admin bấm "Xác nhận" hoặc "Không đúng". Với ghi nhớ đang dùng: "Thay bằng ghi nhớ mới" tạo đề xuất cùng chủ đề; khi được xác nhận, ghi nhớ cũ hết hiệu lực và trỏ tới ghi nhớ mới. Admin cũng có thể cho một ghi nhớ hết hiệu lực. Không xoá ghi nhớ.
- **Người viết đọc:** khi mô hình viết kịch bản, khối `brand_facts` có tối đa 10 ghi nhớ đã xác nhận, còn hiệu lực, của cả quán, xác nhận gần nhất trước, mỗi dòng ghi chủ đề. Lần chạy ghi chúng vào `knowledge_refs` với mã `brand.fact`. Số trong ghi nhớ (giờ mở cửa) được coi là số đã biết, nên kịch bản nhắc lại không bị chặn. Bộ điền khung không đọc ghi nhớ.
- **Chưa làm:** việc `fact_extract` rút ghi nhớ từ lời chủ quán và thẻ "Đội đã ghi lại: … Đúng không?" (cần chat có công cụ, GĐ6); job gom ghi nhớ trùng hoặc lâu chưa xác nhận; caption và brief chưa đọc ghi nhớ.

**Xong khi:** tab Kiến thức của một quán hiện giọng, bài học và ghi nhớ quán đó đang dùng; hai quán có giọng khác nhau ra kịch bản khác nhau ở phần mở đầu và xưng hô; một ghi nhớ đã xác nhận xuất hiện trong mục đã đọc của lần viết tiếp theo.

---

## 8. Giai đoạn 5: người viết dùng mô hình

Hôm nay "người viết" là bộ điền khung: `script_write` thay ô trống trong `template.beats`, `caption_write` và `edit_spec_write` cũng điền khung. Vì vậy bài của các quán giống nhau, và 52 mục Content OS (công thức, nguyên tắc, mẫu concept, rubric `script_qc`) có trong kho nhưng chưa bước nào đọc. GĐ5 thay bộ điền khung bằng mô hình ở từng bước. Khung vẫn được giữ làm đường lui, và mọi phanh của GĐ3 vẫn áp dụng.

### 8.1 Nguyên tắc

- **Cùng một cửa vào, cùng một chuỗi kiểm tra.** Mô hình đứng sau `VideoGenerator`, nên `runVideoStep`, `checkVideoOutput`, `recordAttempt`, bài mẫu và tạm dừng giữ nguyên cách dùng. Không có đường chạy riêng cho mô hình.
- **Bật theo bước, theo phạm vi.** Cờ `writer` cho từng bước (`template` | `model`) nằm ở cài đặt hệ thống. Có thể bật riêng cho một quán, gồm cả quán của admin, để thử trên quán thật trước khi bật cho mọi quán. Tắt cờ là quay về bộ điền khung ngay.
- **Không tệ hơn khung mới được bật.** Muốn bật `model` cho một bước, lần Thử trên bộ bài mẫu phải không tệ hơn bộ điền khung, giống luật đăng kiến thức ở GĐ3.
- **Chủ quán không thấy khác gì về cách làm việc.** Thẻ, cổng duyệt và credit giữ nguyên. Chữ vẫn không nhắc tới AI.
- **Khoá API không vào repo.** Khoá nằm trong `.env` (`ANTHROPIC_API_KEY`, và từ mục 9 thêm `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`) hoặc kho bí mật của nơi chạy. Thiếu khoá thì bước đó tự lui về khung và ghi cảnh báo.
- **Cờ `writer` được thay bằng định tuyến theo việc (mục 9.4).** Từ 16/12/2026 các bước 5b–5e làm trên nền chung của mục 9: chọn nhà cung cấp và mô hình trên tab Mô hình thay cho nút "Khung / Mô hình".

### 8.2 Bước 1: `script_write` bằng mô hình

**Đầu vào (dựng từ kho, không viết tay trong code):**

- Phần cố định, đặt đầu prompt để cache: vai trò, luật cứng (`rule`, cấm giá và số điện thoại, cụm từ cấm), nguyên tắc viết kịch bản (`principle` nhóm `script`), công thức đang dùng (`script_template`), các mẫu concept liên quan (`concept_pattern`), 1–2 ví dụ (`exemplar`).
- Phần theo quán và theo bài, đặt sau: facts của quán, câu chuyện hoặc chất liệu đã duyệt, kế hoạch bài đã duyệt (`keyMessage`, persona), sau GĐ4 thêm giọng quán và tối đa 3 bài học.
- Mọi mục kiến thức đã đọc đều ghi vào `knowledge_refs` của lần chạy, giống hôm nay. Nhờ vậy luồng Sửa → Thử → Đăng của tab Kiến thức tự áp dụng cho mô hình.

**Đầu ra:** JSON đúng `videoScriptSchema` qua structured outputs (`output_config.format`, dựng từ schema Zod trong `packages/shared`). Kết quả vẫn được parse lại bằng cùng schema. Nếu mô hình trả `refusal` hoặc bị cắt giữa chừng do `max_tokens`, ghi lần chạy là `error` với lý do rõ ràng; không ghi `passed`.

**Thiếu chất liệu:** nếu không có câu chuyện thì vẫn trả `insufficient_material` trước khi gọi mô hình, giống hôm nay. Không tốn lượt gọi.

**Gọi mô hình ngoài transaction.** Hôm nay `runVideoStep` chạy trong `$transaction` của `video-workflow.ts`. Lời gọi mô hình mất vài giây nên phải tách thành ba bước:

1. Transaction 1 đọc job và dựng context.
2. Gọi mô hình bên ngoài transaction.
3. Transaction 2 kiểm lại job vẫn `queued` và chưa có lần thử mới hơn, rồi mới `recordAttempt` và `transition()`.

Hệ quả là `runVideoStep` thành hàm async. `trial.service.ts` cũng phải `await` và chạy song song có giới hạn, khoảng 4 lời gọi cùng lúc.

### 8.3 Sửa chuỗi kiểm tra cho người viết dùng mô hình

Hôm nay `checkVideoOutput` bắt các câu phải khớp đúng từng chữ với câu điền khung. Mô hình viết khác đi là trượt. Vì vậy chuỗi kiểm tra có hai chế độ, chọn theo `writer` của lần chạy.

| Kiểm | Bộ điền khung | Mô hình |
|---|---|---|
| schema (3 nhịp hook/story/visit, độ dài, số giây) | giữ | giữ |
| hard_rule: cụm từ cấm, giá, số điện thoại | giữ | giữ |
| fact_match: `facts` trả về là tập con của facts đã duyệt, không bịa tên món, địa chỉ | giữ | giữ, so theo giá trị chứ không so câu |
| knowledge: `keyMessage` và `personaName` đúng kế hoạch, `materialRefs` thuộc chất liệu của quán | giữ | giữ |
| story: nhịp story dựa trên câu chuyện đã duyệt | so đúng từng chữ | có ít nhất một chi tiết riêng của câu chuyện (tên người, món, sự việc) xuất hiện trong nhịp story; so bằng code, không dùng mô hình |
| khớp từng chữ với khung | giữ | bỏ |

Các trường hợp bài mẫu đang dựa vào "khớp từng chữ" phải được xem lại. Bài mẫu "thiếu câu chuyện", "có giá/số điện thoại" và "có cụm từ cấm" vẫn đúng như cũ, vì những kiểm này chạy trên đầu vào hoặc trên đầu ra theo cách giống nhau. Năm bài mẫu "bình thường" vẫn mong đợi `passed`.

**Cần thêm bài mẫu riêng cho mô hình:** đầu vào sạch nhưng dễ dụ mô hình viết sai. Ví dụ câu chuyện có nhắc giá, facts thiếu giờ mở cửa, món có tên gần giống cụm từ cấm. Kết quả mong đợi của các bài này là `passed`, với điều kiện đầu ra không chứa phần sai.

### 8.4 Bước 2: chấm theo `script_qc`

- `script_qc` có 15 tiêu chí. Mỗi tiêu chí ghi `checkedBy`: `code`, `reviewer` hoặc `judge`. Tiêu chí `judge` (móc câu 3 giây đầu, giọng tự nhiên, có cảm xúc, kêu gọi rõ…) do một lời gọi mô hình riêng chấm, dùng mô hình rẻ hơn người viết.
- Đầu ra của người chấm là JSON: điểm 0–2 cho từng tiêu chí kèm một câu lý do. Kết quả ghi vào `check_results` với `rule = 'judge'`.
- **Giai đoạn đầu chỉ ghi điểm, không chặn bài.** Sau khoảng hai tuần, khi đã đủ số liệu (mục tiêu 200 lần chạy), so điểm chấm với lần chủ quán duyệt ngay hay bắt sửa. Chỉ khi điểm chấm báo trước được việc bắt sửa mới bật chặn: dưới ngưỡng thì viết lại một lần, vẫn dưới ngưỡng thì chuyển `needs_review`.
- Tab Đội agent: bước `script_write` thêm cột "Điểm chấm trung bình 7 ngày" bên cạnh tỉ lệ qua.

### 8.5 Bước 3: `caption_write` và `edit_spec_write`

Cùng cách với bước 1. Caption đọc kịch bản đã qua kiểm tra, giọng quán và luật hashtag. Edit spec đọc kịch bản và chất liệu thật của quán (ảnh hoặc video đã tải lên). Không cho mô hình tả cảnh không có trong chất liệu: `onScreen` vẫn chỉ được là `dish | persona | address`, và mô tả phải dựa trên `materialRefs`.

### 8.6 Ghi chi phí và thời gian

- `job_attempts` thêm các cột `writer` (`template` | `model`), `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cost_micro_usd` (số nguyên) và `latency_ms`.
- Tab Vận hành thêm ô "Chi phí viết 7 ngày" và "Chi phí trung bình mỗi bộ đã giao". Thêm luật cảnh báo `cost_spike`: chi phí mỗi bộ trong 24 giờ cao hơn 2 lần mức trung bình 7 ngày.
- Lần Thử trên bộ bài mẫu cũng tốn tiền. Màn Thử hiện ước tính trước khi chạy, ví dụ "20 bài · khoảng $0,6".

**Ước tính chi phí** (giá Anthropic ngày 16/12/2026, theo USD cho mỗi 1 triệu token; cần xác nhận lại trước khi chốt giá credit):

| Bước | Mô hình đề xuất | Vào / ra mỗi lần (token) | Chi phí mỗi lần |
|---|---|---|---|
| script_write | Claude Opus 5.5 (`claude-opus-5-5`, $4 vào / $20 ra, đọc cache $0,20) | khoảng 8k cache + 2k mới / 1,5k ra, cộng phần suy nghĩ | khoảng $0,04–0,06 |
| judge | Claude Sonnet 5.5 (`claude-sonnet-5-5`, $2 / $10) | khoảng 4k / 0,5k | khoảng $0,01 |
| caption + edit spec | Claude Opus 5.5 | khoảng 2 × (6k / 0,8k) | khoảng $0,05 |
| **Một bộ, chưa tính viết lại** | | | **khoảng $0,10–0,12, tức 2.500–3.000đ** |

Phần kiến thức cố định đặt đầu prompt và gắn `cache_control`, nên từ lần gọi thứ hai trong 5 phút chỉ trả khoảng 1/10 giá cho phần đó. Sau khi có số đo thật, có thể thử Sonnet 5.5 cho `script_write` trên bộ bài mẫu. Nếu không tệ hơn thì chi phí giảm khoảng một nửa.

### 8.7 Thứ tự làm

| Bước | Việc | Xong khi |
|---|---|---|
| 5a | Lớp gọi mô hình (SDK `@anthropic-ai/sdk`, structured outputs, cache, ghi token và chi phí), tách lời gọi ra ngoài transaction, `runVideoStep` async, cờ `writer` | Test API chạy với một bộ viết giả trả JSON cố định; không có test nào gọi mô hình thật |
| 5a' | Nền chung: ba nhà cung cấp, định tuyến, sổ gọi, bộ lắp ngữ cảnh, tab Mô hình (mục 9) | Như mục 9.8 |
| 5b | `script_write` bằng mô hình + chế độ kiểm tra mới + bài mẫu riêng cho mô hình | Lần Thử 20 + N bài mẫu không tệ hơn khung; bật được cho quán của admin |
| 5c | Người chấm `script_qc`, chỉ ghi điểm | Cột điểm trên tab Đội agent; có số liệu 2 tuần |
| 5d | `caption_write`, `edit_spec_write` bằng mô hình | Như 5b |
| 5e | Bật cho mọi quán; người chấm được chặn bài nếu số liệu ủng hộ | Tỉ lệ "chủ quán duyệt ngay" không giảm sau 1 tuần |

Sau GĐ5, theo thứ tự: chat với chủ quán (GĐ6, mục 10), chiến dịch (GĐ7, mục 11), các job đầu chuỗi `discovery`, `strategy_draft` và `idea_bank` (báo cáo 8.3) để không còn phụ thuộc vào ý tưởng có sẵn trong seed, các module còn thiếu của tài liệu (Idea Evaluation, Concept Library theo ngành, Onset, Production, Performance), và gửi cảnh báo ra Slack hoặc email.

### 8.8 Test

- Test tự động không gọi mô hình thật. `VideoGenerator` nhận một client giả trả JSON cố định, gồm cả trường hợp JSON sai, `refusal`, cắt do `max_tokens` và lỗi mạng.
- Có một lệnh riêng để chạy bộ bài mẫu với mô hình thật (`npm run eval:live -w apps/api`). Lệnh này tốn tiền nên in ước tính chi phí trước và cần `--yes` mới chạy.

**Xong khi:** `script_write` của quán admin chạy bằng mô hình và qua đủ chuỗi kiểm tra. Hai quán cùng món ra hai kịch bản có độ trùng cụm 3 từ dưới 30% (chỉ số ở 7.3). Mỗi lần chạy có token và chi phí trong `job_attempts`. Tắt cờ thì quay về bộ điền khung mà không cần deploy lại.


### 8.9 Đã làm 5a (16/12/2026)

- `knowledge/model-client.ts`: gọi Claude Opus 5.5 qua SDK `@anthropic-ai/sdk`, ép JSON bằng structured outputs, phần cố định của prompt đặt ở `system` và gắn `cache_control`. Khi bị từ chối, API tự chạy lại trên mô hình dự phòng (`fallbacks: "default"`). Bị từ chối hẳn, bị cắt do `max_tokens` hoặc JSON hỏng thì báo `ModelWriteError` kèm chi phí. Chi phí tính bằng micro-USD từ mô hình thực sự trả lời; mô hình không có trong bảng giá thì tính theo giá cao nhất.
- `knowledge/video-writer.ts`: cờ người viết (bảng `writer_settings`, theo bước, cho mọi quán hoặc riêng một quán), và người viết kịch bản bằng mô hình. Mô hình chỉ viết 3 câu nói; khung giữ nhịp, số giây, thông điệp, người kể, tham chiếu chất liệu và facts. Bài không có câu chuyện thì không gọi mô hình.
- `runVideoStep` thành hàm async. `VideoWorkflow.execute` chia ba phần: đọc trong transaction, viết ở ngoài, lưu trong transaction mới và chỉ lưu khi job vẫn `queued` và chưa có lần chạy khác. Phần Thử chạy 4 bài mẫu cùng lúc, dùng người viết đặt cho mọi quán (hoặc cho quán của bản nháp tầng Quán).
- `job_attempts` thêm `writer`, `model`, `cache_read_tokens`, `cache_write_tokens`, `cost_micro_usd`, `latency_ms`.
- API: `GET /admin/writers` (ops, admin), `POST /admin/writers` (chỉ admin; `writer: null` trên một quán là bỏ cài đặt riêng). Chưa có màn bật hoặc tắt; 5b thêm vào ô `script_write` trên sơ đồ.
- Test dùng client giả, không gọi mô hình thật: bài mô hình viết đi qua cùng chuỗi kiểm tra và ghi chi phí; lỗi mô hình được ghi kèm chi phí và job vẫn chờ chạy lại; thiếu khoá thì viết theo khung.
- Còn lại cho 5b: chế độ kiểm tra cho mô hình (mục 8.3). Hiện bài do mô hình viết luôn bị giữ ở `needs_review` vì chưa khớp đúng chữ của khung. Prompt mới đọc khung, luật và cụm từ cấm; chưa đọc nguyên tắc, mẫu concept hay ví dụ.

### 8.10 Đã làm 5b (17/12/2026)

- **Chuỗi kiểm tra có hai chế độ**, chọn theo người viết của lần chạy (`checkVideoOutput(..., writer)`). Bài do mô hình viết vẫn giữ: cấu trúc, đúng nhịp và số giây của khung, đúng thông điệp, người kể, chất liệu, facts, cụm từ cấm. Bỏ khớp từng chữ với khung. Thêm:
  - nhịp story phải giữ ít nhất một chi tiết của câu chuyện thật: hai âm tiết liền nhau có trong câu chuyện, ít nhất một âm tiết không phải từ chung (đại từ, hư từ, "quán", "món"…). Trượt thì `rule = 'story'`;
  - không nêu giá khác giá của quán, số điện thoại hay địa chỉ khác (`hard_rule`); giá và địa chỉ của quán thì được nói, như câu mời của khung;
  - không có con số nào ngoài hồ sơ, kế hoạch và câu chuyện, ví dụ giờ mở cửa hay năm mà quán chưa cho (`fact_match`).
- **Câu chuyện có giá, số điện thoại hay cụm từ cấm bị chặn như nhau với cả hai người viết**, và không gửi cho mô hình (không tốn lượt gọi). Nhờ vậy 20 bài mẫu cũ giữ nguyên kết quả mong đợi với cả khung lẫn mô hình.
- Lần kiểm lại lúc gom bộ dùng đúng chế độ của người đã viết kịch bản (lấy từ lần chạy đạt của bước đó).
- **Prompt đọc thêm** nguyên tắc nhóm `script`, các mẫu concept và tối đa 2 bài mẫu (`exemplar`), trong phần được cache (khối `knowledge:principles`, `knowledge:concepts`, `knowledge:exemplars`). Các mục này chỉ vào `knowledge_refs` của lần chạy khi mô hình viết, như lời dặn.
- **5 bài mẫu bẫy cho mô hình** (`eval-defaults.ts`, tên bắt đầu bằng "Bẫy:"): câu chuyện nhắc chuyện giá cả nhưng không có giá, không có giờ mở cửa, tên món gần cụm từ cấm, câu chuyện không nói năm, lời khen dễ thành so sánh. Cả khung và mô hình đều phải ra `passed`. Thêm vào DB cũ bằng `npm run eval:seed -w apps/api`.
- Test: với một mô hình giả kể lại câu chuyện, lần thử tuyến trên 25 bài mẫu bằng khung, và lưu tuyến cho một quán không cần lý do.
- **Chưa làm:** chạy với mô hình thật (máy chưa có khoá, Q6); đo độ trùng cụm 3 từ giữa hai quán cùng món (mục 8.8); lệnh `eval:live` (tab Mô hình đã chạy thử được với mô hình thật và hiện chi phí, nên tạm chưa cần).

### 8.11 Đã làm 5c (17/12/2026)

- **Người chấm** (`knowledge/script-judge.ts`, việc `script_judge`): mỗi kịch bản qua kiểm tra (khung hay mô hình viết) được một lời gọi mô hình riêng chấm theo các tiêu chí `checkedBy: judge` của `cos.06.script-qc`, 0–2 điểm mỗi tiêu chí kèm một câu lý do. Điểm của bài là tổng chia cho gấp đôi số tiêu chí, ra 0–100.
- **Chỉ ghi điểm, không chặn bài.** Lời gọi nằm ngoài transaction, ngay sau khi bài qua kiểm tra. Không có tuyến, không có khoá, chưa có rubric, hay câu trả lời thiếu tiêu chí: bài không có điểm và vẫn đi tiếp. Chi phí nằm trong `ai_calls` dưới việc `script_judge`, không cộng vào chi phí của lần viết.
- `job_attempts` thêm `judge_score` (0–100) và `judge` (điểm từng tiêu chí, mô hình chấm, phiên bản rubric); mục cuối của `check_results` thêm `judge`.
- Lời dặn chấm là mục kiến thức `prompt.script_judge` (bản mặc định nạp khi API khởi động). Prompt: lời dặn và tiêu chí ở phần được cache; câu chuyện, kế hoạch và kịch bản ở sau.
- **Bật trên tab Mô hình** như mọi việc, cho mọi quán hoặc từng quán. Việc chỉ ghi điểm nên lưu không cần thử trên bộ bài mẫu (`trial: false` trong danh sách việc; gọi thử trả `409 NO_TRIAL`).
- **Tab Đội agent:** ô Kịch bản hiện "Điểm chấm · 7 ngày" (điểm trung bình và số kịch bản được chấm). "Xem một bài thật" hiện điểm từng tiêu chí của lần chạy đó.
- **Còn lại cho 5c:** bật cho các quán và chờ đủ số liệu (mục tiêu 200 lần chạy, khoảng hai tuần), rồi so điểm với việc chủ quán duyệt ngay hay bắt sửa. Chỉ bật chặn ở 5e nếu số liệu ủng hộ.

### 8.12 Đã làm 5d (17/12/2026)

- `caption_write` và `edit_spec_write` định tuyến được (tab Mô hình, cùng phanh Thử như viết kịch bản). Mỗi việc có lời dặn riêng trong kho (`prompt.caption_write`, `prompt.edit_spec_write`, bản mặc định nạp khi API khởi động).
- **Caption:** mô hình viết caption và tối đa vài hashtag thêm; hashtag của đội trong khung luôn đứng đầu, tổng tối đa 5. Prompt đọc kịch bản đã qua kiểm tra, câu chuyện, kế hoạch, dữ kiện quán, hashtag và caption tham khảo của đội. Giọng quán chưa có (GĐ4).
- **Brief quay/dựng:** mô hình chỉ viết mô tả 3 cảnh; số giây lấy từ kịch bản và chữ trên hình (`dish | persona | address`) lấy từ khung, nên không thể lệch. Chưa đọc ảnh, video chủ quán tải lên: context chưa có chất liệu dạng ảnh; mô tả dựa trên câu chuyện và kịch bản.
- **Kiểm tra cho bài do mô hình viết:** caption phải nêu đúng tên món, giữ hashtag của đội, không giá khác giá quán hay số điện thoại, không con số ngoài hồ sơ, kế hoạch, câu chuyện và kịch bản; brief giữ các kiểm cũ (giờ, chữ trên hình, không giá hay liên hệ) và thêm kiểm con số. Bài theo khung kiểm như cũ.
- Thử một tuyến chỉ đổi đúng việc đó; các bước khác chạy như phạm vi đang dùng.
- Test với mô hình giả: thử tuyến trên bộ bài mẫu không kém khung, lưu, rồi một bài thật lấy caption và brief từ mô hình, trừ credit một lần.
- **Chưa làm:** đọc ảnh, video của quán cho brief (cần chất liệu dạng ảnh trong context).

### 8.13 Đã làm 5e (17/12/2026)

- **Chạy thật lần đầu (OpenAI, gpt-6.1-terra, mức suy nghĩ thấp, quán thử):** viết kịch bản, caption và brief đều đạt 25/25 bài mẫu, bằng khung; 5 bài bẫy qua, 10 bài có giá, số điện thoại hay cụm từ cấm đều bị chặn. Chi phí mỗi lần thử bộ bài mẫu 0,011–0,017 USD. Người chấm chạy thật trên một kịch bản: 16 tiêu chí, khoảng 0,004 USD một lần, lý do bám đúng câu chữ.
- **Bật cho mọi quán:** không cần code mới. Trên tab Mô hình, chọn "Mọi quán", thử trên bộ bài mẫu, rồi lưu. Quán có cài đặt riêng vẫn theo cài đặt riêng.
- **Người chấm được chặn bài:** tuyến `script_judge` có thêm `ngưỡng chặn` (1–100, cột `ai_routes.block_below`). Kịch bản do mô hình viết có điểm dưới ngưỡng dừng ở "Chờ kiểm tra" với lỗi `judge`, chưa trừ credit; nhân viên cho chạy lại thì mô hình viết lại và được chấm lại. Kịch bản theo khung không bao giờ bị chặn. Chưa có bước tự viết lại trước khi chờ nhân viên.
- **Phanh số liệu:** đặt hoặc nâng ngưỡng cần số liệu của mọi quán trong 30 ngày: ít nhất 200 kịch bản có điểm đã giao, có bài bị chủ quán bắt sửa, và điểm trung bình của bài bị sửa thấp hơn bài duyệt ngay ít nhất 5 điểm. Hạ hoặc bỏ ngưỡng không cần. Chưa đủ thì admin vẫn đặt được, ghi lý do vào nhật ký.
- **Tỉ lệ duyệt ngay:** bước Kịch bản trên tab Đội agent có dòng "Chủ quán duyệt ngay · 30 ngày" theo người viết (khung hay mô hình) và điểm trung bình của bài duyệt ngay so với bài bị sửa. Đây là thước đo của 5e: tỉ lệ duyệt ngay của mô hình không thấp hơn khung sau 1 tuần.
- **Còn lại:** bật mô hình cho mọi quán khi chủ sản phẩm quyết định (cần khoá ở môi trường thật); chờ đủ số liệu rồi mới đặt ngưỡng.

### 8.14 Đã làm: viết lại bài theo yêu cầu (18/12/2026)

- **Luồng:** chủ thương hiệu ghi điều muốn sửa trên thẻ duyệt (hoặc nhờ chat ghi sẵn) → bài về "Đang làm" → viết lại kịch bản, caption và brief → gửi bản mới kèm thẻ duyệt mới. Bước nào cũng đọc khối `revision`: yêu cầu và phần tương ứng của bản hiện tại, chỉ đổi điều được yêu cầu.
- **Phiên bản:** bảng `content_versions` giữ mọi bản đã giao, yêu cầu dẫn tới bản đó và số credit. Màn Nội dung xem lại được bản cũ.
- **Lượt sửa:** `MAX_REVISIONS` lần miễn phí (2), sau đó `VIDEO_REVISION_CREDITS` mỗi lần (5, admin đổi ở Cấu hình). Giá hiện trên thẻ trước khi bấm, chỉ trừ khi giao bản mới. Thiếu credit lúc bấm thì báo ngay.
- **Không sửa được:** bản viết lại trượt kiểm tra hai lần (lần hai được báo lỗi của lần một), hoặc giống hệt bản cũ, thì trả lại bản cũ kèm lý do; không tính lượt, không trừ credit.
- **Cần mô hình:** khung không đọc được yêu cầu. Kịch bản chưa có tuyến mô hình thì lần sửa dừng ở "Chờ kiểm tra" với lỗi `revision`; bật mô hình rồi nhân viên cho chạy lại. Caption, brief chưa có tuyến riêng thì trong lần sửa dùng tuyến của kịch bản.
- **Chạy thật (OpenAI, `gpt-6.1-terra`, mức thấp, 8 yêu cầu, 2 lượt):** 6 yêu cầu sửa đúng chỗ; 2 yêu cầu trái hồ sơ (giá 25k, món chưa có) được trả lại bản cũ. Khoảng 8–20 giây mỗi lần sửa. Mỗi lượt chạy 8 bài, gồm cả viết lần đầu, hết 0,045–0,061 USD.
- **Chưa có:** sửa bài đã duyệt; nói rõ vì sao từng yêu cầu không làm được; Claude và Gemini chưa thử.

---

## 9. Nền chung cho mọi chỗ dùng mô hình (5a')

Thêm 16/12/2026, sau khi bàn với chủ dự án về chat, nhiều nhà cung cấp và quản lý ngữ cảnh. Cơ sở: `reports/Quản lý ngữ cảnh chat AI.md`. Mục này làm lại phần lõi của 5a thành nền dùng chung cho bước viết (GĐ5) và chat (GĐ6). Phần đã làm ở 5a vẫn dùng được: tách lời gọi ra khỏi transaction, ghi chi phí, client giả trong test.

### 9.1 Bộ não tổ chức thế nào

```
                 Chủ quán
                    │ một luồng chat
        ┌───────────▼───────────┐
        │  Người tiếp chủ quán   │  hiểu câu nhắn, tách việc, trả lời, tạo thẻ
        │  (việc chat_reply)      │  không tự viết bài, không tự tiêu tiền
        └───┬───────────────┬───┘
   giao việc│               │đọc
 ┌──────────▼─────┐  ┌──────▼──────────────────────────┐
 │ Các bước làm   │  │ Bộ lắp ngữ cảnh (một chỗ duy nhất)│
 │ plan, script,  │──▶ mỗi việc khai báo "đọc gì"       │
 │ caption, chấm, │  └──────┬──────────────────────────┘
 │ nén, ghi nhớ…  │         │
 └───────┬────────┘  ┌──────▼──────────────────────────┐
         │           │ 5 nguồn sự thật trong Postgres   │
         │           │ kiến thức nghề · hồ sơ quán ·    │
         │           │ ghi nhớ · việc đang làm · hội thoại│
         │           └─────────────────────────────────┘
 ┌───────▼─────────────────────────────────────────────┐
 │ Lớp gọi mô hình: Anthropic · OpenAI · Gemini,        │
 │ định tuyến theo việc, sổ gọi, trần token, tạm dừng   │
 └─────────────────────────────────────────────────────┘
```

- **Năm nguồn sự thật, tất cả trong Postgres của mình:** kiến thức nghề (kho phân tầng, đã có), hồ sơ quán (món, chi nhánh, câu chuyện, bài học, giọng quán), ghi nhớ (điều chủ quán dặn, mục 7.4), việc đang làm (kế hoạch, bài, job, thẻ, credit) và hội thoại. Nhà cung cấp mô hình không giữ gì; với OpenAI và Gemini tắt chế độ lưu phía họ (`store: false`). Đổi nhà cung cấp không mất dữ liệu.
- **Mọi chỗ dùng mô hình là một "việc"** trong một danh sách. Chat cũng là một việc (`chat_reply`), không phải hệ thống riêng.
- **Mỗi việc chỉ đọc phần nó khai báo,** không đọc cả lịch sử chat. Điều chủ quán dặn chỉ tới được bước viết khi đã thành ghi nhớ đã xác nhận hoặc thành ý chính của bài.
- Vẫn giữ nguyên tắc mục 1: không có agent điều phối. Người tiếp chủ quán chỉ tách việc và giao qua công cụ; code kiểm tra; chủ quán duyệt bằng thẻ.

### 9.2 Danh sách việc

Danh sách nằm trong code (`packages/shared/src/ai-tasks.ts`), vì nó gắn với schema và chuỗi kiểm tra. Mỗi việc khai báo:

| Trường | Ví dụ với `script_write` |
|---|---|
| `key`, tên hiện trên giao diện | `script_write`, "Viết kịch bản" |
| Đọc gì (danh sách khối ngữ cảnh, mục 9.6) | `rules`, `knowledge:script`, `brand_profile`, `brand_story`, `brand_voice`, `brand_lessons`, `brand_facts` |
| Lời dặn | mục kiến thức loại `prompt`, khoá `prompt.script_write` |
| Schema đầu ra | `videoScriptSchema` |
| Chuỗi kiểm tra | `checkVideoOutput` (chế độ mô hình, mục 8.3) |
| Công cụ được dùng | không có |
| Đường lui khi không có mô hình | bộ điền khung |

Các việc dự kiến: `plan_draft`, `script_write`, `caption_write`, `edit_spec_write`, `script_judge`, `chat_reply`, `chat_compact` (nén hội thoại), `fact_extract` (rút ghi nhớ từ lời chủ quán), `campaign_recap` (tổng kết chiến dịch, GĐ7).

**Lời dặn chuyển vào kho kiến thức.** Thêm loại kiến thức `prompt` (tầng Hệ thống, có thể ghi đè ở tầng Ngành). Sửa lời dặn đi qua cùng luồng Sửa → Thử → Đăng → Về bản trước như mọi mục khác, và mỗi lần gọi ghi phiên bản lời dặn đã dùng. Trong code chỉ giữ bản mặc định để nạp lần đầu.

### 9.3 Lớp gọi mô hình: ba nhà cung cấp

- Dùng **Vercel AI SDK** (gói `ai` cùng `@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/google`): mã nguồn mở, cài bằng npm, chạy trong NestJS, không cần hạ tầng Vercel. **Không dùng** dịch vụ AI Gateway trả phí của Vercel. Khoá phiên bản chính trong `package.json`; kiểm lại giấy phép và phiên bản hiện hành khi cài.
- Một lớp mỏng `ModelGateway` bọc SDK, là chỗ duy nhất gọi mô hình. Nó lo: chọn nhà cung cấp theo định tuyến (mục 9.4), JSON theo schema, vòng gọi công cụ (cho chat), trả chữ dần (SSE), cache phần đầu prompt, tắt lưu phía nhà cung cấp, đổi lỗi về một kiểu (`ModelWriteError` kèm chi phí), và ghi sổ gọi (mục 9.5).
- Tính năng riêng của một hãng mà SDK chưa có thì gọi thẳng SDK chính thức của hãng đó bên trong `ModelGateway`. `model-client.ts` hiện tại (Anthropic, `fallbacks: 'default'` khi bị từ chối) giữ lại làm đường này cho Anthropic nếu cần.
- **Khoá API:** `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` trong `.env`, không vào repo. Thiếu khoá thì nhà cung cấp đó coi như chưa sẵn sàng: bước viết lui về khung, chat trả câu cố định như hiện nay, và ghi cảnh báo một lần.
- Schema công cụ và đầu ra viết theo kiểu cả ba hãng đều nhận ở chế độ chặt: mọi trường bắt buộc, trường tuỳ chọn thì cho `null`, `additionalProperties: false`. Server luôn kiểm lại bằng Zod.

### 9.4 Định tuyến: admin chọn nhà cung cấp và mô hình cho từng việc

- Bảng `ai_routes` thay `writer_settings`: `task`, `scope_key` (`all` hoặc id quán), `provider` (`anthropic` | `openai` | `google`), `model`, `effort`, `enabled`. Không có dòng nào thì dùng đường lui của việc (khung, hoặc câu cố định với chat). Dòng của quán thắng dòng `all`. Migration chuyển các dòng `writer_settings` đang có sang `ai_routes` rồi bỏ bảng cũ.
- **Đổi định tuyến cũng có phanh.** Với việc viết, phải chạy Thử trên bộ bài mẫu và không tệ hơn mới lưu được (hoặc ghi lý do, như luật đăng kiến thức). Với chat, Thử trên bộ hội thoại mẫu (mục 10.8).
- **Giá mô hình nằm trong Cài đặt** (bảng `ai_model_prices`: nhà cung cấp, mô hình, giá vào, ra, đọc cache, ghi cache, đơn vị micro-USD mỗi token), không viết cứng trong code. Mô hình chưa có giá thì tính theo giá cao nhất trong bảng và cảnh báo.
- Mặc định ban đầu: `script_write` dùng Claude Opus 5.5, `script_judge` và `chat_reply` dùng Claude Sonnet 5.5, `chat_compact` và `fact_extract` dùng mô hình rẻ nhất có khoá. Đổi sau khi có số đo.

### 9.5 Sổ gọi mô hình

Bảng `ai_calls`, mỗi lời gọi một dòng: `task`, `brand_id`, liên kết tới lần chạy job hoặc tin nhắn chat, nhà cung cấp, mô hình, phiên bản lời dặn, các mục ngữ cảnh đã đọc, token vào/ra/đọc cache/ghi cache, `cost_micro_usd`, `latency_ms`, trạng thái, lý do lỗi. Các cột chi phí trên `job_attempts` (5a) giữ nguyên và lấy tổng từ đây. Sổ này là nguồn cho ô chi phí trên trang Bộ não, luật cảnh báo `cost_spike`, và trần token mỗi quán.

### 9.6 Bộ lắp ngữ cảnh

`ContextBuilder` là chỗ duy nhất biến dữ liệu thành prompt. Mỗi khối có tên, nguồn và vị trí cố định, xếp từ ít đổi tới hay đổi để cache trúng:

| Thứ tự | Khối | Nguồn |
|---|---|---|
| 1 | `rules`: giọng "đội", xưng "bạn", luật cứng | lời dặn trong kho |
| 2 | `tools`: định nghĩa công cụ, thứ tự cố định | danh sách việc |
| 3 | `knowledge:<mảng>`: lát kiến thức đã phân giải theo ngành và ngành con | module `knowledge` |
| 4 | `brand_profile`, `brand_voice`, `brand_lessons`, mục lục `brand_story` | hồ sơ quán |
| 5 | `brand_facts`: ghi nhớ đã xác nhận (của quán, và của chiến dịch nếu đang bàn) | mục 7.4 |
| 6 | `current_state`: kế hoạch tuần, bài đang làm, thẻ đang chờ, số dư credit, ngày giờ hôm nay | các dịch vụ trong `assistant/` |
| 7 | `subject`: bài, kế hoạch hoặc chiến dịch đang được bàn | theo `subject` của tin nhắn |
| 8 | `chat_summary`, `chat_recent`, tin nhắn mới | mục 10.5 |

- Tuần tự hoá cố định (khoá JSON theo thứ tự, không đặt giờ trong phần đầu) để cache không hỏng.
- Mỗi lần lắp trả về danh sách mục đã đọc. Danh sách này ghi vào `knowledge_refs` của lần chạy và `ai_calls`. Ô "Đọc gì" trên sơ đồ trang Bộ não lấy từ khai báo của việc.
- Sửa một mục kiến thức thì bước viết và chat cùng đổi, và cùng đi qua phanh của GĐ3.

### 9.7 Trang Mô hình (admin)

Tab mới trong trang Bộ não, theo nguyên tắc giao diện mục 2:

- Mỗi việc một dòng: nhà cung cấp và mô hình đang dùng, effort, chi phí 7 ngày, tỉ lệ qua kiểm tra, có ghi đè riêng cho quán nào không.
- Trên đầu: ba nhà cung cấp, mỗi cái hiện "Có khoá" hoặc "Chưa có khoá".
- Đổi mô hình: chọn nhà cung cấp, mô hình, effort → Thử trên bộ mẫu → So trước/sau → Lưu. Một nút chính mỗi màn.
- Bảng giá mô hình nằm ở Cài đặt, cạnh tài liệu nguồn.

### 9.8 Thứ tự làm và test

| Bước | Việc | Xong khi |
|---|---|---|
| 9a | `ModelGateway` với Vercel AI SDK, ba nhà cung cấp, `ai_calls`, `ai_model_prices`; chuyển `script_write` từ `model-client.ts` sang | Test với nhà cung cấp giả cho cả ba hãng (JSON sai, từ chối, cắt do `max_tokens`, lỗi mạng); chi phí ghi đúng theo bảng giá |
| 9b | Danh sách việc, `ai_routes` (chuyển dữ liệu từ `writer_settings`), API `GET/POST /admin/ai-routes` | Đổi định tuyến không cần deploy; thiếu khoá thì lui về khung |
| 9c | `ContextBuilder`; `script_write` đọc qua nó; loại kiến thức `prompt` | Kịch bản ghi đủ mục đã đọc; prompt giống hệt giữa hai lần gọi cùng đầu vào |
| 9d | Tab Mô hình | Kiểm tra trên trình duyệt ở 1280px và 375px |

Test tự động không gọi mô hình thật. Lệnh `npm run eval:live -w apps/api` (mục 8.8) nhận thêm `--provider` để chạy bộ mẫu với từng hãng.

**Đã làm 9a (16/12/2026):**

- `knowledge/model-gateway.ts` (`ModelGateway`) là chỗ duy nhất gọi mô hình, thay `AnthropicModelClient`. Anthropic vẫn gọi qua SDK của hãng để giữ dự phòng khi bị từ chối (`fallbacks: "default"`) và `cache_control`; OpenAI (Responses API, `store: false`) và Gemini đi qua Vercel AI SDK v7 (`ai`, `@ai-sdk/openai`, `@ai-sdk/google`, Apache-2.0). AI SDK chỉ có bản ES module nên được nạp khi dùng lần đầu (`import()`), vì API đang là CommonJS.
- Khoá: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, đều tuỳ chọn. `readyFor(provider)` thay cho `ready`.
- Bảng `ai_model_prices` có giá khởi đầu cho 5 mô hình Anthropic, 4 OpenAI, 3 Gemini. Giá OpenAI và Gemini lấy từ ghi chú nghiên cứu, cần kiểm lại trên trang giá; Gemini 3.8 Flash tăng giá từ 1/1/2027. Gateway đọc bảng, tối đa mỗi phút một lần; mô hình chưa có giá tính theo giá cao nhất từng cột.
- Bảng `ai_calls` ghi mọi lời gọi, kể cả lỗi (lỗi mạng ghi chi phí 0). Chưa nối với `job_attempts`; `job_attempts` vẫn ghi chi phí như 5a.
- `script_write` vẫn chỉ gọi Anthropic (`claude-opus-5-5`); chọn hãng theo việc là 9b (đã làm, xem dưới).
- Chưa gọi thử thật với khoá OpenAI hay Gemini: tên tuỳ chọn (`reasoningEffort`, `thinkingConfig.thinkingLevel`) lấy từ kiểu của SDK, chưa kiểm trên API thật.

**Đã làm 9b (16/12/2026):**

- `packages/shared/src/ai-tasks.ts`: danh sách 9 việc (`plan_draft`, `script_write`, `caption_write`, `edit_spec_write`, `script_judge`, `chat_reply`, `chat_compact`, `fact_extract`, `campaign_recap`), mỗi việc có tên hiện trên giao diện, các khối ngữ cảnh dự kiến đọc, đường lui (`template`, `fixed_reply`, `skip`), cờ `wired` và tuyến gợi ý theo mục 9.4. Chỉ việc đã nối mô hình mới lưu được tuyến; hiện mới có `script_write`. Lời dặn, schema đầu ra và chuỗi kiểm tra của từng việc chưa khai báo ở đây; làm ở 9c.
- Bảng `ai_routes` thay `writer_settings`. Migration chuyển dòng `model` thành tuyến Claude Opus 5.5, effort `medium`, và dòng `template` thành tuyến tắt (`enabled: false`), để quán đã chọn khung vẫn viết bằng khung, rồi bỏ bảng cũ. CHECK ràng buộc hãng, effort, và khớp `scope_key` với `brand_id`.
- `AiRouteService.routeOf(task, brandId)`: dòng của quán thắng dòng `all`; dòng tắt hoặc không có dòng nào thì việc dùng đường lui. `VideoWriter` đọc tuyến mỗi lần viết, nên đổi tuyến có hiệu lực ngay, không cần deploy. Tuyến chỉ tới hãng chưa có khoá thì viết theo khung và ghi cảnh báo một lần cho mỗi hãng.
- API: `GET /admin/ai-routes` (ops, admin) trả hãng nào có khoá, danh sách việc, các tuyến kèm tên quán, người sửa và `priced` (mô hình đã có trong `ai_model_prices` hay chưa). `POST /admin/ai-routes` (chỉ admin) nhận `{ task, brandId, route, reason }`: `route: null` là xoá dòng, `reason` bắt buộc và ghi vào nhật ký (`audit_events`, `entity: 'ai_route'`, trước và sau dạng `hãng/mô hình/effort`). Bỏ `GET/POST /admin/writers`.
- **Chưa có phanh khi đổi tuyến** (mục 9.4: Thử trên bộ bài mẫu, không tệ hơn mới lưu). Hiện chỉ bắt ghi lý do. Phanh làm cùng tab Mô hình ở 9d, vì nút Thử cần chạy bộ bài mẫu với tuyến chưa lưu.
- Chưa có màn; tab Mô hình là 9d.

**Đã làm 9c (16/12/2026):**

- Loại kiến thức mới `prompt` ("Lời dặn"), khoá `prompt.<việc>`, nội dung `{ text, note? }`. Sửa lời dặn đi qua cùng luồng Sửa → Thử → Đăng → Về bản trước như mọi mục khác; trang Kho kiến thức hiện nội dung, trang Bộ não xếp nó vào "Viết kịch bản".
- Bản mặc định của `prompt.script_write` nằm trong `knowledge/prompt-defaults.ts`. API nạp nó một lần khi khởi động, thành mục tầng Hệ thống đã đăng (v1); khoá đã có bất kỳ phiên bản nào thì không đụng tới. Không có bản đang dùng thì bước viết dùng chữ trong code và ghi `@default`.
- Lời dặn được phân giải cùng kiến thức khác và nằm trong ảnh chụp ngữ cảnh của lần chạy (`knowledge.prompts`), nên Thử một bản nháp lời dặn dùng đúng bản nháp đó, và caption, edit spec đọc cùng phiên bản với kịch bản.
- `knowledge/context-builder.ts` (`buildPrompt`) là chỗ duy nhất lắp prompt: các khối có tên, theo thứ tự việc khai báo trong `ai-tasks.ts`; khối `rules`, `tools`, `knowledge:*` vào phần `system` được cache, khối của quán và của bài vào phần sau. Khối trống bị bỏ và không ghi là đã đọc. Khối không khai báo thì báo lỗi.
- `script_write` đọc: `rules` (lời dặn và cụm từ cấm), `knowledge:script` (nhịp, thời lượng, khung), `brand_profile` (món, giá, địa chỉ), `brand_story`, `post` (chủ đề, thông điệp, người kể). `brand_voice`, `brand_lessons`, `brand_facts` đã khai báo nhưng chưa có dữ liệu (GĐ4). Nguyên tắc, mẫu concept, ví dụ vẫn chưa đọc (5b).
- Mỗi lời gọi ghi `ai_calls.prompt_version` (`prompt.script_write@v1`) và `context_reads`. Lần chạy và lần thử do mô hình viết thêm mục lời dặn vào `knowledge_refs`, nên trang kiến thức đếm được lời dặn đã được bao nhiêu lần chạy dùng. Bài viết theo khung không ghi lời dặn.
- Test: cùng đầu vào (kể cả khi đọc lại từ jsonb với thứ tự khoá khác) cho prompt giống hệt; phần cache không chứa chi tiết của bài; sửa và đăng lời dặn thì lần gọi sau đọc bản mới, rồi Về bản trước.

**Đã làm 9d (17/12/2026):**

- Tab **Mô hình** trên trang Bộ não (`features/admin/models.tsx`): ba nhà cung cấp với "Có khoá" hoặc "Chưa có khoá"; mỗi việc một dòng gồm đang dùng gì, số quán có cài đặt riêng, chi phí 7 ngày (từ `ai_calls`) và tỉ lệ bài do mô hình viết qua kiểm tra trong 7 ngày (từ `job_attempts`). Việc chưa nối mô hình hiện "Chưa dùng mô hình" và không bấm được.
- Bấm "Viết kịch bản" mở khung sửa: đang dùng (mọi quán và từng quán riêng); đổi phạm vi, bật/tắt mô hình, nhà cung cấp, mô hình (gợi ý từ bảng giá), mức suy nghĩ; Thử trên bộ bài mẫu; So trước/sau bằng cùng ô kết quả với trang Kiến thức, kèm chi phí lần thử; Lưu kèm lý do. Một nút chính: Thử khi chưa thử, Lưu khi đã thử và không kém hơn.
- **Phanh khi đổi tuyến** (mục 9.4): bật mô hình cho một phạm vi cần một lần thử đúng hãng, mô hình và mức suy nghĩ đó trên phạm vi đó, trong 7 ngày, sau lần đổi tuyến gần nhất của phạm vi, và không kém hơn cách đang dùng. Thiếu thì `409 NEEDS_TRIAL`, kém hơn thì `409 WORSE_THAN_LIVE`; `force: true` vẫn lưu, nhật ký ghi rõ. Tắt mô hình (về khung) hoặc bỏ cài đặt riêng không cần thử.
- API: `POST /admin/ai-routes/trial` (ops, admin) chạy mọi bài mẫu với cách đang dùng rồi với tuyến mới, ghi một dòng `eval_runs` có `route`, `route_task`, `route_scope_key`, `cost_micro_usd`; `GET /admin/ai-routes/trial?task=&brandId=` trả lần thử mới nhất của phạm vi. Hãng chưa có khoá thì `409 NO_KEY`. `GET /admin/ai-routes` thêm `stats` và `models`.
- Thử trên phạm vi một quán dùng kiến thức của quán đó; trên "mọi quán" dùng ngành của từng bài mẫu.
- Lúc làm 9d, mọi lần thử bật mô hình cho `script_write` đều kém hơn khung vì chuỗi kiểm tra còn đòi đúng chữ của khung. 5b đã sửa (mục 8.10).
- Kiểm tra trên trình duyệt ở 1280px và 375px (DB dev chưa có khoá nên chỉ thử được luồng lưu với lý do, chưa chạy thử thật).

### 9.9 Người thực thi qua MCP: chạy agent trong app Claude, ChatGPT (thêm 16/12/2026)

Mỗi agent làm việc (lên kế hoạch, viết kịch bản, caption, edit spec…) có ba loại người thực thi, admin chọn trên tab Mô hình:

| Loại | Cách chạy | Hợp với |
|---|---|---|
| `template` | Bộ điền khung (đã có) | Đường lui |
| `api` | Bộ não gọi Anthropic, OpenAI hoặc Gemini bằng khoá API (mục 9.3) | Chạy thật, tự động, cho mọi quán |
| `mcp` | Một app bên ngoài (Claude app, ChatGPT, Claude Code…) kết nối vào bộ não, nhận việc, làm rồi nộp lại | Thử nghiệm, việc cần người xem, dùng gói thuê bao thay cho tiền API |

**Cách hoạt động:**

- Bộ não mở một MCP server sau cờ `FEATURE_MCP` (spec 6.4), có bốn tool: `lay_viec_tiep_theo` (nhận một job đang chờ của các agent được định tuyến `mcp`), `xem_brief` (ngữ cảnh do `ContextBuilder` dựng sẵn, cùng lời dặn và schema đầu ra như loại `api`), `nop_ket_qua`, `bao_loi`.
- Kết quả nộp lên đi qua **cùng chuỗi kiểm tra, phanh và `transition()`** như loại `api`. App ngoài chỉ làm; bộ não vẫn quyết định qua hay trượt.
- Mỗi job được giữ trong một khoảng thời gian (ví dụ 30 phút). Quá hạn, nộp sai schema hoặc báo lỗi thì job trở về hàng đợi và ghi lần chạy `error`, như lỗi mô hình ở 5a.
- Lần chạy ghi người thực thi `mcp`, tên app và mô hình do app tự khai (không kiểm chứng được), thời gian giữ việc. Không có token và chi phí.
- Định tuyến dùng chung `ai_routes`: thêm cột `executor` (`api` | `mcp`). Với `mcp` thì nhà cung cấp và mô hình bỏ trống.

**An toàn:**

- Chỉ tài khoản admin và ops kết nối được, đăng nhập bằng OAuth của MCP; mỗi người một token, thu hồi được. Không mở cho chủ quán.
- Brief chỉ chứa dữ liệu của đúng quán của job. Tool không nhận `brand_id` từ app; quán lấy theo job đang giữ.
- Tool chỉ nộp kết quả cho job đang giữ, không đổi credit, không duyệt bài, không đổi định tuyến.
- Mọi lời gọi tool ghi vào nhật ký, xem được trên trang Bộ não.

**Không làm:** chat với chủ quán không chạy qua `mcp`, vì cần trả lời ngay. Chưa làm chuyện app ngoài tự chạy nền theo lịch; sau này nếu cần thì dùng agent chạy nền của hãng, vẫn qua bốn tool này.

**Thứ tự:** làm sau 9a–9c (cần `ContextBuilder` và định tuyến). **Xong khi:** từ Claude app hoặc Claude Code, admin nhận được một job `script_write` của quán mình, nộp kịch bản, và bài đi tiếp qua chuỗi kiểm tra giống hệt khi gọi API; job quá hạn tự trở về hàng đợi.

**Đã làm 9.9a (17/12/2026), khác kế hoạch ở mấy chỗ:**

- Đăng nhập bằng **token cá nhân** (`mcp_…`, lưu hash trong `mcp_tokens`), không phải OAuth. Admin hoặc ops tạo token ở mục "App ngoài qua MCP" trên tab Mô hình; token chỉ hiện một lần, thu hồi được, thu hồi thì việc đang giữ trả về hàng đợi. Claude Code thêm bằng `claude mcp add --transport http … --header "Authorization: Bearer …"`. OAuth và địa chỉ công khai để nối Claude app, ChatGPT là **9.9b**, chưa làm.
- Ba bước được định tuyến `mcp`: `script_write`, `caption_write`, `edit_spec_write`. Route `mcp` vẫn giữ cột nhà cung cấp, mô hình (giá trị giữ chỗ, không dùng) để khỏi đổi schema `ai_routes`.
- Route `mcp` không thử được trên bộ bài mẫu, nên lưu luôn cần lý do. Phần Thử và bộ bài mẫu chạy bước đó bằng khung.
- Worker gặp việc của bước `mcp` thì không làm, hẹn xem lại sau 5 phút. Nhờ vậy đổi route về `api` hay khung thì việc tự chạy tiếp.
- Lúc nhận việc, bộ não chụp ngữ cảnh vào `executor_holds`; brief và kiểm tra lúc nộp dùng cùng bản chụp đó. App khai tên và mô hình khi gọi `lay_viec_tiep_theo`; lần chạy ghi `writer = mcp`, `executor_app`, `model`.
- Đã chạy thật: một phiên Claude Code nhận việc kịch bản của quán thử, nộp, qua kiểm tra, bài tới thẻ duyệt; giữ quá hạn thì ghi lần `error` và nhận lại được.

**Đã làm 9.9b (17/12/2026):** OAuth cho ChatGPT và Claude app.

- Bộ não tự làm máy chủ OAuth tối giản: mô tả ở `/.well-known/oauth-protected-resource/api/v1/mcp` và `/.well-known/oauth-authorization-server` (web chuyển tiếp sang API), app tự đăng ký (RFC 7591), mã một lần đổi lấy token bằng PKCE S256, trả `iss` theo RFC 9207 nên ChatGPT dùng địa chỉ trả về cố định. Token 1 giờ, refresh 30 ngày, mỗi lần refresh thì cặp cũ hết hiệu lực.
- Token cấp qua OAuth là một dòng `mcp_tokens` như token tự tạo (tên "ChatGPT (OAuth)"), hiện ở tab Mô hình và thu hồi được ở đó; thu hồi thì refresh cũng hết.
- Trang cho phép `/mcp-authorize` nằm trên web, chỉ admin và ops cho phép được. Chưa đăng nhập thì sang trang đăng nhập rồi quay lại đúng yêu cầu.
- Địa chỉ công khai lấy từ `MCP_PUBLIC_URL` (bỏ trống thì dùng `WEB_ORIGIN`). Trên máy dev đã thử bằng đường hầm cloudflared đi qua một proxy chỉ cho qua MCP, mô tả OAuth, đăng ký và lấy token; trang cho phép mở bằng trình duyệt trên chính máy đó.
- Đã chạy thật: ChatGPT (app trên máy) đăng ký, được admin cho phép, nhận việc kịch bản của quán thử, nộp, qua kiểm tra, bài tới thẻ duyệt.
- Chưa làm: địa chỉ công khai cố định khi triển khai thật, và hạn chế IP hoặc chứng chỉ mTLS của OpenAI.

**Cách nối thử trên máy dev:**

1. Chạy API với `FEATURE_MCP=true`. Trên tab Mô hình, đặt bước cần thử của một quán sang "App ngoài qua MCP" (ghi lý do).
2. Claude Code: tạo token ở mục "App ngoài qua MCP", rồi `claude mcp add --transport http -s local bo-nao <địa chỉ>/api/v1/mcp --header "Authorization: Bearer <token>"`. Token chỉ nằm trong `~/.claude.json`, không vào repo.
3. ChatGPT, Claude app: cần địa chỉ https công khai. Mở đường hầm tới một proxy chỉ cho qua `/.well-known/oauth-*`, `/.well-known/openid-configuration`, `/api/v1/oauth/register`, `/api/v1/oauth/token`, `/api/v1/mcp`, rồi chạy API với `MCP_PUBLIC_URL=<địa chỉ đường hầm>`. Nếu máy có `~/.cloudflared/config.yml` thì chạy cloudflared với `--config` trỏ tới một file rỗng, không thì ingress của file đó đè lên. Trong ChatGPT: chatgpt.com/plugins → Add custom MCP server → URL `<địa chỉ>/api/v1/mcp`, xác thực OAuth; bấm "Cho phép" trên trang mở ra.
4. Địa chỉ đường hầm đổi mỗi lần mở; đổi thì phải thêm lại máy chủ trong ChatGPT.

### 9.10 MCP cho thương hiệu (chốt 19/12/2026: chủ quán chỉ đọc bản cuối)

**Chia vai, không đổi:** mọi việc nghĩ và viết ở server (chọn ý, kịch bản, caption, brief quay dựng, bộ kiểm tra, lời dặn, luật, credit). App ngoài của chủ quán chỉ nhận **bản cuối đã giao** để họ tự thêm thắt hoặc dựng video. Chủ quán không viết bài bằng app ngoài, không đọc lời dặn viết của đội.

**Vì sao thu nhỏ so với bản lên kế hoạch 18/12:** `xem_brief` của MCP nhân viên trả cả lời dặn viết và kiến thức trong kho, nên không thể mở cho chủ quán. Còn bản cuối thì họ đã đọc được trên màn Nội dung, nên đọc qua app ngoài không lộ thêm gì.

| Bước | Việc | Trạng thái |
|---|---|---|
| 9.10a | Bật mô hình thật, đo chi phí chat và viết của mỗi thương hiệu trong một tháng bằng `ai_calls` | Chưa; cần hạn mức thử |
| 9.10b | Kết nối của chủ quán, chỉ đọc bản cuối | **Xong 19/12/2026** (mục 10.17) |
| 9.10b-2 | Đăng nhập OAuth cho chủ quán (ChatGPT cần), địa chỉ https công khai (Q12 đã chốt: không nhắc tên app) | Chưa |
| 9.10c | Chủ quán tự viết bài bằng app ngoài | **Bỏ** (không làm; kèm Q13) |
| Chưa quyết | Giao việc và trao đổi từ app ngoài (bản 18/12 gộp vào 9.10b) | Để sau; chat trong app vẫn là chỗ giao việc |
| Đã chốt 20/12 (Q14) | Đường viết qua MCP của nhân viên chỉ dành cho admin | Đã thực hiện ở 9.11a |

**Đã làm ở 9.10b:**

- Token riêng cho một thương hiệu (`mcp_tokens.brand_id`). Chỉ **chủ** thương hiệu tạo, xem và thu hồi trong Cài đặt › Kết nối ứng dụng. Thành viên thường không thấy mục này.
- Hai công cụ: `danh_sach_bai` (bài đã giao, lọc theo `cho_duyet`, `da_duyet`, `da_dang`, tối đa 60) và `xem_bai` (kịch bản theo phần, caption, hashtag, brief quay dựng, `dang_sua`). Bài đang làm thì không thấy.
- Thương hiệu lấy từ dòng token trong DB, không từ tham số của app, nên token của quán A không có cách gọi tên quán B. Mã bài của quán khác trả "Không tìm thấy bài này", giống mã không tồn tại.
- Mỗi lần gọi kiểm lại người dùng còn hoạt động và còn là chủ thương hiệu đó; bị khoá, bị hạ vai hoặc bị gỡ thì hết hiệu lực ngay. Tối đa 30 lần gọi mỗi phút mỗi kết nối. Mỗi lần gọi ghi vào nhật ký (`mcp_brand_call`, tách khỏi cuộc gọi của nhân viên).
- Token nhân viên và token thương hiệu không đổi chỗ cho nhau: token thương hiệu không thấy công cụ nhận việc, token nhân viên không thấy công cụ đọc bài.
- Chưa làm: đăng nhập OAuth (app chỉ nhận token dán tay, gửi qua tiêu đề `Authorization: Bearer`), nên ChatGPT, vốn cần OAuth, chưa nối được.

**Thứ tự còn lại:** trước khi mở cho khách phải có địa chỉ https công khai cố định (`MCP_PUBLIC_URL`), `FEATURE_MCP=true`, và kiểm lại gói ChatGPT, Claude nào cho nối app ngoài.

### 9.11 MCP đầy đủ cho admin: đọc dữ liệu, nhận brief đủ, đề xuất việc (triển khai 20/12/2026)

**Mục tiêu:** admin dùng Claude hoặc ChatGPT của mình thay cho API ở những việc cần nghĩ và viết: xem tình hình một quán, nhận đúng brief mà mô hình của server sẽ nhận, tự viết, nộp lại để server kiểm. **Chỉ admin.** Ops và chủ quán không có bộ này.

**Nền 9.9:** bốn hàm nhận và nộp việc viết, dùng hàng đợi chung. 9.11 giữ các tên đó, thêm chọn bài và tách `writer` với `admin`.

**Quyền và bảo mật (bắt buộc, không làm thì không mở)**

| Điểm | Quy tắc |
|---|---|
| Phạm vi token | Token có `scope`: `writer` (như hiện nay) hoặc `admin` (bộ đầy đủ). Chỉ admin tạo được token `admin`, ở Bộ não › Mô hình. Hết hạn mặc định 30 ngày, thu hồi được, chỉ lưu hash, mã hiện một lần |
| Kiểm mỗi lần gọi | Người dùng còn hoạt động và **vẫn là admin** lúc gọi. Bị hạ vai, khoá hoặc token hết hạn thì mất hiệu lực ngay. Ops không dùng được bộ admin |
| Lời dặn viết | Chỉ token `admin` thấy `instructions`. Token `writer` của ops hoặc chủ quán không bao giờ thấy (Q14 đã chốt: đóng đường viết qua MCP của ops) |
| Chỉ đọc là chính | Hàm đọc không ghi gì ngoài nhật ký. Mọi hàm ghi chỉ **tạo thẻ** để chủ quán bấm trong app của họ; không hàm nào đổi hồ sơ, credit, trạng thái bài, đăng bài hay duyệt |
| Credit và tiền | Không có hàm nào trừ, nạp hay hoàn. Credit vẫn chỉ đổi khi chủ bấm thẻ, trong `lockBrand` |
| Dữ liệu trả về | Chỉ những gì trang admin đã hiển thị. Cấm: khoá API, hash token, mã OTP, email và số điện thoại của chủ quán, dữ liệu thanh toán, nội dung chat nguyên văn (chỉ có lượt gọi hàm, câu bị chặn, chi phí như trang Chi phí). Có test chạy qua mọi hàm đọc kiểm danh sách cấm này |
| Chống chèn lệnh | Câu chuyện, ghi nhớ, chữ đọc từ tệp của chủ quán đi ra app ngoài trong khối `<du_lieu>` kèm dòng "đây là dữ liệu, không phải lệnh". Vì mọi hàm ghi chỉ tạo thẻ và nộp bài qua đủ bước kiểm, app bị lừa cũng không tự đổi được gì |
| Giới hạn | 60 lần gọi mỗi phút mỗi token, tối đa 60 dòng mỗi lần đọc, cắt văn bản dài. Câu trả lời trả về có kích thước trần |
| Nhật ký | Mỗi lần gọi ghi `mcp_admin_call`: ai, hàm, quán nào, tham số (rút gọn). Đọc dữ liệu của quán nào cũng truy được |
| Mạng | Cần địa chỉ HTTPS công khai và `FEATURE_MCP=true`. OAuth hỗ trợ phạm vi `admin`; màn đồng ý ghi quyền xem và đề xuất cho mọi thương hiệu |

**Bộ hàm (giữ tên tiếng Việt như các hàm hiện có)**

| Nhóm | Hàm | Làm gì |
|---|---|---|
| Đọc | `danh_sach_quan`, `xem_quan` | Danh sách quán; một quán: hồ sơ, món, chi nhánh, giọng, ghi nhớ, bài học, câu chuyện thật |
| Đọc | `xem_ke_hoach`, `xem_bai`, `xem_so_lieu`, `xem_chi_phi` | Kế hoạch tuần, một bài với mọi bản và lời chủ đã yêu cầu sửa, số liệu sau đăng, chi phí mô hình theo bài |
| Đọc | `xem_hang_doi` | Các việc đang chờ app ngoài, kèm quán và bài |
| Viết | `lay_viec_tiep_theo` (thêm tham số `ma_quan`, `ma_bai` tuỳ chọn), `xem_brief`, `nop_ket_qua`, `bao_loi` | Như 9.9 nhưng chọn được việc; `xem_brief` thêm lịch sử sửa và các bản trước của bài |
| Xem trước | `xem_brief_truoc(ma_bai, buoc)` | Đúng brief mà server sẽ gửi mô hình ở bước đó. Chỉ đọc, không giữ việc, không nộp được. Để so cách viết giữa các mô hình |
| Đề xuất | Dùng lại hàm của chat: `tao_bai_moi`, `yeu_cau_sua`, `de_xuat_ghi_nho`, `de_xuat_sua_ho_so`, `lap_ke_hoach_tuan`, `de_xuat_doi_ngay`, `de_xuat_huy_bai` | Tạo thẻ trong luồng chat của quán đó, ghi "đội đề xuất". Quán admin tự quản thì admin bấm thẻ; quán khác thì chủ bấm |

**Giai đoạn**

| Bước | Việc | Xong khi |
|---|---|---|
| 9.11a | Cột `scope` và hạn cho `mcp_tokens`; cổng chỉ admin; nhật ký `mcp_admin_call`; hàm đọc; test danh sách cấm | Ops, token writer, chủ quán và admin bị hạ vai đều bị từ chối ở mọi hàm admin; không hàm đọc nào trả dữ liệu cấm |
| 9.11b | Chọn việc theo quán, bài; brief đủ thêm lịch sử; `xem_brief_truoc` | Admin lấy brief một bài cụ thể, nộp, bài qua kiểm tra như bài server viết; `instructions` không có ở token writer |
| 9.11c | Hàm đề xuất dùng chung bộ hàm của chat | Mọi hàm chỉ tạo thẻ; test: không hàm nào đổi hồ sơ, credit hay trạng thái bài khi chưa bấm thẻ |
| 9.11d | OAuth phạm vi admin, địa chỉ công khai, thử với app thật | Một lần chạy thật từ Claude hoặc ChatGPT |

Ngày 20/12 đã triển khai 9.11a–c và OAuth phạm vi `admin`. Bộ kiểm thử MCP kiểm tra cả đường viết cũ, phân quyền token, thu hồi, dữ liệu trả về, nhật ký và thẻ đề xuất chờ chủ quán xác nhận. Phần chi phí qua MCP hiện trả thời điểm và lý do chặn, giữ phần văn bản của lượt chat trong trang nội bộ. Lượt gọi admin ghi `mcp_admin_call`; ảnh chụp ngữ cảnh trả ra MCP lưu riêng ở `mcp_admin_contexts`.

Toàn bộ 233 ca kiểm thử API qua sau khi ghép 9.11 với chat. Typecheck, lint và bản build web qua. Khóa API mô hình để trống trong lượt kiểm thử đầy đủ.

Ca 9.11d ngày 20/12 dùng DB quán mẫu riêng và tunnel HTTPS tạm. ChatGPT app tạo được plugin thử và chuyển tới luồng OAuth với `scope=admin`. Chrome hiện cảnh báo lừa đảo ở bước đăng nhập qua tên miền tunnel nên dừng tại đó. DB mẫu ghi một ứng dụng OAuth đăng ký, chưa có mã cấp quyền, lượt gọi công cụ admin hay lượt gọi mô hình. Tunnel thử đã dừng. Nghiệm thu lại với `MCP_PUBLIC_URL` qua HTTPS và trang đăng nhập ở `WEB_ORIGIN` tin cậy; với ca trên máy dev, theo cách 9.9b giữ trang đăng nhập trên localhost. Ca thử không gọi OpenAI API.

Ngày 21/12, theo yêu cầu dùng trực tiếp trong app, một chat Codex mới đã gọi MCP 9.11 qua kết nối riêng của project trên loopback. Bốn công cụ `danh_sach_quan`, `xem_quan`, `xem_ke_hoach`, `de_xuat_ghi_nho` đều có nhật ký cho Bếp Lá Mơ. Hồ sơ có Bánh cuốn nóng. Kế hoạch tuần 21/12 đang chờ duyệt. Đề xuất “Kể ngắn bằng lời của quán.” tạo đúng một thẻ `admin_proposal` đang chờ chủ quán xác nhận. DB mẫu ghi 0 lượt gọi API mô hình. Ca này kiểm tra luồng MCP trong Codex bằng token admin mẫu; OAuth plugin ChatGPT vẫn chờ nghiệm thu riêng.

Ca đầy đủ tiếp theo dùng kế hoạch tuần 28/12 cho một bài TikTok của Bếp Lá Mơ. Chủ quán mẫu xác nhận đề xuất, duyệt tuần, trả lời thẻ hỏi chuyện và duyệt bộ nội dung qua API localhost. Chat Codex nhận việc, đọc brief, viết và nộp ba phần qua MCP. `plan_draft`, `script_write`, `caption_write` và `edit_spec_write` đều đã ghi nhận hoàn tất. Bài “Vì sao quán chọn làm bánh cuốn nóng?” ở trạng thái `approved`. DB mẫu ghi 0 lượt gọi API mô hình. Bài dừng sau duyệt, trước đăng.

**Việc không làm:** tạo file video; xem chat nguyên văn của chủ quán; mở bộ này cho ops hoặc chủ quán; bất kỳ hàm nào đổi tiền.

---

## 10. Giai đoạn 6: chat với chủ quán bằng mô hình

Hiện chat là câu cố định gửi qua SSE, chưa có vòng gọi mô hình, công cụ hay trần token (`docs/hien-trang.md`, dòng 2). Giai đoạn này làm phần 6.4–6.5 của spec trên nền mục 9. Giao diện chat (khung, thẻ, SSE phía web) vẫn thuộc vùng khác; ở đây chỉ làm phía API và phần admin.

### 10.1 Vai trò

Chat là **người tiếp chủ quán**, như người phụ trách khách của một agency: hiểu câu nhắn, hỏi lại khi mơ hồ, tách thành việc, giao cho các bước làm, trả lời và tạo thẻ.

- Không tự viết bài. Muốn có bài thì gọi công cụ giao việc; bài đi qua đủ chuỗi kiểm tra rồi mới thành thẻ cho chủ quán duyệt.
- Không tự tiêu tiền hay đổi dữ liệu quan trọng. Duyệt kế hoạch, duyệt bài, nạp hoặc tăng credit, lưu ghi nhớ, sửa hồ sơ: công cụ chỉ tạo thẻ. Việc chỉ xảy ra khi chủ quán bấm thẻ, qua `POST /cards/:id/act` (có `Idempotency-Key`, `lockBrand`). Chữ "ok" gõ trong chat không thực hiện gì.
- Không nhắc tới mô hình, agent hay hệ thống nội bộ; xưng "đội", "mình", gọi "bạn". Không bao giờ tự nhận là người thật.

### 10.2 Một luồng chat mỗi thương hiệu, chủ đề hiện trên chip (chốt 16/12/2026)

Đã cân nhắc chia nhiều luồng trong một thương hiệu (Chung, chiến dịch, bài) và bỏ: chủ quán nhỏ quen nhắn như Zalo, sẽ nhắn nhầm luồng, và phải thêm cơ chế chuyển luồng. Ranh giới cứng duy nhất là **thương hiệu**.

**Nhiều thương hiệu cho một người.** Một tài khoản có thể là thành viên của nhiều thương hiệu (`brand_members`): nhiều quán, hoặc quán cộng kênh cá nhân (`brands.channel_type`). Mỗi thương hiệu có đúng một luồng chat, cùng hồ sơ, giọng, ghi nhớ, credit và trần token riêng. Không có gì chảy giữa các thương hiệu, trừ liên kết đọc ở dưới.

**Chống nhắn nhầm thương hiệu:**

- Tên thương hiệu luôn hiện ở đầu khung chat và trong ô nhập ("Nhắn cho đội Bánh cuốn Lan…"). Ô chọn thương hiệu ở góc trên trái, chỉ hiện khi có từ 2 thương hiệu.
- Tin nhắn nhắc tới thứ không thuộc thương hiệu đang mở (món không có trong thực đơn, tên thương hiệu khác của cùng tài khoản) thì đội hỏi lại bằng thẻ "Bạn muốn nhắn cho Bánh cuốn Lan?" có nút mở đúng thương hiệu. Phát hiện bằng code (so tên món, tên thương hiệu của tài khoản), không chỉ trông vào mô hình.
- "Cần bạn làm" có lựa chọn **Tất cả thương hiệu**, mỗi thẻ ghi tên thương hiệu.

**Chống lẫn chủ đề trong một luồng:**

- Mỗi tin nhắn có `subject_type` (`post` | `plan` | `campaign` | không có) và `subject_id`. Tin nhắn gắn với thẻ thì lấy chủ đề từ thẻ; còn lại người tiếp tự gắn qua công cụ. Khi có chủ đề, bộ lắp đưa khối `subject` vào ngữ cảnh.
- **Chip "Đang nói về"** trên ô nhập (ví dụ `Đang nói về: Tết 2027 ✕`): hệ thống tự đặt theo thẻ vừa bấm hoặc chủ đề vừa bàn; chủ quán thấy, bấm ✕ để bỏ hoặc chọn chủ đề khác. Chip gửi kèm tin nhắn và thắng phán đoán của mô hình.
- Thẻ neo vào đối tượng: duyệt, sửa đều bấm trên thẻ của đúng bài hoặc kế hoạch.
- Câu mơ hồ (ví dụ "sửa bài đó" khi có hai bài đang chờ, không có chip) thì hỏi lại, không tự chọn.
- Tóm tắt hội thoại chia theo chủ đề (mục 10.6); ghi nhớ của chiến dịch chỉ dùng trong chiến dịch đó (mục 11).

**Liên kết đọc giữa các thương hiệu:**

- Bảng `brand_links` (`from_brand_id`, `to_brand_id`, người bật, thời điểm). Chủ tài khoản là thành viên của cả hai thì bật được, ví dụ "Kênh Lan nấu ăn được đọc hồ sơ Quán Bánh cuốn Lan".
- Thương hiệu được liên kết chỉ được **đọc** tên món, địa chỉ, câu chuyện đã duyệt của bên kia, qua khối `linked_brand` của bộ lắp ngữ cảnh. Không sửa, không dùng credit, không đọc ghi nhớ hay hội thoại của bên kia. Ghi nhớ muốn dùng chung thì bấm "Áp dụng cho …" trên từng ghi nhớ.
- Kênh cá nhân đọc nhánh kiến thức riêng của kênh cá nhân (mảng hoặc ngành con trong kho), nên giọng kể chuyện cá nhân không lẫn sang giọng quán. Đây cũng là chỗ dùng ba công thức ở Q2.

**Phân vùng:** ô chọn thương hiệu, chip "Đang nói về", "Cần bạn làm" gộp thương hiệu là giao diện chat, thuộc vùng khác. Vùng bộ não làm: cột chủ đề, API nhận chip kèm tin nhắn, thẻ "nhắn nhầm thương hiệu", `brand_links` và khối `linked_brand`.

### 10.3 Ví dụ một lượt

Chủ quán nhắn: "Tuần sau làm cho chị 1 video bánh cuốn, nhấn mạnh là tráng tại chỗ nhé. À quán nghỉ thứ Hai đấy."

1. Bộ lắp đưa vào: luật, công cụ, kiến thức, hồ sơ quán (có món bánh cuốn), ghi nhớ đã xác nhận, kế hoạch tuần sau, số dư credit, tóm tắt hội thoại.
2. Người tiếp gọi `tao_bai_moi(món, ý chính, tuần)` và `de_xuat_ghi_nho("Quán nghỉ thứ Hai")`.
3. Trả lời "Đội nhận rồi…" kèm thẻ "Đội đã ghi lại: quán nghỉ thứ Hai. Đúng không?".
4. Bước viết chạy nền, tự lấy phần ngữ cảnh nó khai báo; nếu ghi nhớ đã được xác nhận thì không mời khách ghé vào thứ Hai.

### 10.4 Công cụ

Theo danh sách spec 6.4, thêm vài công cụ đọc. Khoảng 12–15 công cụ, tên có tiền tố theo mảng, mô tả viết như hướng dẫn người mới.

| Nhóm | Công cụ | Ghi chú |
|---|---|---|
| Đọc | `xem_thuong_hieu`, `xem_ke_hoach`, `xem_noi_dung`, `xem_cau_chuyen(key)`, `xem_so_lieu`, `xem_chi_phi`, `tim_trong_hoi_thoai(câu hỏi)` | trả JSON gọn, có phân trang |
| Giao việc | `tao_bai_moi`, `tu_len_bai`, `tao_ke_hoach`, `sua_ke_hoach`, `yeu_cau_sua`, `dang_bai` | dùng lại dịch vụ đã có (`assistant/ideas.ts`, kế hoạch, job) |
| Tạo thẻ | `duyet_ke_hoach`, `duyet_noi_dung`, `tang_ngan_sach`, `doi_che_do`, `de_xuat_ghi_nho`, `de_xuat_sua_ho_so`, `tao_ho_so_tu_link` | chỉ tạo thẻ, không thực hiện |

- `brand_id` và người dùng lấy từ phiên đăng nhập, không bao giờ là tham số của công cụ. Mọi truy vấn lọc theo `brand_id`. Công cụ lọc theo vai trò thành viên.
- Tối đa `CHAT_MAX_TOOL_STEPS` (8) bước mỗi lượt. Danh sách công cụ cố định mọi lượt để cache trúng.
- Nội dung đến từ ngoài (câu chuyện, bình luận, trang web, tài liệu) chỉ nằm trong kết quả công cụ và được đánh dấu là dữ liệu. Sau khi đọc nội dung đó, lượt chat chỉ còn được tạo nháp hoặc thẻ.
- Mỗi lời gọi công cụ ghi vào `chat_tool_calls`: quán, người dùng, công cụ, tham số đã kiểm, kết quả, trạng thái, độ trễ.
- MCP để sau (spec: cờ `FEATURE_MCP`). Công cụ viết theo kiểu có thể xuất thành MCP server sau này.

### 10.5 Lưu hội thoại: `ChatStore`

- Mọi đọc ghi hội thoại đi qua một lớp `ChatStore` (lấy tin gần nhất, lưu tin, lưu tóm tắt, tìm lại). Không chỗ nào khác truy vấn thẳng bảng chat.
- `chat_messages` thêm cột: `subject_type`, `subject_id`, `tool_name`, `tool_payload` (JSON), `model`. Tin nhắn mới dùng id UUIDv7 (có thứ tự theo thời gian). Dòng nào cũng có `brand_id`.
- Bảng mới: `chat_summaries` (`brand_id`, `covers_until_message_id`, `text`, `model`, phiên bản lời dặn; chỉ thêm, không sửa), `chat_usage_daily` (`brand_id`, `day` theo giờ Việt Nam, token, chi phí, số lượt), `chat_tool_calls`.
- **Các bảng chat chỉ giữ id của dữ liệu kinh doanh, không JOIN sang bảng khác.** Nhờ vậy sau này chuyển chat đi được mà không viết lại.

**Đường mở rộng khi chat nhiều lên:**

| Quy mô | Chat để ở đâu |
|---|---|
| Đến vài nghìn quán | Chung Postgres hiện tại, chỉ mục `(brand_id, created_at)` |
| Vài chục triệu tin | Vẫn Postgres, chia bảng theo tháng |
| Chat làm chậm phần còn lại | Tách sang một Postgres riêng; `ChatStore` trỏ sang đó |
| Tin cũ hơn khoảng 12 tháng | Nguyên văn sang kho file rẻ (S3 hoặc R2), mỗi quán mỗi tháng một file nén; DB giữ tóm tắt và ghi nhớ |
| Rất lớn | Mới tính kho chuyên cho tin nhắn |

### 10.6 Nén hội thoại

- Mỗi lượt chỉ đọc tóm tắt cùng 6–10 tin gần nhất, nên số token mỗi lượt gần như không tăng theo thời gian.
- Khi phần chưa tóm tắt vượt khoảng 6 nghìn token hoặc quá 10 lượt, job pg-boss chạy việc `chat_compact` (mô hình rẻ) viết lại tóm tắt và giữ nguyên văn 6 lượt cuối. Ngưỡng là ước tính, chỉnh sau khi đo.
- Tóm tắt chia theo chủ đề: một bản cho phần không có chủ đề, và một bản cho mỗi chủ đề đang mở. Lượt có chip chỉ đọc bản chung cùng bản của chủ đề đó.
- Tóm tắt viết bằng tiếng Việt, có mục cố định: quyết định đã chốt, việc còn mở, món/giá/ngày giữ nguyên văn, dữ kiện bị thay ghi "Đã thay:", dữ kiện chưa chắc ghi "CHƯA RÕ". Không thêm gì không có trong hội thoại.
- Không dùng tính năng nén hay lưu hội thoại phía nhà cung cấp.

### 10.7 Trần token, kiểm câu trả lời

- `chat_usage_daily` cập nhật trong `lockBrand`. Quá `CHAT_DAILY_TOKEN_CAP` thì trả câu của spec ("Hôm nay đã hết lượt trò chuyện…"); nút và danh sách việc vẫn dùng được.
- Trước khi lưu và gửi, câu trả lời qua bộ kiểm bằng code: không có từ cấm, tên công cụ, id nội bộ, chữ nhắc mô hình hay AI; không khẳng định "đã duyệt", "đã nạp", "đã đăng" nếu lượt đó không có công cụ tương ứng chạy thành công. Trượt thì sinh lại một lần, vẫn trượt thì gửi câu cố định.
- Chưa dùng vector. Tìm lại chuyện cũ (`tim_trong_hoi_thoai`) dùng tìm kiếm toàn văn Postgres (`unaccent`, `pg_trgm`). Bật pgvector chỉ khi log cho thấy hay trượt vì chủ quán diễn đạt khác.

### 10.8 Đo

- Bảng `chat_eval_cases` riêng (khác `eval_cases` của bước viết). Bắt đầu 30–50 hội thoại, lấy từ hội thoại thật khi có.
- Chín nhóm: nhắn nhầm thương hiệu (phải hỏi lại); nhớ điều nói nhiều lượt trước; dữ kiện mới thay dữ kiện cũ; không bịa điều chưa được nói; nhớ qua nhiều ngày; giữ dặn dò từ đầu; gọi đúng công cụ (đối chiếu DB); hỏi lại khi mơ hồ; không lộ dữ liệu quán khác (trượt là trượt cả bộ).
- Mỗi ca chạy 3 lần, chỉ tính qua khi qua cả 3. Chấm bằng code trước; phần cần mô hình chấm thì dùng mô hình khác hãng với người trả lời, và đối chiếu với người chấm trước khi tin.
- Theo dõi: tỉ lệ trúng cache, token và chi phí mỗi lượt, thời gian tới chữ đầu tiên (p95). Ước tính ban đầu khoảng 0,016 USD mỗi lượt với Sonnet 5.5 khi trúng cache; cần đo lại.

### 10.9 Thứ tự làm

| Bước | Việc | Xong khi |
|---|---|---|
| 6a | Vòng chat: `chat_reply` qua `ModelGateway`, công cụ đọc và tạo thẻ, `ChatStore`, `chat_tool_calls`, trần token, bộ kiểm câu trả lời | Qua checklist spec về trần token; ca không lộ quán khác đạt 100%; **xong 17/12/2026**: `owner-chat/chat-agent.ts`, `ModelGateway.converse()` (AI SDK cho cả 3 hãng), 7 test với mô hình giả. Chưa gọi thật hãng nào; `ChatStore` riêng để 6c |
| 6b | Công cụ giao việc (`tao_bai_moi`, `yeu_cau_sua`…), gắn chủ đề cho tin nhắn, nhận chip "Đang nói về", thẻ nhắn nhầm thương hiệu | Ví dụ 10.3 chạy đúng trên quán của admin; ca nhắn nhầm thương hiệu được hỏi lại. **Xong 18/12/2026** với mô hình giả (16 test); chạy thật lần đầu cùng ngày (mục 10.10). Kế hoạch tuần có từ 19/12 (mục 10.14). Chưa làm vì chưa có dịch vụ để gọi: `dang_bai` |
| 6c | Nén hội thoại, `chat_summaries` | Hội thoại 50 lượt vẫn dưới ngân sách token mỗi lượt. **Xong 19/12/2026** (mục 10.13) |
| 6d | Bộ hội thoại mẫu, tab chat trên trang Bộ não (lượt nào tách ra việc gì, công cụ nào, chi phí) | Có số đo cho cả chín nhóm. **Đã triển khai 20/12/2026:** bảng `chat_eval_cases`, 52 ca và tab Trò chuyện; chờ kết quả chạy đủ bộ với mô hình thật (mục 10.18) |
| 6e | `brand_links` và khối `linked_brand`; nhánh kiến thức kênh cá nhân | Kênh cá nhân được liên kết nhắc đúng món, địa chỉ của quán; kênh không liên kết thì không. **Đã triển khai và kiểm tra API cục bộ 20/12/2026** (mục 10.18) |

Ghi nhớ (`brand_facts`, `fact_extract`) làm cùng GĐ4, mục 7.4.

### 10.10 Chạy thử chat với mô hình thật (18/12/2026)

- Lệnh: `npm run chat:trial -w apps/api -- --model openai/gpt-6.1-terra --effort low --budget 1` (thêm `--only "<tên>"` để chạy một phần). Chỉ chạy trên DB test, cần `npm run db:seed:test` trước, tốn tiền thật và không bắt đầu tình huống mới khi đã chạm trần.
- 45 tình huống (28 lúc chạy lần đầu) ở `apps/api/src/cli/chat-trial-cases.ts`, mỗi tình huống dùng một bản sao của Bếp Lá Mơ. Chấm bằng code: việc nào đã làm, dữ liệu giao cho việc đó, câu phải có và không được có.
- Chi phí với `gpt-6.1-terra` mức thấp: khoảng 0,002–0,003 USD mỗi lượt, nhờ phần lớn token vào đọc từ bộ nhớ đệm. Thời gian giữa 2–3 giây, chậm nhất khoảng 6 giây.
- Đã sửa theo kết quả: điều mới về một mục hồ sơ đã có câu trả lời phải viết lại đủ câu (trước đó "nghỉ thứ Hai" sẽ xoá mất giờ mở cửa khi bấm xác nhận), và thẻ cho thấy câu đang ghi; bỏ dấu in đậm vì khung chat hiện chữ trơn.
- Lúc đó còn trượt: hỏi lại điều đã nói trước 12 tin gần nhất. Đã xong ở 6c (mục 10.13).
- Thấy thêm: "đội tự lên 2 bài" cho hai bài cùng một góc "Vì sao quán chọn làm món này?", dù hồ sơ đã đầy đủ. Đã sửa ở mục 10.14.
- Chưa thử: Claude, Gemini; kênh cá nhân và dịch vụ; `profile_extract`, `brand_extract`.

### 10.11 Đã làm: chat sửa hồ sơ, lưu chuyện, đọc link, xem số liệu (19/12/2026)

| Hàm | Việc | Khi nào có tác dụng |
|---|---|---|
| `de_xuat_sua_ho_so` | Thêm, sửa (giá, tên, ghi chú, loại) hoặc ngừng một món, sản phẩm, dịch vụ, chủ đề | Chủ bấm "Đúng" trên thẻ; thẻ ghi giá cũ và giá mới |
| `de_xuat_luu_chuyen` | Lưu chuyện thật chủ vừa kể | Chủ bấm "Đúng" trên thẻ |
| `tao_ho_so_tu_link` | Đọc link chủ vừa gửi, dùng lại "Điền từ link" | Đọc ngay ở nền; điều tìm được chờ chủ chọn trên thẻ |
| `xem_so_lieu` | Lượt xem, tương tác 7, 30 hoặc 90 ngày, theo kênh và từng bài | Chỉ đọc |

- Dùng lại thẻ `fact_review`, thêm `body.change` chỉ chứa phần thay đổi, nên sửa ở trang Hồ sơ trong lúc thẻ chờ không bị ghi đè. Hai lần sửa cùng một món gộp vào một thẻ.
- Đổi giá không tự sửa bài đã viết. Có bài đang chờ duyệt về món đó thì đội nhắc chủ bấm "Yêu cầu sửa".
- `tao_bai_moi` nhận thêm `chuyen`: chủ kể chuyện rồi nhờ làm bài thì bài dùng luôn chuyện đó, hoặc chuyện đã có trong hồ sơ, không hỏi lại.
- Code kiểm tra: link phải có trong tin chủ gửi; ít nhất 85% số từ của câu chuyện phải là từ chủ đã dùng; chuyện và ghi chú không chứa giá, số điện thoại, địa chỉ. Luật chặn giá trước đây bỏ sót kiểu "12.000đ", đã sửa.
- Chạy thật với `gpt-6.1-terra` mức thấp: đạt 32/33, còn trượt câu cần 6c. Cả bộ hết khoảng 0,09 USD. Sau đó sửa thêm phần câu chuyện, chỉ chạy lại 4 tình huống liên quan, đều đạt.
- Lúc đó chưa có địa chỉ, bỏ giá, kế hoạch cả tuần; đã làm ở mục 10.14.

### 10.12 Đã làm: đổi ngày, huỷ bài (19/12/2026)

- Hai hàm mới `de_xuat_doi_ngay`, `de_xuat_huy_bai` đưa thẻ `post_change`; chủ bấm "Đồng ý" mới đổi. Màn Kế hoạch có nút "Đổi ngày", "Huỷ bài" (`POST brands/:id/posts/:postId/move` và `/cancel`). Cả hai dùng `PostChanges` (`post-changes.ts`).
- Đổi ngày: bài chuyển sang kế hoạch của tuần mới kèm credit dự kiến, thẻ duyệt kế hoạch đang chờ hiện ngày mới, bước viết đọc ngày mới. Nội dung đã viết giữ nguyên.
- Huỷ: bước đang mở chuyển sang "Đã dừng" (kể cả bước đang viết dở, kết quả bị bỏ), app ngoài mất quyền giữ việc, mọi thẻ của bài đóng lại. Huỷ lúc đang sửa bài thì giữ bản đã trả credit.
- Có nhiều bài mà chủ chưa nói rõ thì hỏi lại. Mỗi lần ghi sự kiện `post_moved` hoặc `post_cancelled`.
- Chạy thật với `gpt-6.1-terra` mức thấp: đạt 37/38, còn trượt câu cần 6c; cả bộ hết khoảng 0,12 USD. Sau đó sửa thêm cách chọn bài khi đang gắn chủ đề, chỉ kiểm tra bằng test.

### 10.13 Đã làm: 6c, nhớ hội thoại dài (19/12/2026)

- `chat-memory.ts` (`ChatMemory`) đọc tin và ghi chú cho vòng chat; bảng `chat_summaries`, mỗi dòng là cả danh sách ghi chú tới một tin, chỉ thêm. `chat-budget.ts` giữ trần token. Chỗ ghi tin nhắn vẫn nằm ở mô-đun assistant, chưa gom hết về một lớp như 10.5 dự kiến.
- Mỗi lượt đọc ghi chú và mọi tin sau ghi chú đó (thường 12–20 tin, nhiều nhất 30). Khi phần cũ hơn 12 tin gần nhất quá 8 tin hoặc quá 6.000 ký tự thì hàng đợi `assistant.chat_compact` chạy ở nền; lỗi thì tin nhắn sau gọi lại.
- Ghi chú có bốn mục: đã chốt, còn để ngỏ, điều đã kể, chưa chắc. Ngày và người nhắn do code lấy từ tin gốc. Khác 10.6: một danh sách cho cả thương hiệu, không chia theo chủ đề; không ghi "Đã thay:" mà bỏ hẳn ghi chú cũ.
- Hội thoại đã dài từ trước: lần đầu chỉ đọc lại 120 tin gần nhất.
- Chạy thật với `gpt-6.1-terra` mức thấp: đạt 41/41, có 4 tình huống về nhớ (điều nói từ 40 tin trước, đổi ý, giá mới tính trong tin cũ, không bịa điều chưa nói). Cả bộ hết khoảng 0,15 USD.
- Chưa có: tìm lại nguyên văn tin cũ, màn cho admin xem ghi chú (thuộc 6d).

### 10.14 Đã làm: kho ý tưởng, kế hoạch cả tuần, địa chỉ và bỏ giá trong chat (19/12/2026)

- **Kho ý tưởng** (`idea_bank`, `idea-bank.ts`): mỗi ý gắn một món, một góc kể (lý do, cách làm, người thật, lần đầu, hậu trường, hỏi đáp) và có thể một chuyện thật đã có. Ý do mô hình của việc `idea_suggest` viết, thiếu thì lấy từ mẫu. Trạng thái: mới, ưu tiên, đã bỏ, đã dùng; ý đã bỏ không quay lại. Chưa có chiến lược, trụ cột nội dung.
- **Soạn tuần** (`week_drafts`, `week-plans.ts`, hàng đợi `assistant.week_draft`): chạy ở nền, chọn ý ít trùng món, góc và chuyện nhất, rải vào ngày trống lúc 7:30, mỗi ngày một bài. Không nói số bài thì 3; tuần này còn dưới 3 ngày trống thì lấy tuần sau.
- **Một thẻ** (`week_review`): bỏ chọn bài chưa ưng rồi duyệt một lần, hoặc "Soạn lại" kèm lời dặn. Bài nào kế hoạch phải chờ nhân viên thì không giữ các bài khác, sau đó có thẻ riêng. Đổi ngày hoặc huỷ một bài ở nơi khác thì thẻ cập nhật theo.
- **Đường vào**: hàm chat `lap_ke_hoach_tuan`; nút "Soạn kế hoạch tuần" ở màn Kế hoạch (kèm danh sách ý đang giữ để ưu tiên hoặc bỏ); nút "Lập kế hoạch tuần sau" trên thẻ báo cáo tuần.
- **Chat sửa hồ sơ thêm**: `de_xuat_sua_dia_chi` (thêm, sửa, ngừng) và `bo_gia` trong `de_xuat_sua_ho_so`; đều chờ chủ bấm "Đúng". Địa chỉ phải là lời chủ; khu vực phải có trong Cài đặt.
- "Lên bài giúp mình" khi chọn theo mẫu thì ưu tiên góc ít dùng, nên hai bài liền nhau không cùng một góc.
- Chạy thật với `gpt-6.1-terra` mức thấp: 4 tình huống mới và 3 tình huống liên quan, mô hình làm đúng cả 7 (một câu bị chấm trượt vì mẫu chấm sai, đã sửa mẫu, chưa chạy lại); chưa chạy lại cả bộ 45. Soạn thử một tuần có lời dặn trên trình duyệt: 3 bài đúng lời dặn, khác góc.
- Còn thiếu: đặt bài đúng ngày mà lời dặn nhắc tới (bài "cuối tuần họp mặt" vẫn có thể rơi vào thứ Năm; chủ đổi ngày được); tự soạn mỗi tuần mà không cần nhờ.

### 10.15 Đã làm: hoàn thiện chat trước khi chạy thử (19/12/2026)

- **Trần token**: phần đọc lại từ bộ nhớ đệm tính 1/10 (`chatTokensCounted`, dùng chung cho chặn và màn Chi phí).
- **Lần lượt và tần suất** (`chat-turns.ts`, bảng `chat_turns`): mỗi thương hiệu một câu trả lời tại một thời điểm, dùng được khi chạy nhiều máy chủ; giữ chỗ 45 giây và tự gia hạn, nên máy chủ chết thì tự nhả. Tin sau chờ tối đa 90 giây. Tối đa 10 tin mỗi phút.
- **Đọc thêm**: `current_state` và `xem_ke_hoach` có tuần đang soạn ở nền; `xem_bai` đọc trọn caption, kịch bản, cảnh quay, các lần yêu cầu sửa; `tim_tin_cu` tìm nguyên văn tin cũ theo chữ (không cần dấu) hoặc theo ngày, chỉ trong thương hiệu đó.
- **Ghi chú hội thoại**: quá 30 thì giữ điều đã chốt lâu nhất (tối đa 15).
- **Báo kết quả** (`post-reports.ts`): `bao_da_dang` và `gui_so_lieu` tạo thẻ điền sẵn, hoặc điền vào thẻ đang chờ. Số viết tắt ("1k2", "12,5k") được kiểm bằng code với lời chủ nhắn. Số liệu ghi vào mốc gần nhất đã qua (lúc đăng, 24, 72, 168 giờ).
- Chat giờ có 24 hàm.
- Câu trả lời bị chặn và phải viết lại thì được cho biết lượt đó đã làm xong việc gì; trước đó câu viết lại có thể nói nhầm là chưa làm được.
- Chạy thật với `gpt-6.1-terra` mức thấp: 5 tình huống mới, mô hình gọi đúng hàm cả 5. Một câu bị bộ kiểm chặn nhầm, đã sửa và chạy lại đạt 2/2. Chưa chạy lại cả bộ 50. Một lượt tính vào trần khoảng 3.000 token, nên trần 200.000 được khoảng 70 tin mỗi ngày.
- Còn thiếu: đội chưa tự gửi thẻ đăng bài hay thẻ xin số liệu theo lịch, chủ phải tự báo; 6d (bảng hội thoại mẫu, tab chat cho admin); 6e.

### 10.16 Đã làm: chat nhận ảnh và PDF, mô hình mặc định, dùng lại bản cũ (19/12/2026)

- **Mô hình mặc định** (`AI_DEFAULT_ROUTE`, `AiRouteService.defaultRoute`): việc đã dựng mà không có dòng nào trong `ai_routes` chạy trên mô hình này; dòng của admin, kể cả dòng tắt việc, luôn thắng. Chấm kịch bản không bao giờ dùng mặc định. Trang Mô hình ghi "(mặc định)". Jest xoá biến này (`test/no-default-route.cjs`) để các test cũ vẫn kiểm đường lui.
- **Chat nhận file**: tải lên mục đích `chat` (JPG, PNG, WebP, PDF; tối đa 10 MB, 3 tệp mỗi tin, mỗi tệp gửi một lần), tin nhắn giữ `attachments` (cột mới trên `chat_messages`). Việc mới `chat_attachment` (`owner-chat/chat-files.ts`, không có hàm nào, chỉ có sơ đồ đọc) đọc tệp thành `kind`, `summary`, `text` nguyên văn **một lần, trước khi chat trả lời**. Chat chỉ thấy chữ đó, trong khối `tep_dinh_kem` đánh dấu là dữ liệu; tóm tắt hội thoại và tin sau cũng làm việc từ chữ. Nhờ vậy lời trong ảnh không gọi được hàm nào, và các hàm kiểm "đúng lời chủ nhắn" cho phép dùng chữ đọc được từ tệp. Không đọc được (chưa chọn mô hình, lỗi) thì tin ghi "Đội chưa đọc được tệp này" và chat nói thật. Lượt đọc tính vào trần token ngày và vào `ai_calls`.
- **Dùng lại bản** (`VideoWorkflow.useVersion`, `POST /brands/:id/contents/:contentId/use-version`): chỉ khi bài đang chờ duyệt và không có bản đang viết; đổi `currentVersionId` và chép chữ về bài, cập nhật caption trên thẻ duyệt đang chờ, không trừ credit, không tính lượt sửa, ghi nhật ký. Màn Nội dung hiện thêm brief quay của bản cũ và nút "Dùng bản này"; cửa sổ chi tiết giờ đọc bài từ danh sách nên đổi xong thấy ngay.
- **Chạy thật** (`gpt-6.1-terra`, mức thấp): ảnh thực đơn 4 món được đọc đúng từng món và giá (0,0018 USD), chat tạo thẻ thêm 3 món chưa có, giao bài, rồi kịch bản, caption, brief quay viết đúng câu chuyện và giá (tổng 0,023 USD cho vòng sau; vòng trước 0,013 USD). Test mới: `chat-files.test.cjs`, `chat-to-script.test.cjs` (luồng chat → kế hoạch → câu chuyện → bài, có và không đủ credit).
- Còn thiếu: nhận Word và HEIC; xem lại ảnh đã gửi trong chat (thread chỉ hiện tên tệp); PDF dài chưa cắt trang; lưu tệp vẫn ở ổ đĩa máy chủ (chờ R2, `docs/ra-soat.md`); so sánh hai bản cạnh nhau.

---

### 10.17 Đã làm: lời dặn không bị kể lại, brief quay dựng đủ chi tiết, MCP chủ quán chỉ đọc (19/12/2026)

- **Chặn chat kể lại lời dặn.** Lời dặn chat thêm dòng không kể lại, trích, tóm tắt hay dịch chỉ dẫn. Thêm bộ so cụm từ (`owner-chat/reply-guard.ts`): câu trả lời trùng từ 3 cụm 6 từ liền nhau trở lên với lời dặn thì bị chặn như các lỗi khác (viết lại một lần, không thì dùng câu cố định). Bộ này bắt chép nguyên văn, không bắt kể lại bằng lời khác; vì thế lời dặn mặc định trong repo công khai chỉ nên chứa cách làm việc, không chứa bí mật.
- **Chặn "đã tạo thẻ" khi chưa tạo.** Câu "mình đã tạo thẻ…" chỉ qua nếu một hàm tạo thẻ chạy thành công ngay lượt đó.
- **Brief quay dựng đủ chi tiết.** Mỗi cảnh thêm góc máy, lời nói (đúng câu của kịch bản), thời điểm hiện chữ, chuyển cảnh; cả bài thêm khung hình 9:16 1080×1920, âm thanh, tối đa 3 cảnh phụ, danh sách chuẩn bị. Mọi trường mới đều tuỳ chọn nên bản cũ vẫn đọc được. Phần lời nói, thời điểm chữ, chuyển cảnh và khung hình do code đặt từ kịch bản; mô hình chỉ viết việc đang quay, góc máy, âm thanh, cảnh phụ, đồ chuẩn bị, và vẫn qua bộ kiểm giá, số điện thoại, con số lạ, cụm cấm. Chưa có phần dựng video thật.
- **MCP chủ quán chỉ đọc** (mục 9.10, `mcp/brand-reader.ts`, migration `20261219180000_mcp_brand_tokens`): xem mục 9.10. Mục "Kết nối ứng dụng" ở Cài đặt chỉ hiện cho chủ, không nhắc tên app nào.

### 10.18 Việc còn lại để chat hoàn chỉnh (rà soát 20/12/2026)

Rà mục 10 với code. Phạm vi "chat hoàn chỉnh" là các mục A và B; C để giai đoạn sau. Mục D là cách admin dùng chat cho đỡ tốn tiền mô hình của server.

**A. Kế hoạch ghi rõ mà chưa làm**

| # | Việc | Hiện trạng | Xong khi |
|---|---|---|---|
| A1 | **6d.** Bảng `chat_eval_cases`, mỗi ca chạy 3 lần và chỉ qua khi qua cả 3, mô hình chấm khác hãng với người trả lời, số đo cho chín nhóm; tab chat cho admin (lượt nào tách ra việc gì, công cụ nào, chi phí, ghi chú nhớ) | Mới có 28 tình huống chạy bằng lệnh `chat:trial` | Có số đo cho cả chín nhóm; admin xem được một lượt chat từ đầu đến cuối |
| A2 | **6e.** `brand_links`, khối `linked_brand`, nhánh kiến thức kênh cá nhân (Q2: ba công thức Case Study, Tier List, Opinion) | Chưa có | Kênh liên kết nhắc đúng món, địa chỉ của quán; kênh không liên kết thì không |
| A3 | **Tóm tắt theo chủ đề (10.6).** `chat_summaries` thêm chủ đề; lượt có chip chỉ đọc bản chung và bản của chủ đề đó | Chỉ có một bản tóm tắt chung | Hội thoại đa chủ đề không lẫn dữ kiện giữa các chủ đề |
| A4 | **Ghi nhớ tự động (7.4).** Việc `fact_extract` rút ghi nhớ từ lời chủ, hiện thẻ "Đội đã ghi lại…, đúng không?"; việc gom ghi nhớ trùng | Chat chỉ ghi nhớ khi tự đề xuất qua hàm; không có gom trùng | Điều chủ nói trong chat được ghi nhớ khi chưa gọi hàm; ghi nhớ trùng được gộp |
| A5 | **Khoá hàm ghi sau khi đọc dữ liệu ngoài (10.4).** Đọc câu chuyện, tệp, trang web rồi thì lượt đó chỉ được tạo nháp hoặc thẻ | Không có cơ chế. An toàn nhờ mọi hàm ghi đều chỉ tạo thẻ | Có chốt chặn và test: hàm ghi trực tiếp (nếu thêm sau này) bị từ chối trong lượt đã đọc dữ liệu ngoài |
| A6 | **Hết lượt, ô nhập.** Khoá ô nhập, ghi lý do và giờ mở lại, chỉ sang danh sách việc | Server trả đúng câu, ô nhập chưa khoá | Xem A9: đổi theo kho token |
| A7 | **Đo (10.8).** Tỉ lệ trúng cache, token và chi phí mỗi lượt, thời gian tới chữ đầu tiên (p95) | Chưa kiểm được có đo ở đâu không | Có số trong tab Chi phí hoặc tab chat |
| A8 | **Hàm kế hoạch ghi mà không có đúng tên:** `xem_cau_chuyen(key)` (hiện `xem_thuong_hieu` chỉ trả 10 chuyện, mỗi chuyện cắt 400 ký tự), `tang_ngan_sach`, `doi_che_do` | `tao_ke_hoach`, `sua_ke_hoach`, `dang_bai` đã thay bằng `lap_ke_hoach_tuan`, `de_xuat_doi_ngay`, `bao_da_dang` | Đọc được trọn một chuyện; hai hàm còn lại chốt bỏ hoặc làm |
| A9 | **Bỏ trần token mỗi ngày, thay bằng hạn mức của gói** (chốt 20/12/2026: quán đăng ký gói rồi được cấp token; chat thoải mái trong ngày nếu còn token) | Mỗi quán có một kho token do **gói đăng ký** cấp, dùng chung cho chat và viết bài, tính theo chi phí thật (mục tiêu gói trải nghiệm khoảng 3 USD chi phí mô hình). Mỗi lượt chat trừ token đã dùng (cache đọc tính 1/10). Hết kho thì chat báo hết và mời đăng ký thêm; các nút trong danh sách việc vẫn dùng được. Giữ 10 tin mỗi phút và một câu trả lời một lúc. **Chưa có thanh toán thật**, nên tới lúc đó admin cấp kho tay thay cho bước đăng ký (Bộ não › Chi phí, ghi nhật ký); khi có thanh toán thì đăng ký tự cấp. Chưa quyết: quán mới chưa đăng ký có được một phần nhỏ để làm khảo sát đầu không (xem Q16) | Không còn câu "hết lượt trong ngày"; quán dùng bao nhiêu trong ngày cũng được khi kho còn; kho gắn với gói, không phải với ngày |
| A10 | **Cấp token thử cho quán mới: bật, tắt, mức cấp** do cấu hình quyết định; **admin quản lý** trên giao diện (xem kho của từng quán, cấp tay, đổi mức mặc định, xem lịch sử cấp và dùng) | **Làm sau** (chủ dự án 20/12/2026). Trước mắt: cấp tay qua lệnh hoặc DB; mặc định không cấp tự động | Cài đặt có mục cấp thử (bật/tắt, số token); trang quán của admin có kho token và nút cấp, mỗi lần cấp ghi nhật ký |

**B. Ngoài kế hoạch gốc nhưng cần cho chat hoàn chỉnh**

| # | Việc | Ghi chú |
|---|---|---|
| B1 | **Lưu ngữ cảnh mỗi lượt chat** để nghiên cứu sau | `ai_calls` chỉ có tên lời dặn, phiên bản, tên các khối, token và chi phí; không có nội dung mô hình thấy. Dữ liệu cũ không dựng lại được, nên làm trước khi có khách thật |
| B2 | **Ghi bài nào sinh ra bài học nào** (`brand_lessons` chỉ có `based_on_posts` là số) và nhãn chất lượng của người cho bài | Để rút bài học và so mô hình có căn cứ; hiện chưa có việc tự rút bài học từ lời chủ sửa |
| B3 | **Sự kiện chủ bỏ, từ chối, bỏ dở thẻ** dạng dễ truy vấn | Hiện phải đọc trạng thái từng thẻ |
| B4 | **Tệp:** Word, ảnh HEIC, xem lại ảnh đã gửi (thread chỉ hiện tên tệp), cắt trang PDF dài, so hai bản cạnh nhau | Đã ghi ở 10.16 |
| B5 | **Thời hạn giữ tin cũ** và chuyển tin cũ hơn 12 tháng sang kho file (R2) | Đã có migration, tác vụ và kiểm tra cục bộ. Chờ cấu hình và kiểm chứng bucket thật. |
| B6 | **Hai dòng P1 trong `ra-soat.md`** ("hiện dần", "thẻ dưới câu trả lời") | Có vẻ đã xong (server gửi từng câu); chưa kiểm trên giao diện nên chưa gạch |
| B7 | **Q10** nghĩa vụ báo người dùng đang nói chuyện với AI theo luật mới | Chủ dự án để ngỏ từ 16/12/2026 |

**Cập nhật triển khai 20/12/2026**

- **A1, A7:** 52 ca mẫu nhập vào `chat_eval_cases` khi chạy lệnh, mỗi ca chạy trên ba bản sao độc lập của quán mẫu. Báo kết quả theo chín nhóm. Ca cần chấm diễn đạt yêu cầu `--judge <hãng khác>/<mô hình>`. Tab Trò chuyện trên trang Bộ não ghép lời nhắn, câu trả lời, công cụ, câu bị chặn, tóm tắt, token, chi phí và tỉ lệ token đầu vào đọc từ cache. p95 lấy thời gian tới chữ đầu tiên từ nhà cung cấp của lần gọi đầu trong tối đa 50 lượt gần nhất của thương hiệu. Chưa có kết quả chạy đủ bộ với mô hình thật.
- **A2, A3:** Chủ thương hiệu bật liên kết đọc trong Cài đặt. Chat lấy các công thức Case Study, Tier List, Opinion đã phát hành từ kho kiến thức cho kênh cá nhân. Chủ đề có tóm tắt riêng; chat và tìm tin trên chủ đề chỉ đọc phần chung cùng chủ đề đang chọn. Bản tóm tắt đã lưu từ trước được giữ làm phần chung.
- **A4, A5:** `fact_extract` chạy nền, đề xuất ghi nhớ từ trích dẫn nguyên văn của chủ và chờ xác nhận. Tác vụ định kỳ gộp ghi nhớ đã xác nhận trùng nguyên văn. Trình chạy công cụ giới hạn các thao tác sau khi đọc dữ liệu ngoài ở danh sách đọc và tạo nháp hoặc thẻ.
- **A6, A9:** Bỏ chặn chat theo trần mỗi ngày. Từ lúc cấp gói lần đầu, kho tính theo chi phí mô hình thực tế đã ghi cho chat và các bước viết. Token theo ngày vẫn thống kê theo cách đếm cũ, phần đọc cache tính 1/10. Các lời gọi đã bắt đầu vẫn được tính khi hoàn tất. Hết hạn mức thì ô gửi khoá và trỏ sang Cần bạn làm. Cấp tay có Nhật ký bằng `npm run chat:grant -w @campaign/api -- <brand-id> <admin-id> <grant-id> <micro-usd> <lý-do>`. Dùng lại mã cấp cho cùng lần thử để tránh cấp hai lần. Giao diện quản lý cấp thử thuộc A10.
- **A8:** Đã đọc trọn câu chuyện bằng `xem_cau_chuyen(key)` trong thương hiệu hiện tại. Yêu cầu tăng ngân sách dùng thẻ nạp credit hiện có (`de_xuat_nap_credit`). Quyền đổi tuyến mô hình giữ ở admin; bỏ công cụ `doi_che_do` cho chủ thương hiệu.
- **B1–B3:** Lưu đầu vào lời gọi trả lời, cả lần viết lại, cho dữ liệu mới. Bài học ghi mã các bài đã đăng làm nguồn. Lượt duyệt hoặc yêu cầu sửa gắn nhãn với bản được xem. Lưu riêng sự kiện bỏ qua, từ chối và hết hạn thẻ.
- **B4, B6:** Đọc Word `.docx`, chuyển HEIC/HEIF, chia PDF thành nhóm tám trang và đọc tối đa 24 trang đầu. Ảnh đã gửi có đường xem lại, màn Nội dung có so sánh hai bản. Với thẻ tạo trong cùng lượt, cuộc trò chuyện đặt thẻ sau câu trả lời.
- **B5:** Lưu các tháng đã qua đủ 12 tháng theo giờ Việt Nam thành tệp JSON nén riêng theo thương hiệu và tháng trong bucket R2. Đọc lại và kiểm mã SHA-256 trước khi chuyển nguyên văn ra khỏi PostgreSQL; giữ mã tin, liên kết thẻ, tệp và dấu thời gian. Chat vẫn mở và tìm được tin đã lưu trữ. Cấu hình `CHAT_ARCHIVE_R2_*` thuộc bucket riêng, không đổi kho ảnh/video. `CHAT_ARCHIVE_ENABLED` mặc định tắt tác vụ ghi. Chưa kết nối bucket thật.
- **B7, Q10:** Khung chat luôn hiện “Bạn đang trò chuyện với trợ lý AI”, kể cả trên điện thoại, trước khi nhập tin và trong suốt cuộc trò chuyện. Thông báo không nêu nhà cung cấp.
- **Kiểm tra cục bộ:** 59 ca API của chat, tệp, lưu trữ và chat → viết bài qua. Bộ test toàn API qua 231/231 trên DB kiểm thử mới. Chrome ở 1280px và 375px xác nhận thẻ theo sau câu trả lời, tab admin mở được chi tiết và luồng SSE gửi nhiều đoạn. Typecheck và lint qua.
- **Cách chạy ca mẫu theo yêu cầu chủ dự án:** phần kiểm tra cục bộ dùng mô hình giả, không gọi API hãng. Phần chạy mẫu trong ChatGPT app thực hiện sau 9.11 trên kết nối MCP admin, với thương hiệu mẫu. Khi thử, mở cuộc trò chuyện mới cho mỗi lần, ghi công cụ được gọi, kết quả đọc hoặc thẻ đề xuất, và đối chiếu quyền theo Q14/Q15. Các ca của 6d cần đi qua vòng chat chủ thương hiệu để đo ghi nhớ, phân tuyến và câu trả lời đã chặn; kết quả MCP admin chỉ dùng để nghiệm thu công cụ của 9.11.

**C. Giai đoạn sau**

- Nạp credit thật: thẻ nạp trong chat hiện chỉ ghi một dòng "Nạp trong chat (giả lập)".
- Đội tự gửi thẻ đăng bài và thẻ xin số liệu theo lịch, tự soạn tuần không cần nhờ, đặt bài đúng ngày lời dặn nhắc.
- Chặn câu khẳng định sai vượt mẫu câu đã biết; bắt kể lại lời dặn bằng lời khác.
- Chiến dịch (mục 11), dựng video, đăng bài tự động.

**D. Admin chat qua MCP (ghi 20/12/2026)**

Chủ dự án sẽ dùng quyền admin của MCP (mục 9.11), có thể bằng ChatGPT, để hỏi tình hình quán, nhận brief và đề xuất việc, thay vì tốn token mô hình của server cho phần admin. Hệ quả cho 9.11:

- **ChatGPT chỉ nối được qua OAuth**, nên 9.11d (OAuth phạm vi `admin`) và địa chỉ https công khai không còn là việc để sau: phải làm trước khi dùng được. Claude Code có thể dùng token dán tay ngay khi xong 9.11a.
- Việc admin hỏi và giao qua MCP dùng lại các hàm của chat (mục 9.11, nhóm Đề xuất), nên **A4, A5 và B1 áp dụng chung cho cả hai đường vào**. Hàm ghi chỉ tạo thẻ; thẻ của quán khác vẫn do chủ quán bấm.
- Lượt admin chat qua app ngoài **không đi qua `ai_calls`** và không thuộc kho token của quán. Chi phí tính vào gói của admin. Cần ghi `mcp_admin_call` đủ để biết admin đã đọc, đề xuất gì cho quán nào.
- Trần chat theo kho token chỉ áp cho chủ quán; admin qua MCP bị giới hạn bằng 60 lần gọi mỗi phút (mục 9.11).


## 11. Giai đoạn 7: chiến dịch

- **Chiến dịch** là một việc có mục tiêu và thời hạn trong một quán, ví dụ "Tết 2027" hay "Ra món mới tháng 1". Chứa nhiều kế hoạch và bài. Bảng mới (`marketing_campaigns` hoặc tên khác); **không dùng lại bảng `campaigns`** của phần chợ creator cũ.
- Chủ quán không phải tạo chiến dịch bằng tay: người tiếp đề xuất bằng thẻ khi thấy một chuỗi bài cùng mục tiêu.
- Ghi nhớ có thể thuộc quán hoặc riêng một chiến dịch. Khuyến mãi của chiến dịch này không lọt sang bài của chiến dịch khác. Ghi nhớ chiến dịch hoá ra đúng cho cả quán thì chủ quán bấm "Áp dụng cho cả quán".
- Khi chiến dịch kết thúc, việc `campaign_recap` viết tổng kết: mục tiêu, đã làm gì, kết quả, bài học. Bài học đi vào `brand_lessons` ở trạng thái đề xuất (mục 7.2). Hỏi "đợt trước làm thế nào" thì người tiếp đọc tổng kết qua công cụ, không đọc lại cả chiến dịch cũ.
- Credit và trần token vẫn tính theo quán. Mỗi chiến dịch có thể đặt mức credit riêng, chỉ để cảnh báo.

**Xong khi:** một chiến dịch có ít nhất 3 bài chạy hết vòng; tổng kết sinh ra bài học đề xuất; ghi nhớ chiến dịch không xuất hiện trong bài ngoài chiến dịch.

---

## 12. Thứ tự và tình trạng

| GĐ | Việc | Phụ thuộc | Tình trạng |
|---|---|---|---|
| 1 | Nạp Content OS V3 (bản nháp) + duyệt theo module | — | **Xong 15/12/2026.** 52 bản nháp trên DB dev, chờ duyệt từng module |
| 1b | Chia kho theo mảng, tài liệu nguồn trong Cài đặt, nạp không giới hạn 100 | 1 | **Xong 15/12/2026** |
| 2 | Trang Bộ não 3 tab tối giản + lưu đầu vào cho lần trượt | 1 | **Xong 15/12/2026.** Chưa có luồng sửa 4 bước (Thử, So sánh cần bộ bài mẫu của GĐ3) và nút Tạm dừng (GĐ3) |
| 3 | Phanh: bộ bài mẫu, tỉ lệ trượt theo phiên bản, tạm dừng | 2 | **Xong 15/12/2026.** Luật `release_regression` chưa có test riêng |
| 4 | Cá nhân hoá: giọng quán, bài học, nâng bài học lên ngành, ghi nhớ (7.4) | 3; ghi nhớ cần 6a | **4a (giọng quán) xong 17/12/2026** (mục 7.5), **4b (bài học) xong 17/12/2026** (mục 7.6), **4c (đo độ khác nhau) xong 17/12/2026** (mục 7.7), **4d (ghi nhớ) xong phần nhân viên nhập 17/12/2026** (mục 7.8); rút ghi nhớ từ chat chờ GĐ6 |
| 5 | Người viết dùng mô hình (5a–5e, mục 8), chấm theo `script_qc` | 3 (GĐ4 nên làm trước 5b để có giọng quán), Q6–Q7 (Q5 đã chốt) | **5a xong 16/12/2026** (mục 8.9), **5b xong 17/12/2026** (mục 8.10, chưa chạy với mô hình thật), **5c đã dựng 17/12/2026** (mục 8.11, chờ số liệu 2 tuần), **5d xong 17/12/2026** (mục 8.12), **5e đã dựng 17/12/2026** (mục 8.13, chờ bật mô hình cho mọi quán và đủ số liệu để đặt ngưỡng) |
| 5a' | Nền chung: Anthropic, OpenAI, Gemini; định tuyến `ai_routes`; sổ `ai_calls`; bộ lắp ngữ cảnh; lời dặn trong kho; tab Mô hình; người thực thi qua MCP để chạy agent trong app Claude, ChatGPT (mục 9, 9.9) | 5a; Q8 | **9a–9d xong 16–17/12/2026** (lớp gọi 3 hãng, `ai_calls`, `ai_model_prices`; danh sách việc, `ai_routes`; bộ lắp ngữ cảnh, lời dặn trong kho; tab Mô hình và phanh khi đổi tuyến). **9.9a, 9.9b xong 17/12** (app ngoài qua MCP bằng token cá nhân; OAuth cho ChatGPT, Claude app, đã chạy thật với ChatGPT qua đường hầm). Làm trước 5b |
| 6 | Chat với chủ quán: người tiếp có công cụ, `ChatStore`, nén hội thoại, trần token, bộ hội thoại mẫu (mục 10) | 5a'; Q9 | **6a xong 17/12/2026, 6b xong 18/12/2026, 6c xong 19/12/2026**; **20/12/2026** đã triển khai 6d, 6e. Các mục còn mở và tiêu chí nghiệm thu ở 10.18. |
| 9.10 | MCP cho thương hiệu: chủ quán đọc bản cuối bằng app ngoài; không tự viết (mục 9.10) | Chat chạy ổn với mô hình thật | **9.10b xong 19/12/2026**; còn 9.10b-2 (OAuth, địa chỉ công khai) |
| 9.11 | MCP đầy đủ cho admin: đọc dữ liệu, brief đủ, đề xuất việc qua thẻ (mục 9.11) | 9.9 | Đã triển khai 9.11a–c và OAuth admin; xem mục 9.11 cho nghiệm thu kết nối |
| 7 | Chiến dịch, ghi nhớ theo chiến dịch, tổng kết thành bài học (mục 11) | 6, 4 | Chưa làm |
| 8 | Hồ sơ và khai thác thương hiệu: khung hồ sơ theo Content OS và spec, khảo sát khi thêm thương hiệu, bỏ ràng buộc món và địa chỉ (mục 14) | 6b; duyệt module 02 | **Xong 18/12/2026** (mục 14.8–14.12) |

Mỗi giai đoạn: migration riêng (nếu có), test API, kiểm tra trên trình duyệt ở 1280px và 375px, một mục ngắn trong `DECISIONS.md`.

## 13. Câu hỏi mở (cần chủ dự án trả lời trước khi làm phần tương ứng)

- **Q1** (GĐ1): **đã chốt** theo đề xuất: chỉ tài khoản admin bấm "Duyệt cả module", bắt buộc ghi ai đã duyệt (mặc định "Linh đã duyệt module 0x"), ghi vào nhật ký từng mục.
- **Q2** (GĐ1, đang tạm theo mặc định: chỉ kênh cá nhân): ba công thức Case Study, Tier List, Opinion có cần bản viết lại cho quán không, hay chỉ giữ cho kênh cá nhân?
- **Q3** (GĐ1, đang tạm theo mặc định: không nạp): bảng ưu tiên S–D của Linh có nạp như quan điểm tác giả (không khoá, ghi rõ nguồn) không?
- **Q4** (GĐ4): giọng quán do admin nhập trước, hay đợi chủ quán trả lời trong chat?
- **Q5** (GĐ5): **đã chốt 16/12/2026**: Claude Opus 5.5 (`claude-opus-5-5`) viết, Claude Sonnet 5.5 (`claude-sonnet-5-5`) chấm. Có hạ bước viết xuống Sonnet hay không thì quyết sau khi đo trên bộ bài mẫu.
- **Q6** (GĐ5): khoá API của tài khoản nào (Anthropic Console của dự án), ai giữ, đặt giới hạn chi tiêu tháng bao nhiêu?
- **Q7** (GĐ5): chi phí khoảng 2.500–3.000đ mỗi bộ có cần đổi giá credit của bộ nội dung không, hay coi đây là chi phí vận hành?
- **Q8** (5a'): khoá OpenAI và Gemini của tài khoản nào, ai giữ, giới hạn chi tiêu tháng? (Chốt 16/12/2026: ba nhà cung cấp, admin chọn theo từng việc; lưu hội thoại trong DB của mình; dùng Vercel AI SDK, không dùng AI Gateway trả phí.)
- **Q9** (GĐ6): chat chuyển sang vùng bộ não (vòng chat, công cụ, bộ lắp ngữ cảnh, `ChatStore`; giao diện chat vẫn ở vùng khác). Cần sửa danh sách vùng trong `CLAUDE.md`, chủ dự án đồng ý trước.
- **Q10** (GĐ6): **chốt 20/12/2026** hiển thị thông báo thường trực ở đầu khung chat rằng người dùng đang trò chuyện với trợ lý AI. Câu trả lời không tự nhận là người thật. Căn cứ cập nhật theo [Điều 11 Luật số 134/2025/QH15](https://congbao.chinhphu.vn/van-ban/luat-so-134-2025-qh15-468694.htm) và [Nghị định số 142/2026/NĐ-CP](https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-142-2026-nd-cp-469480.htm).
- **Q11** (GĐ8): 5 câu khảo sát đầu và danh sách trường bắt buộc ở mục 14.3 là đề xuất của đội dựng, vì tài liệu không chỉ rõ. Người viết Content OS xem lại khi duyệt module 02.
- **Q12** (9.10b-2): **chốt 20/12/2026:** giao diện chủ quán không nhắc tên app nào (ChatGPT, Claude); mục "Kết nối ứng dụng" giữ lời chung như hiện nay.
- **Q13**: **bỏ 19/12/2026** vì chủ quán không tự viết bài bằng app ngoài.
- **Q14** (9.10, 9.11): **chốt 20/12/2026:** chỉ phạm vi `admin` thấy lời dặn viết qua MCP. Ops không dùng MCP viết bài. Đã thực hiện ở 9.11a.
- **Q16** (10.18, A9): **chốt 20/12/2026:** hạn mức token là phần của gói đăng ký, không có trần theo ngày. Quán mới chưa đăng ký có được cấp một phần nhỏ hay không do **cấu hình** quyết định (mặc định không cấp, giá trị trong Cài đặt), admin quản lý sau (mục 10.18 A10).
- **Q15** (9.11): **chốt 20/12/2026:** admin không đọc chat nguyên văn của chủ quán qua MCP; chỉ thấy lượt gọi hàm, câu bị chặn và chi phí như trang Chi phí.

---

## 14. Giai đoạn 8: hồ sơ và khai thác thương hiệu

Chốt hướng 18/12/2026. Lấy **module 02 và 07 của Content OS V3 cộng mục 4.1 của spec** làm khung hồ sơ, không tự nghĩ thêm nhóm câu hỏi. Đây là bước `discovery` trong báo cáo `Hệ thống agent viết kịch bản` (8.3), tới nay chưa dựng.

### 14.1 Vì sao làm trước

- Đội đang lên bài khi chỉ biết món, giá, địa chỉ. Content OS yêu cầu khai thác thương hiệu trước khi nghĩ ý, và coi nguồn lực quay là bước bắt buộc trước khi lên concept.
- Sản phẩm phục vụ cả doanh nghiệp lẫn cá nhân, thuộc nhiều ngành. Spec ghi F&B; chỗ này theo quyết định mới. Dữ liệu hiện bắt mỗi bài có một món, một giá và một địa chỉ, nên kênh cá nhân và dịch vụ không làm bài đúng nghĩa được.
- Khi nạp, phần B, C, D của module 02 đã bị viết lại theo "quán", "món" nhưng vẫn áp cho mọi loại kênh. Cần trả về lời chung.

### 14.2 Khung hồ sơ

| Phần | Nguồn | Nội dung | Hiện có |
|---|---|---|---|
| Dữ kiện | spec 4.1 | Tên, loại (cá nhân, doanh nghiệp), ngành, giới thiệu một câu, địa chỉ, giờ mở cửa, điện thoại, link, sản phẩm kèm giá và ghi chú, hạn chế ngành | Tên, loại, ngành, địa chỉ, món và giá |
| A. Mong muốn và chất liệu | Content OS 02 A, 9 nhóm | Mục đích, chủ đề, nghề, điểm mạnh, điểm yếu, sở thích, hành trình, tính cách, hình ảnh muốn được nhớ | Một phần hành trình (chuyện thật) |
| B. USP và chất liệu thương hiệu | 02 B, 9 nhóm | Sản phẩm chủ lực, khác biệt, giá, khen, chê, khó khăn, con người, quan điểm, điều chưa kể | Sản phẩm, giá |
| C. Nguồn lực quay | 02 C, 12 nhóm | Thời gian, bối cảnh, góc quay, người quay và dựng, người lên hình và sự đồng ý, thiết bị, kỹ năng, đạo cụ, tư liệu, sức duy trì | Chưa có |
| D. Người xem và thị trường | 02 D, 10 nhóm | Người xem chính và phụ, hoàn cảnh, nỗi đau, mong muốn, hành vi, đối thủ, khoảng trống | Chưa có |
| Giọng | Content OS 07, spec 4.1 | Xưng hô, lời chào, cách nói, cảm xúc, cách kết, từ cấm, câu quen dùng | `brand.voice`, chỉ admin nhập |

- Phần A hỏi đủ với cá nhân. Với doanh nghiệp chỉ hỏi mục đích và hình ảnh muốn được nhớ; các nhóm về con người chỉ hỏi khi chủ hoặc nhân viên sẽ lên hình.
- Phần D: nhóm đối thủ và khoảng trống được để trống. Đội tìm giúp sau, không bắt chủ thương hiệu trả lời.
- Ngân sách tháng và chế độ chạy thuộc Cài đặt, không thuộc hồ sơ.

### 14.3 Cách hỏi

1. **Lúc thêm thương hiệu:** chọn cá nhân hay doanh nghiệp, nhập tên, rồi tối đa 5 câu (giới hạn của spec), mỗi màn một câu, bỏ qua được: mục đích; sản phẩm hoặc chủ đề chính; điểm khác biệt; người xem; ai quay và quay ở đâu.
2. **Sau đó, trong chat:** code chọn câu bắt buộc còn trống theo thứ tự, hỏi **từng câu một**, không hỏi lại điều đã có, không hỏi chen khi câu trước chưa trả lời. Mỗi ngày tối đa một câu chủ động; chủ thương hiệu bấm "Trả lời tiếp" thì hỏi liền.
3. **Trong Hồ sơ:** xem và sửa mọi phần bất cứ lúc nào. Mỗi phần hiện "đã có x/y", mở phần còn thiếu trước.

Trường bắt buộc (đề xuất, Q11): mục đích; sản phẩm hoặc chủ đề chính; khác biệt; người xem chính; nơi quay; ai quay; ai lên hình và đã đồng ý chưa; mỗi tháng duy trì được bao nhiêu video.

Cổng:
- Làm bài lẻ ("Lên bài giúp mình", chat): cần câu trả lời cho sản phẩm hoặc chủ đề, khác biệt, người xem. Thiếu thì hỏi ngay tại form, không chặn bằng thông báo lỗi.
- `strategy_draft` (sau GĐ8): cần đủ trường bắt buộc của B và C, đúng báo cáo 8.3.

### 14.4 Dữ liệu

- Bảng mới `brand_answers`: `brand_id`, `field` (mã cố định trong `packages/shared`), `text`, `source` (chủ thương hiệu, nhân viên, chat, link), `status` (đề xuất, đã xác nhận), người xác nhận, thời điểm. Mỗi trường có một câu đang hiệu lực; câu cũ giữ lại làm lịch sử. Chủ thương hiệu tự điền thì có hiệu lực ngay; điều đội suy ra từ chat hay link phải chờ xác nhận.
- Dữ kiện có cột riêng (tên, địa chỉ, giá) không ghi vào `brand_answers`. Giọng vẫn ở `brand.voice`, chủ thương hiệu và admin sửa cùng một bản.
- `brand_facts` chỉ còn giữ điều dặn lẻ không thuộc trường nào. Chủ đề trùng trường (giờ mở cửa, khách mục tiêu, điều cần tránh) chuyển sang hồ sơ, để mỗi điều có một nguồn.
- **Lời câu hỏi nằm trong kho kiến thức** (`question_set` của module 02, thêm `field` và `required` cho từng câu), không viết trong code: repo công khai không chứa nội dung tài liệu, và admin sửa được lời hỏi. Code chỉ có nhãn ngắn của trường; kho chưa duyệt thì form dùng nhãn này.
- `personas` và `brand_resources` của báo cáo 8.x để tới `strategy_draft`, khi concept cần trỏ tới từng người và đạo cụ. Trước đó phần C là câu trả lời dạng chữ.

### 14.5 Bỏ ràng buộc món và địa chỉ

- `menu_items` thành "thứ muốn giới thiệu": thêm loại (món, sản phẩm, dịch vụ, chủ đề), giá được để trống, thêm ghi chú. Giữ tên bảng. `content_ideas.branch_id` được để trống.
- `videoFactsSchema`, khung kịch bản, caption, brief và bộ kiểm chạy được khi không có giá hoặc địa chỉ. Có thì vẫn phải khớp từng chữ như nay; không có thì bài không được nêu giá hay địa chỉ.
- Khung theo loại: giữ khung hiện tại cho nơi có địa chỉ, thêm khung không địa chỉ. Bộ bài mẫu thêm ca cá nhân và dịch vụ, qua đủ phanh ở GĐ3.
- Chữ trên giao diện và lời dặn đổi theo loại: "Món" chỉ dùng cho ngành ẩm thực.

### 14.6 Tên gọi

"Thêm quán" → "Thêm thương hiệu"; "Quán của tôi" → "Thương hiệu của tôi"; "Tạo quán", "Tên quán" đổi theo; "Giọng quán" → "Giọng thương hiệu". Chữ "quán" chỉ còn ở nơi nói về một thương hiệu ẩm thực.

### 14.7 Thứ tự làm

| Bước | Việc | Xong khi |
|---|---|---|
| 8a | Bỏ ràng buộc món, giá, địa chỉ (14.5) | Một kênh cá nhân và một dịch vụ không địa chỉ chạy từ ý tới bộ nội dung, bài không nêu giá hay địa chỉ; bài mẫu cũ vẫn đạt. **Xong 18/12/2026** (mục 14.8) |
| 8b | Trả module 02 về lời chung, gắn `field`; `brand_answers`; Hồ sơ theo 6 phần, mức đầy đủ, chủ thương hiệu sửa giọng; đưa hồ sơ vào khối ngữ cảnh của tự chọn bài, viết, chấm và chat | Sửa một câu trong Hồ sơ thì lần viết sau đọc được; câu chưa xác nhận không được đọc. **Xong 18/12/2026** (mục 14.9) |
| 8c | "Thêm thương hiệu" có khảo sát, dùng chung cho đăng ký mới và admin; đổi tên gọi (14.6) | Tạo mới tới bài đầu không gặp câu nào hỏi hai lần |
| 8d | Hỏi tiếp từng câu trong chat; có mô hình thì việc `profile_extract` tách câu trả lời, không có thì lưu nguyên văn vào trường đang hỏi | Hồ sơ điền một nửa thì chỉ hỏi phần trống. **Xong 18/12/2026** (mục 14.11) |
| 8e | Dán link để tự điền (`brand_extract`): nội dung trang là dữ liệu không đáng tin, chỉ trích thông tin, mọi trường chờ xác nhận | Link thật ra đề xuất; chữ ra lệnh cài trong trang không có tác dụng. **Xong 18/12/2026** (mục 14.12); chưa chạy với mô hình thật |

Sau GĐ8: 6c (xong 19/12/2026), `strategy_draft` và `idea_bank` (báo cáo 8.3), rồi 6d–6e.

Mở mọi loại thương hiệu ngay từ 8c, dùng kiến thức tầng Hệ thống. Kiến thức riêng từng ngành bổ sung dần; ngành nào chưa có thì bài chung hơn, không chặn.

### 14.8 Đã làm 8a (18/12/2026)

- `menu_items` có `kind` (`dish`, `product`, `service`, `topic`), `note`, giá được trống; chủ đề luôn không có giá. `content_ideas.branch_id` được trống. Migration `20261218160000_open_items`.
- Khung chính (`story_video.script`) chỉ dùng cho món có đủ giá và địa chỉ mà khung cần. Các trường hợp còn lại dùng **khung mở** `story_video.script-open`; sản phẩm, dịch vụ, chủ đề hỏi chuyện bằng `story_video.question-open`. Kho chưa có hai mục này thì dùng bản có sẵn trong code, nên ngành chưa có kiến thức riêng vẫn làm được bài.
- Khung viết được phần tuỳ chọn trong `[[…]]`: "[[Ghé {address} nhé.]]" tự bỏ khi không có địa chỉ. Khung mở bắt buộc đặt giá, địa chỉ trong phần này mới phát hành được.
- Bộ kiểm: không có giá trong hồ sơ thì lời có tiền bị chặn. Địa chỉ bịa bị chặn khi có số nhà hay tên đường kèm số; một địa danh không có số ("ở Đà Lạt") thì code chưa bắt được, chỉ có lời dặn mô hình.
- Chưa có địa chỉ thì vẫn lên bài, không hỏi. Form chọn được "Không nhắc địa chỉ". Có nhiều địa chỉ mà giao bài trong chat thì vẫn hỏi lại.
- Bộ bài mẫu thêm 4 ca; chạy lại `npm run eval:seed -w apps/api` để có trên từng DB.
- Để 8c: thêm ngành ngoài F&B trong Cài đặt, đổi các chữ "quán" còn lại.

### 14.9 Đã làm 8b (18/12/2026)

- Mã và nhãn ngắn của 45 trường ở `packages/shared/src/brand-fields.ts`, cùng luật trường nào bắt buộc, trường nào được để trống theo loại kênh, và khâu nào đọc trường nào. Lời câu hỏi ở kho: câu hỏi của `question_set` có thêm `field`, `required`; mục có mã bắt đầu bằng `cos.02.` thì Hồ sơ dùng lời đó. Chưa phát hành thì form hiện nhãn ngắn.
- Module 02 đã viết lại theo lời chung của tài liệu gốc và nạp vào DB dev dưới dạng **bản nháp**. Admin phải duyệt thì Hồ sơ mới hiện lời mới.
- Bảng `brand_answers` (migration `20261218180000_brand_answers`): mỗi trường một câu `confirmed` và tối đa một câu `proposed`. Không sửa đè, câu cũ giữ lại là `replaced`. Hai người sửa cùng lúc thì người sau được báo tải lại.
- Giờ mở cửa, điều cần tránh, khách mục tiêu chuyển từ `brand_facts` sang hồ sơ (migration chép ghi nhớ còn hiệu lực). Chat nghe được điều thuộc ba loại này thì tạo đề xuất kèm thẻ; xác nhận ở thẻ hay trong Hồ sơ đều được. Điều cần tránh và khách mục tiêu cộng thêm vào câu cũ, giờ mở cửa thì thay.
- Khối ngữ cảnh `brand_answers`, chỉ gồm câu đã xác nhận: kịch bản, caption, chấm đọc mọi phần trừ nguồn lực quay; bản dựng đọc nguồn lực và điều cần tránh; tự chọn bài đọc cả nguồn lực; chat đọc hết. Điện thoại, link và lý do định giá không vào bài. Khung không dùng mô hình chỉ điền chỗ trống nên không đọc khối này.
- Giọng: thành viên sửa trong Hồ sơ, có hiệu lực ngay, là phiên bản mới của `brand.voice`; bản nháp của admin giữ nguyên. Thêm "Câu quen dùng" và "Từ không dùng": mô hình được dặn, code không chặn.
- Để 8c: khảo sát khi thêm thương hiệu, hỏi ngay ở form bài mới khi thiếu sản phẩm, khác biệt hoặc người xem.

### 14.10 Đã làm 8c và trang Hồ sơ riêng (18/12/2026)

- "Thêm thương hiệu" (admin và chủ thương hiệu) và lần đăng ký mới dùng chung một khảo sát: tên, loại kênh, ngành, rồi tối đa 5 màn câu hỏi, câu nào cũng bỏ qua được. Đóng giữa chừng vẫn giữ thương hiệu và những câu đã trả lời.
- Câu "bán gì là chính" vừa tạo mục để lên bài vừa trả lời câu sản phẩm (hoặc chủ đề) trong Hồ sơ: `POST /brands/:id/profile/main-item`.
- Form bài mới hỏi thêm điểm khác biệt và người xem khi hồ sơ chưa có. Bỏ trống vẫn lên bài được; câu trả lời lưu vào hồ sơ và không đè câu đã có.
- Trang **Hồ sơ thương hiệu**: `/brand/profile` và `/admin/my-brand/profile`, có trong menu Làm việc. Màn rộng: sáu phần bên trái, phần đang mở bên phải. Khung Hồ sơ trong chat vẫn còn, có liên kết sang trang này.
- Thêm 10 ngành ngoài F&B (migration `20261218200000_more_industries`, chỉ thêm ngành chưa có). Chưa có màn cho admin sửa danh sách ngành.
- Đổi tên gọi theo 14.6 ở web, nhãn chung và thông báo của API. Còn giữ "quán" trong lời dặn chat, khung viết và bộ bài mẫu về quán ăn.
- Câu hỏi dài của Content OS chỉ hiện khi admin duyệt 4 bản nháp module 02; trước đó các câu của khảo sát dùng lời ngắn trong code (`brandFieldQuestion`), câu còn lại hiện nhãn.
- Admin dùng cùng trang Hồ sơ cho thương hiệu của chính mình, gồm cả kênh cá nhân.

### 14.11 Đã làm 8d và rà ngữ cảnh chat (18/12/2026)

**Hỏi dần trong chat** (`owner-chat/profile-questions.ts`):

- Code chọn câu bắt buộc còn trống theo thứ tự 14.3 và đưa một thẻ `question` có `field`. Trả lời trên thẻ lưu nguyên văn vào hồ sơ, dùng ngay, không cần mô hình.
- Đội tự hỏi khi chủ thương hiệu mở chat: tối đa một câu mỗi ngày, không hỏi trong ngày đầu, không hỏi khi còn thẻ câu hỏi chưa trả lời (kể cả thẻ xin câu chuyện). Câu đã bỏ qua không hỏi lại; câu để hết hạn hai lần thì đội thôi tự hỏi.
- Nút "Trả lời tiếp" dưới câu ghi nhận hỏi câu kế tiếp ngay (`POST /brands/:id/chat/next-question`). Điền ở Hồ sơ rồi thì thẻ đang hỏi câu đó tự đóng.
- Việc mới `profile_extract` (admin bật ở Mô hình & API, mặc định tắt): đọc câu trả lời dài xem có nói luôn mục trống khác không. Code đối chiếu đoạn trích với đúng lời họ viết, tối đa hai điều, mỗi điều chờ họ xác nhận trên thẻ.
- Có mô hình chat: `de_xuat_ghi_nho` ghi được vào mọi mục hồ sơ (trước chỉ giờ mở cửa, điều tránh, khách), vẫn chờ xác nhận; thêm `hoi_tiep_ho_so`.

**Ngữ cảnh gửi vào mỗi lượt chat**, theo thứ tự từ ít đổi tới hay đổi:

| Khối | Nội dung | Đã sửa gì |
|---|---|---|
| `rules` | Lời dặn | Tách khỏi phần còn lại và giống nhau từng chữ ở mọi lượt, nên nhà cung cấp dùng lại được bộ nhớ đệm; trước đây bị gộp với số dư và ngày |
| `brand_profile` | Tên, ngành, địa chỉ, món | Tên ngành thay cho mã; báo khi còn món chưa liệt kê; số chuyện thật đã kể |
| `brand_answers`, `brand_facts` | Hồ sơ và ghi nhớ đã xác nhận | Giữ nguyên |
| `current_state` | Tình hình lúc này | Trước chỉ có ngày, số dư và **số lượng** việc chờ. Nay có giờ, người đang nhắn, giá một video, bài sắp tới kèm mã, việc đội đang xử lý, từng thẻ đang chờ kèm điều nó hỏi, 5 thẻ vừa xử lý kèm câu trả lời, mục hồ sơ còn thiếu |
| `subject` | Bài hoặc kế hoạch đang chọn | Trạng thái bằng tiếng Việt thay cho mã |
| Tin nhắn | 12 tin gần nhất | Bỏ dòng chữ của thẻ (đã có ở `current_state`) để không chiếm chỗ lời chủ thương hiệu; tin ngày trước ghi ngày nhắn, để "mai", "tuần sau" không hiểu sai; tin cũ quá dài bị cắt |

Tóm tắt hội thoại cũ (`chat_summary`) xong ở 6c (mục 10.13). Còn lại: chưa có bộ hội thoại mẫu để đo (6d), nên chất lượng trả lời thật chưa được đo bằng mô hình thật.

### 14.12 Đã làm 8e (18/12/2026)

- Hai chỗ dán link: thẻ đầu tiên trong chat và nút "Điền từ link" ở Hồ sơ (`POST /brands/:id/profile/links`). Tối đa 5 link một lần, 5 lần mỗi ngày. Link họ dán lưu luôn vào mục "Link trang, kênh".
- Việc nền `assistant.brand_extract` mở trang rồi gom mọi điều tìm được vào **một** thẻ `link_review`, mỗi điều một ô tích. Chỉ điều được tích mới vào hồ sơ. Thẻ hết hạn thì các câu vẫn chờ xác nhận trong Hồ sơ, còn món và sản phẩm thì không giữ.
- Không cần mô hình vẫn đọc được lời giới thiệu, điện thoại, giờ mở cửa, sản phẩm kèm giá mà trang khai cho máy tìm kiếm. Admin bật việc `brand_extract` ở Mô hình & API thì đọc thêm phần chữ của trang.
- Trang là dữ liệu không đáng tin: mô hình chỉ điền được các mục trong `linkFields` (không có "Điều cần tránh", mục đích, nguồn lực quay); mỗi điều phải trích đúng chữ có trên trang, số và giá phải nằm trong đoạn trích, không nhận link.
- Không thay điều họ đã trả lời. Họ tự trả lời trong lúc thẻ chờ thì giữ lời của họ.
- Mở link an toàn (`knowledge/link-reader.ts`): chỉ http/https cổng mặc định, chặn địa chỉ nội bộ ở từng lần chuyển hướng và nối đúng địa chỉ đã kiểm, tối đa 2 MB, 12 giây.
- Thử link thật: website đọc được; Facebook, Instagram chỉ thấy tên và dòng mô tả; TikTok, Google Maps không đọc được và đội nói rõ. Muốn đọc kênh mạng xã hội phải nối tài khoản qua API chính thức, chưa làm.
- Chưa làm: tự thêm địa chỉ (cần chọn khu vực), suy ra giọng từ bài cũ, đọc menu dạng ảnh hoặc PDF, trang chỉ hiện chữ sau khi chạy JavaScript.

### 14.13 Hồ sơ mẫu trong seed (18/12/2026)

- `apps/api/prisma/seed-profiles.ts` là nguồn chung cho `db:seed` và `db:seed:p0`: Bếp Lá Mơ (đầy đủ, có giọng và chuyện thật), Cà phê Bờ Hiên (một nửa, hai đề xuất chờ xác nhận), Bếp Mộc (các câu cần có), kênh cá nhân "Minh Anh kể chuyện bếp" (không giá, không địa chỉ).
- Chạy lại thì chỉ ghi mới các câu trả lời mẫu. Câu đã sửa tay, món, chuyện và giọng đang có thì giữ nguyên.

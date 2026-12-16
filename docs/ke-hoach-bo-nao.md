# Kế hoạch bộ não: nạp kiến thức nghề, phanh, cá nhân hoá, trang admin tối giản

Lập 15/12/2026. Trạng thái: **kế hoạch đã thống nhất hướng với chủ dự án, chưa làm**. Ai làm xong một giai đoạn thì đánh dấu ở mục 9 và sửa `docs/hien-trang.md` trong cùng commit.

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
```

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

**Xong khi:** tab Kiến thức của một quán hiện giọng và bài học quán đó đang dùng; hai quán có giọng khác nhau ra kịch bản khác nhau ở phần mở đầu và xưng hô.

---

## 8. Giai đoạn 5: người viết dùng mô hình

Hôm nay "người viết" là bộ điền khung: `script_write` thay ô trống trong `template.beats`, `caption_write` và `edit_spec_write` cũng điền khung. Vì vậy bài của các quán giống nhau, và 52 mục Content OS (công thức, nguyên tắc, mẫu concept, rubric `script_qc`) có trong kho nhưng chưa bước nào đọc. GĐ5 thay bộ điền khung bằng mô hình ở từng bước. Khung vẫn được giữ làm đường lui, và mọi phanh của GĐ3 vẫn áp dụng.

### 8.1 Nguyên tắc

- **Cùng một cửa vào, cùng một chuỗi kiểm tra.** Mô hình đứng sau `VideoGenerator`, nên `runVideoStep`, `checkVideoOutput`, `recordAttempt`, bài mẫu và tạm dừng giữ nguyên cách dùng. Không có đường chạy riêng cho mô hình.
- **Bật theo bước, theo phạm vi.** Cờ `writer` cho từng bước (`template` | `model`) nằm ở cài đặt hệ thống. Có thể bật riêng cho một quán, gồm cả quán của admin, để thử trên quán thật trước khi bật cho mọi quán. Tắt cờ là quay về bộ điền khung ngay.
- **Không tệ hơn khung mới được bật.** Muốn bật `model` cho một bước, lần Thử trên bộ bài mẫu phải không tệ hơn bộ điền khung, giống luật đăng kiến thức ở GĐ3.
- **Chủ quán không thấy khác gì về cách làm việc.** Thẻ, cổng duyệt và credit giữ nguyên. Chữ vẫn không nhắc tới AI.
- **Khoá API không vào repo.** Khoá nằm trong `.env` (`ANTHROPIC_API_KEY`) hoặc kho bí mật của nơi chạy. Thiếu khoá thì cờ `model` tự coi như `template` và ghi cảnh báo.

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
| 5b | `script_write` bằng mô hình + chế độ kiểm tra mới + bài mẫu riêng cho mô hình | Lần Thử 20 + N bài mẫu không tệ hơn khung; bật được cho quán của admin |
| 5c | Người chấm `script_qc`, chỉ ghi điểm | Cột điểm trên tab Đội agent; có số liệu 2 tuần |
| 5d | `caption_write`, `edit_spec_write` bằng mô hình | Như 5b |
| 5e | Bật cho mọi quán; người chấm được chặn bài nếu số liệu ủng hộ | Tỉ lệ "chủ quán duyệt ngay" không giảm sau 1 tuần |

Sau GĐ5, theo thứ tự: chat với chủ quán bằng mô hình, các job đầu chuỗi `discovery`, `strategy_draft` và `idea_bank` (báo cáo 8.3) để không còn phụ thuộc vào ý tưởng có sẵn trong seed, các module còn thiếu của tài liệu (Idea Evaluation, Concept Library theo ngành, Onset, Production, Performance), và gửi cảnh báo ra Slack hoặc email.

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
---

## 9. Thứ tự và tình trạng

| GĐ | Việc | Phụ thuộc | Tình trạng |
|---|---|---|---|
| 1 | Nạp Content OS V3 (bản nháp) + duyệt theo module | — | **Xong 15/12/2026.** 52 bản nháp trên DB dev, chờ duyệt từng module |
| 1b | Chia kho theo mảng, tài liệu nguồn trong Cài đặt, nạp không giới hạn 100 | 1 | **Xong 15/12/2026** |
| 2 | Trang Bộ não 3 tab tối giản + lưu đầu vào cho lần trượt | 1 | **Xong 15/12/2026.** Chưa có luồng sửa 4 bước (Thử, So sánh cần bộ bài mẫu của GĐ3) và nút Tạm dừng (GĐ3) |
| 3 | Phanh: bộ bài mẫu, tỉ lệ trượt theo phiên bản, tạm dừng | 2 | **Xong 15/12/2026.** Luật `release_regression` chưa có test riêng |
| 4 | Cá nhân hoá: giọng quán, bài học, nâng bài học lên ngành | 3 | Chưa làm |
| 5 | Người viết dùng mô hình (5a–5e, mục 8), chấm theo `script_qc` | 3 (GĐ4 nên làm trước 5b để có giọng quán), Q6–Q7 (Q5 đã chốt) | **5a xong 16/12/2026** (mục 8.9). 5b–5e chưa làm |

Mỗi giai đoạn: migration riêng (nếu có), test API, kiểm tra trên trình duyệt ở 1280px và 375px, một mục ngắn trong `DECISIONS.md`.

## 10. Câu hỏi mở (cần chủ dự án trả lời trước khi làm phần tương ứng)

- **Q1** (GĐ1): **đã chốt** theo đề xuất: chỉ tài khoản admin bấm "Duyệt cả module", bắt buộc ghi ai đã duyệt (mặc định "Linh đã duyệt module 0x"), ghi vào nhật ký từng mục.
- **Q2** (GĐ1, đang tạm theo mặc định: chỉ kênh cá nhân): ba công thức Case Study, Tier List, Opinion có cần bản viết lại cho quán không, hay chỉ giữ cho kênh cá nhân?
- **Q3** (GĐ1, đang tạm theo mặc định: không nạp): bảng ưu tiên S–D của Linh có nạp như quan điểm tác giả (không khoá, ghi rõ nguồn) không?
- **Q4** (GĐ4): giọng quán do admin nhập trước, hay đợi chủ quán trả lời trong chat?
- **Q5** (GĐ5): **đã chốt 16/12/2026**: Claude Opus 5.5 (`claude-opus-5-5`) viết, Claude Sonnet 5.5 (`claude-sonnet-5-5`) chấm. Có hạ bước viết xuống Sonnet hay không thì quyết sau khi đo trên bộ bài mẫu.
- **Q6** (GĐ5): khoá API của tài khoản nào (Anthropic Console của dự án), ai giữ, đặt giới hạn chi tiêu tháng bao nhiêu?
- **Q7** (GĐ5): chi phí khoảng 2.500–3.000đ mỗi bộ có cần đổi giá credit của bộ nội dung không, hay coi đây là chi phí vận hành?

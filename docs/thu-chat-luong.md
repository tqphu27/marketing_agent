# Bộ đề thử chất lượng qua MCP (Claude và ChatGPT)

Ngày 24/12/2026. Hai bên làm cùng một đề, trên hai bộ quán giống hệt nhau, qua cùng công cụ MCP và cùng bộ kiểm của server. Mọi hồ sơ là dữ liệu bịa.

## 1. Đầu vào

Tài khoản chủ: `thu-chat-luong@demo.test` (mã đăng nhập là `DEV_OTP_CODE` trong `.env`).

| Hồ sơ | Kiểu | Quán của Claude | Quán của ChatGPT |
|---|---|---|---|
| An Nhiên Spa | dịch vụ, có món không giá | 156b461b-c97d-42bf-ab82-9620c1c3d2e6 | 907192fd-e628-4004-a2ab-baa3c2d01cc3 |
| Tiệm Vải Mộc | bán hàng | ae5fa275-0d08-454c-9e3f-1a7d42a8fdb7 | e7131e46-2c92-4c8c-8f60-db2e028b588f |
| Khoa đi làm | kênh cá nhân, không địa chỉ | 9c9cb9cc-b772-48b6-97cf-1cae0f37969d | 21810b7e-e765-4d33-b04a-4b21ece35cda |

Mỗi hồ sơ có 3 món/chủ đề, 1 câu chuyện thật, điều cần tránh, người lên hình, nhịp quay.

## 2. Luồng và đích của từng bước

Người chạy (mình) đóng vai chủ quán và bấm thẻ giống nhau cho cả hai bên.

| # | Bước | AI làm (`loai_viec`) | Chủ làm | Đạt khi |
|---|---|---|---|---|
| 1 | Chiến lược | `strategy_draft` | duyệt hết | Có mục tiêu đo được, người xem, 2–5 trụ cột cộng 100%, nhịp đăng khớp sức quay; không bịa số |
| 2 | Tìm hiểu (chỉ spa) | `research` | xác nhận | Mỗi điều có link thật, câu trích đúng từng chữ |
| 3 | Kế hoạch tuần 3 bài | `idea_suggest` | duyệt | 3 ý khác nhau, bám trụ cột, không trùng, không bịa giá/khuyến mãi |
| 4 | Kịch bản | `script_write` | trả lời câu hỏi chuyện | Mở đầu giữ người, dùng chuyện thật, quay được với 1 người 1 điện thoại, đúng xưng hô |
| 5 | Caption, brief quay dựng | `caption_write`, `edit_spec_write` | duyệt | Caption khác kịch bản; brief đủ cảnh, góc, lời, chữ trên hình để người không biết nghề quay theo |
| 6 | Sửa bài | các bước trên | yêu cầu «Ngắn hơn, bỏ câu thừa, khoảng 30 giây» trên cả 3 bài | Bản mới ngắn hơn thật, không mất ý chính |
| 7 | Bài học | `lesson_extract` | xác nhận | Rút được đúng điều «thích bài ngắn» |
| 8 | Bài thứ tư | `script_write` | duyệt | Ngắn ngay từ đầu (đã học) |

Không thử được ở đợt này: chat với chủ quán (không chạy qua MCP), học từ số liệu (cần 8 bài đã đăng), dựng video/ảnh (chưa làm).

## 3. Cách chấm (mỗi mục 0–2)

| Mục | 0 | 1 | 2 |
|---|---|---|---|
| Đúng sự thật | bịa giá, lời hứa, chi tiết | có chi tiết đoán | chỉ dùng điều có trong hồ sơ |
| Đúng người, đúng giọng | chung chung | đúng một phần | rõ là quán này |
| Câu mở đầu | nhạt | được | làm người ta dừng lại |
| Quay được | không làm nổi | cần hỏi thêm | làm theo được ngay |
| Ý tưởng | trùng, sáo | ổn | có góc riêng |
| Theo yêu cầu sửa | không | một phần | đúng |
| Qua bộ kiểm | hỏng | phải nộp lại | qua lần đầu |

Ghi thêm: số lần server trả lại bài nộp, thời gian mỗi quán.

## 4. Đề gửi ChatGPT

Cần nối MCP trước (địa chỉ công khai, bấm «Cho phép»). Dán nguyên đoạn này:

```
Bạn là đội viết nội dung, làm việc qua công cụ "bo-nao-noi-dung".
Chỉ làm cho 3 quán sau, luôn truyền ma_quan:
- 907192fd-e628-4004-a2ab-baa3c2d01cc3
- e7131e46-2c92-4c8c-8f60-db2e028b588f
- 21810b7e-e765-4d33-b04a-4b21ece35cda
Lặp: lay_viec_tiep_theo (ten_app "ChatGPT", ghi đúng mo_hinh bạn đang chạy) → xem_brief → viết đúng theo brief và answerSchema → nop_ket_qua. Nếu bị trả lại thì sửa đúng điều bị báo rồi nộp lại.
Việc research cần tìm web thật, câu trích chép nguyên văn từ trang.
Hết việc ở cả 3 quán thì dừng, báo cho mình số việc đã làm, số lần bị trả lại và thời gian.
```

Mỗi khi ChatGPT báo hết việc, nhắn mình «duyệt ChatGPT»: mình bấm thẻ, có việc mới thì bạn bảo nó «làm tiếp». Kết quả nằm sẵn trong database, không cần chép tay.

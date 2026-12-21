# Rà soát trước khi chạy thật

Ngày 17/12/2026. Danh sách việc còn thiếu, gom theo mảng, để theo dõi. Làm xong mục nào thì gạch và ghi ngày, commit cùng việc đó. Mức: **P0** phải có trước khi có khách thật, **P1** nên có sớm, **P2** để sau.

Cột "Vùng": **não** là vùng bộ não (CLAUDE.md), **chung** là hạ tầng hoặc web dùng chung, do session khác làm.

## 0. Thứ tự đề xuất (17/12/2026)

Nguyên tắc: làm trước thứ chặn việc khác và thứ mất dữ liệu nếu thiếu; hạ tầng chung ghi lại, làm khi sắp có khách thật.

1. ~~**Chọn thương hiệu** (chung)~~ xong 17/12/2026. Chặn 6b và mọi màn của người có nhiều quán; sửa muộn thì phải sửa lại nhiều chỗ hơn.
2. ~~**Màn admin chi phí, trần token, lịch sử chat** (não)~~ xong 17/12/2026 (Bộ não › Chi phí). Cần trước khi bật mô hình cho quán thật, để thấy tiền đi đâu và chặn kịp.
3. ~~**6b**~~ xong 18/12/2026; tiếp theo **6d** (bộ hội thoại mẫu, bật lại bắt thử trước khi bật chat), rồi **6c**, **6e** (não).
4. **Trước khi có khách thật**, làm một lượt: OTP email, R2, sao lưu DB, giới hạn tần suất, header bảo mật, báo lỗi (chung). Mỗi việc nhỏ và độc lập; ghi ở đây để không quên.
5. **GĐ7 chiến dịch** sau khi chat ổn.

## 1. Đã có (để đối chiếu)

- Đăng nhập OTP, phiên lưu dạng băm, cookie `httpOnly` và `secure` khi chạy https, kiểm `Origin` cho request có cookie; giới hạn số lần xin mã và số lần nhập sai mã.
- Quyền theo thành viên quán; admin hoặc ops mở trang một quán thì ghi Nhật ký.
- Khoá của Anthropic, OpenAI, Google chỉ nằm trong `.env`, không commit; token MCP lưu dạng băm, OAuth cần admin bấm "Cho phép".
- Chat với chủ quán chỉ đọc và tạo thẻ; tiền, duyệt, đăng chỉ khi chủ quán bấm. Công cụ không nhận mã quán.
- Log: `ai_calls` (kèm bài hoặc lượt chat), `chat_tool_calls`, `chat_usage_daily`, `credit_ledger`, `audit_events`, `job_runs`.
- Chạy `NODE_ENV=production` bị chặn cho tới khi thay bộ gửi OTP giả.

## 2. Bảo mật và khoá

| Mức | Việc | Vùng |
|---|---|---|
| P0 | Bộ gửi OTP thật **qua email** (đã chốt 17/12: chỉ email, không SMS); hiện mọi mã là `DEV_OTP_CODE` | chung |
| P0 | Giới hạn tần suất chung cho API (theo IP và theo người), hiện chỉ có cho OTP. Chat đã có từ 19/12: 10 tin mỗi phút mỗi thương hiệu. Các đường khác gọi mô hình chưa có | chung · não cho chat |
| P0 | Header bảo mật cho web và API (CSP, HSTS, chống nhúng khung) | chung |
| P1 | Khoá của các hãng: chỗ cất bí mật khi chạy thật (secret manager), cách đổi khoá không phải khởi động lại, hạn mức chi tiêu đặt ở trang của hãng | chung |
| P1 | Admin thu hồi phiên đăng nhập, khoá tài khoản, xem phiên đang mở | chung |
| P1 | Rà quyền: mỗi đường admin đều kiểm vai trò, ops chỉ xem chứ không sửa những gì chỉ admin được sửa | chung |
| P2 | Đăng nhập hai bước cho admin | chung |

## 3. Dữ liệu và lưu trữ

| Mức | Việc | Vùng |
|---|---|---|
| P0 | Kho file trên **Cloudflare R2** (đã chốt 17/12; dùng API S3 nên driver viết theo S3); hiện chỉ có `STORAGE_DRIVER=local`, mất máy là mất ảnh và video của quán | chung |
| P0 | Sao lưu Postgres tự động hằng ngày, giữ ít nhất 7 ngày, đã thử khôi phục một lần | chung |
| P1 | Thời hạn giữ dữ liệu. Tin nhắn chat hết 12 tháng đã có tác vụ chuyển vào R2 và kiểm đọc lại cục bộ (10.18 B5); chờ bucket thật. Thời hạn cho `ai_calls` và `chat_tool_calls` còn mở | não |
| P2 | Xoá dữ liệu khi quán rời đi | chung |

## 4. Theo dõi và vận hành

| Mức | Việc | Vùng |
|---|---|---|
| P0 | Báo lỗi máy chủ và trình duyệt (kiểu Sentry) | chung |
| P1 | Log request HTTP (ai, đường nào, mã trả về, thời gian), không ghi nội dung nhạy cảm | chung |
| P1 | Cảnh báo chi phí mô hình vượt mức trong ngày, theo hãng và theo quán | não |
| P1 | Trang sức khoẻ: hàng đợi pg-boss, job kẹt, lỗi gọi hãng | não (đã có một phần ở Lượt chạy) |

## 5. Trang admin

Phía chủ quán có: Việc cần làm, Kế hoạch, Nội dung, Thư viện, Kết quả, Báo cáo, Tin nhắn, Thanh toán, Cài đặt hồ sơ. Trang một quán của admin (`/admin/brands/[id]`) mới có: số liệu tóm tắt, hội thoại và thẻ, các lượt làm bài, sổ credit.

| Mức | Việc | Vùng |
|---|---|---|
| P1 | Trang một quán của admin xem được như chủ quán: hồ sơ (món, chi nhánh, câu chuyện), kế hoạch tuần, các bài, thư viện, kết quả. Chỉ xem, sửa thì qua quy trình riêng | chung |
| ~~P1~~ | ~~Sửa trần token chat và số bước trên giao diện, đặt riêng cho từng quán~~ **xong 17/12**: Bộ não › Chi phí, bảng `chat_limits`, ghi Nhật ký | não |
| ~~P1~~ | ~~Chi phí mô hình theo quán, theo bài, theo lượt chat~~ **xong 17/12**: Bộ não › Chi phí (24 giờ, 7, 30 ngày); lần gọi trước 17/12 chưa gắn bài nên chỉ hiện ở tổng | não |
| ~~P1~~ | ~~Lịch sử chat dùng hàm và các câu trả lời bị chặn~~ **xong 17/12**: mở một quán ở Bộ não › Chi phí; câu bị chặn lưu ở `chat_reply_blocks`; lượt xem ghi Nhật ký | não |
| P2 | Sửa giá mô hình (`ai_model_prices`), hiện chỉ đọc | não |
| P2 | Tách trang Mô hình thành tab: Tuyến, Thử, App ngoài (Chi phí đã thành tab riêng của Bộ não 17/12) | não |

## 6. Nhiều thương hiệu và giao diện chat

Hiện trạng: một người có thể là thành viên nhiều quán (`brand_members`), API có danh sách quán của tôi, nhưng giao diện chủ quán và phần lớn đường `/brand/*` vẫn lấy **một** quán (`requireMembership`, `/brand/profile`). Không có chỗ chọn quán.

| Mức | Việc | Vùng |
|---|---|---|
| P0 | ~~Chọn thương hiệu: mọi đường `/brand/*` nhận quán đang chọn (kiểm thành viên), giao diện có nút đổi quán ở đầu trang, nhớ lựa chọn~~ xong 17/12/2026 (header `X-Brand-Id`) | chung |
| ~~P1~~ | ~~Đầu ô chat ghi rõ đang nói với thương hiệu nào; đổi quán thì đổi luồng chat (kế hoạch bộ não mục 10.2)~~ **xong 18/12** | chung · não (6b) |
| ~~P1~~ | ~~Chip "Đang nói về" (bài, kế hoạch) và thẻ hỏi lại khi nhắn nhầm thương hiệu~~ **xong 18/12** | não (6b) |
| ~~P1~~ | Câu trả lời hiện dần theo các đoạn đã kiểm. **Xong 20/12/2026**, kiểm SSE và giao diện chat ở 1280px, 375px | não (máy chủ) · chung (web) |
| ~~P1~~ | Thẻ do chat tạo trong cùng lượt hiện dưới câu trả lời. **Xong 20/12/2026**, kiểm Chrome ở 1280px và 375px | chung |
| ~~P2~~ | **Xong 20/12/2026**: hết hạn mức gói thì khoá ô nhập, báo lý do và dẫn tới Cần bạn làm. Hạn mức không đặt lại theo ngày | chung |
| P2 | Câu trả lời bị chặn: gợi ý việc bấm được thay cho câu chung chung | não |

## 7. Chức năng còn lại của bộ não

6c tóm tắt và nén hội thoại · 6d bộ hội thoại mẫu rồi bật thử trước khi bật chat · 6e `brand_links` và kiến thức kênh cá nhân · rút ghi nhớ từ chat (phần còn lại của 4d) · GĐ7 chiến dịch. Chi tiết ở `docs/ke-hoach-bo-nao.md` mục 10.9 và 12.

## 8. Hướng dẫn và tài liệu

| Mức | Việc | Vùng |
|---|---|---|
| P1 | Sổ tay vận hành: bật mô hình cho một quán, đổi khoá, xử lý job kẹt, nạp credit tay, khôi phục từ bản sao lưu | chung · não |
| P1 | Biến môi trường khi chạy thật: danh sách đủ, biến nào bí mật (đối chiếu `.env.example`) | chung |
| P2 | Hướng dẫn cho chủ quán ngay trong sản phẩm (lần đầu vào, thẻ là gì) | chung |

# Triển khai và vận hành

Chạy `npm run doctor` trước và sau mỗi lần lên bản. Lệnh báo biến nào thiếu hoặc sai, database, kho file, công cụ sao lưu; không in giá trị nào.

> **Chưa chạy được với `NODE_ENV=production`:** `apps/api/src/core/config.ts` còn chặn cho tới khi có OTP thật.

## 1. Cần đăng ký

| Dịch vụ | Để làm gì | Lấy gì |
| --- | --- | --- |
| Máy chủ Node ≥ 22.12 và PostgreSQL 16 | chạy API, web, database | `DATABASE_URL` (kết nối trực tiếp, không qua bộ gộp kết nối) |
| Cloudflare R2, bucket **riêng tư** cho file | ảnh, video, tài liệu | endpoint, tên bucket, một khoá chỉ có quyền đọc ghi bucket đó |
| Cloudflare R2, bucket **riêng tư khác** cho sao lưu | bản sao database | như trên, khoá riêng, để lộ khoá của kho file không xoá được bản sao |
| Sentry hoặc dịch vụ tương thích (ví dụ GlitchTip) | báo lỗi | DSN |
| Dịch vụ theo dõi uptime | gọi `/health`, báo khi hỏng | không cần biến |

## 2. Biến môi trường

Đầy đủ kèm giải thích ở [`.env.example`](../.env.example). Phần riêng cho máy chủ thật:

- Chung: `DATABASE_URL`, `API_PORT`, `WEB_ORIGIN`, `API_ORIGIN` (https), `SESSION_SECRET` (ngẫu nhiên, ≥ 32 ký tự), `WORKERS_ENABLED=true`, `KEY_ENCRYPTION_SECRET`.
- Kho file: `STORAGE_DRIVER=s3`, `STORAGE_S3_ENDPOINT` (`https://<mã tài khoản>.r2.cloudflarestorage.com`, không có đường dẫn), `STORAGE_S3_REGION=auto`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`. `STORAGE_LOCAL_DIR` vẫn phải có giá trị.
- Sao lưu: `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, `BACKUP_RETENTION_DAYS` (mặc định 30), `PG_BIN_DIR` nếu `pg_dump` trong PATH cũ hơn máy chủ.
- Báo lỗi: `SENTRY_DSN`, tuỳ chọn `APP_RELEASE` (ví dụ mã commit).

**Cất ngoài máy chủ** (trình quản lý mật khẩu): `BACKUP_ENCRYPTION_KEY`, `KEY_ENCRYPTION_SECRET`. Mất khoá thứ nhất thì không mở được bản sao lưu nào; mất khoá thứ hai thì khoá riêng của các thương hiệu không đọc lại được.

## 3. Lên bản mới

Theo đúng thứ tự:

```bash
npm ci
npm run db:generate
npm run build
npm run db:backup     # bản sao ngay trước khi đổi database
npm run db:migrate
# khởi động lại API (node apps/api/dist/main.js) rồi web
npm run doctor
```

API chạy từ thư mục `apps/api`: đường dẫn tương đối trong `STORAGE_LOCAL_DIR` tính từ đó. Lần cài đầu tiên chưa có database để sao lưu thì bỏ bước `db:backup`.

Kiểm tra sau khi lên:

1. `npm run doctor` không còn dấu ✗.
2. `GET /health` trên cổng API (không nằm dưới `/api`) trả 200 `{"status":"ok"}`. 503 `DATABASE_UNAVAILABLE` là database, `QUEUE_UNAVAILABLE` là hàng đợi (pg-boss không trả lời, hoặc đồng hồ của worker đứng quá 5 phút).
3. Đăng nhập, gửi một ảnh trong chat rồi mở lại (đi qua kho file).
4. Log không có lỗi mới; dịch vụ báo lỗi không có sự kiện mới.

## 4. Chuyển file từ ổ đĩa sang R2

Danh sách file lấy từ database. Chạy lại bao nhiêu lần cũng được: file đã có thì bỏ qua, không ghi đè, **không xoá file gốc**.

```bash
npm run storage:migrate -- --dry-run
npm run storage:migrate
```

Điền các biến `STORAGE_S3_*` trước, chạy lệnh khi `STORAGE_DRIVER` còn là `local`, đổi sang `s3`, khởi động lại API, rồi chạy thêm một lần để chép những file tải lên trong lúc chuyển. Lệnh thoát mã 1 nếu có file thiếu trên đĩa hoặc chép hỏng. Xoá thư mục cũ bằng tay khi đã chắc chắn.

## 5. Sao lưu

`npm run db:backup` làm: `pg_dump` nén, mã hoá AES-256-GCM, đẩy lên nơi lưu, tải lại để giải mã và đọc mục lục, rồi mới xoá bản quá `BACKUP_RETENTION_DAYS` ngày (bản mới nhất không bao giờ bị xoá). Hỏng ở bước nào thì thoát mã 1, gửi lỗi tới `SENTRY_DSN`, bản cũ còn nguyên.

Lịch (crontab, giờ máy chủ):

```cron
0 2 * * *  cd /đường/dẫn/repo && npm run db:backup >> /var/log/campaign-backup.log 2>&1
0 4 * * 0  cd /đường/dẫn/repo && npm run db:backup:verify >> /var/log/campaign-backup.log 2>&1
```

- `db:backup:verify` khôi phục bản mới nhất vào một database tạm, so số dòng từng bảng với số đếm lúc sao lưu, rồi xoá database tạm. Tài khoản trong `DATABASE_URL` cần quyền `CREATEDB`.
- `npm run db:backup:list` liệt kê các bản.
- Cron không báo gì khi máy chủ tắt hẳn: thỉnh thoảng xem `db:backup:list` hoặc `doctor` (in bản mới nhất).
- Một lần sao lưu là một tệp, tải lên trong một lượt: đủ cho tới vài GB.
- Bản sao chỉ có database. File nằm ở R2; nếu còn dùng `local` thì phải tự sao chép thư mục file.

## 6. Khôi phục

Lệnh chỉ ghi vào database **trống** và từ chối database trong `DATABASE_URL`.

1. Dừng API (để không có dữ liệu mới ghi vào database hỏng).
2. Tạo database trống: `createdb campaign_restored`.
3. Đặt `RESTORE_DATABASE_URL` trỏ vào đó, giữ nguyên `BACKUP_*`, rồi chạy `npm run db:restore -- latest` (hoặc tên trong `db:backup:list`). Lệnh so số dòng và báo nếu lệch.
4. Đổi `DATABASE_URL` sang database mới, chạy `npm run db:migrate`, khởi động API, chạy `npm run doctor`.

Hàng đợi nằm trong database nên việc đang chờ lúc sao lưu sẽ chạy lại: xem lại các nhắc đăng bài và việc nền trong trang Lượt chạy. Dữ liệu sau thời điểm sao lưu bị mất; sao lưu hằng ngày nghĩa là mất tối đa một ngày.

## 7. Báo lỗi

Gửi đi: lỗi 500 của API, việc nền đã hết lượt thử lại, lỗi hàng đợi, lỗi sao lưu, lỗi trên trình duyệt (qua `POST /api/v1/client-errors`, web không giữ DSN). Mỗi sự kiện chỉ có loại lỗi, mã lỗi, vị trí trong mã, mã yêu cầu và mẫu đường dẫn. **Không** gửi nội dung thông báo lỗi, header, cookie, thân yêu cầu hay nội dung chat. Một chỗ lỗi lặp lại gửi tối đa một lần mỗi phút.

Muốn biết thông báo lỗi thì tìm `requestId` trong log máy chủ (đã che email, số, token và chuỗi trong ngoặc).

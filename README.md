# Nền tảng chiến dịch F&B

Ứng dụng web tiếng Việt cho thương hiệu, người sáng tạo, vận hành, tài chính và quản trị. Workspace dùng Next.js App Router, NestJS, PostgreSQL, Prisma và pg-boss. Giao diện dùng một HTTP client tương đối qua `/api/v1`. Dữ liệu demo nằm trong PostgreSQL.

## Chạy local

Cần Node.js từ 22.12, npm và PostgreSQL từ 13. Dùng database riêng cho phát triển và kiểm thử.

```sh
createdb campaign_dev
createdb campaign_test
npm ci
cp .env.example .env
```

Cập nhật `DATABASE_URL`, `TEST_DATABASE_URL` và `SESSION_SECRET` trong `.env`. Có thể tạo secret bằng `openssl rand -hex 32`. Để nhận lời mời và chạy các mốc nghiệp vụ tự động, giữ `WORKERS_ENABLED=true`.

```sh
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

- Web ở [localhost:3000](http://localhost:3000), API ở [localhost:4000](http://localhost:4000/health). `GET /health` kiểm tra kết nối cơ sở dữ liệu.
- Các endpoint ứng dụng dùng `/api/v1`. Yêu cầu ghi cần header `Origin` trùng với `WEB_ORIGIN`. Next.js chuyển tiếp các đường dẫn API. Trình duyệt dùng URL có chữ ký cho tải tệp.
- `/dev/components` hiển thị token, các thành phần và dấu tiếng Việt ở hai chế độ màu.
- Seed có thể chạy lại. Seed giữ các bản ghi mẫu đã tạo và dữ liệu bạn nhập trong lần trước. Dùng cơ sở dữ liệu mới nếu cần các mốc tương đối mới từ đầu.

## Đăng nhập demo

Để chạy mẫu viết video P0, chạy `npm run db:generate`, `npm run db:migrate` và `npm run db:seed:p0`. Khởi động ứng dụng với `WORKERS_ENABLED=true` và `FEATURE_CREATOR_MARKET=false`, rồi đăng nhập `video-p0@demo.test` bằng mã OTP thử nghiệm. Trong Chat, duyệt kế hoạch của Bếp Mộc và trả lời thẻ hỏi về lý do quán tráng bánh theo mẻ nhỏ. Sau đó mở bài trong **Nội dung** để xem kịch bản, caption và brief quay/dựng. Bản mẫu sinh đầu ra theo một playbook cục bộ. Số dư mẫu từ 100 xuống 90 credit khi bộ nội dung được lưu.

| Vai trò | Tài khoản |
| --- | --- |
| Chủ thương hiệu (Bếp Lá Mơ và kênh cá nhân Minh Anh kể chuyện bếp) | `owner@demo.test` |
| Thành viên thương hiệu | `member@demo.test` |
| Người sáng tạo | `creator@demo.test` |
| Vận hành | `ops@demo.test` |
| Tài chính | `finance@demo.test` |
| Quản trị | `admin@demo.test` |
| Chủ thương hiệu thứ hai (Cà phê Bờ Hiên, hồ sơ mới điền một nửa) | `owner2@demo.test` |

OTP mô phỏng dùng `DEV_OTP_CODE` trong `.env` (mặc định `123456` trong `.env.example`). Nhật ký ghi nhận lần gửi mà không ghi mã xác nhận.

Có thể thử luồng chọn người thủ công bằng tài khoản chủ thương hiệu. Tạo chiến dịch dùng TikTok ở TP. Hồ Chí Minh và chọn hạng tối thiểu Mới. Trong tab Người tham gia, duyệt ứng viên Thảo Vy. Vận hành duyệt chiến dịch, chủ thương hiệu thanh toán giả lập và Thảo Vy đăng nhập bằng tài khoản creator để nhận lời mời. Để đi nhanh qua các mốc đối soát trong môi trường demo, vận hành có thể xác nhận bài đạt bằng lý do ghi vào nhật ký.

## Tích hợp ở chế độ phát triển

- OTP, xác minh danh tính, thanh toán, gợi ý brief, chi trả và hoàn tiền đều chạy mô phỏng. Xác minh và đối soát có thao tác thủ công cho vai trò phù hợp. Các khoản ghi nhận không tạo giao dịch tài chính thật.
- File riêng tư lưu qua adapter ổ đĩa, mặc định dưới `apps/api/.storage` khi chạy `npm run dev`. Có thể cấu hình đường dẫn tuyệt đối qua `STORAGE_LOCAL_DIR` để chạy API từ các thư mục khác nhau.
- Creator tự đăng bài và nộp số liệu kèm ảnh. Các mốc và điều kiện nghiệp vụ đọc từ cấu hình backend.
- API từ chối khởi động với `NODE_ENV=production` khi dùng các adapter giả lập. Lệnh build chuẩn bị bundle và kiểm tra mã nguồn.

## Kiểm tra

```sh
npm run build
npm run lint
npm run typecheck
npm run db:migrate:test
npm test
npm run db:seed:test
npx playwright install chromium
npm run test:e2e
```

Jest dùng `TEST_DATABASE_URL` và chạy kiểm tra chuyển trạng thái, phân quyền, tải tệp, nhận suất đồng thời, vòng đời chiến dịch và tính lặp an toàn của thanh toán, chi trả. Playwright dùng Chromium và khởi động hai máy chủ kiểm thử ở cổng 3200/4200 với worker thật. Chạy kiểm thử trên database dành riêng cho phát triển vì test có tạo bản ghi.

Các quyết định trong phần spec còn mở được ghi ở [DECISIONS.md](DECISIONS.md).

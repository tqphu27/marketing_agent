# Hướng dẫn cho agent làm việc trong repo này

Sản phẩm: "đội marketing AI" cho doanh nghiệp và kênh cá nhân ở Việt Nam (bắt đầu từ quán F&B). Phần chợ creator cũ vẫn còn trong code nhưng ẩn sau cờ `FEATURE_CREATOR_MARKET` (mặc định tắt); không xoá code, bảng hay migration của nó.

## Đọc trước khi làm

- **`docs/hien-trang.md`**: phần nào đã làm, phần nào chưa, chỗ nào đã làm khác spec, ai đang làm gì, việc nào còn mở. Đọc đầu tiên. Làm xong một phần thì sửa dòng tương ứng trong cùng commit.
- **`docs/spec-doi-marketing-ai.md`**: spec gốc của sản phẩm (luồng khách, giao diện chat và thẻ, các màn, lõi, video, job, dữ liệu, credit, thứ tự dựng và checklist nghiệm thu).
- **`DECISIONS.md`**: quyết định đã chốt; đúng hơn spec ở những chỗ hai bên khác nhau.
- **`reports/Hệ thống agent viết kịch bản.md`**: đề xuất kiến trúc luồng viết nội dung (mục 7, 8; kho ý tưởng ở 8.3). Là đề xuất, chưa phải quyết định.
- **`reports/Giao diện quan sát pipeline agent.md`**: đề xuất trang quan sát cho admin.
- **`docs/ke-hoach-bo-nao.md`**: kế hoạch đã thống nhất cho bộ não (nạp tài liệu Content OS, trang Bộ não tối giản, phanh, cá nhân hoá) và nguyên tắc giao diện U1–U9 cho các màn của bộ não. Thay lộ trình giai đoạn 3–5 của báo cáo trên.
- **`docs/ui-theme.md`**: token màu, badge, quy ước CSS.

Việc được giao mà tài liệu không nói rõ (ví dụ chọn giữa spec và báo cáo) thì hỏi lại, đừng tự chọn hướng lớn.

## Cấu trúc và lệnh

- `apps/api`: NestJS 11, Prisma 6, PostgreSQL, pg-boss 10. `apps/web`: Next.js 16, React 19, Tailwind 4, TanStack Query. `packages/shared`: schema Zod v4 dùng chung cho cả hai bên.
- Next.js 16 khác bản bạn biết: đọc `apps/web/AGENTS.md` và tài liệu trong `node_modules/next/dist/docs/` trước khi viết code web.
- `npm run typecheck`, `npm run lint`, `npm test` (build shared và api rồi chạy jest, cần DB test riêng `TEST_DATABASE_URL`, mất khoảng 2 phút).
- Migration: sửa `apps/api/prisma/schema.prisma`, sinh SQL bằng `npx dotenv -e ../../.env -- prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script` (chạy trong `apps/api`), đặt vào thư mục `prisma/migrations/<timestamp>_<tên>/`, rồi `npm run db:migrate` và `npm run db:migrate:test`. Timestamp phải lớn hơn migration mới nhất và không trùng với nhánh khác.
- Dữ liệu demo: `npm run db:seed:p0`. Server dev: `npm run dev` (web cổng 3000, API cổng 4000). Đăng nhập local bằng OTP trong `DEV_OTP_CODE`.
- Sửa `packages/shared` thì build lại nó (`npm run build -w @campaign/shared`) trước khi typecheck api/web.

## Luật sản phẩm (bắt buộc)

- Không dữ liệu giả trong frontend. Dữ liệu demo nằm trong DB, gắn `is_demo`, tạo bằng seed.
- Giao diện đen trắng kiểu kính (từ 18/12/2026): thanh bên và cửa sổ làm việc là tấm kính mờ bo tròn nổi trên nền dịu, trong cửa sổ vẫn phân vùng bằng đường kẻ; chuyển động nhẹ và tắt khi người dùng chọn giảm chuyển động. Token ở `apps/web/src/app/theme.css`, quy ước ở `docs/ui-theme.md`. Nút chính màu đen. Màu chỉ dùng cho trạng thái và hạn (chip trạng thái, quá hạn). Mỗi màn có tối đa một nút chính.
- Chữ trên giao diện bằng tiếng Việt, xưng "bạn" với người dùng.
- Với chủ quán: khung chat luôn báo họ đang trò chuyện với trợ lý AI (Q10). Câu trả lời nói như một đội làm marketing ("mình", "đội"), không tự nhận là người thật và không nhắc chi tiết mô hình, agent hay hệ thống nội bộ.
- Tiền là số nguyên VND; credit là số nguyên. Mọi thao tác trừ hoặc nạp credit khoá theo brand (`lockBrand`) và chỉ xảy ra một lần.
- Kiểm tra dữ liệu ở cả web và API bằng cùng schema trong `packages/shared`.
- Khi thay đổi hành vi, thêm một mục ngắn vào cuối `DECISIONS.md` (ngày · tên, vài gạch đầu dòng nói đã quyết định gì và vì sao).

## Vùng của luồng làm nội dung ("bộ não")

Các file dưới đây thuộc luồng làm nội dung và trang quan sát của admin, do một session riêng phụ trách. Agent làm việc khác **không sửa** chúng; chỉ gọi hàm hoặc API có sẵn. Cần đổi gì thì ghi rõ trong báo cáo cuối thay vì tự sửa.

- `apps/api/src/modules/assistant/video-workflow.ts`, `video-generation.ts`, `pipeline-events.ts`, `pipeline-monitor.ts`, `job-inspector.ts`
- `apps/api/src/modules/knowledge/`
- `apps/api/src/modules/owner-chat/` (vòng chat với chủ quán có mô hình, công cụ của chat, trần token; từ 17/12/2026) và hàm `chat()` trong `apps/api/src/modules/assistant/assistant.module.ts` chỉ ở chỗ gọi vòng chat. Giao diện chat ở web vẫn thuộc vùng khác.
- `packages/shared/src/pipeline.ts`, `knowledge.ts`, `job-runs.ts`, `ai-tasks.ts`, `chat-agent.ts`
- `apps/web/src/features/admin/brain.tsx`, `knowledge.tsx`, `runs.tsx`

Mọi đổi trạng thái của job đi qua `transition()` trong `pipeline-events.ts`; không cập nhật `job_runs.state` trực tiếp. Muốn bắt đầu làm một bài thì gọi `VideoWorkflow.enqueue()`.

## File dùng chung, dễ đụng nhau

- `schema.prisma` và migration: chỉ thêm model hoặc cột cho phần mình làm, không sửa model của người khác.
- `apps/web/src/app/workspace.css`: thêm style vào một section mới ở cuối file, có tiêu đề comment.
- `apps/web/src/components/shell.tsx` (menu) và `apps/web/src/messages/vi.json`: chỉ thêm dòng, không sắp xếp lại.

## An toàn

- Repo là công khai: không commit `.env`, khoá, token hay tài liệu của bên thứ ba (`reports/sources/` đã bị bỏ qua).
- Chỉ commit hoặc push khi người dùng yêu cầu. Làm việc song song thì dùng worktree và nhánh riêng.

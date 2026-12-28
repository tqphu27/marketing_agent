# Đề xuất nâng giao diện và chuyển động (28/12/2026)

Trạng thái: **A1–A4 đã sửa ngày 28/12; phần còn lại là đề xuất.** Mục 2 mô tả hiện trạng trước khi sửa. Giữ kiểu kính đen trắng, không thêm thư viện cho đợt đầu.

## 0. Tóm tắt

Phần đáng làm nhất chưa phải là thêm hiệu ứng, mà là sửa mấy chỗ kiểu kính và chuyển động đang hỏng. Sau đó mới đến chat, điện thoại và chuyển cảnh.

**3 việc làm trước**

1. **Sửa 4 lỗi nhìn thấy được** (A1–A4): mất hiệu ứng mờ kính, menu tài khoản bị che, luật giảm chuyển động làm lệch phần tử, số đếm bị cắt trên điện thoại.
2. **Dọn màn chat** (B1–B2): mỗi lúc chỉ một nút đen, chừa thêm chỗ đọc trên điện thoại.
3. **Chuyển động có mục đích** (C1–C3): thẻ đổi trạng thái sau khi duyệt, tin mới hiện ra, khung chờ đúng hình màn.

## 1. Cách đã xem, và giới hạn

- Chạy máy chủ dev cục bộ, không mô hình, không việc nền. Xem khổ 1024×768, 1280×800 và 375×812; thử nhanh giao diện tối ở màn Nội dung.
- Tài khoản `thu-research@demo.test` gần như trống, nên phần có dữ liệu xem bằng `owner@demo.test` (dữ liệu seed).
- **Chưa xem:** các bước sau khi nhập email ở trang đăng ký (sẽ tạo tài khoản mới), Thư viện, Chi phí, Hồ sơ, Cài đặt, khu admin, trang gói khi có gói đang bán.
- **Chưa giả lập** `prefers-reduced-motion`; phần đó đọc từ CSS. Chưa đo FPS hay tương phản.

## 2. Hiện trạng từng màn

### Chung

| Chỗ yếu | Bằng chứng |
|---|---|
| Kính không mờ (ít nhất ở máy chủ dev) | Chrome 156: `backdropFilter` của thanh bên, cửa sổ, hộp thoại đều là `none`. CSS phát ra chỉ còn `-webkit-backdrop-filter`. Mở xem video ở Nội dung: lưới ảnh phía sau xuyên rõ qua chữ caption, khó đọc |
| Menu tài khoản bị cửa sổ che khi thanh bên thu gọn | Chỉ thấy khoảng 90px đầu của menu rộng 232px («Đăng x…»); bấm vào phần bị che thì trúng `<main>` |
| Khung chờ chung một kiểu | `Load` trong `components/ui.tsx`: 200ms đầu trống, sau đó ba khối xám cho mọi màn |
| Vào trang: hiệu ứng chồng hai lớp | `.page-enter` trồi 8px, các khối bên trong lại trồi thêm 6px lệch 40ms (`workspace.css`, dòng ~1466) |
| Tài liệu theme đã cũ một phần | `docs/ui-theme.md` mục 6 ghi «Không thêm đổ bóng», trong khi mục 1 và `theme.css` dùng bóng mềm |

### Trang chủ

- Màn đầu chỉ có chữ và một nút; không thấy sản phẩm trông thế nào cho tới khi cuộn.
- Ví dụ theo ngành (ba nút chọn) là phần tốt nhất, nhưng đổi ví dụ và mở câu hỏi thường gặp đều nhảy cứng.
- «Cách hoạt động» (5 ô) và 4 quy tắc credit đều là ô chữ cùng cỡ; trên điện thoại thành một cột dài (trang cao khoảng 4.900px).
- Bảng giá: lần tải đầu hiện 3 gói, lần sau hiện «chưa được công bố». Trang trong app báo không có gói đang bán, nên nhiều khả năng lần đầu là cache cũ. Cần kiểm tra lại trước khi mở bán.

### Đăng nhập, đăng ký

- Một ô email trên nền trắng phẳng, không dùng chất liệu kính như trong app; nửa dưới trống và có một đường kẻ lơ lửng.
- Chuyển từ bước email sang bước mã không có chuyển động (nhìn qua ảnh trước và sau).

### Chat

- Hai nút đen cùng lúc: «Nạp thêm» và «Lập kế hoạch tuần sau» ở hai thẻ liền nhau, trái quy tắc một nút chính.
- Đường kẻ dưới dòng «Bạn đang trò chuyện với trợ lý AI» chỉ chạy một phần bề ngang, nội dung cuộn chui dưới nó trông như lỗi.
- Thẻ đã đóng và thẻ đang chờ khác nhau rất nhẹ (chỉ nền).
- Điện thoại: header app, header chat, dòng thông báo AI, 4 chip xuống hai hàng, ô nhập và thanh tab chiếm khoảng 45% chiều cao. Tên thương hiệu bị cắt («Bếp Lá …»).
- Điện thoại, danh sách đoạn chat: số việc đang chờ bị cắt nửa ở mép phải.

### Kế hoạch

- Thẻ bài trong lịch tuần: ô ảnh gạch chéo chiếm khoảng 40% bề ngang, tiêu đề xuống 3–4 dòng, giờ và kênh bị cắt («06:30 · TikT…»).
- Đổi tuần, đổi Tuần/Tháng không có chuyển động chỉ hướng.

### Nội dung

- Màn đẹp nhất hiện nay. Lưới ảnh rõ, trạng thái đọc nhanh.
- «Duyệt», «Đăng», «Gửi clip», «Nhập số liệu» là chữ nhỏ 12px; vùng bấm nhỏ trên điện thoại.
- Mở xem một bài chỉ có hộp thoại hiện giữa màn, không nối với ảnh vừa bấm.
- Điện thoại: hàng tab xuống hai dòng.

### Kết quả

- Xem «Tất cả thương hiệu» chỉ có 4 ô số và một bảng, không có biểu đồ xu hướng.
- Điện thoại: bảng thành các khối lặp lại 5 nhãn cho mỗi thương hiệu, thương hiệu toàn số 0 vẫn chiếm cả khối.

### Chiến lược

- Thương hiệu chưa đủ hồ sơ: 7 mục «Chưa có», mỗi mục một nút «Sửa», trang dài mà không có gì để đọc.
- Bộ lọc thương hiệu nền đen đứng cạnh nút chính «Điền tiếp hồ sơ», hai thứ tranh nhau.

### Cần bạn làm

- Rõ ràng, hạn quá dùng đỏ đúng quy tắc. Chỉ thiếu phản hồi khi một việc xong (dòng nên thu lại thay vì biến mất).

### Trang gói (`/brand/billing/plans`)

- Đang xem «Tất cả thương hiệu»: trang gần như trống, chỉ có một câu yêu cầu chọn.
- Không có gói đang bán: một câu và nút «Liên hệ», không nói credit dùng làm gì hay còn bao nhiêu.

## 3. Mẫu tham khảo

Chỉ lấy cách bố trí; không chép ảnh, mã hay chữ của họ.

| Trang | Xem được gì | Áp cho | Link |
|---|---|---|---|
| Refero | Trang chủ liệt kê sẵn các loại mẫu; xem chi tiết cần đăng nhập, **không xem** | Chat (AI chat with sources), trạng thái rỗng có nút tạo, chọn gói | https://refero.design |
| Page Flows | Trang chủ; luồng onboarding và giá **không xem được** (trả phí hoặc trống) | Chưa dùng được | https://pageflows.com/web/flows/onboarding/ |
| ScreensDesign | Trang chủ và một số bản ghi; thư viện cần Pro | Trang gói: ghi rõ mốc hết dùng thử và ngày thu tiền **ngay trên** các gói | https://screensdesign.com/apps/cal-ai-calorie-tracker/?ts=208.566&vt=1&id=1739&av=3193 |
| Bento Grids | Gallery công khai, lọc Web Design và Animation | Trang chủ: ghép «Cách hoạt động» thành lưới ô to nhỏ có ảnh giao diện thật | https://bentogrids.com |
| Unsection | Trang tuyển chọn phần bảng giá | Bảng giá: 3 gói, công tắc đổi cách trả chỉ đổi số, làm nổi gói khuyên dùng, bảng so sánh ở dưới | https://unsection.com/curated/pricing-page-design |
| Typewolf | Danh sách font công khai; không thấy ghi chú tiếng Việt | **Giữ Inter** | https://www.typewolf.com/top-10-helvetica-alternatives |
| Phosphor | Toàn bộ bộ icon | Không đề xuất đổi: app đang dùng `lucide-react` ở nhiều file, đổi tốn công mà lợi ít | https://phosphoricons.com |
| Realtime Colors | Công cụ thử màu, có kiểm tra tương phản | Đo tương phản chữ mờ trên kính (việc còn nợ trong `ui-theme.md`) | https://realtimecolors.com/docs/contrast-checker (chưa mở) |
| Hoverstat.es | Kho site portfolio | Ít hợp với app làm việc; chỉ tham khảo hover ở trang chủ | https://hoverstat.es |

## 4. Danh sách việc (xếp theo tác động, rồi công sức)

Công sức: **S** vài dòng đến một file · **M** vài file · **L** đổi cấu trúc. Đường dẫn tính từ `apps/web/src/`. CSS mới thêm vào đúng mục hoặc section mới của `app/workspace.css`.

### A. Sửa lỗi

| # | Việc | Tác động | Sức | File |
|---|---|---|---|---|
| A1 ✅ | Trả lại hiệu ứng mờ: viết `-webkit-backdrop-filter` **trước**, `backdrop-filter` sau | Cao | S | `app/workspace.css` |
| A2 ✅ | Cho thanh bên nằm trên cửa sổ (`position` + `z-index`) để menu tài khoản không bị che | Cao | S | `app/workspace.css` |
| A3 ✅ | Bỏ `translate: none` / `scale: none` áp cho mọi phần tử; tắt chuyển động ở đúng `animation` và `transition` | Cao (người chọn giảm chuyển động) | S–M | `app/globals.css`, `app/workspace.css` |
| A4 ✅ | Số việc đang chờ không bị cắt ở danh sách chat điện thoại | Vừa | S | `app/workspace.css` |
| A5 | Đường kẻ dưới dòng thông báo AI chạy hết khung | Thấp | S | `app/workspace.css` (`.ai-disclosure`) |

Ghi chú A1: lỗi chỉ ở bản dev (viết dòng chuẩn trước thì bị bỏ). Đừng xoá dòng `-webkit-`: bản production không tự thêm lại. Đã build production, có đủ cả hai.

Ghi chú A3 (lỗi trước khi sửa): `globals.css` dòng 89 xoá mọi `translate`, kể cả loại dùng để căn vị trí: nút phát `.ai-thumb-play`, nhãn giờ `.cal-gutter span`, icon ô tìm kiếm ở admin.

Sau A1, xem lại tốc độ cuộn trên điện thoại rẻ tiền: đang có nhiều lớp mờ chồng nhau. Nếu giật thì chỉ giữ mờ ở menu, hộp thoại, header.

### B. Giao diện

| # | Việc | Tác động | Sức | File |
|---|---|---|---|---|
| B1 | Chat: chỉ thẻ đang chờ **mới nhất** có nút đen, thẻ cũ dùng nút viền | Cao | S–M | `features/assistant/cards.tsx`, `chat.tsx` |
| B2 | Chat điện thoại: chip thành một hàng cuộn ngang; vào đoạn chat thì ẩn header app | Cao | M | `app/workspace.css`, `components/shell.tsx` |
| B3 | Trang chủ: đặt một khung xem trước sản phẩm (dùng lại ví dụ đang có, ghi rõ «minh hoạ») ngay màn đầu; «Cách hoạt động» thành bento | Cao (chuyển đổi) | M | `features/landing/team-landing.tsx`, `examples.tsx`, `app/globals.css` |
| B4 | Lịch tuần: thu ô ảnh còn icon nhỏ khi chưa có ảnh; tiêu đề tối đa 2 dòng | Vừa | S | `features/assistant/plan.tsx`, `app/workspace.css` |
| B5 | Khung chờ theo hình màn (lịch, lưới ảnh, ô số, tin nhắn) | Vừa | M | `components/ui.tsx` và các màn gọi `Load` |
| B6 | Chiến lược khi trống: một khối «còn thiếu N câu» và danh sách mục thu gọn | Vừa | S–M | `features/brand/strategy-screen.tsx` |
| B7 | Điện thoại: tab Nội dung cuộn ngang; bảng Kết quả gọn lại (2 cột số mỗi thương hiệu); tăng vùng bấm của chữ hành động lên 40px | Vừa | S–M | `app/workspace.css`, `features/assistant/insights.tsx`, `media.tsx` |
| B8 | Đăng nhập, đăng ký: đặt form trong tấm kính trên nền dịu như trong app | Vừa | S | `features/auth.tsx`, `app/globals.css` |
| B9 | Trang gói: khi đang xem tất cả thì hiện luôn danh sách thương hiệu để bấm; hiện số credit còn lại | Thấp (hiện chưa bán) | S | `features/assistant/plans.tsx` |

## 5. Chuyển động

Dùng token đã có trong `theme.css`: `--dur-fast` 140ms, `--dur-base` 220ms, `--dur-slow` 320ms, `--ease-out`, `--ease-in`, `--ease-spring`. Quy tắc: chỉ chuyển `opacity` và `transform`/`translate` (trừ chiều cao khi thu gọn); vào chậm hơn ra; lò xo chỉ cho menu và dấu tích.

| # | Cái gì chuyển động | Thời lượng, easing | Khi giảm chuyển động | Sức · file (trong `apps/web/src/`) |
|---|---|---|---|---|
| C1 | Thẻ chat được xử lý: nội dung nút mờ đi, dấu tích hiện, thẻ thu chiều cao về dạng «đã xong» | 220ms `--ease-out`; dấu tích 220ms `--ease-spring` | Đổi ngay, chỉ mờ dần 140ms | M · `features/assistant/cards.tsx`, `app/workspace.css` |
| C2 | Tin nhắn mới (cả hai phía) trồi 6px và hiện dần; không áp cho lịch sử khi mở đoạn chat | 220ms `--ease-out` | Chỉ hiện dần | S–M · `features/assistant/chat.tsx` |
| C3 | Khung chờ → nội dung: mờ chéo | 140ms `--ease-out` | Giữ nguyên | S · `components/ui.tsx` |
| C4 | Vào trang: **chỉ một lớp** (cả trang trồi 6px), bỏ trồi riêng từng khối; khối chỉ lệch nhau ở Kết quả và trang chủ | 220ms `--ease-out` | Tắt | S · `app/workspace.css` |
| C5 | Việc trong «Cần bạn làm» xong: dòng mờ rồi khép chiều cao | 140ms mờ + 220ms khép, `--ease-in` | Biến mất ngay | M · `features/assistant/due.tsx`, `todos-page.tsx` |
| C6 | Nội dung: ảnh bấm vào phóng thành hộp xem (View Transitions) | 320ms `--ease-out` | Chỉ mờ 140ms | M · `features/assistant/media.tsx` |
| C7 | Lịch: đổi tuần thì lưới trượt 16px theo hướng bấm; vạch chọn Tuần/Tháng trượt | 220ms `--ease-out` | Chỉ mờ chéo | M · `features/assistant/plan.tsx` |
| C8 | Trang chủ: đổi ví dụ mờ chéo; câu hỏi thường gặp mở trơn; phần dưới màn đầu trồi 12px một lần khi cuộn tới | 220ms; cuộn tới 320ms `--ease-out` | Tắt hết | S–M · `features/landing/*`, `app/globals.css` |
| C9 | Đăng ký: bước email → mã trượt 8px (dùng lại `.wizard-step`) | 220ms `--ease-out` | Chỉ hiện dần | S · `features/auth.tsx` |
| C10 | Số ở Kết quả đếm lên | **Không nên làm**: số đang đếm là số chưa đúng, đọc chậm hơn | — | — |

Lưu ý: tin đang chảy chữ (SSE) không thêm hiệu ứng từng ký tự. Phần tử vừa vào bằng animation không được đứng ở `opacity: 0` khi tab ẩn.

## 6. Thư viện

**Không cần thêm gì cho A, B, C.**

- C6, C7: dùng `<ViewTransition>` của React, App Router của Next 16 hỗ trợ sẵn (xem `node_modules/next/dist/docs/01-app/02-guides/view-transitions.md`). Trình duyệt không hỗ trợ thì không chuyển động, app vẫn chạy.
- Thu chiều cao (C1, C5, C8): CSS `grid-template-rows: 0fr → 1fr`.
- Cuộn tới thì hiện (C8): `IntersectionObserver` vài dòng.
- Chỉ xét `motion` (Framer Motion) nếu sau này cần kéo thả bài trên lịch hay sắp xếp danh sách có chuyển động. Chưa cần.

## 7. Cần chủ repo đồng ý (khác ràng buộc hoặc quyết định đang có)

1. **Bộ lọc thương hiệu đang chọn không còn nền đen** (đổi thành viền đậm), để nút đen chỉ còn là nút chính. Đây là đảo lại quyết định 18/12/2026 ghi trong `docs/ui-theme.md`. Mình khuyên đổi.
2. **Hộp thoại có nhiều chữ dùng nền đặc** thay vì kính, kể cả sau khi sửa A1 (vài hộp thoại đã làm vậy). Khuyên đổi cho hộp xem bài.
3. **Bảng so sánh gói và công tắc trả theo năm** (mẫu Unsection): cần có gói năm trước, hiện chưa có.

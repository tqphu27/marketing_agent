# Giao diện: theme, bố cục và quy ước (cập nhật mục 18)

Tài liệu mô tả các thay đổi giao diện của `apps/web` và cách tuỳ chỉnh. Các giá trị màu và cỡ chữ ở đây phản ánh trạng thái hiện tại; spec gốc (mục 2–3: nền trắng, đơn sắc) không còn khớp.

## 1. Tóm tắt thay đổi

- **Từ 18/12/2026: kiểu kính, không còn thanh trên.** Màn rộng có hai tấm kính mờ bo 22px nổi trên nền dịu (`--canvas-tint` cùng hai quầng sáng): thanh bên ở trái và cửa sổ làm việc chiếm phần còn lại. Trong cửa sổ, các khối vẫn chia bằng đường kẻ; thẻ, bảng, menu, hộp thoại là kính với bo 16–18px và bóng mềm (`--shadow-soft`, `--shadow-float`).
- Mọi thứ không thuộc trang nằm trong thanh bên: tên sản phẩm và nút thu gọn ở trên; nút Trò chuyện / Làm việc (khu chủ quán); menu chia nhóm; dưới cùng là thẻ tài khoản, bấm vào mở menu Thông báo, Giao diện sáng/tối, Cài đặt, Đăng xuất. Thu gọn thì còn cột 104px, đủ cho hai nút chế độ nằm ngang. Tiêu đề trang hiện trong trang. Ở chế độ Trò chuyện, thanh bên hiện danh sách đoạn chat thay cho menu (gắn vào bằng `SidebarThreads` trong `components/page-actions.tsx`), còn khung chat phủ hết phần bên phải; Tổng quan mở thành menu dưới nút ở đầu khung chat. Admin có hai chế độ giống vậy (Trò chuyện = Quán của tôi). Ở các màn Làm việc, cửa sổ cao cố định bằng màn hình và trang cuộn bên trong nó (luôn thấy đủ bốn góc bo); tiêu đề đầu tiên của trang dính trên cùng, nền trong mờ nhạt dần ở mép dưới, không kẻ ngang. Bảng là một khung kính bo 16px, đầu bảng không tô nền.
- Máy tính bảng: header kính ở trên, thanh bên thu thành cột biểu tượng. Điện thoại: header kính và thanh tab kính ở dưới.
- Chuyển động: trang mới hiện dần và trồi lên 8px (`.page-enter`), các khối theo sau lệch nhau 40ms, menu bật ra với `--ease-spring`, nút và mục menu lún nhẹ khi bấm. `prefers-reduced-motion` tắt hết. Trình duyệt không có `backdrop-filter` thì kính thành nền đặc.
- Vẫn đen trắng: màu chỉ cho trạng thái và hạn. Font Inter, thang chữ 13px cho vùng nội dung.
- Tuỳ chỉnh giá trị (màu, cỡ chữ, bo góc, kích thước) ở `apps/web/src/app/theme.css`.

## Cách tổ chức CSS

| File | Vai trò |
|---|---|
| `app/theme.css` | Chỉ chứa token: màu sáng/tối, font, bo góc, cỡ chữ, kích thước bố cục |
| `app/globals.css` | Nền chung: landing, form, thành phần gốc |
| `app/workspace.css` | Giao diện brand, creator, admin; nạp sau globals nên thắng khi trùng độ ưu tiên |

`workspace.css` có mục lục ở đầu file: 1 nền và cửa sổ, 2 đầu/cuối thanh bên và nút chế độ, 3 sidebar, 4 cỡ chữ, 5 thẻ và bảng, 6 nút và ô nhập, 7 badge và biểu đồ, 8 riêng từng trang. Thêm quy tắc mới vào đúng mục, không thêm khối ghi đè ở cuối `globals.css`. Kính, bóng và chuyển động dùng chung nằm ở section "Theme kính toàn web" cuối `workspace.css`; token (`--glass*`, `--shadow-*`, `--radius-*`, `--blur`, `--dur-*`, `--ease-*`) ở `theme.css`. Thành phần `Section` (components/ui.tsx) render class `section-card`.

## 2. Đổi giao diện từ một chỗ

Sửa `apps/web/src/app/theme.css`. `globals.css` chỉ dùng lại các biến này.

| Nhóm | Biến | Ghi chú |
|---|---|---|
| Nền | `--bg`, `--bg-subtle`, `--surface`, `--border*`, `--hover`, `--pressed` | `--bg-subtle` dùng cho sidebar |
| Chữ | `--text`, `--text-secondary`, `--text-muted`, `--text-quiet` | giữ tương phản tối thiểu 4.5:1 cho chữ thường |
| Nút chính | `--primary`, `--primary-hover`, `--primary-pressed`, `--on-primary` | |
| Nhấn mạnh | `--accent` | gạch chân tab, checkbox, thanh tiến độ, mục sidebar đang chọn; đậm hơn `--primary` để dễ thấy trên nền sáng |
| Màu badge/biểu đồ | `--hue-gray/blue/teal/green/amber/orange/red/violet/indigo` | mỗi màu có bản sáng và bản tối |
| Hình khối | `--radius`, `--radius-lg` | |
| Chữ | `--fs-*`, `--lh-*`, `--fw-*` | body 13/20, small 12/18, h1 20/28, h2 14/22, mobile body 14/22 |
| Bố cục | `--sidebar-w` (248px), `--sidebar-w-collapsed` (68px), `--page-pad`, `--content-w` (1120px), `--page-gap`, `--row-pad` | |

Dark mode khai báo trong khối `:root[data-theme="dark"]` của cùng file.

Muốn đổi tông (ví dụ xanh dương): thay nhóm Nền, Nút chính, `--accent` ở cả bản sáng và tối, rồi xem lại tương phản.

## 3. Badge trạng thái

`StatusBadge` (`components/ui.tsx`) render `span.status-badge[data-status]`. Màu lấy từ khối "Status hues" ở cuối `globals.css`, ánh xạ trạng thái sang `--hue-*`:

| Màu | Trạng thái |
|---|---|
| Xám | Nháp, Đã huỷ, Đã từ chối, Bị thay, Đã bác |
| Tím | Chờ duyệt, Chờ xác minh |
| Vàng | Chờ thanh toán, Dự bị, Chờ chi, Đang giữ |
| Xanh dương | Đang tuyển, Được mời, Đang mở |
| Xanh ngọc | Đang chạy, Đang làm, Đã nhận |
| Cam | Tạm dừng, Cần sửa, Hạn chế, Đã cảnh báo |
| Chàm | Chờ đối soát, Chờ đăng, Đã đăng, Mới |
| Xanh lá | Hoàn tất, Đạt, Đã trả, Đã xử lý, Đã hoàn tiền, Hoạt động, Đã liên hệ |
| Đỏ | Quá hạn, Tranh chấp, Từ chối, Đã khoá, Hết hạn mời |

Trạng thái chưa khai báo dùng màu xám mặc định. Badge cũng dùng ở cột "Độ khẩn" của hàng chờ admin.

## 4. Biểu đồ và thanh tiến độ

Đặt màu bằng biến `--bar` trên phần tử, ví dụ `style={{ '--bar': 'var(--hue-teal)' }}`.

- Phễu chiến dịch: Đã mời xám, Đã nhận xanh dương, Đã nộp tím, Đã duyệt xanh ngọc, Đã đăng xanh lá.
- Xếp hạng lượt xem: xanh dương, xanh ngọc, tím theo thứ hạng.
- Tiến độ suất: xanh ngọc (`.campaign-progress-bar`, `.bar-colored`).
- Thanh `progress.accent-primary` dùng `--accent`.

## 5. Khung ứng dụng

- `AppShell` (`components/shell.tsx`) dùng cho cả ba khu vực. Điều hướng khai báo theo nhóm: `Record<Area, { label?: string; items: Item[] }[]>`; nhóm có `label` hiện tiêu đề nhỏ khi sidebar chưa thu gọn.
- Các lớp chính: `.sidebar-heading`, `.nav-group-label`, `.sidebar-account`, `.sidebar-user`, `.sidebar-actions`. Quy tắc áp cho `:is(.brand-shell, .admin-shell, .creator-shell)`.
- Header trên cùng chỉ hiện ở mobile (`lg:hidden`); thông báo ở sidebar và header dùng state riêng.
- Nút thao tác trong bảng admin dùng kiểu viền mảnh, nhỏ (`.admin-shell td .ui-button.ui-secondary`).

## 6. Quy ước khi viết CSS mới

- Không hard-code màu; dùng biến trong `theme.css`.
- Khối ghi đè nằm cuối `globals.css`; quy tắc đứng sau thắng khi cùng độ ưu tiên.
- Không thêm đổ bóng; phân tách bằng đường viền và màu nền.
- Kích thước chữ theo thang `--fs-*`, không đặt cỡ chữ cố định trong component.

## 7. Việc còn lại

- Chưa đo tương phản WCAG cho palette hiện tại (chữ xanh rêu trên nút pastel, chữ badge trên nền nhạt).
- Mobile của admin chưa rà.
- E2E Playwright chưa chạy vì chưa cài Chromium.
- Cập nhật spec gốc (mục 2–3) cho khớp.

## Bảng và phân trang (18/12/2026)

- `Table` (components/ui.tsx) tự vừa khung với phần còn lại của cửa sổ trên màn rộng: các dòng cuộn bên trong khung, đầu bảng dính, phần tiêu đề, tab và bộ lọc phía trên luôn thấy. Quá `pageSize` dòng (mặc định 25) thì tự chia trang.
- `Pagination` là component phân trang dùng chung (khoảng "1–25 / 60", nút trước/sau, số trang có dấu …). Danh sách phân trang ở API dùng nó trực tiếp; `Pager` trong `features/admin/records.tsx` giờ chỉ gọi lại `Pagination`.

## Tên, nút thanh bên, mục đang chọn (18/12/2026)

- Tên hiển thị lấy từ `APP_NAME` (`packages/shared/src/index.ts`), hiện là BriefFlock; sửa ở đó rồi build lại shared.
- Nút thu gọn thanh bên: ô bo 10px; khi thu gọn hiện logo, rê chuột hoặc focus thì đổi sang biểu tượng mở.
- Mục đang chọn (menu, đoạn chat): nền `--selected-bg` (chữ 9% trên nền sáng, 13% trên nền tối), chữ đậm, vạch 3px bên trái khi thanh bên mở rộng.
- Cửa sổ Làm việc và đầu trang dùng chung `--window-fill` (nền đặc cùng tông kính) để đầu trang che hẳn nội dung cuộn bên dưới.
- Nút "Thêm thương hiệu" ở đầu danh sách chat nền đen; bộ lọc thương hiệu viền đậm, đang chọn một thương hiệu thì nền đen (18/12/2026).

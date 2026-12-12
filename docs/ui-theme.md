# Giao diện: theme, bố cục và quy ước (cập nhật mục 18)

Tài liệu mô tả các thay đổi giao diện của `apps/web` và cách tuỳ chỉnh. Các giá trị màu và cỡ chữ ở đây phản ánh trạng thái hiện tại; spec gốc (mục 2–3: nền trắng, đơn sắc) không còn khớp.

## 1. Tóm tắt thay đổi

- Giao diện phẳng, không đổ bóng. Màn rộng là một cửa sổ trắng bo góc 16px nổi trên nền xám nhạt, mỗi khối nội dung là một thẻ có viền bo 12px (tham chiếu: Campaign Management Dashboard trên Contra).
- Khung sidebar cố định, vuông vắn, dùng chung cho brand, admin và creator: logo ở trên, điều hướng chia nhóm ở giữa, tài khoản và thao tác (thông báo, giao diện sáng/tối, đăng xuất) ở dưới. Trên mobile giữ header và thanh tab dưới.
- Palette trắng và xám lạnh, nút chính màu chàm, chữ xanh mực thay cho đen. Font Inter.
- Thang chữ nhỏ gọn cho vùng nội dung (13px), tập trung ở một chỗ.
- Badge trạng thái và biểu đồ có màu theo từng trạng thái.
- Thanh trên cùng chạy suốt chiều ngang và đường kẻ dưới nó cắt đường viền sidebar, chia trang thành 4 khung.
- Tuỳ chỉnh giá trị (màu, cỡ chữ, bo góc, kích thước) ở `apps/web/src/app/theme.css`.

## Cách tổ chức CSS

| File | Vai trò |
|---|---|
| `app/theme.css` | Chỉ chứa token: màu sáng/tối, font, bo góc, cỡ chữ, kích thước bố cục |
| `app/globals.css` | Nền chung: landing, form, thành phần gốc |
| `app/workspace.css` | Giao diện brand, creator, admin; nạp sau globals nên thắng khi trùng độ ưu tiên |

`workspace.css` có mục lục ở đầu file: 1 cửa sổ, 2 thanh trên, 3 sidebar, 4 cỡ chữ, 5 thẻ và bảng, 6 nút và ô nhập, 7 badge và biểu đồ, 8 riêng từng trang. Thêm quy tắc mới vào đúng mục, không thêm khối ghi đè ở cuối `globals.css`. Thành phần `Section` (components/ui.tsx) render class `section-card`.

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

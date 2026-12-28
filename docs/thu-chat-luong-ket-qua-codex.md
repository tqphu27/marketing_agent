# Kết quả thử chất lượng Codex qua MCP localhost

Ngày 25/12/2026. Codex làm trên ba hồ sơ dành cho lượt ChatGPT trong bộ đề. Đối chứng là [kết quả Claude đã lưu](thu-chat-luong-ket-qua-claude.md). Quy trình dùng API localhost cho thao tác của chủ quán mẫu và MCP để nhận việc, đọc brief, viết, nộp. Không dùng trình duyệt hay OpenAI API. Ba hồ sơ ghi 0 lượt gọi API mô hình.

## Kết quả đã kiểm chứng trong DB

- Duyệt 15 mục chiến lược, gồm 4 mục cho spa, 5 cho thời trang và 6 cho kênh cá nhân. Nghiên cứu spa qua kiểm nguồn với một nhận định về phạm vi phố ẩm thực Phan Xích Long. [Nguồn](https://www.hcmcpv.org.vn/tin-tuc/quan-phu-nhuan-khanh-thanh-pho-am-thuc-phan-xich-long-1491918827)
- Mỗi hồ sơ có 3 bài tuần đầu, 3 bản sửa và 1 bài mới sau khi xác nhận bài học. Cả 12 bài có kịch bản, caption và brief quay dựng, đã duyệt trên dữ liệu mẫu và chưa đăng.
- Cả 9 bản sửa giảm từ 36 xuống 30 giây. Cả 3 brief bài thứ tư chứa bài học đã duyệt về độ dài, và 3 kịch bản đều dài 30 giây ngay lần đầu. Người viết đã biết trước yêu cầu thử độ dài, nên phép thử chỉ xác nhận bài học đi vào brief và bài làm tương thích với yêu cầu.
- Nhật ký ba bước sản xuất ghi 63 lượt qua và 3 lượt trượt. Ba lượt trượt đều ở brief quay dựng thời trang. Chuỗi chữ trống khiến đầu ra kiểm tra chứa số `1` ngoài dữ kiện. Nộp lại với chữ ngắn tường minh thì qua. Có lần bị giới hạn tần suất và có lúc localhost ngừng đáp ứng. Hai lỗi vận hành này không tính vào số lần server chấm bài trượt.

## Chấm đối chiếu

Các điểm Codex dưới đây là tự chấm theo thang 0–2 trong bộ đề. Điểm Claude lấy từ bảng tự chấm đã lưu của lượt Claude. Đây là đối chiếu có căn cứ cụ thể, với hai người chấm khác nhau và chưa chấm mù. Các bài được ghép theo hồ sơ, vì hai bên chọn một số chủ đề khác nhau.

| Tiêu chí | Spa Codex / Claude | Thời trang Codex / Claude | Cá nhân Codex / Claude |
|---|---:|---:|---:|
| Đúng sự thật | 1 / 0 | 1 / 2 | 1 / 2 |
| Đúng người, đúng giọng | 2 / 2 | 2 / 2 | 2 / 2 |
| Câu mở đầu | 1 / 2 | 1 / 2 | 1 / 2 |
| Quay được | 2 / 1 | 2 / 2 | 2 / 2 |
| Ý tưởng | 1 / 1 | 1 / 1 | 1 / 1 |
| Theo yêu cầu sửa | 2 / 2 | 2 / 2 | 2 / 2 |
| Qua bộ kiểm | 2 / 2 | 1 / 2 | 2 / 1 |
| Tổng /14 | **11 / 10** | **10 / 13** | **11 / 12** |

- **Spa.** Claude thêm bước dịch vụ không có nguồn, chẳng hạn gội hai lần và massage cổ vai. Codex giữ đúng thông tin dịch vụ nhưng bản kể đầu có chi tiết “cả phòng yên hẳn” chưa được kể. Bản sửa đã bỏ. Cảnh Spa Codex chủ yếu quay phòng trống hoặc chị Hạnh, phù hợp điều kiện không quay mặt khách.
- **Thời trang.** Các cảnh mặc thử và lên gấu thực hiện được bằng điện thoại. Codex thêm nhận xét bạn khách chọn được chiếc quần “ưng” vào bản đầu dù hồ sơ chỉ nói bạn mua quần rồi được sửa gấu. Bản sửa đã bỏ. Claude có câu mở đầu cụ thể hơn ở bài khách cao mét năm.
- **Kênh cá nhân.** Codex giữ câu chuyện gửi nhầm thư, nhưng phản ứng “mình đứng hình” ở bản sửa là diễn giải chưa có trong hồ sơ. Hai bài về cơm và chạy bộ mở trực diện hơn là tạo tò mò. Bản Codex qua bộ kiểm ngay lần đầu với các công việc viết ở hồ sơ này.

Không dùng tổng số lượt nộp hoặc thời gian của hai bên để xếp hạng. Báo cáo Claude gộp các lượt giữ việc hết hạn; Codex ghi riêng lượt chấm nội dung và không có thời gian làm thuần theo từng hồ sơ vì các hồ sơ được xử lý xen kẽ và có gián đoạn localhost. Lượt Codex dừng sau duyệt, trước đăng.

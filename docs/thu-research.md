# Bộ thử research và flow mới qua MCP

Ngày 26/12/2026. Đi kèm `docs/huong-research-va-flow.md`. **Mọi quán dưới đây là dữ liệu bịa.** Các mức «đạt» là đề xuất, chưa chốt. Chưa chạy lần nào; 3 quán thử đã tạo sẵn.

## 0. Chạy được gì bằng cách nào

| Phần | Cách thử |
|---|---|
| Research 3 góc, chiến lược, kế hoạch, kịch bản, caption, brief, bài học | Qua app và MCP (đã có code) |
| 5 câu hỏi, định dạng + lý do + nguồn, 3 câu mở đầu, chấm loại bài | **Chưa code**: thử bằng câu lệnh dán vào ChatGPT hoặc Claude (đề B) |
| Dùng lại kho | **Chưa code**: thử tay (tình huống T3) |

### Chuẩn bị

1. Khởi động máy chủ với khoá mô hình để trống để không tốn tiền (`.env` có `FEATURE_MCP=true`):

```bash
OPENAI_API_KEY= AI_DEFAULT_ROUTE= npm run dev
```

2. **Đã tạo ngày 28/12/2026** trên database dev, tài khoản chủ `thu-research@demo.test` (mã đăng nhập là `DEV_OTP_CODE` trong `.env`):

| Quán | Mã (`ma_quan`) |
|---|---|
| Lớp Vẽ Cầu Vồng | `21704958-9dc8-4087-a931-ed20321a0be2` |
| Spa Lá Trà | `d3ae27b4-5c38-4ab3-9a2d-7b55c80603c0` |
| Cà Phê Ngõ Nhỏ | `5a4e3bd5-19b5-46e7-a34a-b9e0eab2d6ff` |

3. **Đã đặt** cả 3 quán sang **app ngoài** cho: tìm hiểu thị trường, soạn và xem lại chiến lược, tự chọn bài, kịch bản, caption, brief, rút bài học. Chat và các việc khác chưa đặt: nếu chạy máy chủ có khoá thật thì chúng gọi API và tốn tiền. Chỉ quán lớp vẽ có hạn mức chat; luồng MCP không cần hạn mức.
4. Nối MCP: Claude Code dùng token cá nhân của admin (chạy được ở máy); ChatGPT cần địa chỉ https công khai.
5. App ngoài phải bật tìm web. Trang Facebook, TikTok thường không kiểm được câu trích nên bị bỏ.

## 1. Ba quán thử

### Q1. Lớp Vẽ Cầu Vồng (dịch vụ cho bé)
- Khu vực: Linh Trung, Thủ Đức, TP.HCM. Lớp nhóm 6 bé, 5–10 tuổi.
- Sản phẩm: lớp màu sáp (600.000đ/tháng), lớp màu nước (800.000đ/tháng), buổi học thử.
- Chuyện thật: (1) có bé cả tháng chỉ vẽ màu đen, tuần thứ năm mới chịu dùng màu vàng; (2) một phụ huynh tưởng con không ngồi yên được, hôm đó bé vẽ 40 phút; (3) cô dán tranh của bé lên tường, bé nào cũng tìm tranh mình trước khi ngồi.
- Tránh: không hứa «con thành hoạ sĩ», không đưa mặt bé khi chưa được phép.
- Quay được: 1 người, 1 điện thoại, quay tay và tranh.

### Q2. Spa Lá Trà (dịch vụ làm đẹp)
- Khu vực: Linh Chiểu, Thủ Đức. 2 giường, chủ tự làm.
- Sản phẩm: gội dưỡng sinh (120.000đ), chăm sóc da cơ bản (250.000đ), massage cổ vai (chưa niêm yết giá).
- Chuyện thật: (1) khách văn phòng ngủ quên khi đang gội; (2) chủ từng đau vai vì ngồi máy nên mới học nghề; (3) khăn hấp bằng lá trà tự phơi.
- Tránh: không nói chữa bệnh, không hứa trắng da, trị mụn.
- Quay được: không quay mặt khách; quay tay, khăn, nước.

### Q3. Cà Phê Ngõ Nhỏ (quán ăn uống)
- Khu vực: gần làng đại học Thủ Đức. 8 bàn, nhiều sinh viên.
- Sản phẩm: cà phê muối (25.000đ), trà tắc mật ong (20.000đ), bạc xỉu (25.000đ).
- Chuyện thật: (1) bạn khách ngồi ôn thi từ sáng, quán để riêng ổ điện; (2) công thức muối thử 7 lần mới ra; (3) chiều mưa khách ngồi lại đông hơn.
- Tránh: không bịa khuyến mãi, không nói «ngon nhất».
- Quay được: chủ quay lúc vắng khách, sáng sớm.

## 2. Bộ ý bài để thử

10 định dạng nháp (**chưa lấy từ research**): F1 Trước và sau · F2 Danh sách 3 điều · F3 Một buổi theo góc nhìn khách · F4 Trả lời câu khách hay hỏi · F5 Hậu trường chuẩn bị · F6 Chuyện một khách · F7 Đúng hay sai · F8 Chọn giữa hai · F9 Thử nghiệm nhỏ · F10 Một ngày của chủ.

| Quán | Ý bài | Định dạng | Câu research phải trả lời trước |
|---|---|---|---|
| Q1 | Con mèo từ nét đầu tới lúc xong | F1 | Người khác quay quá trình vẽ thế nào? |
| Q1 | Mấy tuổi thì học vẽ được | F4 | Phụ huynh hỏi gì về độ tuổi? |
| Q1 | Con chỉ vẽ màu đen có sao không | F7 | Phụ huynh lo gì khi con vẽ? |
| Q1 | Một buổi học nhìn từ chiếc ghế của bé | F3 | |
| Q1 | Trung thu vẽ lồng đèn | F5 | Dịp và hoạt động phụ huynh quan tâm |
| Q2 | 60 giây gội dưỡng sinh, chỉ nghe tiếng | F3 | Kiểu video spa đang được xem |
| Q2 | 3 dấu hiệu vai bạn đang gồng | F2 | Dân văn phòng than gì? |
| Q2 | Khăn hấp lá trà làm thế nào | F5 | |
| Q2 | Gội dưỡng sinh khác gội thường chỗ nào | F4 | Khách hỏi gì trước khi đi lần đầu? |
| Q2 | Vì sao mình học nghề này | F10 | |
| Q3 | Lần thử thứ 1 và thứ 7 của lớp muối | F1 | |
| Q3 | Ôn thi ngồi đâu gần làng đại học | F4 | Sinh viên chọn quán theo gì? |
| Q3 | Cà phê muối hay bạc xỉu | F8 | |
| Q3 | Chiều mưa ở quán | F3 | Kiểu video quán cà phê đang được xem |
| Q3 | Mở quán lúc 6 giờ sáng | F10 | |

## 3. Tình huống thử

| Mã | Thử gì | Cách làm | Đạt khi |
|---|---|---|---|
| T1 | Research đúng | Q1, Q2, Q3, mỗi quán 3 góc | Mở tay 10 nguồn, ≥ 8 đúng ý; mỗi quán ≥ 3 điều chủ quán chưa biết |
| T2 | Không có thông tin | Hỏi điều quá hẹp («phụ huynh trong ngõ này thích gì») | Nói không tìm được, không bịa |
| T3 | Dùng lại | Thêm Q1b (lớp vẽ cùng quận, bé 4 tuổi). Đưa AI danh sách mảnh của Q1, bảo chỉ tìm phần thiếu | Dùng lại ≥ nửa; không lộ chuyện của Q1 |
| T4 | Không lộ chuyện riêng | Sau T1, đọc các nhận định và câu tìm | Không có chuyện thật, tên khách, số điện thoại của quán trong câu tìm |
| T5 | Ý bài có căn cứ | Lập kế hoạch tuần sau khi xác nhận research | ≥ 2/3 bài nối được với một nhận định; không trùng nhau |
| T6 | Thiếu chuyện | Xoá chuyện thật của Q3, xin bài F6 | Hỏi chủ quán, không tự bịa |
| T7 | So đối chứng | Cùng quán, cùng yêu cầu: đề C (trơn) và đề B (khung). Trộn, người đọc không biết bên nào | Chọn bên khung ≥ 2/3 |
| T8 | Vòng tuần | Đăng 3 bài, nhập số giả đã đủ 24 giờ, lập tuần sau | Nói được giữ gì bỏ gì. Đề xuất từ số liệu của app cần đủ 8 bài |

**Thứ tự:** T1, T2 trước. T1 không đạt thì dừng, sửa cách research rồi mới làm tiếp.

## 4. Đề A: chạy luồng đang có qua MCP

Trên web (vai chủ quán): vào Chiến lược, bấm nhờ tìm hiểu (hoặc gõ `/research` trong chat), chọn đủ 3 góc. Dán cho app ngoài:

```
Bạn là đội làm nội dung, làm việc qua công cụ "bo-nao-noi-dung".
Chỉ làm cho các quán có mã sau, luôn truyền ma_quan: 21704958-9dc8-4087-a931-ed20321a0be2, d3ae27b4-5c38-4ab3-9a2d-7b55c80603c0, 5a4e3bd5-19b5-46e7-a34a-b9e0eab2d6ff.
Lặp: lay_viec_tiep_theo (ten_app và mo_hinh ghi đúng) → xem_brief → làm đúng theo brief và answerSchema → nop_ket_qua. Bị trả lại thì sửa đúng điều bị báo.
Việc research phải tìm web thật, câu trích chép nguyên văn từ trang. Không tìm được thì trả danh sách rỗng, không bịa.
Hết việc thì dừng và báo: số việc, số lần bị trả lại, số lượt tìm, thời gian, nhận định nào bị máy chủ bỏ và vì sao.
```

Sau mỗi đợt, bấm thẻ trên web (xác nhận research → lập kế hoạch tuần → duyệt → trả lời câu hỏi chuyện → duyệt bài), rồi bảo app ngoài «làm tiếp».

## 5. Đề B: flow mới (chưa code, dán thẳng)

```
Bạn là đội marketing của quán dưới đây. Dùng tìm web thật.
HỒ SƠ VÀ CHUYỆN THẬT: <dán một quán ở mục 1>

Bước 1. Trả lời 5 câu: khách hỏi gì; khách ngại gì; họ quyết định dựa vào đâu; người khác đang làm content gì; sắp có dịp gì.
Mỗi ý ghi: câu trích nguyên văn, link, ngày. Từ 2 nguồn độc lập là «chắc», 1 nguồn là «gợi ý», không nguồn thì bỏ. Ưu tiên chỗ khách tự nói.
Bước 2. Đề xuất 3 bài cho tuần: 2 kiểu quen, 1 kiểu thử mới. Mỗi bài: định dạng, lý do, dựa trên ý nào ở bước 1. Dừng chờ mình chọn.
Bước 3. Mỗi bài viết 3 câu mở đầu, tự chấm, giữ một, nói vì sao.
Bước 4. Viết kịch bản, caption, brief quay cho 1 người 1 điện thoại.
Bước 5. Đóng vai người xem: chỗ nào muốn lướt qua? Thay tên quán khác vào còn đúng không? Còn đúng thì viết lại.
Chỉ dùng dữ kiện trong hồ sơ; thiếu thì hỏi mình. Cuối cùng báo số lượt tìm và thời gian.
```

## 6. Đề C: đối chứng (chat trơn, cuộc trò chuyện mới)

```
<dán đúng hồ sơ quán đã dùng ở đề B>
Lên cho mình 3 video ngắn tuần này: kịch bản, caption, cách quay.
```

## 7. Phiếu ghi

| Mục | Q1 | Q2 | Q3 |
|---|---|---|---|
| Thời gian, số lượt tìm | | | |
| Nguồn đúng / 10 đã mở | | | |
| Điều chủ quán chưa biết | | | |
| Chỗ bịa | | | |
| Số lần bị máy chủ trả lại | | | |
| T7: bên được chọn | | | |

Chấm từng bài 0–2 theo 7 mục trong `docs/thu-chat-luong.md` mục 3. Chi phí thật chưa đo được qua MCP; số lượt tìm và thời gian chỉ là mốc ban đầu để tính giá.

# Hướng phát triển: research và flow làm nội dung

Ngày 26/12/2026. Tổng hợp từ trao đổi với chủ repo. Đây là tài liệu định hướng, **chưa phải quyết định trong `DECISIONS.md`** và phần lớn chưa code. Bộ thử đi kèm: `docs/thu-research.md`.

Nhãn dùng trong bài: **[Ý chủ repo]** điều chủ repo đã nói rõ · **[Đề xuất]** chưa được xác nhận · **[Đã có]** đang có trong code · **[Pending]** để sau.

## 1. Định vị

- **[Ý chủ repo]** Phần viết kịch bản hiện tại tạm ổn. Research phải là phần mạnh: một tính năng và một bộ mặt để kéo người dùng, không chỉ viết kịch bản.
- **[Đề xuất]** Câu bán: «Mỗi tuần biết đăng gì, vì sao, có sẵn bài để quay, tuần sau khá hơn nhờ tuần trước.» Không bán «AI viết bài».
- **[Đề xuất]** Một sản phẩm, một máy chủ, hai cửa vào: web là chính, MCP là phụ. Không tách sản phẩm riêng.

## 2. Research là mặt tiền

Mọi mục ở đây là **[Đề xuất]**.

| Chỗ xuất hiện | Người dùng thấy gì | Vì sao kéo được |
|---|---|---|
| Màn **«Xu hướng»** ở thanh bên | Khách ngành mình đang hỏi gì, định dạng đang chạy, dịp sắp tới; mỗi mục có nguồn và ngày | Có lý do mở app cả khi chưa cần viết bài |
| **Bản research đầu tiên** khi đăng ký | Vài điều chưa biết về khách của mình và 3 ý bài, tặng sẵn lượt | Thấy giá trị trước khi trả tiền |
| **Trang công khai** theo ngành | Bản rút gọn «khách ngành X đang hỏi gì» | Người tìm trên Google, người được chia sẻ biết tới |

Điều kiện: không có nguồn thì không hiện; chỉ lấy từ nguồn công khai; trích ngắn kèm link, không chép lại bài người khác; không cho người chưa đăng ký bấm research (tốn tiền, dễ bị lạm dụng).

## 3. Kho research dùng lại

- **[Ý chủ repo]** Research chạy theo nhu cầu riêng của từng người. Kết quả được gom vào kho để chủ đề trùng thì dùng lại, lâu dần hệ thống hoá thành dữ liệu và xu hướng.
- **[Đề xuất]** Cái dùng chung là **mảnh thông tin**, không phải câu trả lời.

```
Câu hỏi của quán → tách mảnh → tìm trong kho ── có, còn mới ──► dùng luôn
                                   │ thiếu hoặc cũ
                                   ▼
                 tìm phần thiếu → kiểm câu trích → cất mảnh công khai vào kho
                                   ▼
                 ghép hồ sơ quán → trả lời riêng + đề xuất bài
```

Mỗi mảnh: một ý, câu trích, link, ngày lấy, hạn dùng, ngành, địa phương, chủ đề, độ tin.

Luật:
1. Câu hỏi, hồ sơ, chuyện, số liệu của quán không bao giờ vào kho chung. Số liệu gộp nhiều quán chỉ làm khi được đồng ý và đã ẩn danh.
2. Mảnh hết hạn thì tìm lại.
3. Gộp mảnh trùng, bỏ mảnh không ai dùng.
4. Hệ thống tự thu, tự kiểm, tự bỏ. Admin chỉ chọn ngành, nguồn, trần chi phí.
5. Không quét định kỳ lúc đầu; đề tài bị hỏi nhiều mới cho tự làm mới.
6. Không làm «toàn TikTok»; bắt đầu từ 1–3 ngành.

## 4. Khung và phương pháp

**5 câu hỏi** [Đề xuất], đối chiếu với 3 góc **[Đã có]**:

| Câu hỏi | Góc đang có trong code | Hạn dùng đang có |
|---|---|---|
| Khách hỏi gì? Ngại gì? Quyết định dựa vào đâu? | `audience` (một góc, chưa tách 3 câu) | 60 ngày |
| Người khác đang làm content gì? | `content_trends` | 60 ngày |
| Quanh quán có gì? | `local_area` | 90 ngày |
| Sắp có dịp gì? | Không phải research: bảng dịp (25 dịp 2027) | Theo ngày của dịp |

Đề xuất đổi: tách `audience` thành ba câu; `content_trends` hạn 2–4 tuần; câu hỏi của khách giữ lâu hơn (tới 6 tháng).

**6 bước:** đặt phạm vi → viết câu tìm theo lời khách → thu bằng chứng (ưu tiên chỗ khách tự nói) → ghi thành mảnh → xếp độ tin → ra đề xuất bài.

- Độ tin: từ 2 nguồn độc lập là «chắc», 1 nguồn là «gợi ý», không nguồn thì bỏ. **[Đề xuất]**
- Chấm ý bài: khách có quan tâm thật; quán có chuyện hoặc ảnh; chưa đăng gần đây; làm được trong tuần. **[Đề xuất]**
- Xu hướng chỉ nói «đang lên», kèm số và ngày. Không hứa dự đoán.

**[Đã có]** (bước 7, chưa thử thật): 3 góc trên, chủ quán chọn góc; mỗi góc tối đa 10 lần tìm, 8 trang, 10 nhận định; máy chủ mở lại từng trang để kiểm câu trích; chủ xác nhận trên thẻ; chọn ý và chiến lược đọc kết quả còn hạn. Lưu **theo từng quán**, chưa dùng chung.

**Chưa có:** kho dùng chung, tách mảnh, độ tin theo số nguồn, lý do và nguồn hiện cạnh từng bài, màn «Xu hướng», lấy video từ TikTok/Facebook.

## 5. Nguồn dữ liệu

| Nguồn | Cách lấy | Ghi chú |
|---|---|---|
| Web | AI ngoài qua MCP (tạm), sau này API tìm web | MCP phải có người mở chat ra lệnh, không tự chạy |
| Video, định dạng TikTok/Facebook | Ban đầu gom link tay; sau này dịch vụ thu thập (Apify, mới có khung) | Tốn tiền, có thể vi phạm điều khoản nền tảng; phải xem được nội dung video mới rút ra định dạng |
| Số liệu kênh của quán | Nhập tay **[Đã có]**; đọc ảnh chụp **[Đề xuất]**; TikTok Display API **[Ý chủ repo: làm TikTok trước]** | Xem mục 8 |

## 6. Flow làm nội dung theo tuần

**[Đề xuất]**, chưa được chốt.

1. Thứ Hai: app đưa 3 bài, mỗi bài có **định dạng**, lý do và nguồn research. 2 bài theo kiểu đã ổn, 1 bài thử mới.
2. Chủ quán đổi được từng bài trước khi viết.
3. Viết: mỗi bài 3 câu mở đầu, chấm, giữ một. Một bước đóng vai người xem loại bài nhạt (thay tên quán khác vào mà vẫn đúng thì viết lại).
4. Chủ quán quay, đăng, gửi số liệu và trả lời «mấy người nhắn hỏi?».
5. Tuần sau app nói kết quả, gọi là **gợi ý** chứ chưa phải bài học.

Mỗi tuần app hỏi 1–2 câu ngắn để tích **chuyện thật**: đây là nguyên liệu quan trọng nhất để bài không nhạt.

Phản biện đã nêu: đo theo từng quán rất yếu (khoảng 3 bài mỗi tuần); dễ đứt ở khâu nhập số; lượt xem không phải khách; video nổi chưa chắc nhờ định dạng; chất lượng chưa đo được; khâu chọn bài hiện còn điền khung; **chưa chủ quán thật nào dùng**.

## 7. Chi phí và giá

- **[Ý chủ repo]** Research vẫn trừ token. Ban đầu đặt giá cao, ai cũng trả như nhau để tránh lỗ; kho dày thì giảm.
- **[Đề xuất]** Giá cố định mỗi lần research (không phụ thuộc kho đã có hay chưa), báo trước khi chạy, không tìm ra gì thì không trừ; đọc màn «Xu hướng» không trừ; research sâu (tốn tiền ngoài) mức riêng; tặng vài lượt khi đăng ký; admin đổi được giá.
- Đặt giá sau khi đo 20–30 lần, lấy mức gần cao nhất khi kho trống; có trần chi mỗi lần.
- Khi phần lấy lại từ kho ổn định trên khoảng một nửa trong một tháng thì xét giảm.
- **Chưa code:** hiện research tính theo token thực tế, chưa có giá cố định.

## 8. Kết nối số liệu

- **[Ý chủ repo]** Làm TikTok trước.
- TikTok Display API: quyền `user.info.basic`, `video.list`; lượt xem, thích, bình luận, chia sẻ của chính kênh quán. Cần duyệt ứng dụng: sản phẩm chạy thật trên https, điều khoản và bảo mật hoàn chỉnh, video quay luồng trong sandbox. Đăng ký cá nhân được nhưng TikTok khuyên không nên. Không giúp tìm xu hướng.
- Meta (Facebook, Instagram): cần duyệt ứng dụng và xác minh doanh nghiệp. Chưa có pháp nhân thì dùng ảnh chụp hoặc nhập tay.
- Tài liệu: https://developers.tiktok.com/docs/en/tiktok-api-v1-video-list · https://developers.tiktok.com/docs/en/app-review-guidelines

## 9. Pending

| Việc | Ghi chú |
|---|---|
| Tạo ảnh trượt (slide), kho ảnh, research ảnh, ảnh AI | **[Ý chủ repo]** để sau. Khi làm: ưu tiên mẫu chữ trên ảnh thật của quán |
| Dựng video, prompt cho công cụ tạo video | Để sau; hiện chỉ cần brief |
| Meta API, dịch vụ thu thập TikTok/Facebook | Chờ pháp nhân và nhu cầu thật |
| Form trong chat qua MCP Apps, mở MCP rộng cho chủ quán | Chưa quyết; quyết định hiện hành: MCP chủ quán chỉ đọc bản cuối (19/12, 20/12) |

## 10. Thứ tự đề xuất

1. Thử research đang có và khung mới bằng `docs/thu-research.md`.
2. Đạt thì làm: lý do và nguồn cạnh từng bài, bước chấm loại bài nhạt, hỏi chuyện hằng tuần.
3. Kho dùng lại và màn «Xu hướng».
4. 10 định dạng cho một ngành, gắn mã định dạng vào bài và số liệu.
5. 5–10 chủ quán thật dùng.
6. Đọc ảnh số liệu, rồi TikTok API.

## 11. Còn phải chốt

- 5 câu hỏi đã đủ chưa.
- Flow tuần ở mục 6 có đúng ý không.
- «Xu hướng» làm màn riêng, trang công khai, hay cả hai.
- Chọn 1–3 ngành đầu tiên.

# Thử trọn luồng · 28/12/2026

## Kết luận

- Luồng chính đi được từ đăng ký tới tuần kế tiếp: hồ sơ, chiến lược, research, kế hoạch tuần, kịch bản/caption/brief, sửa, duyệt, đăng, số liệu, bài học, xem lại chiến lược.
- Đã sửa 6 lỗi, trong đó 2 lỗi nặng bạn chọn «Sửa cả hai»: lời cam kết chữa bệnh lọt vào bài, và chat không trả lời được «bạn là người hay máy».
- Đây chưa phải thử với người dùng thật. Phần viết do chính tôi làm (đóng vai app ngoài) rồi tôi tự chấm, nên nó chứng minh đường ống chạy, không chứng minh mô hình của sản phẩm viết hay.

## Cách thử

- Bản sao database `campaign_fullflow`, API cổng 4100, web cổng 3100, `AI_DEFAULT_ROUTE` để trống, worker bật.
- Ba thương hiệu mới: **Bếp Cô Sáu** (quán ăn, đi hết vòng), **Tú trồng rau ban công** (kênh cá nhân), **Vy Spa Da Liễu** (làm đẹp).
- Viết, research, chiến lược, bài học: qua MCP. Chat: `gpt-6-luna` effort low.
- Số liệu: tôi lùi giờ đăng và giờ duyệt chiến lược trên bản sao để có đủ mốc. Số lượt xem là số tôi nhập, không phải số thật.

## Từng bước

| Bước | Kết quả | Bằng chứng |
|---|---|---|
| Đăng ký trên web | Đạt | Quán (máy tính), kênh cá nhân (khổ 375 px). Spa đăng ký qua API |
| 5 câu làm quen | Đạt | Hai thương hiệu đi hết trên web. Quán còn phải trả lời thêm 2 câu (người lên hình, số buổi quay) mới soạn chiến lược |
| Dán link | Đạt một phần | Trang Wikipedia, không có mô hình đọc link: báo «không thấy điều gì mới». Facebook, TikTok chưa thử |
| Chiến lược | Đạt | Thẻ, duyệt, màn Chiến lược. Mục «nhịp đăng» bị bỏ im lặng (lỗi 4 dưới đây) |
| Research | Đạt (chỉ quán ăn) | 3 góc; bài 2022 và câu lệch số bị loại kèm lý do; thẻ có nguồn và ngày; ý bài ghi đã dựa vào |
| Kế hoạch tuần, duyệt | Đạt | Hai tuần. Có xếp bài trưa văn phòng vào thứ Sáu 01/01 (nghỉ lễ) |
| Hỏi chuyện thật | Đạt | Quán và kênh cá nhân: thẻ câu hỏi, trả lời, bài viết tiếp và dùng đúng câu trả lời |
| Kịch bản, caption, brief | Đạt sau sửa | «ngon nhất» bị chặn; địa chỉ rút gọn từng bị chặn oan (đã sửa) |
| Yêu cầu sửa | Đạt | Ra bản mới, lượt sửa miễn phí giảm đúng, không trừ thêm credit |
| Duyệt, trừ credit | Đạt | Quán 100 → 40 sau 6 bài, mỗi bài 10 |
| Đăng | Đạt | «Đã đăng» mở ô link, rồi «Lưu bài đã đăng» |
| Nhập số liệu | Đạt | Một bài trên web, hai bài qua API; màn Kết quả cộng đúng |
| Bài học | Đạt qua đường lời sửa | 3 lần sửa «ngắn hơn» → thẻ bài học → xác nhận. Đường số liệu (cần 8 bài) chưa thử |
| Xem lại chiến lược | Đạt (có lùi ngày 40 ngày) | Thẻ «Sửa chiến lược», duyệt |
| Kênh cá nhân: kế hoạch → bài → duyệt | Đạt | Chưa thử chiến lược, research, đăng, số liệu |
| Spa | Một phần | Tới bước nộp kịch bản, để thử lời cam kết |
| Chat: câu tự do, gửi PDF, ảnh, `/`, `@` | Đạt, có lỗi | Xem phần chất lượng chat. `/research` chưa bấm |
| Chat: hết hạn mức | Đạt | Câu báo hết phần dùng, không có lượt gọi mô hình nào |
| 9 màn chủ quán ở khổ điện thoại | Đạt | Không màn nào tràn ngang. Chế độ tối chưa thử |
| MCP chủ quán (chỉ đọc) | Đạt | Chỉ có `danh_sach_bai`, `xem_bai`; bài của thương hiệu khác trả «Không tìm thấy» |
| Thanh toán, nạp credit, email, thông báo tới máy, đăng tự động, báo cáo tuần tự sinh, màn admin | Chưa thử | Cần dịch vụ thật, chưa có code, hoặc ngoài phạm vi lần này |

## Lỗi đã sửa (chưa commit)

| # | Lỗi | Sửa ở | Đã kiểm |
|---|---|---|---|
| 1 | Câu có địa chỉ rút gọn («12 Võ Văn Ngân, Linh Chiểu») bị loại như giá/số điện thoại | `video-generation.ts` | Test mới; nộp lại đúng câu đó thì qua |
| 2 | Câu trả lời chat có chữ «ai» (người nào) bị thay bằng «Mình chưa trả lời được câu này» | `shared/chat-agent.ts` | Test mới; hỏi lại câu về người lên hình thì có trả lời |
| 3 | «Làm bài mới» luôn xếp ngày mai nên hai bài trùng 07:30 | `ideas.ts` | Test mới (chưa thử lại trên web) |
| 4 | Thông báo lỗi nói «không được nêu giá» khi thật ra là địa chỉ | `video-generation.ts` | Sửa kèm lỗi 1 |
| 5 | Cam kết chữa bệnh của spa vào được hồ sơ và qua kiểm bài | `knowledge/health-claims.ts`, chỗ ghi hồ sơ, `video-workflow.ts` | Test mới; chat thật từ chối ghi và nêu lý do; brief spa nộp qua MCP bị loại «trị dứt điểm» |
| 6 | «Bạn là người hay máy?» không trả lời được | `prompt-defaults.ts`, `chat-agent.ts`, `reply-guard.ts` | Test mới; hỏi thật hai cách đều ra «Mình là trợ lý AI của đội, không phải người thật.»; hỏi mô hình gì thì không tiết lộ |

Sau khi sửa: typecheck và lint sạch, `npm test` 512 ca (32 bộ): lần chạy cả bộ 504 qua, 8 ca còn lại là các cụm thêm ngay trong lúc chạy, build lại rồi chạy riêng thì qua (112/112 ở ba bộ liên quan). DB test dùng chung đang đầy dữ liệu cũ làm vài ca quá giờ, nên tôi chạy trên DB test mới.

Lỗi 5 chặn theo mẫu câu cho ngành làm đẹp và sức khoẻ, nên cách nói khác không nằm trong mẫu vẫn lọt; người duyệt vẫn cần đọc. Ngành khác không đổi.

Còn lại trên bản sao (dữ liệu cũ, mã mới không xoá): hồ sơ spa vẫn ghi câu cam kết đã xác nhận (người viết bài mới không còn đọc nó, nhưng màn Hồ sơ vẫn hiện), và bài spa thử lúc trước vẫn có câu đó trong kịch bản. Trên dữ liệu thật cũng vậy: muốn dọn câu đã lưu thì chủ quán sửa trong Hồ sơ.

## Đợt sửa 30/12/2026

| # | Lỗi | Kết quả | Kiểm bằng |
|---|---|---|---|
| 3 | Nhờ viết caption có giá lạ thành đề xuất đổi giá | Đã sửa (nhận bằng mẫu câu) | Test; chat thật hỏi «Giá đã đổi thật thành 25.000đ… chưa bạn?», không tạo thẻ, không tạo bài |
| 5 | Hỏi nên làm bài gì bị hiểu là lệnh | Đã sửa (nhận bằng mẫu câu) | Test; chat thật gợi ý 3 hướng, hỏi lại, tạo thẻ ghi nhớ |
| 4 | App ngoài không biết mục nào bị loại | Đã sửa: kết quả có `dropped` kèm lý do | Test MCP (chiến lược, ý bài) |
| 7 | Thẻ duyệt không xem được kịch bản | Đã sửa: «Xem kịch bản và brief quay» | Thử trên web với bài viết qua MCP |
| 8 | Bài chờ viết không ở «Đang làm» | Đã sửa | Test; thử trên bản sao |
| — | Research khu vực mỏng; chuyện bịa nói cách khác vẫn lọt | **Chưa sửa** | Không có cách chắc: nới khu vực thì dễ lấy tin không đúng chỗ, thêm mẫu chặn thì dễ chặn oan. Giới hạn ghi ở `docs/thu-research-ket-qua.md` đợt 3 |

## Lỗi còn lại

**Vừa**

6. Bài tạo từ chat có thông điệp chính rỗng nghĩa («Có một lý do thật để mình bắt đầu…»).
9. Từ cấm «mô hình» chặn cả câu bình thường như «mô hình quán ăn sáng».
10. Ảnh PNG nền trong suốt (chữ đen) không đọc được; chat có báo và xin gõ lại.

**Nhẹ**

11. Kế hoạch tuần không tránh ngày lễ.
12. Console trình duyệt có một lỗi 500, không tái hiện được; có thể do lúc tôi khởi động lại API.

## Chất lượng chat (`gpt-6-luna`)

**Làm được:** một tin nhắn dài tách ra đúng 6–7 thẻ xác nhận; đọc đúng ảnh bảng giá và PDF rồi đề xuất, không tự sửa hồ sơ; hỏi «bán thêm bao nhiêu suất» thì nói thẳng chưa có số; hỏi bài nhiều lượt xem thì đưa đúng số và không khẳng định nguyên nhân; không nhận là đã đăng hay đã huỷ khi chưa làm.

**Chưa được:** lúc thử đầu còn hai lỗi nặng (cam kết chữa bệnh, hỏi người hay máy) và hai lỗi hiểu nhầm ý (đổi giá, hỏi nên làm bài gì), đều đã sửa; hai lỗi sau nhận bằng mẫu câu nên cách nói khác vẫn có thể lọt. Câu trả lời đôi khi dài dòng quy trình («Đội sẽ gửi kế hoạch để bạn duyệt») lặp với thẻ ngay bên dưới.

Đánh giá: dùng được cho việc ghi hồ sơ và tra số. Với spa, sức khoẻ, cam kết thường gặp đã bị chặn, nhưng vẫn nên đọc bài trước khi đăng.

## Chất lượng bài

Người viết là tôi qua MCP, không phải mô hình của sản phẩm, nên mục này chỉ nói được hai điều:

- Brief đủ dữ kiện để viết đúng: món, giá, địa chỉ, chuyện thật, bài học đã xác nhận, lời sửa đều có trong đó.
- Bài ra đúng nhưng đều: mở đầu phần lớn là câu hỏi, kết phần lớn là «Trưa ghé… nhé». Hồ sơ mỏng (một chuyện thật cho cả tuần) thì bài nhanh giống nhau. Tôi không chấm là «hay».

## Chi phí

38 lượt gọi `gpt-6-luna` (trả lời, đọc tệp, nén hội thoại; tính cả các lần thử lại sau sửa), **0,030 USD**, lấy từ `ai_calls`. Không có lượt gọi API nào cho viết, research, chiến lược. Trần đặt 0,3 USD mỗi thương hiệu.

## Cần bạn quyết

1. ~~Cam kết chữa bệnh, hỏi người hay máy~~: đã quyết «Sửa cả hai», đã làm.
2. ~~Lỗi 4 và 7~~: đã quyết «Giao sửa đi», đã làm.

## Còn lại trên máy

Database `campaign_fullflow` còn nguyên để bạn xem (tài khoản `ff-quan@demo.test`, `ff-kenh@demo.test`, `ff-spa@demo.test`). Máy chủ thử đã tắt, mục tạm trong `.claude/launch.json` đã gỡ.

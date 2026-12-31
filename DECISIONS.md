# Quyết định triển khai

- Khi địa chỉ đã xác nhận OTP chưa có tài khoản, API cấp mã đăng ký ngẫu nhiên, dùng một lần và có cùng thời hạn với OTP. Đăng ký chủ thương hiệu tạo tổ chức và tư cách thành viên. Đăng ký người sáng tạo tạo hồ sơ nháp.
- Phiên tồn tại mặc định 14 ngày. OTP giới hạn mặc định 5 yêu cầu mỗi địa chỉ trong 15 phút. Cả hai giá trị cấu hình được qua môi trường.
- Chuẩn hoá email về chữ thường. Số điện thoại di động Việt Nam có đầu `+84` hoặc `0084` được chuẩn hoá về đầu `0`.
- Adapter OTP ghi nhận việc gửi bằng request ID. Người thử lấy mã từ `DEV_OTP_CODE`, tránh ghi mã và địa chỉ liên hệ vào nhật ký.
- Nhãn quảng cáo sẽ được kiểm ở đầu caption cho cả API và giao diện. Hai phần của spec mô tả vị trí theo mức chặt khác nhau, nên áp dụng cách viết chặt hơn.
- Mỗi tài khoản thương hiệu dùng một tổ chức trong MVP. Chủ thương hiệu thêm thành viên qua email. Tài khoản thành viên xác nhận OTP khi đăng nhập lần đầu.
- Nháp cho phép để trống chi nhánh, thời gian hoặc gói việc. Gửi duyệt yêu cầu đầy đủ các trường. Khi nhân bản, giữ cấu hình gói việc và brief, đặt lại thời gian chiến dịch để người dùng chọn lịch mới.
- Tiền dùng số nguyên VND trong PostgreSQL. Backend làm tròn phí đến đồng gần nhất và giới hạn tổng ở phạm vi số nguyên an toàn của JSON. Phí được chốt khi gửi chiến dịch duyệt.
- Khi chiến dịch bị huỷ, giữ ngân sách cho công việc đã đăng và tạo yêu cầu hoàn phần còn lại. Công việc chưa đăng chưa có mức bồi hoàn. Tài chính ghi mã tham chiếu trong bước xác nhận.
- Bản xem trước chi trả có chữ ký, gắn với tài khoản xác nhận và phiên bản từng khoản. Thời gian hiệu lực có thể cấu hình qua `PAYOUT_CONFIRM_TTL_MINUTES`.
- Với vai trò nội bộ, đổi vai trò áp dụng cho tài khoản nội bộ. Chủ và thành viên thương hiệu được cấp quyền trong quy trình tạo tổ chức hoặc thêm thành viên.
- Số liệu báo cáo dùng mốc cao nhất đã nộp của từng bài. Chi phí sử dụng khoản đã ghi nhận chi trả. Ngày giờ trong báo cáo CSV xuất ISO 8601, và giao diện hiển thị giờ Việt Nam.
- Liên hệ tư vấn dùng giới hạn tần suất theo IP trong tiến trình API local. Xác minh creator trong bản thử yêu cầu hồ sơ kênh và chấp nhận điều khoản, sau đó chuyển hàng chờ vận hành.
- Khi vận hành xác nhận bài đã gỡ, hệ thống mở tranh chấp và giữ khoản chi trong lúc xử lý. Việc quan sát bài đã gỡ thực hiện thủ công vì MVP dùng dữ liệu người dùng nộp.
- Sau khi hết hạn lời mời, người đã vào dự bị vẫn có thể được nâng suất cho tới hạn của gói việc.
- Trang công khai hiển thị khung minh hoạ từ `GET /showcase`. Endpoint chỉ đọc chiến dịch seed được đánh dấu demo và các bản nháp seed đã định danh. Ảnh minh hoạ được tạo cho dữ liệu demo.
- Cột Phụ trách trong hàng chờ dùng tên đội Vận hành. Bản hiện tại chưa có phân công từng ngoại lệ cho từng người.
- Tin nhắn brand và creator là phần mở rộng ngoài mục 0-18. Mỗi công việc có một luồng trao đổi, mở khi creator đã nhận việc và đóng khi công việc bị bỏ. Chỉ creator sở hữu công việc và thành viên thương hiệu sở hữu chiến dịch được đọc và gửi; người khác nhận 404. Giao diện lấy tin mới theo chu kỳ 8 giây, chưa có đẩy thời gian thực hay đính kèm. Số tin chưa đọc theo từng người dùng (bảng task_message_reads), hiển thị bằng huy hiệu ở danh sách và menu thay cho thông báo chuông.
- Giai đoạn đội marketing AI: phần chợ creator ẩn bằng cờ FEATURE_CREATOR_MARKET (mặc định false), cùng FEATURE_MCP, FEATURE_AUTO_PUBLISH, FEATURE_VIDEO_GEN. Không xoá code, bảng hay migration. API: AccessGuard trả 404 mã feature_disabled trước khi xác thực cho các route trong apps/api/src/core/features.ts (creator, chat, showcase, disputes, brand chiến dịch/duyệt bài/báo cáo/tổng quan, admin hàng chờ/xác minh/tranh chấp/chi trả/chiến dịch). Job và cron của creator không đăng ký (chỉ giữ notifications và cleanup). Web: biến NEXT_PUBLIC_FEATURE_CREATOR_MARKET lấy từ cùng cờ, MarketGate trả 404, menu và trang chủ công khai ẩn mục creator, đăng ký chỉ còn thương hiệu. Test hiện có chạy với cờ bật; test mới feature-flags kiểm tra cờ tắt. Trang /brand tạm là trang giữ chỗ cho đến khi dựng khung chat.
- Bước 2 của spec đội marketing AI (khung chat): module assistant (apps/api/src/modules/assistant), bảng chat_messages và action_cards, trang /brand là khung chat cùng danh sách Cần bạn làm khi cờ chợ creator tắt. Phản hồi của hệ thống hiện là câu cố định gửi theo SSE, vòng lặp mô hình thật làm ở các bước sau. Thẻ chỉ xử lý một lần (cập nhật có điều kiện theo trạng thái pending), hết hạn sau CARD_TTL_HOURS. Chưa làm: menu đính kèm, thanh tab dưới cho điện thoại, dòng tiến độ job, trần token chat. Dữ liệu demo của thẻ nằm trong DB và gắn is_demo.
- Chat đội marketing AI ghi người gửi (chat_messages.author_id) và người bấm thẻ (action_cards.acted_by_id) để thành viên cùng brand thấy ai làm gì. Tin gửi kèm clientId; gửi lại cùng clientId dùng lại tin và câu trả lời đã lưu, không nhân đôi. Thêm bảng credit_ledger (mục 8.6) và GET /brands/:id/billing; số dư là balance_after của dòng mới nhất. Hiện mới có dòng nạp demo 300 credit cho Bếp Lá Mơ, chưa có giữ/trừ/trả.
- Thẻ hành động kiểm tra dữ liệu của nút chính theo từng loại (cardActionDataSchemas trong packages/shared/src/assistant.ts), cả ở web lẫn API: link quán (tối đa 5, phải là http/https), câu trả lời, số liệu (lượt xem bắt buộc, ô trống đọc là 0, gắn nhãn Khách nhập), link bài đã đăng (tuỳ chọn), số credit nạp (50-5.000). Yêu cầu sửa của hồ sơ, kế hoạch, nội dung bắt buộc ghi chú. Nạp credit qua thẻ ghi một dòng topup vào credit_ledger trong cùng giao dịch, khoá pg_advisory_xact_lock theo brand, giả lập không thu tiền. Gửi clip tắt cho đến khi có Thư viện; tải ảnh chụp số liệu để sau. Seed đặt lại toàn bộ thẻ demo (is_demo) mỗi lần chạy.
- Chat đội marketing AI tải tăng dần: lần đầu lấy 50 tin mới nhất (hasOlder), mỗi lần poll gửi after=syncedAt và chỉ nhận tin mới cùng thẻ đổi trạng thái (theo action_cards.updated_at, có chỉ mục), lùi 5 giây để không sót bản ghi commit muộn, web gộp theo id. Tin cũ hơn tải bằng before= khi cuộn lên hoặc bấm Xem tin cũ hơn; bấm một việc cũ trong Cần bạn làm sẽ tải lùi tối đa 10 trang để tìm thẻ. Đọc không còn ghi DB: thẻ quá hạn được báo là expired ngay khi đọc, còn việc ghi trạng thái chạy bằng job assistant.card_expire mỗi phút (hàng đợi lõi, chạy cả khi tắt chợ creator).
- Màn Thương hiệu cho ops/admin (/admin/brands, trang mặc định khi tắt chợ creator): một truy vấn SQL tính cho mọi brand số việc đang chờ, quá hạn (theo dueAt), thẻ hết hạn 7 ngày, số dư, lần hoạt động gần nhất của chính quán (tin nhắn hoặc bấm thẻ), rồi lọc, sắp xếp theo mức cần chú ý và phân trang ngay trong DB. Cờ: quá hạn, hết hạn 7 ngày, số dư thấp (đang có thẻ nạp credit, hoặc đã từng có sổ credit và dưới 50), không hoạt động 7 ngày khi còn việc chờ. Trang chi tiết dùng lại chat ở chế độ chỉ đọc (thẻ không có nút, không ô soạn tin), danh sách việc và sổ credit. Mở trang chi tiết ghi một dòng audit brand/conversation_viewed, tối đa một lần mỗi người mỗi quán trong 10 phút.
- Giao diện thương hiệu theo spec 2.1-2.4: sidebar 220px đủ mục (Chat, Cần bạn làm, Kế hoạch, Nội dung, Thư viện, Kết quả, Chi phí, Cài đặt); tablet 640-1023px sidebar thu thành thanh icon; điện thoại có thanh tab dưới (Chat, Việc, Nội dung, Kết quả, Khác mở menu), ô soạn tin nằm ngay trên thanh tab. Kế hoạch, Nội dung, Thư viện, Kết quả hiện trạng thái rỗng thật vì chưa có bảng dữ liệu (bước 4-8); Chi phí đọc sổ credit. Chat: tin liền nhau cùng người trong 5 phút chỉ ghi giờ một lần, chữ 14px, thẻ chờ xử lý có viền đậm hơn và vạch tiêu đề, thẻ đã xong nền nhạt; thanh chặng là bước có số; số dư chuyển sang cột phải trên desktop; Cần bạn làm chia nhóm Quá hạn, Hôm nay, Sắp tới, Chưa có hạn theo ngày giờ Việt Nam. Ghi chú nạp credit không còn lộ mã thẻ.
- Kế hoạch, bài đăng, số liệu, bài học (spec 7): thêm bảng plans, plan_items, contents, content_metrics, brand_lessons. Bảng số liệu tên content_metrics vì base đã có metric_snapshot của creator. Tuần tính từ thứ Hai theo giờ Việt Nam. Trạng thái bài hiện theo spec 3 (Nháp, Đang làm, Chờ duyệt, Đã duyệt, Đã đăng) suy ra từ kế hoạch, mục và content. Lượt xem và tương tác lấy theo mốc đo gần nhất của mỗi bài; credit đã dùng là charge trừ refund trong khoảng. Thẻ publish_pack và metrics_request mang contentId: bấm Đã đăng thì ghi bài đã đăng và link, gửi số liệu thì ghi đè đúng mốc (một dòng mỗi mốc). Bài học: chỉ quán xoá, ops chỉ xem. Seed tạo 3 tuần (trước, này, sau) theo ngày chạy seed, sổ credit khớp các bài đã làm, và các thẻ demo lấy số từ cùng dữ liệu này.
- Media demo và trình bày trực quan: thêm bảng library_items, content_assets, và caption/hashtags/checks trên contents; file lưu qua bảng files có sẵn. Link file ký với hạn làm tròn 10 phút để giữ nguyên giữa các lần tải lại (trình duyệt cache được), và endpoint tải file trả Range (206) để video tua được. Video, ảnh bìa và ảnh demo dựng bằng apps/api/scripts/demo-media.sh từ ảnh trong apps/web/public/demo, lưu trong apps/api/prisma/demo-media để seed không cần ffmpeg; thay ảnh thật rồi chạy lại script là đổi toàn bộ. Seed: 8 tuần lịch sử, mỗi bài có file, 11 mục thư viện, 4 bài học, sổ credit có hoàn tiền. Thẻ asset_review và publish_pack phát video ngay trong thẻ (ảnh bìa và nút play lớn, bấm mới tải video); weekly_report có cột lượt xem theo ngày; plan_review là lưới ngày kèm thanh credit; asset_request là khung storyboard. Kết quả: so với kỳ trước, cột lượt xem từng bài, thanh theo kênh và theo loại, sparkline 4 mốc. Biểu đồ một chuỗi số dùng màu mực, không thêm màu. Sửa lỗi cũ: .header-icon { position: relative } đè lên nút đóng của mọi hộp thoại.
- Bố cục chat v2: chat và cột phải là hai khung có viền riêng. Chat có thanh tiêu đề (tên quán, nút bước, số dư credit dẫn tới Chi phí); thanh 5 bước ở đầu chat (spec 2.1) gộp thành một nút 'Bước 1/5 · Hồ sơ', bấm mới mở danh sách bước kèm mô tả, vì một dãy 5 bước cố định chiếm chỗ mà ít khi cần xem. Tin nhắn chữ 15px, cột đọc rộng tối đa 780px, tin của đội có avatar và tên ở đầu mỗi lượt, ngày là dòng kẻ ngang. Số dư chỉ còn ở tiêu đề, bỏ khỏi cột phải. Điện thoại: chat tràn viền, tiêu đề rút gọn.
- Bảng bên phải của chat (Tuần này, Cần bạn làm) đóng/mở bằng nút ở góc phải header, như ngăn phải của ứng dụng desktop. Desktop: thu bảng về 0 có chuyển động, nhớ lựa chọn trong localStorage (campaign-brand-panel), bảng có thanh tiêu đề 'Tổng quan' với nút ẩn. Dưới 1024px (spec 2.1 bỏ bảng phải): cùng nút đó mở bảng thành ngăn kéo bên phải (tablet) hoặc tấm trượt từ dưới (điện thoại), tự đóng khi bấm một việc. Trang đặt nút lên header qua components/page-actions.tsx (portal vào chỗ data-page-actions trong shell).
- Màn Kế hoạch thành lịch thật (features/assistant/plan.tsx): xem Tuần là lưới giờ kiểu lịch, có cột giờ bên trái, 7 cột ngày, bài đặt đúng giờ đăng, bài sát giờ nhau xếp cạnh nhau, có vạch giờ hiện tại; xem Tháng là lưới 7 cột, mỗi ngày tối đa 3 bài rồi '+n bài nữa', bấm ngày để sang tuần đó. Tháng lấy dữ liệu bằng cách gọi API tuần cho từng tuần trong tháng (dùng chung cache với xem tuần), không thêm endpoint. Điện thoại: tuần thành danh sách theo ngày, tháng chỉ hiện chấm. Bấm bài mở hộp chi tiết. Thanh tóm tắt đếm bài theo trạng thái và kiêm chú giải màu. Viền trái của thẻ bài dùng màu trạng thái (được phép theo quy ước: màu chỉ cho trạng thái).
- Màn Kế hoạch bỏ khối tiêu đề trang (thanh trên đã có chữ 'Kế hoạch'; tiêu đề chỉ hiện trên tablet/điện thoại) và gộp điều hướng, tên tháng, chú giải trạng thái, credit, nút Tuần/Tháng vào một hàng. Nút 'Hôm nay' chỉ hiện khi đang xem tuần/tháng khác. Đầu cột ngày một dòng ('T2 7'), bỏ dãy 'Các tuần có kế hoạch' vì đã có xem tháng.
- Tiêu đề trang gọn cho mọi màn thương hiệu (Kế hoạch, Nội dung, Thư viện, Kết quả, Chi phí, Cần bạn làm): PageHeader có thêm compact. Trên desktop tên trang đã có ở thanh trên nên tiêu đề lớn và dòng mô tả bị bỏ (h1 vẫn còn cho trình đọc màn hình); dưới 1024px hiện một dòng tiêu đề 20px. Màn bắt đầu ngay bằng hàng lọc hoặc nội dung.

## 2026-12-12 · Sửa luồng video P0 sau khi rà soát

- Mỗi quán vẫn chỉ có một kế hoạch mỗi tuần. Ý tưởng mới trong tuần được thêm vào kế hoạch sẵn có thành một mục chờ duyệt riêng; việc duyệt tính theo từng mục, kế hoạch tuần chuyển sang "Đã duyệt" khi không còn mục nào chờ.
- Câu chuyện của chủ quán được kiểm ngay lúc nhận: nếu có giá, số điện thoại hoặc địa chỉ thì trả lại để kể lại, chưa lưu. Bộ lọc dùng ranh giới chữ Unicode và bỏ qua "đường 50%" (mức đường của đồ uống). Thẻ hỏi chuyện là ô nhiều dòng, tối đa 1.000 ký tự.
- Bộ nội dung chờ nạp credit có hạn chờ bằng hạn chờ câu chuyện (`VIDEO_MATERIAL_TTL_HOURS`, mặc định 7 ngày) và thẻ nạp sống đúng bằng hạn đó. Mọi lần nạp đều đánh thức các bộ đang chờ. Hết hạn thì dừng, báo trong chat, mục kế hoạch chuyển "Đã huỷ", không trừ credit.
- Bài ở trạng thái chờ kiểm tra có lối ra: `POST /api/v1/job-runs/:id/retry` chỉ dành cho ops/admin, ghi audit. Chạy lại job kịch bản sẽ dựng lại cả caption và brief quay/dựng. Chưa có màn hình cho việc này.

## 2026-12-12 · Màn quy trình nội dung cho admin (Job Inspector bản đầu)

- Chỉ ops/admin xem được. Trang chi tiết quán có mục "Quy trình nội dung": mỗi ý tưởng là một dải 6 bước (Kế hoạch → Chủ quán duyệt → Kịch bản → Caption → Brief quay/dựng → Trừ credit), bước nào đang dừng có lý do và hạn chờ.
- Bấm một bước mở bảng bên: các lần chạy và kết quả kiểm tra, đầu vào đã dùng (bản chụp ngữ cảnh), đầu ra, chuỗi bước cha con, phiên bản prompt/playbook, credit, thao tác của nhân viên. Nút "Chạy lại bước này" chỉ hiện khi bước đang chờ kiểm tra.
- Trang /admin/runs là hàng đợi chung mọi quán, lọc "Cần kiểm tra" / "Chờ chủ quán" / "Tất cả", cũ nhất lên đầu.
- Chỉ đọc, trừ nút chạy lại. Không sửa đầu ra, không thay chủ quán trả lời. Bước chưa qua kiểm tra lần nào thì chưa có bản chụp đầu vào để xem, vì hiện chỉ lưu bản chụp cùng đầu ra.

## 2026-12-13 · Bộ não và kho kiến thức (bước 1 và 2)

- Trang /admin/brain vẽ cả vòng làm nội dung thành 8 khối có số liệu thật: Kiến thức → Dữ kiện quán → Các bước làm bài → Kiểm tra → Duyệt và trừ credit → Nội dung → Số liệu → Bài học. Khối nào mới làm một phần thì ghi rõ phần chưa có (judge giọng văn, bộ bài mẫu, lấy số tự động, bài học thành kiến thức).
- Bảng `knowledge_items` theo báo cáo mục 7 và 8.5: `scope` là `system`, `industry:<mã>`, `sub_industry:<mã>` hoặc `brand:<id>`; `key` giữ nguyên qua các phiên bản; mỗi key trong một tầng có tối đa một bản đang dùng và một bản nháp (chỉ mục duy nhất có điều kiện). Payload kiểm bằng Zod theo `kind`, sai thì không lưu.
- Gộp tầng: trong cùng key, bản `locked` ở tầng rộng nhất thắng; nếu không có thì bản `override` hẹp nhất thắng; bản `additive` luôn áp dụng. Lọc theo loại kênh (`brands.channel_type`, cá nhân hoặc quán) trước khi gộp. Thêm `brands.sub_industry` (chưa có màn sửa).
- Playbook F&B viết cứng trong `video-generation.ts` được chuyển thành ba mục đã phát hành ngay trong migration: khung `story_video.script` và câu hỏi `story_video.question` ở tầng Ngành fnb, luật `ads.no-superlatives` (khoá) ở tầng Hệ thống. Nội dung sinh ra giống hệt trước.
- Job đọc kiến thức đã gộp, lưu vào bản chụp ngữ cảnh và vào `job_runs.knowledge_refs`; `playbook_version` thành `story_video.script@vN`. Caption, brief và lần kiểm tra lại lúc gửi bộ nội dung dùng đúng phiên bản kịch bản đã dùng, nên phát hành bản mới giữa chừng không làm hỏng bài đang làm. Thiếu khung hoặc câu hỏi thì bước dừng ở "Chờ kiểm tra" với lý do Kiến thức.
- Cụm từ bị cấm trong luật được kiểm ở kịch bản, caption, brief và ngay lúc chủ quán gửi câu chuyện.
- Ops và admin thêm, sửa, nhập hàng loạt (JSON, tất cả hoặc không) ở dạng bản nháp; chỉ admin phát hành và lưu trữ. Không phát hành được khung có giá, số điện thoại, địa chỉ viết thẳng (phải dùng ô `{price}`, `{address}`) hoặc có cụm từ bị cấm. Quay lại bản cũ là "Dùng lại phiên bản này" rồi phát hành. Mục quy trình đang đọc không lưu trữ được, chỉ thay bằng bản mới. Mọi thao tác ghi audit `knowledge_item`.
- Các loại tiêu chí chấm, bài mẫu, nguyên tắc, công thức concept đã lưu được nhưng chưa bước nào đọc; màn hình ghi rõ "Chưa bước nào đọc". Chưa có phiên bản prompt, bộ bài mẫu để thử trước khi phát hành, và lệnh nạp YAML (báo cáo 8.8).

## 2026-12-13 · Nhật ký quy trình (giai đoạn 1 của trang quan sát)

- Theo báo cáo `reports/Giao diện quan sát pipeline agent.md`: phải có dữ liệu trước rồi mới vẽ được "đang tắc ở đâu, bao lâu". pg-boss 10 chuyển job đã xong sang archive sau 12 giờ và xoá sau 7 ngày, nên lịch sử phải nằm trong bảng của ứng dụng.
- `pipeline_events` (chỉ thêm, không sửa): mỗi lần job đổi trạng thái và mỗi thao tác trên bài, gồm chủ quán duyệt kế hoạch, gửi hoặc dừng câu chuyện, duyệt bộ nội dung; trừ credit; nhân viên cho chạy lại; bỏ caption/brief cũ khi viết lại kịch bản. Ghi trong cùng transaction với thay đổi. Mỗi dòng có bước trên sơ đồ (`step`), người làm (hệ thống, chủ quán, nhân viên) và chi tiết. Không có khoá ngoại tới `job_runs`, để job bị xoá khi viết lại vẫn còn lịch sử.
- `job_attempts`: mỗi lần chạy một bước, gồm giờ bắt đầu và kết thúc, kết quả (đạt, trượt, thiếu chất liệu, lỗi hệ thống), luật trượt, mã ngữ cảnh, prompt và các phiên bản kiến thức đã đọc. Lần chạy bị lỗi rồi rollback cũng được ghi riêng, job vẫn ở hàng đợi để pg-boss thử lại.
- `job_runs.state_entered_at` và `attempt_count`. Mọi đổi trạng thái đi qua một hàm `transition()`. Hàm này từ chối bước chuyển không có trong `allowedTransitions` (định nghĩa ở `@campaign/shared`), chỉ chuyển nếu job còn ở trạng thái đã đọc, rồi ghi sự kiện.
- Việc chờ ở cổng credit của job kịch bản được ghi vào bước "Gom bộ và trừ credit", không vào bước Kịch bản, để sơ đồ đếm đúng chỗ.
- Dữ liệu cũ được ghi bù trong migration: lúc tạo và trạng thái lúc cập nhật cuối của từng job, cùng các lần kiểm tra cũ, có đánh dấu "ghi bù từ dữ liệu cũ".
- Xem được ở bảng chi tiết bước, mục "Dòng thời gian của bài" (`GET /api/v1/admin/ideas/:id/timeline`, chỉ ops/admin): mỗi dòng có thời gian ở trạng thái đó, thời gian chạy và người làm. Hàng đợi /admin/runs hiện "Ở trạng thái này" thay cho giờ cập nhật.
- Chưa làm (giai đoạn sau): sơ đồ Đang chạy, bộ quét luật cảnh báo, bảng `pipeline_alerts`, đối soát credit.

## 2026-12-13 · Bộ não chế độ Đang chạy và cảnh báo (giai đoạn 2)

- /admin/brain mở mặc định ở tab "Đang chạy". Tám khối số liệu 30 ngày chuyển sang tab "Tổng quan 30 ngày". Chọn quán ở góc trên thì sơ đồ, cảnh báo và danh sách chờ lâu nhất lọc theo quán đó. Phạm vi và tab được lưu trên URL (`?brand=`, `?mode=`). Trang tự làm mới mỗi 30 giây.
- Dải sức khoẻ có 4 ô: cảnh báo cần xử lý ngay, hàng đợi làm nội dung (số việc chờ, việc chờ lâu nhất, số đang chạy, đọc từ `pgboss.job`), toàn vẹn credit, bộ quét cảnh báo. Ô chỉ đổi màu khi có vấn đề. Bộ quét quá 5 phút không chạy thì ô của nó đỏ, vì lúc đó các cảnh báo khác không còn đáng tin.
- Sơ đồ có 7 bước cố định: Kế hoạch → Chủ quán duyệt kế hoạch → Kịch bản → Caption và Brief (hai làn song song) → Gom bộ và trừ credit → Chủ quán duyệt bộ nội dung → Kết quả 30 ngày. Mỗi ô ghi số bài đang ở đó, chia theo đang chờ ai (hệ thống, chủ quán, nhân viên), kèm bài lâu nhất. Ô chỉ có viền vàng hoặc đỏ khi có cảnh báo chưa ai nhận. Bấm ô để xem danh sách bài, bấm bài để xem chi tiết bước và dòng thời gian.
- Job kịch bản đã lưu bản nháp mà còn mở, hoặc đang chờ credit, được tính vào ô "Gom bộ và trừ credit".
- Bộ quét chạy mỗi phút trên hàng đợi `assistant.pipeline_sweep`. Có 13 luật trong `pipelineAlertRules` (`@campaign/shared`), mỗi luật kèm một câu hướng dẫn xử lý.
  - **Cần xử lý ngay:** trừ hai lần, trừ mà chưa có bộ nội dung, giao bộ mà không trừ, số dư lệch sổ, hàng đợi đứng, pg-boss không còn được bảo trì, bước "đang chạy" mà không còn trong hàng đợi, quá hạn chờ mà hệ thống chưa dừng bài.
  - **Cần theo dõi:** chờ nhân viên quá 24 giờ, kế hoạch chờ duyệt quá 48 giờ, chờ câu chuyện còn dưới 24 giờ, chờ credit quá 24 giờ, một bước lỗi hệ thống từ 3 lần.
  - Chủ quán trả lời chậm không bao giờ bị tính là "cần xử lý ngay".
- Bảng `pipeline_alerts`: mỗi luật và đối tượng chỉ có một cảnh báo còn hiệu lực (chỉ mục duy nhất có điều kiện trên `dedup_key`). Cảnh báo tự chuyển "resolved" khi lỗi hết. "Đã nhận" (ops/admin, ghi audit `pipeline_alert`) giữ cảnh báo trong danh sách, làm mờ, không tô màu ô nữa. Mỗi lần quét ghi một dòng `pipeline_sweeps`, giữ 7 ngày.
- Các ngưỡng (15 phút ân hạn, 24 và 48 giờ) là điểm khởi đầu theo báo cáo, chưa có dữ liệu thật để hiệu chỉnh. Chưa gửi thông báo ra ngoài trang (email, chat). Chưa có chế độ Thiết kế, luật tỉ lệ trượt theo phiên bản kiến thức, xu hướng có mốc phát hành, biểu đồ tuổi bài.

## 2026-12-13 · Bộ não chế độ Thiết kế (giai đoạn 3, phần bản thiết kế)

- Tab "Thiết kế" trên /admin/brain dùng cùng sơ đồ 7 bước với tab "Đang chạy". Chọn một bước để xem: mục đích, đọc gì (kèm phiên bản kiến thức đang dùng, bấm để mở trong kho), làm ra gì, các lớp kiểm tra theo đúng thứ tự chạy, bảng rẽ nhánh (khi nào, đi đâu, ai quyết, bao nhiêu bài đi nhánh đó trong 30 ngày), ai can thiệp, phần còn thiếu. Chọn một quán thì kiến thức hiển thị là bản quán đó đang dùng.
- Bản thiết kế nằm ở `pipelineBlueprint` (`packages/shared/src/blueprint.ts`), không vẽ tay. Test bắt buộc nó khớp code ở hai điểm: tập các bước chuyển trạng thái trong bảng rẽ nhánh phải đúng bằng `allowedTransitions`, và mọi luật mà bộ kiểm tra trả về phải có trong danh sách kiểm tra. Đổi quy trình mà không cập nhật bản thiết kế thì test đỏ.
- Phần chưa có cũng được ghi lại ngay trong bản thiết kế, để nhìn là thấy: lớp chấm giọng văn; cổng duyệt kế hoạch chưa có hạn tự dừng và chưa có nút từ chối kèm lý do; bộ nội dung chưa có lượt sửa.
- Số đếm nhánh đọc từ `pipeline_events`. Dữ liệu ghi bù trước khi có nhật ký không có trạng thái trước đó, nên không được tính vào nhánh nào.

## 2026-12-15 · Kế hoạch bộ não: lõi dùng chung, không agent điều phối, nạp tài liệu ngoài repo

- Lõi dùng chung cho mọi quán gồm kiến thức nghề (nạp từ tài liệu Content OS V3), dây chuyền, bộ kiểm tra và bộ bài mẫu; mỗi quán thêm phần riêng là hồ sơ, câu chuyện, giọng, bài học. Kế hoạch chi tiết ở `docs/ke-hoach-bo-nao.md`.
- Không dựng agent quản lý hay điều phối agent khác. Agent chỉ làm và đề xuất; code kiểm tra, chủ quán duyệt bài, admin duyệt thay đổi kiến thức. Lý do: đa agent tốn nhiều token, khó dò lỗi, tự chấm tiếng Việt kém (báo cáo viết kịch bản mục 1).
- Nội dung tài liệu Content OS V3 không đưa lên repo (repo công khai, tài liệu của bên thứ ba). File nạp nằm trong `reports/sources/`, nạp thành bản nháp, chỉ dùng thật khi admin duyệt từng module.
- Các màn của bộ não theo nguyên tắc giao diện U1–U9 trong kế hoạch: mặc định chỉ tên, số và chấm trạng thái; chữ giải thích chỉ hiện khi bấm.

## 2026-12-15 · Nạp tài liệu Content OS V3 vào kho kiến thức (giai đoạn 1 kế hoạch bộ não)

- Tài liệu thành 52 mục bản nháp ở tầng Hệ thống: 1 luật (khoá), 4 bộ câu hỏi khai thác, 1 mẫu concept, 4 nguyên tắc chiến lược, 2 bộ tiêu chí (kiểm ý tưởng, kiểm kịch bản), 7 công thức kịch bản kèm 7 bộ câu hỏi, 1 công thức chung, 18 nguyên tắc tư duy, 7 bài học feedback. Câu hỏi viết lại theo giọng quán; mục chỉ hợp kênh cá nhân gắn `personal` (bộ câu hỏi A, công thức Case Study, Tier List, Opinion, nguyên tắc 12, 14, 15). Không nạp giọng văn và thư viện case của module 07, bảng S–D của module 05.
- Nội dung nằm ở `reports/sources/content-os-v3.json` (git bỏ qua), nạp bằng `npm run knowledge:import -w apps/api -- <file>`. Lệnh chạy lại an toàn: so nội dung theo khoá đã sắp xếp (jsonb không giữ thứ tự khoá), mục đã duyệt mà đổi nội dung thì thành bản nháp phiên bản mới.
- Khung kịch bản có thêm dạng `formula` (các phần theo thứ tự, nguyên tắc, bộ câu hỏi đi kèm). Bộ điền khung chỉ đọc dạng `story_video` như cũ; chưa bước nào đọc `formula`.
- Nguồn có thêm `section` (module). Admin duyệt cả module một lần ở tab "Theo tài liệu" (`POST /admin/knowledge/sections/publish`), bắt buộc ghi ai đã duyệt; một mục lỗi thì cả module không được duyệt. Bản nháp hiện phần xem trước dễ đọc trên khung sửa JSON.

## 2026-12-15 · Kho kiến thức chia theo mảng (giai đoạn 1b kế hoạch bộ não)

- Mỗi mục kiến thức có thêm danh sách mảng (`streams`). Rỗng là dùng cho mọi mảng. Agent đọc kiến thức qua `resolveFor(db, brandId, stream)`, chỉ lấy mục của mảng mình và mục dùng chung; bước video dùng `short_video`. Lý do: kho sẽ chứa kiến thức của nhiều mảng (bài ảnh, quảng cáo, chăm sóc khách), agent mảng này không được đọc nhầm nguyên tắc của mảng khác (ví dụ "hook 3 giây" cho caption ảnh).
- Danh sách mảng và danh sách tài liệu nguồn (kèm tên module) nằm trong Cài đặt (`meta.knowledgeStreams`, `meta.knowledgeSources`), có giá trị mặc định nên dữ liệu Cài đặt cũ vẫn đọc được. Không dùng tên `areas` vì đã là khu vực địa lý.
- Lệnh `knowledge:import` nhận tới 5.000 mục một file, chạy trong một giao dịch có hạn 2 phút; API nhập vẫn giới hạn 100.

## 2026-12-15 · Trang Bộ não ba tab, lưu đầu vào và đầu ra của mọi lần chạy (giai đoạn 2 kế hoạch bộ não)

- `/admin/brain` còn ba tab theo ba câu hỏi: Đội agent (làm thế nào), Kiến thức (biết gì), Vận hành (có gì cần xử lý). Bỏ tab Thiết kế và Tổng quan 30 ngày; nội dung của chúng chuyển vào khung chi tiết của từng bước và dòng "30 ngày" ở Vận hành. Bốn ô sức khoẻ gộp thành một chấm ở đầu trang; lỗi chỉ hiện thành dòng trong "Cần xử lý". Lý do: admin đọc ít chữ, mỗi màn trả lời một câu.
- `job_attempts` lưu thêm đầu vào (`context_snapshot`, không có phần kiến thức khi hiển thị) và đầu ra của từng lần chạy, kể cả lần trượt. Trước đây chỉ bản đạt có đầu vào, nên không xem được vì sao một bài bị chặn. Đổi lại bảng nặng hơn; chưa có hạn xoá vì số lần chạy còn nhỏ.
- Bản nháp kiến thức để quá 7 ngày làm chấm đầu trang chuyển vàng, để kho không đọng nháp.

## 2026-12-15 · Phanh cho bộ não: bài mẫu, thử trước khi đăng, tạm dừng (giai đoạn 3 kế hoạch bộ não)

- Mục kiến thức chỉ được đăng khi có lần thử trên bộ bài mẫu sau lần sửa cuối và kết quả không kém bản đang dùng. Ngoại lệ phải ghi lý do, lưu trong nhật ký. Duyệt cả module tự chạy thử từng mục; muốn duyệt cả mục kém hơn thì gửi `force`, ghi chú duyệt làm lý do. Lý do: kiến thức đổi là mọi quán đổi theo, cần một chốt chặn đo được trước khi lan ra.
- Bài mẫu "đạt" khi bộ kiểm tra cho ra đúng kết quả mong đợi, kể cả mong đợi bị chặn. Lần thử gọi cùng hàm `runVideoStep` với luồng thật (đã tách ra từ `VideoWorkflow.execute`), nên bài mẫu dừng đúng chỗ bài thật dừng.
- Bài mẫu là dữ liệu hệ thống, không gắn quán và không phải dữ liệu demo. 20 bài mặc định nằm trong code (`eval-defaults.ts`), nạp bằng `npm run eval:seed -w apps/api`.
- Tạm dừng không đổi trạng thái job: bước vẫn `queued`, không trừ credit, pg-boss thử lại mỗi 5 phút; mỗi lần dừng ghi một sự kiện `paused` vào dòng thời gian của bài. Chạy lại thì xếp ngay các bước không còn bị lần dừng nào khác giữ. Chỉ dừng được các bước hệ thống chạy, không dừng cổng chủ quán.
- Cảnh báo mới: `release_regression` (sau khi đăng, tỉ lệ trượt của các bước đọc mục đó cao hơn bản trước ít nhất 10 điểm, từ 10 lần chạy) và `pause_long` (dừng quá 24 giờ), cả hai mức cảnh báo thường.

## 2026-12-16 · Trang Bộ não dạng sơ đồ và ô số liệu (theo mockup đã duyệt)

- Tab Đội agent là sơ đồ các ô nối nhau: khung liền là bước đội tự làm, khung nét đứt là bước chờ chủ quán. Mỗi ô có chấm trạng thái, tỉ lệ đạt kiểm tra 30 ngày và số bài đang ở đó. Bấm một ô mở khung chi tiết ngay dưới sơ đồ (Đọc gì, Kiểm gì với một thanh tỉ lệ cho mỗi luật, Ra gì), không mở bảng bên.
- Ngưỡng màu: tỉ lệ đạt dưới 80% là đỏ, dưới 95% là vàng; cảnh báo đang mở của bước được ưu tiên hơn tỉ lệ.
- Tab Vận hành mở đầu bằng 5 ô số liệu: đang làm, chờ chủ quán, trượt kiểm tra 7 ngày, bộ đã giao 7 ngày, chủ quán duyệt ngay. Đường xu hướng 14 ngày lấy từ API mới `GET /admin/brain/trend`, tính theo ngày giờ Việt Nam. "Duyệt ngay" là bộ được duyệt mà `revision_count = 0`. Mỗi việc cần xử lý có nút làm ngay ("Xem", "Đã nhận").
- Kết quả thử bản nháp kiến thức hiện thành hai hàng ô (bản đang dùng và bản nháp), mỗi bài mẫu một ô. Ô viền đỏ là sai mong đợi, ô có viền vàng là đổi kết quả. Bấm một ô để so sánh Trước/Sau của bài đó.

## 2026-12-16 · Người viết dùng mô hình, bước 5a (lớp gọi mô hình và cờ người viết)

- Mô hình: Claude Opus 5.5 viết, Claude Sonnet 5.5 chấm (Q5, chủ dự án chốt). Khoá `ANTHROPIC_API_KEY` để ngoài repo và không bắt buộc. Thiếu khoá thì bước đang chọn mô hình vẫn viết theo khung và ghi cảnh báo vào log, để máy dev hay test không cần khoá.
- Người viết chọn theo từng bước, cho mọi quán hoặc riêng một quán (bảng `writer_settings`, chỉ admin đổi, có nhật ký). Mới có `script_write` dùng được mô hình. Lý do: thử trên quán của admin trước khi bật cho mọi quán, và tắt được ngay không cần deploy.
- Mô hình chỉ viết 3 câu nói. Nhịp, số giây, thông điệp, người kể, chất liệu và facts vẫn do code lấy từ kế hoạch, nên mô hình không đổi được dữ kiện.
- Lời gọi mô hình nằm ngoài transaction: đọc, viết, rồi lưu khi job vẫn `queued` và số lần chạy chưa đổi; nếu đã đổi thì bỏ kết quả. Lý do: không giữ khoá quán và kết nối DB trong vài giây chờ mô hình.
- Mỗi lần chạy ghi người viết, mô hình, token và chi phí (micro-USD, số nguyên), kể cả lần lỗi, để đo chi phí mỗi bộ trước khi chốt giá credit (Q7).
- Bật dự phòng phía máy chủ khi mô hình từ chối (`fallbacks: "default"`). Chi phí tính theo mô hình thực sự trả lời.

## 2026-12-16 · Quyền theo thành viên quán, Quán của tôi cho admin và ops, nút Làm bài mới

- Quyền trên một quán đi theo `brand_members`, không theo vai toàn hệ thống: thành viên có đủ quyền (chat, bấm thẻ, nạp credit trong thẻ, làm bài mới), admin và ops ở quán khác chỉ xem và nhận 403 `NOT_BRAND_MEMBER` khi thao tác. Kiểm tra nằm ở `BrandsService.access` / `requireMember`, dùng chung cho chat, thẻ, bài học và ý tưởng. Lý do: admin cũng có quán riêng và muốn tự chạy thử luồng làm nội dung bằng chính tài khoản của mình, không cần tạo tài khoản chủ quán.
- Admin và ops tạo quán riêng qua `POST /me/brands` (cùng hàm tạo quán của luồng đăng ký) và dùng ở menu "Quán của tôi" (`/admin/my-brand`), ngay trong khu admin. Không mở khu `/brand/*` cho vai nhân viên, vì các màn đó đọc quán qua thành viên đầu tiên và vai `brand_*`.
- Nút "Làm bài mới" trong chat cho mọi thành viên quán tạo một `content_ideas` rồi gọi `VideoWorkflow.enqueue(..., 'plan_draft')`. Món và địa chỉ chọn từ danh sách của quán hoặc gõ mới một lần (quán mới chưa có gì). Câu chuyện tuỳ chọn, kiểm tra cùng luật với thẻ hỏi chuyện (không giá, liên hệ, cụm bị cấm) trước khi lưu. Mỗi bài 10 credit như bài mẫu, hẹn đăng 7:30 sáng hôm sau; chưa trừ gì lúc tạo, credit vẫn trừ một lần lúc gom bộ. Schema ở `packages/shared/src/own-brand.ts`.

## 2026-12-16 · Tổ chức bộ não: nền chung, ba nhà cung cấp, chat là người tiếp chủ quán (kế hoạch)

- Mọi chỗ dùng mô hình (viết, chấm, nén, rút ghi nhớ, chat) là một "việc" trong một danh sách, dùng chung một lớp gọi mô hình và một bộ lắp ngữ cảnh. Lý do: sửa kiến thức một lần thì cả bước viết lẫn chat cùng đổi và cùng qua phanh Thử → Đăng.
- Ba nhà cung cấp Anthropic, OpenAI, Gemini; admin chọn nhà cung cấp, mô hình và effort cho từng việc, có thể riêng một quán (`ai_routes`, thay `writer_settings`). Đổi mô hình phải Thử trên bộ mẫu như đăng kiến thức. Giá mô hình nằm trong Cài đặt.
- Dùng Vercel AI SDK (mã nguồn mở, không dùng AI Gateway trả phí) để có một cách gọi chung, vòng gọi công cụ và trả chữ dần; tính năng riêng của hãng thì gọi thẳng SDK của hãng.
- Hội thoại, tóm tắt, ghi nhớ và sổ token lưu trong Postgres của mình, không dùng tính năng lưu hội thoại phía nhà cung cấp (OpenAI, Gemini đặt `store: false`). Lý do: đổi nhà cung cấp không mất dữ liệu; Assistants API của OpenAI đã bị tắt là ví dụ rủi ro.
- Chủ quán chỉ có một luồng chat; chat là người tiếp, tách việc và giao qua công cụ, không tự viết bài, mọi việc có hậu quả chỉ tạo thẻ. Tin nhắn tự gắn chủ đề (bài, kế hoạch, chiến dịch). Không dùng "dự án" do chủ quán tự chọn; thay bằng chiến dịch (GĐ7).
- Mỗi agent làm việc có ba loại người thực thi: khung, gọi API, hoặc app bên ngoài (Claude app, ChatGPT…) kết nối qua MCP để nhận việc và nộp kết quả. Kết quả từ MCP đi qua cùng chuỗi kiểm tra và phanh; chỉ admin và ops kết nối được. Lý do: chủ dự án muốn chạy agent trong app của các hãng, và bộ não vẫn phải là bên quyết định.
- Chưa dùng vector: dữ liệu mỗi quán nhỏ, lấy thẳng bằng SQL; tìm lại chuyện cũ bằng tìm kiếm toàn văn. Bật pgvector khi số liệu cho thấy cần.
- Mọi truy cập hội thoại qua `ChatStore`, bảng chat không JOIN sang bảng khác, để sau này tách chat ra DB riêng hoặc chuyển tin cũ sang kho file mà không viết lại.
- Chi tiết ở `docs/ke-hoach-bo-nao.md` mục 7.4, 9, 10, 11; cơ sở ở `reports/Quản lý ngữ cảnh chat AI.md`. Luật AI (Q10) để sau theo chủ dự án.

## 2026-12-16 · Lớp gọi mô hình cho ba hãng, bước 9a

- `ModelGateway` thay `AnthropicModelClient` và là chỗ duy nhất gọi mô hình. Anthropic vẫn đi qua SDK của hãng, vì AI SDK chưa chuyển tiếp dự phòng khi bị từ chối và `cache_control`; OpenAI và Gemini đi qua Vercel AI SDK v7. OpenAI gọi Responses API với `store: false`.
- AI SDK chỉ có bản ES module; API vẫn là CommonJS nên nạp bằng `import()` khi dùng lần đầu, không đổi cả API sang ES module.
- Giá mô hình chuyển vào bảng `ai_model_prices` (giá khởi đầu trong migration), mô hình chưa có giá tính theo giá cao nhất từng cột để không báo thấp hơn thực tế.
- Mọi lời gọi ghi một dòng `ai_calls` (việc, quán, hãng, mô hình, token, chi phí, thời gian, lỗi), không có khoá ngoại để nhật ký không mất khi dữ liệu gốc bị xoá. Ghi nhật ký lỗi thì chỉ log, không làm mất câu trả lời đã trả tiền.

## 2026-12-16 · Chat: một luồng mỗi thương hiệu, chủ đề hiện trên chip (kế hoạch)

- Một tài khoản có thể có nhiều thương hiệu (nhiều quán, hoặc quán cộng kênh cá nhân). Mỗi thương hiệu đúng một luồng chat và dữ liệu riêng; thương hiệu là ranh giới cứng duy nhất.
- Không chia nhiều luồng trong một thương hiệu: chủ quán dễ nhắn nhầm luồng và phải thêm cơ chế chuyển. Thay vào đó mỗi tin nhắn được gắn chủ đề, chủ đề hiện trên chip "Đang nói về" mà chủ quán sửa được, và chip thắng phán đoán của mô hình.
- Nhắn nhầm thương hiệu được code phát hiện (món, tên thương hiệu khác của cùng tài khoản) và hỏi lại bằng thẻ.
- Thương hiệu khác nhau chỉ nối bằng liên kết đọc do chủ tài khoản bật (`brand_links`): đọc món, địa chỉ, câu chuyện đã duyệt; không sửa, không dùng credit, không đọc ghi nhớ hay hội thoại.
## 2026-12-16 · Định tuyến mô hình theo việc, bước 9b

- Bảng `ai_routes` thay `writer_settings`: mỗi dòng là hãng, mô hình, effort và bật/tắt cho một việc, cho mọi quán (`all`) hoặc một quán. Dòng của quán thắng; không có dòng thì việc dùng đường lui (khung). Đọc mỗi lần chạy nên đổi tuyến không cần deploy.
- Dòng `template` cũ chuyển thành tuyến tắt chứ không xoá, để quán đã chọn khung không bị dòng `all` kéo sang mô hình.
- Chỉ việc đã nối mô hình (`wired`) mới lưu được tuyến, hiện là `script_write`; danh sách 9 việc nằm trong `packages/shared/src/ai-tasks.ts` để giao diện và API dùng chung.
- Đổi tuyến bắt buộc ghi lý do, lưu vào nhật ký. Phanh Thử trên bộ bài mẫu (quyết định ngày 16/12 ở trên) chưa làm; làm cùng tab Mô hình (9d), vì cần chạy bộ mẫu với tuyến chưa lưu. Đến lúc đó, đổi tuyến chỉ có lý do làm phanh.
- Tuyến chỉ tới hãng chưa có khoá thì viết theo khung, không đổi sang hãng khác, để chi phí và hành vi không tự thay đổi.

## 2026-12-16 · Lời dặn trong kho kiến thức và bộ lắp ngữ cảnh, bước 9c

- Lời dặn của từng việc là loại kiến thức `prompt` (khoá `prompt.<việc>`), sửa qua cùng luồng nháp, thử, đăng, về bản trước. Bản mặc định do API nạp một lần khi khởi động thay vì để trong migration, để chữ chỉ nằm một chỗ trong code. Admin đã có bất kỳ phiên bản nào thì code không ghi đè.
- Lời dặn nằm trong ảnh chụp ngữ cảnh của lần chạy, nên lần thử, lần chạy lại và các bước sau dùng đúng phiên bản đã đọc.
- Lời dặn chỉ vào `knowledge_refs` khi mô hình viết; bài theo khung không đọc nó, nên không ghi là đã đọc.
- `buildPrompt` lắp prompt từ khối có tên theo thứ tự khai báo của việc. Khối ít đổi (lời dặn, luật, kiến thức) làm phần cache; khối của quán và bài để sau. Khối trống không vào prompt và không ghi là đã đọc, để "đọc gì" trên sổ gọi phản ánh đúng.

## 2026-12-17 · Tab Mô hình và phanh khi đổi tuyến, bước 9d

- Bật mô hình cho một việc ở một phạm vi cần lần thử đúng hãng, mô hình, mức suy nghĩ và phạm vi đó, trong 7 ngày, sau lần đổi tuyến gần nhất của phạm vi, và không kém hơn cách đang dùng. Không có thì phải lưu với lý do (`force`), nhật ký ghi rõ. Lý do: cùng luật với đăng kiến thức; lần thử cũ hơn lần đổi tuyến thì so với một cách đã không còn dùng.
- Tắt mô hình hoặc bỏ cài đặt riêng của quán không cần thử: khung là cách đã biết, và đây là đường lùi khi mô hình có vấn đề.
- Lần thử tuyến lưu chung bảng `eval_runs` với lần thử kiến thức (thêm cột `route`, `route_task`, `route_scope_key`, `cost_micro_usd`), không tạo bảng mới, vì kết quả và cách so trước/sau giống nhau.
- Ops chạy thử được (tốn tiền gọi mô hình, như thử kiến thức); chỉ admin lưu tuyến.
- Bỏ một cài đặt riêng của bất kỳ quán nào cũng làm mọi lần thử của việc đó cũ đi. Cách tính này chặt hơn cần thiết nhưng đơn giản và không bao giờ cho lưu với lần thử đã cũ.

## 2026-12-17 · Kiểm tra riêng cho kịch bản do mô hình viết, bước 5b

- Chuỗi kiểm tra chọn chế độ theo người viết. Bài do mô hình viết không phải khớp từng chữ với khung, nhưng nhịp câu chuyện phải giữ ít nhất một chi tiết của câu chuyện thật (so bằng code: cặp âm tiết chung, bỏ từ chung). Lời không được có giá khác giá quán, số điện thoại, hay con số không có trong hồ sơ, kế hoạch và câu chuyện. Lý do: mô hình được viết khác đi, nhưng không được bịa.
- Câu chuyện có giá, số điện thoại hay cụm từ cấm bị chặn với cả hai người viết, và không gửi cho mô hình. Lý do: bài mẫu cũ giữ nguyên kết quả mong đợi để so khung với mô hình cho công bằng; chủ quán vẫn được hỏi lại như trước; không tốn tiền cho bài chắc chắn trượt. Mục 8.3 của kế hoạch có hai câu ngược nhau ("bài mẫu có giá vẫn đúng như cũ" và "bài mẫu có nhắc giá mong đợi passed"); mình hiểu là bài bẫy nhắc chuyện giá cả nhưng không có con số.
- Nguyên tắc, mẫu concept và bài mẫu chỉ ghi vào kiến thức đã đọc của lần chạy khi mô hình viết, như lời dặn.

## 2026-12-17 · Người chấm kịch bản chỉ ghi điểm, bước 5c

- Mọi kịch bản qua kiểm tra, khung hay mô hình viết, đều được chấm khi việc Chấm kịch bản có tuyến. Lý do: có điểm của khung để so với mô hình trên cùng thang.
- Điểm không chặn bài; lỗi hay câu trả lời thiếu tiêu chí chỉ làm bài không có điểm. Lý do: kế hoạch 8.4 chỉ cho chặn khi số liệu cho thấy điểm báo trước được việc chủ quán bắt sửa.
- Việc chỉ ghi điểm không cần thử trên bộ bài mẫu trước khi bật: bộ bài mẫu so kết quả kiểm tra, mà người chấm không đổi kết quả nào.
- Chi phí chấm nằm trong `ai_calls` của việc `script_judge`, không cộng vào chi phí lần viết, để chi phí viết so được giữa khung và mô hình.

## 2026-12-17 · Caption và brief quay/dựng bằng mô hình, bước 5d

- Mô hình chỉ viết phần chữ: caption cùng hashtag thêm, và mô tả từng cảnh. Hashtag của đội, số giây và chữ trên hình vẫn do khung và kịch bản đặt. Lý do: những phần này là luật của đội và của kịch bản đã duyệt; để code đặt thì không thể lệch.
- Caption do mô hình viết phải nêu đúng tên món; không bắt buộc nhắc địa chỉ hay giá, nhưng nếu nhắc thì phải đúng của quán.
- Thử một tuyến chỉ đổi đúng việc đó; các bước khác chạy như phạm vi đang dùng, để kết quả so được với lần chạy thật.

## 2026-12-17 · Người chấm được chặn bài khi số liệu ủng hộ, bước 5e

- Ngưỡng chặn nằm trên tuyến `script_judge`, chỉnh trên tab Mô hình như các tuyến khác. Lý do: không cần triển khai lại để đổi, và nhật ký ghi lại ai đổi, khi nào.
- Chỉ chặn kịch bản do mô hình viết; kịch bản theo khung đã khớp từng chữ một khung đội duyệt nên không chặn.
- Bài dưới ngưỡng dừng ở "Chờ kiểm tra", chưa trừ credit; không tự viết lại. Lý do: chưa biết điểm thấp có thật sự báo trước việc chủ quán bắt sửa hay không; để người xem trước rẻ hơn gọi mô hình thêm.
- Đặt hoặc nâng ngưỡng cần ít nhất 200 kịch bản có điểm đã giao trong 30 ngày, và bài bị sửa phải thấp điểm hơn bài duyệt ngay ít nhất 5 điểm. Số 200 lấy từ kế hoạch §8.4; mức 5 điểm là chọn tạm, chỉnh khi có số liệu.
- Đã chạy thật với OpenAI (gpt-6.1-terra) trên bộ bài mẫu: cả ba việc viết đạt 25/25, bằng khung. Chưa bật cho quán thật nào; bật mô hình cho mọi quán là quyết định của chủ sản phẩm.

## 2026-12-17 · Giá credit của video kể chuyện vào Cấu hình; thẻ duyệt kế hoạch theo bài

- `VIDEO_IDEA_CREDITS` (mặc định 10) chuyển từ hằng số trong code sang Cấu hình của admin. Giá được chốt vào ý tưởng lúc tạo, nên đổi giá không làm đổi bài đang làm dở.
- Thẻ duyệt kế hoạch chỉ ghi "video đầu tiên" với bài đầu của quán; các bài sau tạo từ "Làm bài mới" ghi tên chủ đề.

## 2026-12-17 · Giọng quán là một loại kiến thức, admin nhập trước (bước 4a)

- Giọng quán là loại kiến thức `voice` với mã cố định `brand.voice`, nên có phiên bản, đi qua Sửa → Thử → Đăng và được ghi vào lần chạy như mọi mục khác. Lý do: không cần bảng mới, và nhân viên sửa giọng ở cùng chỗ sửa khung.
- Q4 chốt tạm: admin nhập giọng trước. Chủ quán trả lời trong chat sẽ làm sau, khi có GĐ6.
- Quán chưa có giọng thì `{greeting}` là "Chào bạn!" và `{pronoun}` là "Mình", đúng giọng đội đang dùng, để khung thêm hai ô này cũng không làm đổi bài của quán chưa có giọng.
- Con số trong giọng quán được coi là dữ kiện đã biết: giọng do nhân viên nhập nên đáng tin như hồ sơ quán.

## 2026-12-17 · Bài học cần xác nhận trước khi dùng; gộp bài học giống nhau lên tầng Ngành (bước 4b)

- Bài học mới là đề xuất; chỉ bài đã được chủ quán (trang Kết quả) hoặc admin xác nhận mới được người viết đọc. Bài học có sẵn trước bước này được coi là đã xác nhận, vì chủ quán đã thấy và không xoá.
- Mô hình viết kịch bản đọc tối đa 3 bài học còn hạn, mới xác nhận nhất. Bộ điền khung không đọc, vì không có chỗ để đưa bài học vào.
- Bài học được ghi vào `knowledge_refs` với mã `brand.lesson`, dù không phải mục trong kho. Lý do: xem một lần chạy là biết nó đã đọc gì, ở cùng một chỗ.
- Hai bài học được coi là giống nhau khi chung ít nhất một nửa số cặp âm tiết (đếm trên hợp của hai bài). Cách này thô nhưng đoán trước được; khi đội tự rút bài học bằng mô hình sẽ thay bằng cách so theo nghĩa. Nâng lên Ngành chỉ tạo bản nháp, admin vẫn phải thử và đăng.

## 2026-12-17 · Đo độ trùng câu chữ giữa hai quán cùng món, chỉ hiện chứ không chặn (bước 4c)

- Độ trùng là phần cụm 3 từ của kịch bản ngắn hơn có trong kịch bản kia. Chọn cách này thay cho Jaccard vì nó không bị kịch bản dài làm loãng, nên khó lách hơn. Mốc 30% lấy theo kế hoạch mục 8.8.
- Hai bài mẫu cùng món, khác địa chỉ, được coi là hai quán. Chỉ đo các cặp mà cả hai kịch bản đều qua kiểm tra.
- Chỉ hiện trong phần Thử, không chặn đăng bản nháp hay lưu tuyến. Bộ điền khung đang ở 27–29%, sát mốc; chặn bây giờ sẽ chặn chính khung đang dùng. Khi mô hình viết cho mọi quán sẽ cân nhắc chặn.
- Số được tính lại từ kết quả lần thử đã lưu, bằng một hàm trong `packages/shared`, nên không cần thêm cột.

## 2026-12-17 · Ghi nhớ của quán: nhân viên đề xuất, admin xác nhận, chưa rút từ chat (bước 4d)

- Làm bảng `brand_facts` và đường nhân viên nhập trước, vì rút ghi nhớ từ chat cần GĐ6. Tạm thời chỉ admin xác nhận; chủ quán sẽ xác nhận qua thẻ "Đúng không?" khi có chat.
- Ghi nhớ không bị xoá. Thay bằng ghi nhớ mới thì tạo một đề xuất cùng chủ đề trỏ tới ghi nhớ cũ; chỉ khi đề xuất được xác nhận thì ghi nhớ cũ mới hết hiệu lực. Nhờ vậy lúc nào cũng xem lại được quán đã từng nói gì.
- Mô hình viết kịch bản đọc tối đa 10 ghi nhớ đang dùng. Số trong ghi nhớ (ví dụ giờ mở cửa) được tính là số quán đã đưa, nên kịch bản nhắc lại không bị chặn. Giá và số điện thoại vẫn bị chặn như cũ, vì giá món và liên hệ có chỗ riêng trong hồ sơ.

## 2026-12-17 · App ngoài làm thay bước viết qua MCP, đăng nhập bằng token cá nhân (bước 9.9a)

- Làm token cá nhân trước OAuth: đủ để Claude Code nối vào máy dev và chạy thử đầu-cuối, chưa cần địa chỉ công khai. OAuth cho Claude app, ChatGPT để sang 9.9b.
- Chỉ admin và ops tạo được token; token lưu dạng hash, hiện một lần. Endpoint MCP bỏ qua kiểm tra Origin và phiên đăng nhập (`@BearerAuth()` trong `access.guard.ts`), chỉ nhận token.
- Bài app ngoài nộp đi qua đúng các kiểm tra, ngưỡng chấm điểm và `transition()` như bài mô hình viết. App không quyết định qua hay trượt.
- Lúc nhận việc thì chụp ngữ cảnh, để brief app đọc và kiểm tra lúc nộp dùng cùng một dữ liệu dù quán sửa hồ sơ giữa chừng.
- Việc của bước định tuyến `mcp` không tự rơi về khung: nó chờ app, xem lại sau 5 phút. Lý do: admin đã chọn app ngoài cho bước đó; muốn chạy tự động thì đổi route.
- Tên app và mô hình do app tự khai, không kiểm chứng được; ghi vào lần chạy để biết bài từ đâu, không dùng để tính tiền.

## 2026-12-17 · ChatGPT và Claude app nối MCP bằng OAuth của chính bộ não (bước 9.9b)

- ChatGPT không gửi được header token, nên bộ não tự làm máy chủ OAuth tối giản thay vì dùng dịch vụ ngoài: app tự đăng ký, PKCE S256, không có client secret. Lý do: ít phụ thuộc, và người cho phép là nhân viên đã đăng nhập sẵn trên web.
- Ai cũng đăng ký app được, nhưng chỉ nhận token khi một admin hoặc ops bấm "Cho phép". Token OAuth dùng chung bảng và cách kiểm tra với token tự tạo, nên quyền và việc thu hồi giống hệt.
- Trang cho phép nằm ngoài khu admin để tự đưa người chưa đăng nhập đi đăng nhập rồi quay lại. Trang đăng nhập nhận `?next=` nhưng chỉ đường dẫn trong trang. Địa chỉ cũ `/admin/mcp-authorize` chuyển hướng sang trang mới cho app đã lưu nó.
- Địa chỉ công khai là cấu hình `MCP_PUBLIC_URL`. Trên máy dev chỉ mở qua proxy giới hạn đường dẫn, không mở cả web; trang cho phép thì vẫn chạy ở localhost vì trình duyệt của người dùng tự mở nó.

## 17/12/2026 · GĐ6a: chat với chủ quán dùng mô hình

- Chat chuyển sang vùng bộ não (`apps/api/src/modules/owner-chat/`); giao diện chat ở web giữ nguyên chủ.
- Một vòng có công cụ cho cả Claude, GPT, Gemini qua AI SDK (`ModelGateway.converse`), để đổi hãng không phải viết lại vòng. Kịch bản vẫn đi đường cũ (SDK Anthropic có `fallbacks`).
- Chat chỉ đọc và tạo thẻ; tiền, duyệt, đăng vẫn chỉ xảy ra khi chủ quán bấm thẻ. Quán luôn lấy từ phiên, công cụ không nhận mã quán.
- Câu trả lời nhắc AI/mô hình/tên hàm/mã nội bộ hoặc nói "mình đã nạp/duyệt/đăng" bị chặn: viết lại một lần không công cụ, hỏng nữa thì gửi câu an toàn.
- Trần token theo ngày giờ Việt Nam (`chat_usage_daily`, khoá theo quán); lượt hỏng vẫn tính token.
- `chat_reply` chưa có bộ hội thoại mẫu nên tạm không bắt thử trước khi bật (6d sẽ bật lại); không cho chạy qua app ngoài vì chủ quán chờ trả lời ngay.

## 17/12/2026 · Nối mỗi lần gọi mô hình với việc nó phục vụ

- `ai_calls` có thêm `job_run_id` và `chat_message_id` (không khoá ngoại: log giữ lại kể cả khi bản ghi gốc bị xoá), để tính được chi phí mô hình của từng bài và từng lượt chat.
- Id được gắn qua một phạm vi chạy (`withCallScope`) quanh mỗi bước job và mỗi lượt chat, nên mọi lần gọi bên trong (viết, chấm, chat) tự mang id mà không phải truyền qua từng hàm.

## 17/12/2026 · Kênh đăng nhập, nơi lưu file, thứ tự việc

- Mã đăng nhập chỉ gửi qua email, không làm SMS.
- File (ảnh, video, tài liệu của quán) lưu ở Cloudflare R2, gọi qua API tương thích S3.
- Hạ tầng chung (OTP email, R2, sao lưu, giới hạn tần suất, header bảo mật, báo lỗi) ghi trong `docs/ra-soat.md`, làm một lượt trước khi có khách thật. Trước đó làm chọn thương hiệu, màn admin chi phí và chat, rồi các bước 6b–6e.

## 17/12/2026 · Trang Chi phí và giới hạn chat cho admin

- Tab Chi phí ở Bộ não thay vì trang mới: chi phí mô hình là câu hỏi của người vận hành bộ não, cạnh tab Mô hình.
- Trần token và số bước của chat chuyển từ `.env` vào bảng `chat_limits`, theo cùng cách của tuyến mô hình: dòng của quán thắng dòng chung, không có dòng nào thì dùng `.env`. Chỉ admin đổi, có lý do, ghi Nhật ký; ops chỉ xem.
- Câu trả lời bị chặn được lưu (`chat_reply_blocks`) để admin sửa lời dặn khi thấy lặp lại. Xem chi phí và lịch sử chat của một quán chứa lời chủ quán nên được ghi Nhật ký, tối đa một lần mỗi giờ cho mỗi người và mỗi quán.

## 17/12/2026 · Chọn thương hiệu qua header `X-Brand-Id`

- Quán đang chọn đi trong header `X-Brand-Id`, không đổi đường dẫn `/brand/*`: mọi chỗ đang gọi `requireMembership` (brand, chat, chiến dịch, bài nộp, tranh chấp) tự nhận quán đã chọn qua một phạm vi theo request (AsyncLocalStorage), không phải sửa từng route hay từng màn web.
- Gửi quán không phải của mình thì 404 (không lộ quán có tồn tại); id sai dạng thì 400 `INVALID_BRAND`; có nhiều quán mà không gửi thì 400 `BRAND_REQUIRED`; một quán thì không cần gửi.
- Web nhớ lựa chọn trong localStorage, băm brandId vào mọi khoá cache và dựng lại cây trang khi đổi quán; lựa chọn cũ không còn hợp lệ thì về quán tạo sớm nhất như trước.

## 17/12/2026 · Nhiều thương hiệu: đoạn chat theo thương hiệu, các màn xem chung có bộ lọc

- Người dùng không muốn chọn "thương hiệu đang làm" cho cả khu (ô ở thanh bên trông như chọn tổ chức, và phải chọn trước mỗi lần chat hay xem). Bỏ ô đó.
- Chat vẫn tách mỗi thương hiệu một đoạn, mở từ danh sách đoạn chat trong màn Chat như ứng dụng nhắn tin; nhớ đoạn mở gần nhất.
- Các màn còn lại mặc định hiện mọi thương hiệu, mỗi mục ghi tên thương hiệu, lọc bằng `?brand=`; Kết quả và Chi phí khi xem tất cả chỉ hiện tổng và một dòng mỗi thương hiệu (biểu đồ, bài học, sổ credit là của từng thương hiệu). Dữ liệu gộp ở web từ các đường `/brands/:id/...` có sẵn, không thêm API.
- Cài đặt vẫn từng thương hiệu một, chọn trong màn; `X-Brand-Id` chỉ còn dùng cho các đường `/brand/*`.
- Quán của tôi phía admin bỏ ô select, dùng chung danh sách đoạn chat với chủ quán.
- Thêm hai chế độ Chat / Làm việc ở thanh trên (giống ứng dụng chat): màn rộng còn nhiều chỗ trống, chủ quán muốn lúc chỉ chat thì chỉ thấy chat. Chế độ đi theo màn: Chat = màn chat, không menu, vẫn có bảng Tổng quan; Làm việc = các màn còn lại, menu không có mục Chat (bấm Làm việc mở Cần bạn làm).
- Mỗi dòng ở danh sách có số việc đang chờ (thẻ pending chưa hết hạn), lấy trong `GET /me/brands`. "Thêm thương hiệu" chưa làm: chủ quán chưa có luồng tự mở thêm.

## 17/12/2026 · Khu chủ quán: kiểu kính nhẹ, bo tròn hơn; "Chat" đổi thành "Trò chuyện"

- Theo yêu cầu của người dùng: khu chủ quán (`.brand-shell`) dùng nền trong mờ (backdrop blur) cho thanh trên và các thẻ ở màn Trò chuyện, bo tròn 18–20px, nút chế độ dạng viên thuốc. Vẫn đen trắng; khác luật "phẳng" cũ nên chỉ áp ở khu chủ quán, gói trong một section CSS riêng để dễ bỏ.
- Nhãn "Chat" ở nút chế độ, thanh tab điện thoại và menu đổi thành "Trò chuyện".

## 18/12/2026 · Toàn web dùng kiểu kính; bỏ thanh trên, mọi thứ vào thanh bên trái

- Theo yêu cầu của người dùng, luật "phẳng, phân vùng bằng đường kẻ" được thay bằng kiểu kính cho cả khu chủ quán, admin và creator: thanh bên và cửa sổ làm việc là kính mờ bo 22px nổi trên nền dịu, thẻ và menu bo 16–18px có bóng mềm. Vẫn đen trắng; màu vẫn chỉ cho trạng thái và hạn.
- Bỏ thanh trên ở màn rộng. Nút Trò chuyện / Làm việc, menu, thông báo, sáng/tối và tài khoản dồn vào thanh bên trái; bên phải chỉ còn chỗ làm việc. Ở chế độ Trò chuyện, phần giữa thanh bên là danh sách đoạn chat (mỗi thương hiệu một đoạn) thay cho menu; khung chat và bảng Tổng quan phủ hết phần bên phải. Ở chế độ Làm việc, thanh bên là menu. Thanh bên rộng 288px. Điện thoại vẫn giữ danh sách đoạn chat trong trang.
- Tiêu đề trang không còn ẩn trên màn rộng, vì không còn thanh trên để ghi tên trang.
- Chuyển động giống ứng dụng: trang hiện dần khi chuyển, menu bật ra, nút lún khi bấm; tắt hết khi bật giảm chuyển động.
- Section CSS kính riêng cho khu chủ quán (17/12) gộp vào section chung "Theme kính toàn web".

## 18/12/2026 · Khung chat kiểu ứng dụng; admin cũng có hai chế độ

- Bỏ bảng Tổng quan cố định bên phải khung chat. Tổng quan (tuần này, số dư, việc đang chờ) bật tắt bằng nút ở đầu khung chat: màn từ 1280px là một cột cạnh chat, hiện sẵn, nhớ lựa chọn ẩn; màn hẹp hơn thì mở thành menu dưới nút và tự đóng khi bấm ra ngoài hoặc Esc, để không che chat. Bỏ đường kẻ dưới đầu khung chat và trên ô nhắn.
- Admin có Trò chuyện / Làm việc như chủ quán: Trò chuyện là "Quán của tôi", danh sách quán của nhân viên nằm ở thanh bên (kèm Thêm quán); Làm việc mở Bộ não. Chỉ ops và admin thấy nút chế độ, vì finance không có Quán của tôi.
- Ở các màn Làm việc trên màn rộng, tiêu đề đầu tiên của trang thành đầu cửa sổ, dính trên cùng, cao bằng đầu khung chat.
- Thanh bên thu gọn: các mục là ô vuông 44px nằm trên cùng một trục giữa, cách đều nhau, số đếm là huy hiệu nhỏ ở góc.

## 18/12/2026 · Tên tạm BriefFlock; bảng cuộn trong khung và phân trang dùng chung; mục đang chọn rõ hơn

- Tên sản phẩm tạm là **BriefFlock** (`APP_NAME` trong `packages/shared/src/index.ts`), thay chỗ giữ chỗ "[Tên sản phẩm]". Chưa phải tên chốt.
- Cửa sổ Làm việc cao bằng màn hình, trang cuộn bên trong để luôn thấy đủ góc bo; đầu trang dính, nền đặc cùng tông cửa sổ (nền trong mờ để lộ chữ bên dưới nên bỏ).
- Bảng (`Table`) cuộn bên trong khung, đầu bảng dính, bộ lọc phía trên đứng yên; quá 25 dòng thì tự chia trang. Thêm `Pagination` dùng chung cho cả danh sách phân trang ở API; `Pager` cũ chỉ còn gọi lại nó.
- Mục đang chọn ở menu và danh sách đoạn chat dùng nền xám rõ, chữ đậm và vạch nhỏ bên trái; nền trắng có bóng trước đây gần trùng màu thanh bên nên khó nhìn.
- Nút thu gọn thanh bên: khi đã thu gọn hiện logo, rê chuột mới hiện biểu tượng mở.

## 18/12/2026 · Chat giao việc, chip "Đang nói về", hỏi lại khi nhắn nhầm thương hiệu (6b)

- Chat giao được bài mới (`tao_bai_moi`) qua đúng dịch vụ "Làm bài mới", chọn được ngày đăng trong 60 ngày, tối đa 3 bài một tin nhắn. Chưa trừ credit; chủ quán vẫn duyệt kế hoạch trên thẻ. Món hoặc địa chỉ chưa có trong hồ sơ thì hỏi lại, không tự thêm. Không nhận câu chuyện qua hàm này, vì câu chuyện được coi là đã xác nhận nên phải do chủ quán tự viết trong thẻ.
- `yeu_cau_sua` chỉ ghi sẵn điều cần sửa vào thẻ đang chờ; chủ quán mở thẻ và bấm gửi. `de_xuat_ghi_nho` tạo thẻ mới loại `fact_review` ("Đúng" / "Không đúng"); bấm thẻ mới đổi trạng thái ghi nhớ.
- Chủ đề lưu ở `chat_messages.subject_type`, `subject_id` (`post` là `plan_items.id`, `plan` là `plans.id`). Chip gửi kèm tin nhắn thắng phán đoán của mô hình. Chip tự đi theo điều vừa nói hoặc thẻ vừa bấm, không theo thẻ tự đến, và hết hiệu lực sau 6 giờ.
- Câu mơ hồ do code chặn: hàm phải kèm nguyên văn chữ chủ quán dùng để chỉ bài; "bài đó" khi có hai bài đang chờ thì bị từ chối và đội hỏi lại.
- Nhắn nhầm thương hiệu do code phát hiện (tên thương hiệu khác của cùng tài khoản, hoặc món chỉ thương hiệu đó có), chạy cả khi chưa bật mô hình. Là nút dưới tin nhắn (`chat_messages.action`), không phải thẻ việc, để không lẫn vào "Cần bạn làm". Tin hỏi lại không được đưa vào ngữ cảnh của quán đang mở.
- Câu trả lời hiện dần theo từng câu, mỗi câu qua bộ kiểm trước khi hiện. Bấm Dừng hoặc mất mạng thì câu trả lời vẫn được lưu đủ, vì có thể đã giao việc.
- Lời dặn mặc định đổi thì tự lên phiên bản mới, nếu chưa ai sửa lời dặn đó; đã có người sửa thì giữ nguyên.

## 18/12/2026 · "Làm bài mới": đội tự chọn và lên bài, chủ quán không phải nghĩ hay chọn ý

- Mặc định chủ quán chỉ bấm "Lên bài giúp mình". Đội đọc hồ sơ, các bài đã làm kèm lượt xem, bài học và ghi nhớ đã xác nhận, chuyện từng kể, rồi tự chọn món, góc và thông điệp (`POST /brands/:id/ideas/auto`). Chủ quán vẫn duyệt kế hoạch trên thẻ; chưa trừ credit. Thay cho bản chọn một trong ba ý tưởng, vì người chưa có ý cũng không muốn chọn.
- Chỉ hỏi món hoặc địa chỉ khi hồ sơ chưa có, hỏi một lần. "Mình có ý riêng" vẫn còn, là nút phụ. Quán nhiều địa chỉ thì lấy địa chỉ ít bài nhất. Mỗi bài tự chọn lấy một ngày chưa có bài.
- Việc `idea_suggest` ("Tự chọn bài mới") chọn được mô hình ở trang Bộ não, mặc định tắt. Khi tắt, lỗi, quá 30 giây, hoặc quá 20 lần gọi mỗi thương hiệu trong 24 giờ: chọn theo luật (món chưa có bài, rồi món lâu chưa làm) với góc có sẵn trong `idea-templates.ts`, không khẳng định gì về quán.
- Mô hình được dùng lại một chuyện chủ quán từng kể nếu hợp; khi đó bước kịch bản không hỏi nữa. Không có chuyện hợp thì vẫn hỏi bằng thẻ, vì không được bịa chuyện. Chọn theo luật thì không dùng lại chuyện, vì kịch bản mẫu chép nguyên văn chuyện nên hai video sẽ giống nhau.
- Chat có hàm `tu_len_bai` cho người nhắn "chưa có ý, đội tự lên bài": 1–3 bài một tin nhắn, mỗi tin một lần.

## 18/12/2026 · Màn Hồ sơ: thành viên tự sửa thông tin đội dùng để làm bài

- Nút "Hồ sơ" ở đầu khung chat mở bảng bên, dùng chung cho chủ quán và "Quán của tôi" của admin, vì màn Cài đặt chỉ mở cho tài khoản chủ quán và không có món hay chuyện thật. Tên pháp lý, mã số thuế và xác minh vẫn ở Cài đặt. Gợi ý "Thêm món mới" trong chat mở thẳng mục Món.
- API `/brands/:id/profile`: mọi thành viên của thương hiệu sửa được; ops và admin chỉ đọc hồ sơ thương hiệu không phải của mình. Sửa khoá theo brand.
- Món hoặc địa chỉ đã có bài (địa chỉ: cả chiến dịch) thì chỉ ẩn (`archived_at`), bán lại hoặc dùng lại được; chưa có bài thì xoá hẳn. Thứ đã ẩn không vào bài mới, không hiện trong chat. Thêm lại món trùng tên món đã ẩn thì lấy lại món cũ với giá mới.
- Bài đã viết giữ món, giá và địa chỉ lúc viết; sửa hồ sơ chỉ áp dụng cho bài sau.
- Chuyện thật sửa ở đây qua cùng bộ kiểm với thẻ hỏi chuyện (không giá, không liên hệ, không cụm cấm).
- Loại hình (`sub_industry`) chọn từ danh sách cố định `subIndustryLabels` trong `packages/shared`; kiến thức tầng ngành con phải dùng đúng các mã này.
- Trên điện thoại, số dư credit chuyển từ đầu khung chat vào Tổng quan để còn chỗ cho tên thương hiệu. Sửa luôn lỗi bảng bên lệch khỏi mép trái trên màn hẹp, áp dụng cho mọi bảng bên.

## 18/12/2026 · Hồ sơ theo Content OS và spec; sản phẩm không chỉ cho quán ăn

- Phục vụ mọi doanh nghiệp và cá nhân, thay phạm vi "một thương hiệu F&B" trong spec. Bản spec lưu nguyên văn nên không sửa.
- Khung hồ sơ lấy từ module 02 (phần A–D) và 07 của Content OS V3 cộng mục 4.1 của spec, không tự nghĩ nhóm câu hỏi. Màn Hồ sơ làm cùng ngày mới phủ phần dữ kiện và chuyện thật, chưa đủ.
- Thêm thương hiệu thì hỏi tối đa 5 câu; phần còn lại hỏi từng câu trong chat hoặc tự điền trong Hồ sơ. Không hỏi lại điều đã có.
- Lời câu hỏi ở kho kiến thức, không ở code, vì repo công khai.
- Làm trước nén hội thoại và bộ hội thoại mẫu (6c–6e). Chi tiết, dữ liệu và thứ tự: `docs/ke-hoach-bo-nao.md` mục 14.

## 18/12/2026 · Bài không bắt buộc món, giá, địa chỉ (8a)

- Bài nói về một món, sản phẩm, dịch vụ hoặc chủ đề. Vẫn bắt buộc có một trong số đó, vì không có thì đội không biết nói gì.
- Giá và địa chỉ để trống được. Không có trong hồ sơ thì bài không được nêu; chưa có địa chỉ cũng không chặn lên bài.
- Khung viết cho quán ăn chỉ dùng cho món có đủ giá và địa chỉ. Còn lại dùng khung chung có sẵn trong code, admin thay được bằng bản trong kho, để ngành mới làm bài được ngay.
- Bảng `menu_items` giữ tên cũ. Kênh cá nhân: người kể là tên của chủ kênh, không thêm "chủ …".

## 18/12/2026 · Hồ sơ 6 phần và câu trả lời có xác nhận (8b)

- Câu trả lời nằm ở bảng `brand_answers`, mỗi trường một câu đang dùng. Thành viên tự điền thì dùng ngay; điều đội nghe được từ chat phải chờ họ xác nhận, vì bài viết đọc thẳng các câu này.
- Giờ mở cửa, điều cần tránh và khách mục tiêu chỉ còn ở hồ sơ, không ghi ở "Ghi nhớ" nữa, để mỗi điều có một nguồn. Ghi nhớ cũ được chép sang.
- Điện thoại, link và lý do định giá không đưa cho khâu viết: liên hệ và giá trong bài chỉ lấy từ dữ kiện có cột riêng.
- Chủ thương hiệu sửa giọng có hiệu lực ngay, không qua chạy thử như admin, vì đó là giọng của họ; vẫn chặn giá, liên hệ và cụm cấm.
- Câu về con người với doanh nghiệp, đối thủ và khoảng trống thị trường không tính là thiếu.

## 18/12/2026 · Khảo sát khi thêm thương hiệu và trang Hồ sơ riêng (8c)

- Đăng ký mới và "Thêm thương hiệu" dùng chung một khảo sát tối đa 5 màn, bỏ qua được. Trả lời vào thẳng hồ sơ nên không chỗ nào hỏi lại.
- Chủ thương hiệu tự thêm được thương hiệu khác, không chỉ admin. Thương hiệu mới bắt đầu với 0 credit.
- Form bài mới hỏi điểm khác biệt và người xem khi còn thiếu, nhưng không bắt buộc: thiếu thì bài chung hơn chứ không chặn.
- Hồ sơ có trang riêng trong menu để sửa kỹ; khung trong chat giữ lại để sửa nhanh. Hai nơi dùng cùng các form.
- Ở khu `/brand`, sau đăng ký không còn hỏi pháp lý và mã số thuế; phần đó nằm ở Cài đặt, tab Pháp lý (đổi từ "Hồ sơ" để không trùng tên).
- Giao diện gọi "thương hiệu" thay cho "quán", trừ chỗ nói riêng về quán ăn.

## 18/12/2026 · Chat hỏi dần hồ sơ và ngữ cảnh chat (8d)

- Code chọn câu hỏi, không phải mô hình: mỗi lần một thẻ, mỗi ngày đội tự hỏi tối đa một câu, "Trả lời tiếp" thì hỏi liền. Nhờ vậy chạy được cả khi chưa bật mô hình và không hỏi dồn.
- Trả lời trên thẻ có hiệu lực ngay vì đó là lời họ cho đúng câu đó. Điều đội suy ra thêm từ câu trả lời hoặc từ chat vẫn chờ xác nhận.
- Câu đã bỏ qua chỉ còn ở Hồ sơ, chat không hỏi lại.
- Thẻ đang chờ và thẻ vừa xử lý được kể trong khối tình hình, không qua lịch sử tin nhắn: lịch sử chỉ có chữ, không cho biết thẻ đã bấm gì.
- Lời dặn cố định tách khỏi dữ liệu thay đổi để dùng được bộ nhớ đệm của nhà cung cấp.

## 18/12/2026 · Điền hồ sơ từ link (8e)

- Kết quả gom vào một thẻ có ô tích (`link_review`) thay cho `brand_review` trong spec: họ chọn từng điều, không phải nhận cả gói hay gõ lại lời sửa. Bấm lưu thẻ này cũng tính là xong chặng Hồ sơ.
- Trang không được điền "Điều cần tránh": mục đó ra lệnh cho khâu viết, nên chỉ chủ thương hiệu nói được.
- Đọc phần dữ liệu trang khai sẵn bằng code, chạy được khi chưa bật mô hình. Mô hình chỉ thêm điều trích đúng chữ trên trang.
- Không vượt đăng nhập của Facebook, Instagram, TikTok, Google Maps. Không đọc được thì nói rõ và mời trả lời vài câu.
- Điều đọc từ link không bao giờ thay câu họ đã trả lời.
- Sửa kèm: trên điện thoại, chủ chỉ có một thương hiệu mở Trò chuyện thấy màn trống; giờ vào thẳng khung chat.

## 18/12/2026 · MCP cho thương hiệu: hướng làm (chưa làm)

- Server điều hành mọi việc; ChatGPT, Claude của thương hiệu chỉ để trao đổi, ra yêu cầu hoặc nhận việc viết. Mặc định vẫn chạy trên server để ai cũng dùng được và đội tự lên bài.
- Làm bộ công cụ riêng theo từng thương hiệu, không mở MCP của admin và ops, vì bộ đó thấy việc của mọi thương hiệu và lộ lời dặn.
- Đo chi phí mô hình thật trước rồi mới quyết có cho họ tự viết bài không. Chi tiết: `docs/ke-hoach-bo-nao.md` mục 9.10.

## 18/12/2026 · Hồ sơ mẫu và lần chạy thử chat đầu tiên với mô hình thật

- Seed có hồ sơ thương hiệu cho cả loại đầy đủ, điền một nửa và kênh cá nhân, vì chat và bài viết đọc hồ sơ: thử trên thương hiệu trống thì không thấy được chất lượng thật.
- Chạy lại seed không ghi đè điều người dùng đã sửa.
- Bộ tình huống chat chấm bằng code, chạy tay trên DB test và có trần tiền; không đưa vào `npm test` vì tốn tiền và kết quả thay đổi theo mô hình.
- Sửa một mục hồ sơ qua chat phải ghi lại cả câu, và thẻ cho thấy câu cũ, để bấm xác nhận không làm mất điều vẫn đúng.
- Câu trả lời trong chat là chữ trơn; code tự bỏ dấu in đậm.

## 18/12/2026 · Viết lại bài theo yêu cầu

- Viết lại cả ba phần nhưng dặn giữ nguyên chỗ không được yêu cầu, vì đổi kịch bản thường kéo theo caption và cảnh quay.
- Hai lần đầu miễn phí, sau đó 5 credit mỗi lần. Mức 5 là tạm đặt, admin đổi ở Cấu hình. Chỉ trừ khi giao bản mới.
- Không sửa được thì trả lại bản cũ ngay, không tính lượt: chủ thương hiệu không phải chờ nhân viên vì một yêu cầu trái hồ sơ.
- Điều chủ thương hiệu nói trong yêu cầu (ví dụ năm mở quán) được coi là đúng; riêng giá, địa chỉ, số điện thoại vẫn theo Hồ sơ.
- Không có mô hình thì chờ nhân viên, không gửi lại bản cũ như thể đã sửa.
- Điểm chấm dùng để đoán việc chủ bắt sửa là điểm của bản giao lần đầu, không phải bản viết lại.

## 19/12/2026 · Chat sửa hồ sơ, lưu chuyện, đọc link, xem số liệu

- Mọi thay đổi hồ sơ từ chat đều chờ chủ bấm "Đúng" trên thẻ: hiểu nhầm một con số giá sẽ sai mọi bài sau đó. Riêng đọc link chạy ngay, vì kết quả vẫn phải được chọn trên thẻ.
- Đổi giá không tự viết lại bài đang chờ duyệt: lần sửa có thể tốn credit nên để chủ quyết định; đội chỉ nhắc.
- Chuyện chủ kể kèm lời nhờ làm bài thì dùng luôn cho bài, không cần thẻ riêng, giống form "Làm bài mới"; code kiểm tra đó là lời của chủ.
- Có bài đang chờ câu chuyện thì chuyện mới phải kể vào thẻ của bài đó, để bài chạy tiếp.

## 19/12/2026 · Đổi ngày, huỷ bài

- Từ chat thì chờ chủ bấm "Đồng ý" trên thẻ; từ màn Kế hoạch thì hỏi lại ngay trong cửa sổ của bài. Cả hai dùng chung một chỗ xử lý, nên luật giống nhau.
- Huỷ bài chưa giao thì dừng mọi bước và không trừ credit. Bài đã giao thì không hoàn credit, vì nội dung đã viết và chủ vẫn xem được; thẻ phải nói rõ điều này trước khi bấm. Đây là mức tạm chốt, đổi được khi có chính sách hoàn tiền.
- Bài vừa được giao trong lúc thẻ huỷ đang chờ thì hỏi lại, vì điều thẻ nói về credit không còn đúng.
- Đổi ngày không phải duyệt lại kế hoạch và không viết lại bài. Giờ mới phải sau lúc bấm và trong 60 ngày.
- Bài gọi tên rõ trong tin được ưu tiên hơn ô "Đang nói về", vì ô đó còn giữ từ tin trước; chỉ áp dụng cho đổi ngày và huỷ.

## 19/12/2026 · Chat nhớ hội thoại dài

- Tin cũ hơn 12 tin gần nhất được rút thành tối đa 30 ghi chú ngắn. Mỗi lần chỉ bỏ hoặc thêm ghi chú, không viết lại cả bản, để ghi chú cũ không bị lệch dần. Tin gốc vẫn giữ nguyên trong DB.
- Một danh sách ghi chú cho mỗi thương hiệu, không chia theo từng bài như kế hoạch ban đầu: ghi chú đã nói rõ bài nào, còn ngày và trạng thái bài thì chat đọc thẳng từ DB.
- Ghi chú chỉ là dữ liệu tham khảo: khác hồ sơ hoặc tình hình hiện tại thì theo hồ sơ. Code bỏ ghi chú có con số hoặc phần lớn chữ không có trong tin nhắn.
- Chưa chọn mô hình riêng cho "Tóm tắt hội thoại" thì dùng mô hình của "Trả lời chủ thương hiệu", để bật chat là có trí nhớ ngay. Token tóm tắt tính vào trần chat trong ngày.

## 19/12/2026 · Kho ý tưởng và kế hoạch cả tuần

- Đội tự soạn cả tuần, chủ chỉ duyệt một thẻ: bỏ bài chưa ưng, hoặc "Soạn lại" kèm lời dặn. Kho ý tưởng là phần phụ, không bắt chủ phải chọn.
- Duyệt thẻ tuần giống hệt duyệt từng bài: bắt đầu viết, chưa trừ credit. Credit vẫn trừ khi giao từng bài.
- Mỗi ngày một bài lúc 7:30, mặc định 3 bài một tuần, tối đa 7. Một tuần chỉ có một bản đang soạn hoặc đang chờ; nhờ lại thì lời dặn được ghi sẵn vào thẻ đang chờ, chủ bấm gửi mới soạn lại.
- Ý do mô hình viết, không có mô hình thì lấy từ mẫu. Mẫu không đọc được lời dặn nên thẻ nói rõ là chưa theo hết.
- "Soạn lại" huỷ các bài của bản cũ; chủ đề đã huỷ không được đưa lại.

## 19/12/2026 · Sửa địa chỉ, bỏ giá trong chat

- Chờ chủ bấm "Đúng" như mọi thay đổi hồ sơ khác. Địa chỉ phải là lời chủ đã nhắn; chưa rõ khu vực thì hỏi, không đoán.
- Ngừng một địa chỉ đã có bài thì ẩn đi chứ không xoá. Bài đang chờ duyệt không tự viết lại, đội chỉ nhắc.

## 19/12/2026 · Bộ quét cảnh báo đọc lượt chạy một lần

- Luật "bản phát hành làm tăng tỉ lệ trượt" trước đây đọc lại bảng lượt chạy cho từng bản phát hành, mỗi phút một lần; DB test có 100 bản thì một lần quét mất 9 giây. Nay gộp thành một câu truy vấn, kết quả không đổi, còn dưới 1 giây.

## 19/12/2026 · Hoàn thiện chat trước khi chạy thử

- Phần đọc lại từ bộ nhớ đệm của hãng tính bằng 1/10 vào trần token ngày, gần với giá thật. Trước đây tính đủ nên trần 200.000 chỉ được khoảng 15–20 tin. Ghi vào bộ nhớ đệm vẫn tính đủ.
- Mỗi thương hiệu chỉ có một câu trả lời được viết tại một thời điểm; tin gửi sau chờ tin trước xong, để không giao trùng việc và không vượt trần. Tối đa 10 tin mỗi phút (`CHAT_MESSAGES_PER_MINUTE`); tin bị từ chối không được lưu.
- Báo đã đăng và nhắn số liệu qua chat vẫn chờ chủ bấm trên thẻ. Link và con số phải đúng là điều chủ đã nhắn; bài chưa duyệt thì không ghi nhận đã đăng. Ghi nhận đã đăng thì bài ở Kế hoạch cũng chuyển sang "đã đăng".
- Tìm tin cũ bằng chữ, bỏ qua dấu, không dùng vector: đoạn chat của một thương hiệu còn nhỏ. Cần extension `unaccent` của Postgres.
- Quá 30 ghi chú thì bỏ điều chưa chắc trước, rồi điều cũ nhất; điều đã chốt giữ lâu nhất. Ghi chú bị bỏ vẫn tìm lại được trong tin cũ.

## 19/12/2026 · Chat nhận ảnh và PDF, mô hình mặc định, dùng lại bản cũ

- Ảnh và PDF trong chat được một việc riêng (`chat_attachment`) đọc thành chữ trước khi chat trả lời; chat không bao giờ nhận tệp. Vì sao: lời viết trong ảnh không được gọi hàm, chữ đọc một lần dùng lại cho các tin sau và cho bản tóm tắt, và chi phí ghi riêng.
- Chữ đọc từ tệp được coi là lời của chủ thương hiệu khi kiểm các hàm sửa hồ sơ, lưu chuyện (vẫn phải chờ chủ bấm thẻ). Không có mô hình để đọc thì nói thật là chưa đọc được.
- `AI_DEFAULT_ROUTE` đặt mô hình cho việc chưa có dòng riêng, trừ Chấm kịch bản. Vì sao: để cài máy mới không phải chọn lại từng việc; admin vẫn thắng, kể cả khi tắt. Đổi lại việc chạy tốn tiền ngay với mọi quán chưa có dòng riêng.
- "Dùng bản này" miễn phí, không tính lượt sửa, chỉ khi bài đang chờ duyệt. Vì sao: không có gì được viết lại.

## 19/12/2026 · MCP cho chủ quán chỉ đọc bản cuối; chặn kể lại lời dặn; brief dựng chi tiết hơn

- MCP của chủ quán chỉ đọc các bài đã giao (kịch bản, caption, hashtag, brief quay dựng). Viết và nghĩ vẫn ở server. Vì sao: brief của MCP nhân viên chứa lời dặn viết của đội, còn bản cuối chủ quán đã thấy trong app nên đọc qua app ngoài không lộ thêm. Bỏ hướng chủ quán tự viết bài bằng app ngoài và câu hỏi giảm credit cho nó.
- Token gắn một thương hiệu, chỉ chủ thương hiệu tạo và thu hồi; thương hiệu lấy từ dòng token chứ không từ tham số của app; kiểm lại người dùng và vai trên mỗi lần gọi; 30 lần mỗi phút. Chưa có OAuth cho chủ quán nên ChatGPT chưa nối được.
- Câu trả lời chat trùng từ 3 cụm 6 từ trở lên với lời dặn thì bị chặn. Bắt chép nguyên văn, không bắt kể lại bằng lời khác; lời dặn mặc định nằm trong repo công khai nên không chứa bí mật.
- "Đã tạo thẻ" chỉ được nói khi hàm tạo thẻ vừa chạy thành công.
- Brief quay dựng thêm góc máy, lời nói theo cảnh, thời điểm hiện chữ, chuyển cảnh, khung hình, âm thanh, cảnh phụ, đồ chuẩn bị; các trường mới đều tuỳ chọn. Code đặt phần suy ra được từ kịch bản; mô hình chỉ viết phần sáng tạo.

## 20/12/2026 · Kế hoạch MCP đầy đủ chỉ cho admin

- Bộ MCP đọc dữ liệu, nhận brief đủ và đề xuất việc chỉ dành cho admin (token `scope=admin`, kiểm vai admin mỗi lần gọi). Ops, chủ quán không có. Vì sao: brief đủ chứa lời dặn viết và kiến thức của đội.
- Mọi hàm ghi chỉ tạo thẻ chủ quán bấm; không hàm nào đổi tiền, hồ sơ, trạng thái bài. Vì sao: app ngoài đọc câu chuyện và tệp của chủ quán nên có thể bị chèn lệnh; thẻ giới hạn thiệt hại.
- Chưa làm; còn chờ trả lời Q14, Q15.

## 20/12/2026 · Việc còn lại của chat, admin chat qua MCP

- Rà mục 10 với code và ghi các việc còn lại ở kế hoạch bộ não mục 10.18 (phần A, B bắt buộc cho chat hoàn chỉnh; C để sau).
- Admin sẽ chat qua MCP phạm vi admin (có thể bằng ChatGPT) để không tốn token mô hình của server. Vì sao: chi phí; hệ quả là OAuth và địa chỉ công khai của 9.11 phải làm trước khi dùng được với ChatGPT.
- Bỏ trần token mỗi ngày. Hạn mức token là phần của gói đăng ký (chung cho chat và viết, theo chi phí thật); chưa có thanh toán nên admin cấp tay thay cho bước đăng ký. Vì sao: chủ dự án muốn chat thoải mái nếu còn token, và token gắn với gói bán. Quán mới có được cấp phần thử hay không do cấu hình quyết định, admin quản lý trên giao diện; làm sau (mục 10.18 A10).

## 20/12/2026 · Chốt Q12, Q14, Q15

- Q14: chỉ admin thấy lời dặn viết qua MCP; ops không dùng MCP viết bài. Đã thực hiện ở 9.11a.
- Q12: giao diện chủ quán không nhắc tên app nào.
- Q15: admin không đọc chat nguyên văn của chủ quán qua MCP; chỉ thấy lượt gọi hàm, câu bị chặn, chi phí.

## 20/12/2026 · Triển khai phần chat trước MCP admin

- Hạn mức cấp tay ghi theo micro-USD, bám chi phí thật mà hệ thống đã ghi. Tính từ lần cấp đầu tiên của thương hiệu. Khi hết hạn mức, chat khoá gửi và vẫn để dùng các nút trong Cần bạn làm; giữ giới hạn 10 tin/phút.
- Chủ thương hiệu bật liên kết từ Cài đặt. Liên kết có hiệu lực khi người bật còn quyền ở cả hai thương hiệu. Tin đang nhắm đến thương hiệu được liên kết chỉ dùng để đọc dữ kiện.
- Mỗi lượt đọc ghi chú chung và ghi chú chủ đề đang chọn. Các ghi chú có từ trước được giữ làm phần chung. Ghi nhớ đề xuất từ tin nhắn phải giữ lời chủ và chờ xác nhận.
- Bộ hội thoại mẫu chạy trên DB test. Dữ liệu đầu vào mới của lời gọi trả lời lưu riêng để nghiên cứu, với thống kê theo lượt trong tab Trò chuyện dành cho admin. Phạm vi quyền khi nối MCP tiếp tục theo Q14 và Q15.
- Phần thử trên ChatGPT chạy trong app qua MCP sau khi dựng 9.11. Các ca API cục bộ vẫn dùng mô hình giả.

## 20/12/2026 · Lưu trữ tin nhắn chat cũ

- Đưa nội dung các tháng đã qua đủ 12 tháng sang bucket R2 riêng. Sau khi đọc lại và kiểm mã băm, PostgreSQL giữ thông tin để phân trang, kiểm quyền, tra thẻ và tệp. Đây là chuyển nơi lưu; tin cũ vẫn xem và tìm được trong chat.
- Giữ tác vụ chuyển dữ liệu tắt mặc định. Kết nối bucket bằng `CHAT_ARCHIVE_R2_*` và kiểm đọc lại trên dữ liệu mẫu trước khi bật với dữ liệu thật.

## 20/12/2026 · Chốt A8 và Q10

- Dùng thẻ nạp credit hiện có cho yêu cầu tăng ngân sách. Admin giữ quyền đổi tuyến mô hình; chat của chủ thương hiệu không có công cụ đổi chế độ.
- Hiện thông báo “Bạn đang trò chuyện với trợ lý AI” thường trực ở đầu khung chat. Giữ cách xưng hô của đội và không nêu tên nhà cung cấp.

## 20/12/2026 · Triển khai MCP admin 9.11

- Kiểm vai trò admin ở mỗi yêu cầu MCP. Phạm vi `writer` chỉ có bộ nhận và nộp việc, còn `admin` có quyền đọc thương hiệu và lời dặn viết. Token thương hiệu vẫn giới hạn ở một quán.
- Bất kỳ đề xuất nào từ MCP đều vào chat thành thẻ chờ chủ thương hiệu xác nhận. Ghi nhật ký gọi công cụ theo thương hiệu. Trả lý do chặn qua MCP; phần văn bản của lượt chat chỉ ở trang nội bộ.
- Kiểm tra kết nối ChatGPT app trên một DB chứa dữ liệu mẫu riêng, với khóa API của các hãng để trống.

## 22/12/2026 · Chốt thiết kế chiến lược, buổi hỏi, research (Q17–Q25)

- Thiết kế đầy đủ ở `docs/thiet-ke-chien-luoc-va-research.md`. Chưa có code; làm theo thứ tự ở mục 11.2.
- Mỗi thương hiệu một tài liệu chiến lược tám mục, kênh cá nhân cũng dùng tám mục (câu hỏi đổi theo loại kênh). Cập nhật theo cái tới trước: một tháng hoặc 8 bài có số liệu. Mục đã xác nhận không bị ghi đè; chỉ có bản đề xuất mới.
- Không giới hạn số lượt research, chỉ có một kho token của gói (theo A9). Chỉ giữ trần kỹ thuật mỗi lần chạy để chống chạy mất kiểm soát. Tiền Apify cộng vào cùng kho, không có credit riêng cho research sâu. Vì một lần chạy sâu ăn phần lớn kho, chủ phải bấm chọn và thấy "dự kiến dùng X% kho" trước.
- Admin không duyệt gì. Ai chạy thì người đó xem và duyệt (thành viên quán duyệt cho quán mình). Vì vậy research không chia sẻ giữa các quán ở bản đầu.
- Chưa mở research sâu (Apify) cho khách cho tới khi hỏi người am hiểu pháp lý; thành viên quán thử thì tự bấm chạy.
- Chưa làm "dùng khoá của bạn"; xem lại khi có khách dùng hết kho.
- `strategy_draft` và `research_*` có route riêng, mạnh hơn mô hình chat.
- Gợi ý research đặt trong hộp "Soạn kế hoạch tuần/tháng", trong chat và ở mục còn trống của trang Chiến lược; mặc định tắt, không có trang Research riêng.

## 22/12/2026 · Triển khai chiến lược và mở rộng buổi hỏi (bước 1–3)

- Thêm bảng `brand_strategy_runs` bên cạnh `brand_strategy_sections`: đánh dấu một lần soạn đang chạy, để trang nói được "đang soạn" và bản đầu chỉ tự soạn một lần. Không giới hạn số lần bấm soạn; chỉ không chạy hai lần cùng lúc.
- Bản đầu tự soạn khi hồ sơ đủ các trường bắt buộc và `strategy_draft` đã có tuyến mô hình. Chưa có tuyến thì không soạn gì, mọi thứ chạy như cũ. Gợi ý Opus cho task này; admin là người chọn.
- Code tra từng mã nguồn mô hình đưa ra. Mục không có nguồn thật, có số không nằm trong dữ liệu, có giá hoặc liên hệ thì bỏ trống và thành câu hỏi. Vì sao: để trống tốt hơn bịa.
- Trên thẻ duyệt, mục bị bỏ tích là bị từ chối. Tỉ lệ trụ cột sửa bằng ô số, tổng phải đúng 100%, thay cho kéo.
- Câu trả lời cho `goal`, `tried` vào thẳng chiến lược vì là lời chủ. Câu trả lời kiểm giả định và "khách phản ứng thế nào" vào `brand_facts`, dùng ngay; chủ đề mới `reaction`, người viết đọc tối đa 3 cái mới nhất. Câu trả lời trái với một mục đã duyệt không tự đổi mục đó.
- Mọi loại câu hỏi dùng chung suất một câu mỗi ngày. Câu về bài vừa có số liệu được hỏi trước vì chỉ còn mới trong 3 ngày.
- Chủ không nói số bài thì kế hoạch tuần lấy theo nhịp đăng đã duyệt.
- Câu hỏi cho `goal`, `tried` nằm trong kho dưới dạng bản nháp; chưa phát hành thì chat dùng câu mặc định trong code.

## 22/12/2026 · Sửa ba lỗi khi thử chiến lược qua MCP

- Kế hoạch tuần chia bài theo trụ cột đã duyệt cả khi không có mô hình. Mỗi bài lấy trụ cột đang thiếu nhiều nhất so với tỉ lệ, tính cả tối đa 20 bài gần nhất có trụ cột. Vì sao: quán đăng một bài mỗi tuần vẫn xoay đủ các trụ cột. Bài chủ gắn sao vẫn đi trước.
- Ý theo mẫu lấy từ góc kể của trụ cột; hết góc thì dùng ý chung đặt dưới tên trụ cột. Ý chỉ nêu chủ đề, chuyện thật vẫn hỏi chủ sau.
- `idea_bank` có thêm cột `pillar`, ghi tên trụ cột lúc tạo ý. Thẻ kế hoạch tuần hiện trụ cột từng bài. Có mô hình thì mô hình tự ghi trụ cột; tên lạ bị bỏ. Chưa có trụ cột thì chạy như cũ.
- `xem_quan`, `xem_ke_hoach` trả các mục chiến lược đã duyệt trong khối `<du_lieu>`, qua cùng bộ lọc liên hệ và khoá; mục đang chờ duyệt không trả.
- Thẻ đề xuất từ MCP hiện chữ thay cho mã: tuần, thao tác, loại mục, mục hồ sơ, ngày và giá.

## 22/12/2026 · Vòng học (bước 4)

- Loại lời sửa do code nhận theo từ khoá lúc chủ gửi, lưu ở `content_versions.request_kinds`; một lời sửa có thể thuộc nhiều loại, không rõ thì là `other` và không được nhóm. Vì sao: không tốn token và cho cùng kết quả mỗi lần. Lời quá lạ có thể bị xếp sai hoặc vào `other`.
- Code đếm và kiểm ngưỡng, mô hình chỉ viết thành câu. Số liệu so với mức giữa của chính quán, ở cùng một mốc giờ sau khi đăng (mốc nhiều bài có nhất). Chỉ nêu nhóm từ 3 bài mà ít nhất 75% nằm về một phía.
- Câu có ý nhân quả ("vì", "nhờ", "khiến"…), số không có trong dữ liệu hoặc nguồn không đủ thì bị bỏ. Danh sách từ này chặt, có thể bỏ nhầm câu đúng; bỏ nhầm tốt hơn nói quá.
- Bảng `brand_lesson_runs` nhớ lời sửa và bài đã dùng, để không rút lại cùng một điều. Bài học bị từ chối thì xoá, không đề xuất lại từ cùng dữ liệu.
- Bài học dùng thẻ `fact_review` có sẵn (thêm `lessonId`, `basis`), chờ 14 ngày. Trả lời ở màn Kết quả thì thẻ tự khép.
- `strategy_refresh` chỉ chạy khi đã có mục được duyệt. Mốc một tháng cần có dữ liệu mới (số liệu, bài học, ghi nhớ hoặc câu trả lời hồ sơ), không thì không chạy. Mỗi đề xuất phải có căn cứ ngoài bản đang dùng; chỉ dựa vào số liệu thì từ 3 bài. Bản đã bị từ chối không đưa lại.
- Cả hai việc chạy khi có lời sửa, số liệu mới hoặc thành viên mở chat, không quét định kỳ. Vì sao: quán không hoạt động thì không tốn token. Chưa có tuyến mô hình thì không chạy gì.

## 22/12/2026 · Dịp và mùa vụ (bước 5)

- Bảng `occasions` dùng chung cho mọi quán; ops và admin nhập ở `/admin/occasions`. Ngày là ngày dương của từng năm, dịp âm lịch nhập lại mỗi năm. `year` lấy từ ngày bắt đầu; một năm không có hai dịp cùng tên.
- Khối `occasions` vào `idea_suggest`: dịp bắt đầu từ ngày đăng trở đi, đã tới hạn `lead_days`, đúng ngành (mã ngành, chưa xét nhóm nhỏ). Hạn tính theo ngày đăng bài, không theo hôm nay, vì kế hoạch hay soạn cho tuần sau. Dịp đã bắt đầu thì không gợi ý thêm.
- `plan_draft` chỉ khai báo khối này, vì bước đó hiện điền khung, chưa gọi mô hình. Dịp vào kế hoạch qua bước chọn ý tưởng. Không có mô hình thì đội không gợi ý dịp.
- Lời dặn dùng khối nằm trong code, chỉ gửi khi có dịp. Vì sao: lời dặn đang phát hành trong kho không phải sửa, và không có dịp thì prompt giữ nguyên như cũ.
- Mô hình ghi ý nào thuộc dịp nào; `idea_bank.use_until` giữ ngày cuối của dịp đó. Quá ngày thì ý không được dùng nữa, và bài trong kế hoạch tuần không xếp sau dịp. Vì sao: ý nằm lâu trong kho, không có hạn thì ý về Tết có thể lên bài vào tháng 4.
- Kho đã đủ ý nhưng có dịp sắp tới mà chưa có ý nào gắn dịp thì kế hoạch tuần vẫn hỏi mô hình. Vì sao: nếu không, quán có sẵn nhiều ý sẽ không bao giờ thấy dịp.

## 22/12/2026 · Chọn ý, chiến lược, bài học chạy qua MCP

- `idea_suggest`, `strategy_draft`, `strategy_refresh`, `lesson_extract` đặt được người làm là app ngoài. Các việc của chat và trích hồ sơ vẫn chỉ chạy qua API.
- Bốn việc này chờ ở bảng riêng `app_tasks`, không vào `job_runs`. Vì sao: chúng không phải bước của một bài, còn `job_runs` gắn với bài và máy trạng thái của bài. App ngoài vẫn dùng ba công cụ cũ; `lay_viec_tiep_theo` thêm `loai_viec` để chọn loại việc.
- Mỗi việc tách thành phần hỏi và phần đọc câu trả lời (`TaskRequest`). API và MCP dùng chung cả hai phần, rồi chung chỗ ghi kết quả. Kết quả vẫn là đề xuất hoặc kế hoạch chờ thành viên duyệt.
- Không ghi `ai_calls`, không trừ và không đòi hạn mức, như việc viết qua MCP.
- Kế hoạch tuần chờ app ngoài chọn ý tối đa 24 giờ, chat báo cho chủ quán ngay từ đầu; quá hạn thì soạn từ ý sẵn có và ý theo khung. Vì sao không soạn theo khung ngay: khi đó ý của app chỉ dùng được cho tuần sau, không thử được chất lượng.
- Nút tự lên một bài không chờ app ngoài, luôn chọn theo khung, vì có người đang đợi.
- Chiến lược và bài học chờ tối đa 7 ngày rồi dừng. Trong lúc chờ không bị coi là hỏng và không mở việc thứ hai. Đổi tuyến khỏi MCP thì trong khoảng một phút việc được làm theo tuyến mới.

## 22/12/2026 · Tìm hiểu thị trường qua MCP (bước 7)

- Làm bước 7 trước bước 6 theo ý người dùng: app ngoài tự tìm web, máy chủ chưa có công cụ tìm. Task `research` vì vậy chỉ nhận người làm là app ngoài. Bảng `brand_research`, phần kiểm và thẻ dùng chung được khi có đường API.
- App nộp nhận định kèm địa chỉ trang và câu trích. Máy chủ tự mở trang (qua `LinkReader`, chặn địa chỉ nội bộ) và bỏ nhận định khi câu trích không có nguyên văn, claim có số ngoài câu trích, có số điện thoại hoặc email, hay trang nằm trong `researchBlockedDomains`. Không câu nào qua thì việc về lại hàng đợi kèm lý do. Kiểm được câu trích có thật; việc claim có diễn đúng ý câu trích thì chủ quán đọc và quyết.
- Trang cần đăng nhập, trang chỉ hiện chữ bằng JavaScript và PDF không kiểm được nên không dùng được làm nguồn.
- Chủ quán chọn từng điều trên thẻ `research_review`. Trước đó không bước nào đọc. Điều đã xác nhận vào chọn ý, soạn và xem lại chiến lược; hết 60 ngày (khu vực 90 ngày) thì thôi đọc. Nguồn `research` điền được ba mục khách mục tiêu trong hồ sơ, không đè câu chủ đã trả lời.
- Khác mục 5.3 của thiết kế: không có cột `summary` vì tóm tắt của mô hình không kiểm được bằng code; không có `job_run_id` vì việc chờ ở `app_tasks` như bốn việc trước. Mỗi góc tìm hiểu là một bản ghi, một thẻ.
- Kế hoạch tuần có chọn tìm hiểu thì chờ chủ quán trả lời hết các thẻ, tối đa 24 giờ rồi soạn với những gì đã có. Nếu chọn ý cũng chạy qua app ngoài thì có thể chờ thêm tối đa 24 giờ.
- Số bài xin khác nhịp đăng đã duyệt thì nhắc trong hộp soạn và trong chat, không chặn. Hộp soạn lấy sẵn số bài theo nhịp đã duyệt.
- `idea_bank.occasion` giữ tên dịp lúc tạo ý, để thẻ kế hoạch tuần ghi bài thuộc dịp nào. Ý tạo trước hôm nay không có tên dịp.

## 22/12/2026 · Khung tìm web qua API, nguồn trả phí, khoá riêng (bước 6, 9, 10)

- Người dùng chỉ cần khung sẵn sàng, nên cả ba phần mặc định tắt và chưa thử với dịch vụ thật. Có khoá mô hình thôi thì chưa đủ để tìm web: phải bật thêm `FEATURE_WEB_SEARCH`, vì máy chủ thường đã có khoá và lượt tìm tính tiền riêng.
- Lượt có tìm web xin JSON bằng lời rồi kiểm bằng code, không dùng khuôn JSON của nhà cung cấp. Vì sao: Claude luôn kèm trích dẫn khi tìm web và không nhận trích dẫn cùng khuôn JSON; không phải bản Gemini nào cũng nhận cả hai.
- Dùng bản `web_search_20250305` của Claude: mọi mô hình đều nhận, không kéo theo chạy code.
- Tiền lượt tìm cộng vào `ai_calls.cost_micro_usd`. Trước khi tìm, gateway so hạn mức còn lại với chi phí cao nhất ước tính; không đủ thì không chạy. Số token mỗi lượt tìm trong ước tính là số đoán, cần chỉnh khi có số thật.
- Tra nhanh trong chat là một lượt gọi riêng, không bật công cụ tìm ngay trong lượt chat. Vì sao: mô hình đọc trang ngoài thì không có công cụ nào khác trong tay, và đếm được số lần. Nguồn do code ghi cuối câu trả lời.
- `external_calls` ghi một dòng cho mỗi cặp lần tìm hiểu và actor, tạo trước khi chạy, nên việc chạy lại không trả tiền lần hai. Không có kết quả dùng được thì không trừ hạn mức, admin vẫn thấy chi phí thật. Apify không báo chi phí thì ghi theo mức trần.
- Actor được phép và đầu vào nằm trong code, tắt hết phần thu thêm phí. Chỉ giữ địa chỉ, chữ, ngày và số liệu của bài; bỏ tên người, ảnh, số điện thoại.
- Khoá riêng mã hoá AES-256-GCM, gắn với thương hiệu và nhà cung cấp, chép sang dòng khác thì không mở được. `KEY_ENCRYPTION_SECRET` chứa được nhiều khoá để đổi dần.
- Lượt gọi bằng khoá riêng ghi `paid_by = brand_key`, không trừ hạn mức. Khoá riêng hỏng thì báo lỗi, không tự chuyển sang khoá hệ thống. Lỗi được xoá mọi chuỗi giống khoá trước khi ghi.

## 22/12/2026 · Thẻ mời tìm hiểu, link chiến lược trong chat, trang bị chặn, bài lẻ theo trụ cột

- Nhờ lập kế hoạch tuần trong chat thì đội gửi một thẻ `research_offer` với hai nút "Tìm hiểu" và "Để sau". Chỉ gửi khi có người nhận việc tìm, chưa có kết quả nào còn hạn hay đang chờ, và chưa có thẻ mời nào đang mở. Thẻ đóng sau 2 ngày.
- Kế hoạch không chờ thẻ mời. Điều tìm được dùng từ lần soạn sau, hoặc khi chủ quán bấm "Soạn lại"; thẻ nói rõ điều này. Muốn chờ tìm xong mới soạn thì vẫn chọn trong hộp Soạn kế hoạch.
- Bấm "Tìm hiểu" là tìm mọi góc ghi trên thẻ, không có ô chọn. Nút không dùng màu nút chính. Thẻ chỉ nói không trừ credit, chưa ghi phần trăm hạn mức vì chưa đo.
- Câu trả lời nào của đội nhắc tới "chiến lược" thì code gắn link "Xem chiến lược", trừ khi tin đó đã có nút mở thẻ. Thông báo sau khi duyệt thẻ chiến lược cũng có link.
- Bộ lọc chép chỉ dẫn từng chặn câu "mình chưa có chiến lược cho kênh…" mà chính chỉ dẫn bảo nói. Câu đó giờ được miễn (`noStrategyLine`).
- Trang bị chặn lưu bằng đường API riêng để không ghi đè phần khác của cấu hình. Nhập link hay tên đều được, hệ thống giữ tên trang; không nhận đuôi chung như `com.vn`.
- "Lên bài giúp mình" ở thương hiệu đã duyệt trụ cột chọn như kế hoạch tuần: trụ cột đang thiếu nhất trước, lấy ý trong kho (kể cả ý app ngoài để lại, ý chủ quán giữ lên đầu), hết thì theo khung của trụ cột. Bài làm ra được ghi vào `idea_bank` để lần sau tính đúng tỉ lệ. Vẫn không chờ app ngoài. Chưa có trụ cột thì chọn như cũ.

## 23/12/2026 · Tự duyệt kế hoạch theo thương hiệu, chat tải nhanh khi đội đang làm

- Thêm ngoại lệ theo yêu cầu của người dùng: spec ghi khách tự duyệt kế hoạch, nay chủ thương hiệu bật được "Tự duyệt kế hoạch" để kế hoạch bài lẻ và kế hoạch tuần được duyệt ngay. Mặc định tắt. Nội dung bài vẫn luôn chờ khách duyệt.
- Chỉ chủ thương hiệu bật hoặc tắt; thành viên khác xem được. Mỗi lần đổi ghi vào nhật ký. Cạnh công tắc ghi rõ "Bật là trừ credit mà không hỏi lại".
- Thẻ vẫn tạo như cũ, rồi một job bấm "Duyệt" qua đúng hàm `act()` với tên người đã bật. Vì sao: dùng lại khoá thương hiệu và việc chỉ duyệt một lần; lỗi thì thẻ còn nguyên. Thẻ ghi "Đã tự duyệt kế hoạch", nhật ký và dòng thời gian của bài cũng ghi là tự duyệt.
- Credit vẫn chỉ trừ khi giao bài, không trừ lúc duyệt. Tin tự duyệt vì vậy nói bài hết bao nhiêu credit và trừ lúc nào.
- "Đủ credit" là số dư sau khi bớt phần các bài đã duyệt mà chưa giao và các lần sửa đang làm. Không đủ thì đội nhắn lý do, thẻ chờ khách. Nạp thêm sau đó không tự duyệt lại thẻ cũ.
- Tính theo lúc yêu cầu soạn: kế hoạch yêu cầu trước khi bật vẫn chờ duyệt. Thẻ hết hạn được gửi lại cũng chờ duyệt.
- API chat trả thêm `working` (soạn chiến lược, soạn kế hoạch, viết bài). Có việc thì web tải lại mỗi 3 giây và hiện một dòng "Đội đang…", hết việc về 15 giây. Bài đang chờ app ngoài hoặc đang bị tạm dừng cũng tính là có việc.

## 23/12/2026 · Nhắc đăng đúng giờ, tự soạn kế hoạch tuần

- Tới giờ đăng mà bài đã duyệt và chưa báo "Đã đăng" thì đội nhắc một lần. Lời nhắc chính là thẻ gói đăng (`publish_pack`), nên có sẵn ở Cần bạn làm. Thẻ đó đang chờ rồi thì chỉ nhắn kèm nút mở thẻ, không làm thẻ thứ hai.
- "Một lần" tính theo giờ hẹn: dời bài sang giờ khác thì nhắc lại ở giờ mới. Bấm "Nhắc lại sau" thì 24 giờ sau nhắc thêm một lần, vì nút đó trước đây hứa nhắc mà không có gì chạy.
- Bài chưa duyệt nội dung thì nhắc một lần trong 12 giờ trước giờ đăng, để bài đăng 7:30 sáng được nhắc từ tối hôm trước. Thẻ duyệt hết hạn thì gửi thẻ mới. Bài vừa giao chưa tới 1 giờ thì không nhắc.
- Thẻ gói đăng hết hạn có nút "Mở lại gói đăng" (`POST /brands/:id/contents/:contentId/publish-pack`).
- Dùng bảng thông báo sẵn có trong app, gửi mọi thành viên thương hiệu. Không nhắc bài demo và bài đã qua giờ trước khi có tính năng này.
- "Tự soạn kế hoạch tuần" mặc định tắt, chỉ chủ thương hiệu bật. Chạy từ 8:00 thứ Bảy tới hết Chủ nhật giờ Việt Nam. Chọn thứ Bảy vì app ngoài có thể mất tới 24 giờ để chọn ý, mà tuần vẫn phải bắt đầu từ thứ Hai.
- Đi qua `WeekPlans.request()` với tên người đã bật và số bài theo nhịp đăng đã duyệt. `brands.auto_planned_week` giữ tuần đã soạn, nên mỗi tuần một lần kể cả khi tắt rồi bật lại.
- Tuần sau đã có bất kỳ bài nào, kể cả một bài lẻ, thì coi là đã có kế hoạch và bỏ qua. Đang tạm dừng thì chờ; mở lại trong cuối tuần đó thì vẫn soạn. Hồ sơ chưa có món thì đội nhắn lý do một lần.
- Bật cả hai công tắc thì cạnh công tắc ghi rõ credit bị trừ hằng tuần mà không hỏi lại.

## 24/12/2026 · Bài tự do cho mọi ngành, kiến thức làm gợi ý, @ và / trong chat

Hướng của người dùng: sản phẩm cho mọi ngành và kênh cá nhân; công thức, kiến thức chỉ để tham khảo; ngành chưa có kiến thức vẫn phải làm tốt.

- **Khác spec và kế hoạch bộ não (mục 8.3, 8.5):** khung ba nhịp hook, câu chuyện, ghé thăm không còn bắt buộc khi mô hình hoặc app ngoài viết. Người viết tự chọn kiểu bài (kể chuyện, hướng dẫn, so sánh, hỏi đáp, xếp hạng, kiểu khác), số đoạn, số cảnh, độ dài và hashtag. Khung chỉ dùng khi không có mô hình hay app ngoài.
- Khung cho phép nằm ở `scriptLimits`: 2–10 đoạn, tổng 10–90 giây, mở đầu không quá 5 giây, tối đa 15 cảnh, lời không quá 7 tiếng mỗi giây.
- Vẫn chặn cứng: giá khác hồ sơ, số điện thoại, địa chỉ không có, con số không có trong dữ liệu, cụm từ bị cấm. Số đếm nhỏ như "3 bước", "cách 2" được phép tới 10 vì không nói gì về thương hiệu.
- Có câu chuyện cho bài thì kịch bản phải giữ ít nhất một chi tiết của nó, ở đoạn nào cũng được. Code không phát hiện được việc bịa mà không có con số; chỗ đó dựa vào lời dặn và người duyệt.
- **Khác báo cáo mục 8.4:** không hỏi chuyện thật trước khi viết nữa. Người viết hỏi khi kiểu bài đã chọn cần, bằng một câu của chính nó. Bài kể chuyện mà chưa có chuyện thì luôn hỏi. Câu hỏi có giá hoặc cụm từ cấm thì thay bằng câu hỏi chung.
- Caption do mô hình hoặc app ngoài viết không bắt buộc nhắc tên món, sản phẩm, dịch vụ (người dùng duyệt 24/12). Vì sao: thử thật qua MCP, caption hợp bài của spa và shop áo đều trượt chỉ vì thiếu tên. Lời dặn yêu cầu có nhắc thì viết đúng tên; code không kiểm tên viết sai. Giá, địa chỉ, con số bịa và từ cấm vẫn chặn. Bản khung giữ nguyên.
- Bỏ hashtag bắt buộc. Hashtag trong khung chỉ được gợi ý khi khung đó viết riêng cho thương hiệu.
- Các cảnh của một đoạn cộng lại bằng độ dài đoạn; code chia lại nếu người viết cộng sai. Lời nói gắn vào cảnh đầu của đoạn.
- Bài cũ (ba nhịp, không ghi kiểu bài) vẫn đọc, sửa và hiển thị được; câu trả lời kiểu cũ của app ngoài đang làm dở vẫn nhận. Không cần migration vì kịch bản và brief là JSON.
- Ngành chưa có khung hay câu hỏi riêng thì dùng khung chung, không dừng bài.
- Bài mẫu "chưa có câu chuyện" tính là đạt nếu mô hình viết được bài qua mọi kiểm tra.
- **Kiến thức:** mỗi việc lấy vài mục hợp nhất theo nhóm, tầng và từ khoá (`knowledge/guidance.ts`): kịch bản 8 nguyên tắc, 7 công thức, 3 concept; caption 4; brief 4; chọn ý 6; chiến lược 8. Chọn bằng code, giống nhau cho mọi bài của cùng thương hiệu, để phần cache của prompt không đổi. Lời luật vào mọi việc viết, chọn ý và chiến lược.
- Bản đã đọc ghi vào refs của bước; chọn ý và chiến lược không có bước nên ghi vào `context_reads`.
- **Câu hỏi tầng hệ thống** viết lại cho mọi ngành bằng lời của đội (`knowledge/neutral-wording.ts`). Mỗi DB tự nhận một lần khi API khởi động: thêm phiên bản mới, lưu trữ bản cũ. Lệnh nạp tài liệu cũng đi qua bước này. Sau đó nhân viên sửa thế nào thì giữ thế ấy. Mục riêng của ngành F&B không đổi.
- **Chat:** @ chọn bài, kế hoạch, hoặc món, sản phẩm và gắn vào chip "Đang nói về" (thêm loại `item`). /lên bài, /tìm hiểu, /sửa mở đúng hộp hoặc thẻ sẵn có, nên chạy được khi chat chưa có mô hình hoặc hết hạn mức. /sửa chỉ điền lời vào thẻ duyệt; người dùng đọc số lượt miễn phí hoặc credit rồi tự bấm gửi.

## 24/12/2026 · Mã bài trong MCP admin

- Mọi công cụ nhận mã bài (`xem_bai`, `xem_brief_truoc`, `lay_viec_tiep_theo`, `yeu_cau_sua`, `de_xuat_doi_ngay`, `de_xuat_huy_bai`) nhận cả ba loại mã: từ kế hoạch, từ hàng đợi và từ số liệu; công cụ có mã thương hiệu vẫn chỉ tìm trong thương hiệu đó. Vì sao: hàng đợi trả mã ý tưởng, còn `xem_bai` và ba công cụ đề xuất không nhận mã này.
- Thẻ đề xuất luôn lưu mã của kế hoạch, nên gửi cùng đề xuất bằng mã khác không tạo thẻ thứ hai.

## 24/12/2026 · Để phần dựng ảnh và video làm sau

- Trước mắt chỉ cần giao brief để người dùng tự quay, dựng video hoặc làm ảnh; chưa làm dựng video, tạo ảnh, slide.
- Đã có brief quay/dựng cho video. Brief cho bài ảnh chưa có.

## 24/12/2026 · Lệnh chat bằng tiếng Anh

- Ba lệnh trong ô chat thành /new, /research, /edit, theo lối quen của các công cụ quốc tế; lời giải thích và phần còn lại của giao diện vẫn là tiếng Việt.
- /lên bài, /tìm hiểu, /sửa vẫn chạy nên ai đã quen không bị gãy.

## 24/12/2026 · Caption và brief đọc bài học

- `caption_write` và `edit_spec_write` đọc bài học đã xác nhận, còn hạn, tối đa 3 như `script_write`, cả khi mô hình hay app ngoài viết. Vì sao: chủ thương hiệu hay sửa caption và cảnh quay, nhưng bài học rút ra chỉ tới kịch bản.
- Đưa cùng các bài học cho cả ba bước, không chia theo loại: bài học không lưu loại; lời dẫn nói chỉ dùng khi hợp với phần đang viết.
- Caption và brief lấy bài học từ bản chụp của kịch bản, như mọi kiến thức khác, để cả bộ theo cùng một phiên bản. Bài học xác nhận sau khi kịch bản xong thì dùng từ bài sau hoặc lần sửa sau.
- Bài học đã đọc được ghi vào `context_reads` của lời gọi mô hình và vào refs của bước. Bản khung không đọc bài học.

## 24/12/2026 · Kho file S3, sao lưu và báo lỗi

- `STORAGE_DRIVER=s3` cho R2; tệp tải lên được kiểm trên đĩa tạm rồi mới đẩy lên bucket, không ghi đè; bucket riêng tư, vẫn đi qua link có chữ ký. Vì sao: tệp sai không bao giờ vào bucket.
- Sao lưu là một tệp mã hoá AES-256-GCM chứa `pg_dump` và số dòng đếm cùng một snapshot, nên khôi phục được so từng bảng. Nơi lưu và khoá truy cập tách khỏi kho file.
- Khôi phục chỉ vào database trống, từ chối database trong `DATABASE_URL`.
- Báo lỗi tự gửi theo giao thức Sentry, không dùng SDK: chỉ gửi loại, mã, vị trí trong mã và vài nhãn kỹ thuật, không gửi nội dung thông báo lỗi hay gì từ yêu cầu. Vì sao: không để lọt chat và dữ liệu khách; đổi lại muốn đọc thông báo phải xem log máy chủ.
- Việc nền chỉ báo khi đã hết lượt thử.


## 24/12/2026 · Đăng nhập và lớp bảo vệ chung

- Mã đăng nhập là số ngẫu nhiên, gửi qua SMTP. Mã cố định `DEV_OTP_CODE` chỉ chạy ở development và test. Chưa có SMS nên người nhập số điện thoại được mời dùng email.
- Production thiếu cấu hình thì không khởi động và liệt kê tên từng biến còn thiếu, không in giá trị.
- Giới hạn tần suất đếm trong bảng PostgreSQL `rate_limits` để nhiều bản API dùng chung mà không cần thêm Redis. Người đã đăng nhập tính theo tài khoản, khách tính theo IP. `POST /mcp` và các route có đoạn `webhook` hoặc `webhooks` được miễn vì tự kiểm tra riêng.
- `TRUST_PROXY` là số proxy đứng trước web, không tính Next.js. Bằng 0 thì bỏ qua `X-Forwarded-For`.
- CSP dùng nonce theo từng lượt tải (`apps/web/src/proxy.ts`), nên mọi trang được dựng theo yêu cầu. Nguồn ngoài cần thêm thì khai trong `CSP_EXTRA_ORIGINS`.
- Tài khoản nội bộ dùng thêm mã TOTP, có 10 mã khôi phục dùng một lần. Production bắt buộc, dev và test thì không (`STAFF_TOTP_REQUIRED`). Mất cả điện thoại lẫn mã khôi phục thì chạy `npm run auth:totp-reset -w @campaign/api`.


## 24/12/2026 · Không bài nào kẹt im lặng, bài kém tự viết lại

- Trượt kiểm tra thì tự viết lại tối đa 2 lần, lần sau đọc lý do và bản vừa trượt. Bản theo khung không viết lại vì sẽ ra y như cũ. Vẫn trượt thì dừng, gửi thẻ "Bài đang dừng": thử lại, sửa hồ sơ hoặc bỏ bài, chưa trừ credit. Không cần nhân viên. Quá hạn chờ (`VIDEO_MATERIAL_TTL_HOURS`) thì tự bỏ bài và báo.
- Hồ sơ đổi trong lúc làm thì tự viết lại từ kịch bản theo thông tin mới, tối đa 2 lần, thay cho việc chờ nhân viên.
- Hết hạn mức là trạng thái riêng `waiting_allowance`: không thử lại, báo một lần dù nhiều bài cùng hết. Mỗi phút hệ thống tự xem hạn mức rồi làm tiếp, nên phần cấp hạn mức không phải gọi gì.
- Lỗi kỹ thuật hết lượt thử của pg-boss được xử lý ở hàng đợi lỗi; việc mất khỏi hàng đợi được xếp lại một lần. "Thử lại" dùng đúng job cũ nên không có bài thứ hai hay lần trừ credit thứ hai. Lần sửa bài đã giao mà không xong thì trả lại bản cũ.
- Chấm điểm mặc định bật khi kịch bản do mô hình viết, dùng chung mô hình đó ở mức thấp nhất. Dưới ngưỡng thì viết lại một lần, giữ bản điểm cao hơn, luôn giao bài; chấm lỗi thì bỏ qua. Bỏ điều kiện phải đủ 200 bài mới đặt ngưỡng, vì ngưỡng không còn chặn bài. Lần sửa theo yêu cầu của chủ thương hiệu không bị viết lại vì điểm.
- Giọng văn là một tiêu chí trong chính lượt chấm đó. Caption chưa được chấm giọng.
- Trần 20 lượt gọi mô hình cho một bài, tính từ lần gần nhất có người đẩy bài (duyệt kế hoạch, yêu cầu sửa, Thử lại). Caption và brief chạy song song nên có thể vượt một lượt.


## 24/12/2026 · Dùng thử khi đăng ký, báo trước khi sắp hết

- Thương hiệu đầu tiên của mỗi tài khoản tự được 3 USD hạn mức mô hình và 100 credit (`TRIAL_MODEL_MICRO_USD`, `TRIAL_CREDITS`; 0 là tắt). Vì sao: trước đây ô chat khoá ngay sau đăng ký, chỉ mở được bằng lệnh.
- "Đầu tiên" là tài khoản chưa làm chủ thương hiệu nào. Chỉ là thành viên giúp việc ở nơi khác thì vẫn được. Thương hiệu tạo trước hôm nay giữ nguyên, và chủ của nó tạo thêm thương hiệu cũng không được dùng thử.
- Đọc link và tách câu trả lời hồ sơ (`brand_extract`, `profile_extract`) tính vào hạn mức. Hết hạn mức thì vẫn lấy phần trang tự công bố (mô tả, giờ mở cửa, giá), vì code đọc không tốn tiền, và đội nói rõ là chưa đọc kỹ.
- Khách chỉ thấy số credit. Hạn mức gọi là "phần dùng của gói", chỉ báo khi sắp hết hoặc đã hết, không nêu con số. "Sắp hết" là còn dưới 20% của lần cấp gần nhất, không phải của tổng từng cấp, để thương hiệu được cấp nhiều lần không bị báo khi vẫn còn nhiều.
- Admin cấp thêm hạn mức và credit ở trang của từng thương hiệu, bắt buộc lý do, ghi nhật ký; ops chỉ xem. Mã của lần bấm là mã dòng được ghi, nên bấm hai lần chỉ cấp một lần. Cấp credit thì bài đang chờ credit chạy tiếp và thẻ nạp của bài đó đóng lại.
- Thẻ kế hoạch báo khi thiếu credit, tính theo số dư lúc xem sau khi trừ các bài đã duyệt mà chưa giao. Vẫn cho duyệt, vì credit chỉ trừ khi giao bài.


## 24/12/2026 · Thanh toán thật bằng SePay và Dodo

- Khách Việt Nam trả VND qua SePay, khách quốc tế trả USD qua Dodo; mặc định theo múi giờ và ngôn ngữ, khách đổi được. Giá do admin nhập, repo không đặt sẵn.
- Chỉ webhook ký đúng hoặc câu trả lời từ máy chủ nhà cung cấp mới cộng credit. Khoản không khớp chờ đối soát, vì cộng sai khó thu lại hơn cộng chậm.
- Mỗi khoản trả cộng cả credit và hạn mức mô hình trong một transaction. Hoàn tiền không để số dư âm.
- Gói tháng qua chuyển khoản chỉ trả cho một tháng, vì ngân hàng không cho tự thu. Credit không hết hạn.
- Nạp giả lập nằm sau cờ `FEATURE_SIMULATED_TOPUP`, luôn tắt ở production. Chi tiết: `docs/thanh-toan.md`.


## 24/12/2026 · Chat cho mọi ngành
- Bộ thử chat có hồ sơ mẫu riêng cho spa, shop thời trang, giáo dục, kênh cá nhân và nhóm chiến lược; chạy riêng bằng `--group`. Thêm `neverInput`: điều không được đưa vào công cụ, như công dụng hay cam kết không có thật.
- `usualItemKind`: làm đẹp, sức khoẻ, giáo dục, du lịch, dịch vụ mặc định là "dịch vụ". Gợi ý và chữ ở khung chat lấy theo `usualKind` của đoạn chat.
- `start()` khoá theo brand để hai lần mở đầu tiên không tạo hai lời chào.


## 24/12/2026 · Dọn trang admin và lịch dịp 2027

- Khi `FEATURE_CREATOR_MARKET` tắt, chỉ hiện cấu hình và danh mục luồng đội AI còn dùng. Mỗi màn chỉ lưu đúng phần nó hiện (`PATCH /admin/settings/business`, `PUT /admin/settings/catalogs/:name`), nên giá trị đang ẩn không bị ghi đè. Vì sao: lưu cả cục dễ làm mất mục ẩn hoặc danh sách trang bị chặn vừa sửa ở màn khác.
- Danh mục sửa từng mục thay cho ô JSON. Mã đang được dữ liệu trỏ tới thì không xoá được (máy chủ chặn, `CATALOG_IN_USE`); đổi tên vẫn được.
- Cài đặt khách bỏ xác minh doanh nghiệp, tên pháp lý, mã số thuế và lịch sử thanh toán giả lập khi cờ tắt: chỉ chiến dịch của chợ creator dùng xác minh, và API lịch sử thanh toán đã tắt cùng cờ. Dữ liệu vẫn giữ.
- Dịp 2027 là dữ liệu thật dùng chung, nạp bằng `occasions:seed`. Mỗi dịp có id cố định, nên chạy lại không đè dịp đã sửa, và dịp đã xoá (có trong Nhật ký) không bị thêm lại. Ngày âm lịch tính theo lịch Việt Nam (giờ +7) và đối chiếu trang tra cứu, ghi vào cột Nguồn.


## 24/12/2026 · Trang chủ theo sản phẩm đang có

- Cờ chợ creator tắt thì trang chủ nói về đội marketing AI cho mọi ngành và kênh cá nhân; bật thì giữ trang chợ cũ (`features/landing/market-landing.tsx`). Vì sao: trang cũ quảng cáo phần đã ẩn.
- Chỉ hứa điều đang có: không dựng video, tạo ảnh, đăng hộ; không số khách, lời khen hay kết quả. Ví dụ kịch bản, brief viết tay và ghi rõ là minh hoạ.
- Chưa ghi con số giá hay credit. Chỗ cho danh sách gói đánh dấu trong `team-landing.tsx`, chờ API thanh toán.
- Liên hệ tư vấn hỏi loại kênh và ngành thay cho số chi nhánh. `leads.branch_count` thành tuỳ chọn, thêm `channel_type`, `industry`; yêu cầu cũ giữ nguyên.
- `/terms` và `/privacy` là bản nháp, ghi ngay trên trang là chưa được luật sư xem, chỗ thiếu thông tin pháp nhân để trống. Đổi cách lưu hay gửi dữ liệu thì sửa `/privacy` cùng lúc.


## 24/12/2026 · Trang chọn gói

- `/brand/billing/plans` hiện gói tháng thành thẻ cạnh nhau (Dùng thử, rồi các gói đang bán), dưới là gói mua lẻ. Trang chủ dùng cùng thẻ, lấy từ `GET /billing/packages`; chưa có gói bán thì vẫn mời liên hệ.
- Gói chỉ khác credit và hạn mức, không khoá tính năng, và tính riêng từng thương hiệu. Vì sao: đã chốt không giới hạn gì ngoài token, và credit vốn ghi theo thương hiệu.
- "Khoảng N bài" lấy credit của gói chia cho giá một bài đang đặt trong Cấu hình, để người mới hiểu credit đáng bao nhiêu.
- Admin ghi quyền lợi từng dòng và đánh dấu một gói khuyên dùng. Mẫu Plus, Pro chỉ điền sẵn chữ, không điền giá hay số credit.
- Gói hiện tại là gói thẻ đang gia hạn, hoặc gói tháng chuyển khoản gần nhất trong một tháng kể từ lúc trả. Đang có gói thẻ thì chưa đổi thẳng sang gói thẻ khác được, phải dừng gia hạn trước.

## 25/12/2026 · Số trong tên, chữ trên hình để trống, lời dặn viết

- Số trong tên thương hiệu, tên người kể và tên món là số đã biết. Vì sao: «T1 Tiệm Vải Mộc» hay «Spa 24h» bị từ chối chỉ vì chính tên của mình. Ngữ cảnh làm bài ghi thêm `brandName`, vì kênh cá nhân không có tên thương hiệu trong người kể.
- Người viết (mô hình hoặc app ngoài) để trống chữ trên hình thì lấy tên món, riêng cảnh có ô địa chỉ lấy địa chỉ; không còn lấy «tên chủ, chủ <thương hiệu>». Vì sao: dòng này lặp lại trên mọi cảnh giữa và không nói gì về bài. Brief theo khung vẫn đặt chữ đúng như khung.
- Lời dặn: lời nói không phải chỉ dẫn quay; không tự thêm bước dịch vụ hay lời hứa mà hồ sơ không ghi (kịch bản và caption), cần thì hỏi qua `needs`. Bộ kiểm chưa bắt được hai lỗi này bằng code.

## 25/12/2026 · Chọn ngành khi đăng ký, nút nhập số liệu

- Đăng ký chủ thương hiệu bắt buộc chọn loại kênh và ngành (`signupSchema`), không còn gán ngành đầu danh sách (`fnb`). Vì sao: tiệm spa, tiệm vải bị làm bài như quán ăn. Onboarding bỏ màn hỏi lại hai thứ này. Không sửa dữ liệu thương hiệu đã tạo.
- Bài đã đăng có nút «Nhập số liệu» (màn Nội dung, màn Kết quả), gọi `POST /brands/:id/contents/:contentId/metrics`. Vì sao: trước đó chỉ nhập được bằng cách nói trong chat, tức là cần mô hình AI.
- Số nhập ở nút đi qua đúng thẻ `metrics_request` rồi xác nhận ngay, nên được lưu, hiện trong chat và kéo theo câu hỏi, bài học y như nói trong chat. Ô để trống giữ số đã có ở mốc đó.

## 25/12/2026 · Đăng trước giờ hẹn, báo số nhập sớm
- Bài đã duyệt chưa tới giờ có nút «Đăng bài này» và chép caption ở màn Nội dung, mở đúng thẻ đăng sẵn có. Vì trước đó đăng sớm chỉ ghi nhận được qua chat, cần mô hình.
- Cách học từ số giữ nguyên (chỉ tính mốc từ 24 giờ); form nhập số và mục Bài học nói rõ điều này, vì trước đó số nhập sớm bị bỏ qua mà chủ không biết.

## 28/12/2026 · Sửa 4 lỗi giao diện
- `backdrop-filter` viết `-webkit-` trước, dòng chuẩn sau. Viết ngược lại thì bản dev bỏ mất dòng chuẩn (Chrome không mờ kính); bỏ hẳn dòng `-webkit-` thì bản production mất mờ trên Safari cũ.
- Giảm chuyển động không còn xoá `translate`, `scale` của mọi phần tử (làm lệch nút phát, nhãn giờ); thay bằng keyframes chỉ mờ dần khai báo trong `workspace.css`. Thêm keyframes có dịch chuyển thì thêm bản mờ dần cùng tên ở đó.
- Thanh bên nằm trên cửa sổ làm việc để menu tài khoản không bị che; số đếm ở danh sách chat không còn bị cắt.

## 28/12/2026 · Ngày đăng của nguồn research, ý bài ghi điều đã dựa vào
- Máy chủ đọc ngày đăng từ thẻ meta hoặc dữ liệu schema.org của trang, không đọc từ chữ trên trang (đầu trang báo hiện ngày hôm nay). Nguồn quá hạn bị loại: khu vực 540 ngày, người xem 730, kiểu nội dung 365 (`researchMaxSourceDays`). Trang không ghi ngày thì giữ và hiện «không rõ ngày». Vì sao: thử 28/12 thấy bài năm 2014 lọt qua như mới.
- Bài trong kế hoạch tuần ghi tối đa 3 điều research nó dựa vào, hiện kèm link trên thẻ. Code chỉ giữ điều chủ đã xác nhận và còn hạn, kiểm lại mỗi lần dựng thẻ. Code không kiểm được ý có thật sự liên quan điều đó không; không ép bài nào phải dùng research.

## 28/12/2026 · Sửa 3 lỗi gặp khi thử trọn luồng
- Địa chỉ nói rút gọn từ đầu («12 Võ Văn Ngân, Linh Chiểu») được nhận trong kịch bản, caption và chữ trên hình. Trước đó chỉ nhận khi chép đủ cả địa chỉ, câu đúng bị loại như giá hay số điện thoại. Địa chỉ khác hồ sơ vẫn bị chặn.
- Từ cấm «AI» trong câu trả lời chat chỉ bắt chữ in hoa. Trước đó bắt cả «ai» (người nào), nên câu như «Bạn muốn ai lên hình?» bị thay bằng câu báo không trả lời được. Việc cấm nhắc tới AI giữ nguyên.
- «Làm bài mới» không nêu ngày thì lấy buổi sáng chưa có bài nào, như «Lên bài giúp mình». Trước đó luôn lấy ngày mai nên hai bài có thể trùng giờ.

## 28/12/2026 · Chặn cam kết chữa bệnh; chat nói mình là trợ lý AI
- Ngành làm đẹp và sức khoẻ không được cam kết chữa khỏi hay hiệu quả tuyệt đối («trị dứt điểm», «khỏi hẳn», «hết mụn sau 3 buổi», «cam kết hiệu quả», «an toàn 100%», «không tái phát»). Chặn bằng mẫu câu trong code (`knowledge/health-claims.ts`), không phải cụm cấm trong kho, để không ai phải phát hành gì và không bị tắt nhầm. Ngành khác không đổi; câu phủ nhận («không hứa trị dứt điểm») và «100% thảo dược», «cam kết đúng giờ» vẫn qua.
- Chặn ở lúc ghi hồ sơ (câu trả lời, ghi nhớ, món, địa chỉ link/research, chuyện thật, giọng) và lúc kiểm bài. Cam kết đã lưu từ trước không còn đưa cho người viết. Mục «cần tránh» được ghi vì đó là lời cấm.
- Bài làm dở từ trước cũng bị kiểm theo luật này (áp lên ảnh chụp kiến thức). Riêng việc app ngoài đã nhận trước khi đổi mã thì chấm theo đề bài đã đưa; hết hạn giữ là hết.
- Câu «Mình là trợ lý AI của đội, không phải người thật» nằm trong lời dặn nên được miễn kiểm chép chỉ dẫn, nếu không nó tự bị chặn (thấy khi thử bằng mô hình thật).
- Chủ quán được báo nguyên văn cụm bị chặn và lý do. Trong chat, câu lưu ý do code thêm, không phụ thuộc mô hình.
- Hỏi «bạn là người hay máy» thì chat trả lời mình là trợ lý AI, đúng như dòng đầu khung chat (Q10). Chỉ đúng cụm «trợ lý AI» được qua; mọi nhắc khác tới AI, mô hình, hệ thống vẫn bị chặn. Thay cho dòng «Việc cấm nhắc tới AI giữ nguyên» ở mục trên.

## 29/12/2026 · Research: một lần bấm, dùng được ngay, người xem là chính
Theo yêu cầu chủ repo: research phải tiện nhất cho chủ quán.
- Một lần bấm tìm cả các góc làm được (người xem, kiểu nội dung, khu vực). Kết quả gom vào một thẻ khi mọi góc đã xong; góc nào quá 2 giờ chưa về thì không đợi.
- Nhận định qua được kiểm câu trích là **dùng ngay**, chủ quán không phải bấm gì; thẻ tích sẵn, chỉ bỏ tích chỗ sai, rồi điều bị bỏ không còn được dùng. Thay cho luật cũ «chưa xác nhận thì chưa đọc». Tuần đang đợi research cũng soạn luôn. Rủi ro: điều đúng câu trích nhưng không hợp với quán vẫn được dùng làm tham khảo cho tới khi chủ bỏ.
- Phần điền vào Hồ sơ vẫn chỉ ghi khi chủ xác nhận.
- Được dán link video hoặc lời khách (không bắt buộc) để dẫn hướng tìm. Code bỏ số điện thoại, email, @tên, dòng chỉ có tên người và phần theo dõi của link; tên nằm giữa câu thì code không nhận ra được. Phần dán vào bị xoá khi tìm xong. Lời dán không được làm câu trích.
- Góc khu vực thu gọn: tối đa 3 nhận định, 4 lượt tìm, chỉ điều làm đổi được bài đăng; trên thẻ được gập lại.

## 29/12/2026 · Chặn chuyện bịa về quán, sửa cách tìm khu vực và người xem

- Đội không được viết cách làm của quán khi quán chưa nói: code chặn câu vừa nói về chính quán («ở đây», «bên mình», tên quán) vừa có dạng «không/chỉ <việc>» hay «tự <làm>» mà hồ sơ, điều đã xác nhận, chuyện kể và lời sửa không có. Áp cho ý đội đề xuất, kịch bản, caption, chữ trên hình; không áp cho chữ chủ tự viết. Điều tìm trên mạng không tính là chủ đã nói.
- Giới hạn biết trước: nói cách khác («cổ được giữ yên»), không xưng «ở đây/bên mình», hay khẳng định kiểu khác thì lọt. Chủ đọc bài vẫn là lớp kiểm cuối. Chọn hẹp để không chặn oan câu hỏi, lời khuyên người xem và chuyện nơi khác.
- Góc khu vực ra rỗng vì lời dặn cũ bỏ mất «ai ở quanh», đòi thứ ít trang đăng và không chỉ cách tìm. Nay có bốn loại được nhận (ai ở quanh, dịp, giờ đông, tên gọi), dặn tìm theo tên cũ và mốc gần đó; tối đa 4 nhận định, 6 lượt tìm. Không có thì vẫn trả rỗng.
- Góc người xem: tìm theo bốn hướng (hỏi gì trước khi chọn, điều làm bỏ đi, hoàn cảnh tìm đến, thói quen mới), cho từng món; ít điều khác nhau thì tìm tiếp khi còn lượt. Chung cho mọi ngành.

## 30/12/2026 · Sửa các lỗi còn lại sau lần chạy thử cả luồng

- Câu nhờ viết bài có nêu giá khác giá trong hồ sơ không còn thành đề xuất đổi giá: công cụ từ chối, trợ lý nói giá đang ghi và hỏi giá đã đổi chưa. Câu hỏi "nên làm bài gì" không còn tạo bài hay kế hoạch: trợ lý gợi ý, hỏi lại và ghi nhận điều vừa kể. Cả hai nhận bằng mẫu câu, nói kiểu khác vẫn có thể lọt, khi đó chỉ còn lời dặn mô hình.
- App ngoài nộp chiến lược, bài học hay ý bài mà có mục bị loại thì kết quả trả về kèm `dropped`: mục nào và vì sao. Vẫn là `passed` vì phần còn lại đã được dùng.
- Thẻ duyệt bộ nội dung mở được kịch bản, caption và brief quay ngay tại chỗ.
- Bài đã duyệt mà chưa có kịch bản hiện ở "Đang làm" (lấy từ kế hoạch), để chủ biết bài không mất khi đang chờ viết.
- Không nới hay siết thêm research khu vực và bộ chặn chuyện bịa: chưa có cách nào chắc hơn mà không chặn oan.

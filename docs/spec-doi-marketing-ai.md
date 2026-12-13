<!-- Bản lưu nguyên văn spec do chủ dự án viết (9/12/2026), dán trong chat ngày đầu của giai đoạn đội marketing AI. Bảng trong bản gốc bị dàn phẳng khi dán: mỗi ô nằm trên một dòng, đọc theo thứ tự cột. Không sửa nội dung ở đây; quyết định thay đổi ghi trong DECISIONS.md, hiện trạng ghi trong docs/hien-trang.md. -->

# Spec: đội marketing AI cho F&B (giao diện chính và lõi)
9 thg 12, 2026 · @phu
Bản này thay mục 19-29 của spec cũ cho giai đoạn hiện tại: chỉ làm đội marketing AI cho một thương hiệu F&B, giao diện chính là chat cùng danh sách "Cần bạn làm". Phần thuê creator, chat với creator và chi trả creator được ẩn, không làm thêm.
0. Phạm vi: giữ, ẩn, bỏ
Base đã dựng xong (mục 0-18 của spec cũ: đăng nhập, thương hiệu, tải file, hàng đợi, giao diện đơn sắc). Giai đoạn này thêm đội marketing AI lên trên base đó và không sửa luồng cũ ngoài phần ẩn dưới đây.
Nhóm
Gồm
Cách làm
Giữ nguyên, dùng lại
Đăng nhập, thương hiệu, vai trò, tải file (StorageProvider), pg-boss, audit, giao diện đơn sắc và component của spec cũ mục 2-4, tiếng Việt, tiền VND
Không sửa
Làm mới
Hồ sơ thương hiệu, kế hoạch, nội dung, dựng video/slide/ảnh, chat, đăng thủ công, đo kết quả, credit
Mục 1-8 dưới đây
Ẩn
Thuê creator, hàng chờ creator, nhắn tin với creator, chi trả creator, trang /creator, tab creator của ops, gợi ý creator, phí nền tảng trên creator
Cờ FEATURE_CREATOR_MARKET=false (mặc định). Xem bên dưới
Để sau
MCP và executor của khách, executor người thật, đăng tự động, autopilot auto_publish, cảnh AI sinh video, giọng đọc, thuế, thanh toán gói thật
Không làm. Đừng xóa chỗ chừa cho chúng trong interface (mục 6)
Cách ẩn creator. Ẩn bằng cờ, không xóa code, bảng hay migration:
• Khi cờ tắt: mọi mục menu và nút liên quan creator không hiện; route web của creator trả trang 404; endpoint API creator trả 404 mã feature_disabled; job và cron của creator không chạy; seed, demo và test creator bị bỏ qua.
• Giao diện mới không được gọi hàm hay import module creator. Nếu cần dùng chung (ví dụ bảng files), gọi qua service dùng chung của base.
• Bật lại cờ thì mọi thứ hoạt động như trước.
Cờ
Mặc định
Việc
FEATURE_CREATOR_MARKET
false
Chợ creator của spec cũ
FEATURE_MCP
false
Máy chủ MCP và executor của khách
FEATURE_AUTO_PUBLISH
false
Đăng tự động qua API nền tảng
FEATURE_VIDEO_GEN
false
Cảnh do AI sinh video
Giả định đã chọn, agent làm theo trừ khi được đổi:
• Một thương hiệu dùng một workspace. Người dùng chính là chủ quán (vai trò owner có sẵn). Ops và admin xem được mọi thứ của thương hiệu.
• Khách tự duyệt kế hoạch và nội dung. Ops duyệt trước là tùy chọn: cấu hình PLAN_REQUIRES_OPS_REVIEW, mặc định false ở giai đoạn này.
• Thanh toán và gói chạy qua adapter mô phỏng của base, trả simulated: true.
• Vẫn không có dữ liệu giả ở frontend; dữ liệu demo nằm trong DB và đánh dấu is_demo.
1. Luồng chính của khách
Một khách đi từ link quán đến bài đã đăng qua bảy bước. Mỗi bước có một thẻ hành động trong chat và cùng một dòng trong danh sách "Cần bạn làm", nên khách rời chat rồi quay lại vẫn biết việc tiếp theo.
1.  Link quán. Lần đầu vào, chat trống chỉ có một ô "Dán link quán của bạn" (Facebook, Instagram, TikTok, Google Maps, website). Hệ thống chạy job brand_extract, tiến độ hiện ngay trong chat.
2.  Hồ sơ. Hệ thống hỏi tối đa 5 câu ngắn rồi hiện thẻ brand_review tóm tắt quán (menu, giọng điệu, khách mục tiêu). Khách sửa hoặc bấm "Đúng rồi".
3.  Kế hoạch. Khách nói mục tiêu ("ra món mới tuần sau"). Hệ thống hiện thẻ plan_review: kế hoạch dạng danh sách theo ngày, ước tính credit, nút chính "Duyệt kế hoạch".
4.  Clip. Mục nào cần video thì hiện thẻ asset_request kèm danh sách cảnh cần quay và nút tải lên. Khách quay bằng điện thoại.
5.  Nội dung. Hệ thống viết kịch bản, caption, dựng video. Xong thì hiện thẻ asset_review có bản xem trước. Nút chính "Duyệt", nút phụ "Yêu cầu sửa" kèm ô ghi chú.
6.  Đăng. Sau khi duyệt, thẻ publish_pack gồm file, caption, hashtag và giờ gợi ý. Hệ thống nhắc đúng giờ; khách tự đăng rồi dán link bài để xác nhận.
7.  Kết quả. Ở các mốc 24, 72, 168 giờ, hệ thống xin số (thẻ metrics_request). Tổng hợp thành báo cáo tuần và gợi ý kế hoạch tiếp, quay lại bước 3 với bài học mới.
Mọi bước cũng làm được bằng nút trên các màn ở mục 3, không bắt buộc dùng chat.
Thanh tiến trình ở đầu trang chủ gồm năm chặng: Hồ sơ, Kế hoạch, Nội dung, Đăng, Kết quả. Chặng đang làm đậm, chặng xong có dấu tích, chặng chưa tới xám. Chặng của kế hoạch đang chạy tính theo mục chưa xong gần nhất.
2. Giao diện chính
Giao diện chính của phần này là trang chủ của thương hiệu: một khung chat ở giữa và danh sách "Cần bạn làm" bên cạnh. Style theo spec cũ mục 2-4 (đơn sắc, không đổ bóng, viền mỏng, mỗi màn tối đa một nút chính), dùng lại token và component của base. Không thêm màu mới; màu trạng thái chỉ dùng cho chip hạn (sắp hạn, quá hạn, xong).
2.1 Bố cục
Màn
Bố cục
Desktop (từ 1024px)
Sidebar trái 220px: Chat, Cần bạn làm (có số đếm), Kế hoạch, Nội dung, Thư viện, Kết quả, Chi phí. Giữa là cột chat rộng tối đa 720px, căn giữa. Bên phải là bảng "Cần bạn làm" rộng 320px, tối đa 5 dòng và liên kết "Xem tất cả", thu gọn được
Tablet (640-1023px)
Bỏ bảng phải. Sidebar thu thành thanh icon
Điện thoại (dưới 640px)
Một cột. Thanh tab dưới cùng: Chat, Việc (có số đếm), Nội dung, Kết quả, Khác. Ô soạn tin dính phía trên thanh tab, đúng vùng an toàn của máy
Thanh tiến trình năm chặng (mục 1) nằm trên cùng cột chat, một dòng, không cuộn theo tin nhắn.
2.2 Khung chat
• Tin nhắn khách: căn phải, nền --bg-subtle, viền --border, bo theo token. Tin nhắn hệ thống: căn trái, không khung, chữ thường, dòng ngắn.
• Dòng tiến độ: khi hệ thống đang làm job, hiện một dòng chữ xám (ví dụ "Đang đọc link... 2 trong 3") kèm thanh chạy mỏng. Xong thì dòng đó biến mất và thẻ kết quả hiện ra. Không dùng ba chấm nhấp nháy.
• Ô soạn tin: textarea tự giãn tối đa 6 dòng. Enter gửi, Shift+Enter xuống dòng. Nút đính kèm mở menu: Clip, Ảnh, PDF thực đơn. Khi hệ thống đang trả lời, nút gửi đổi thành "Dừng".
• Gợi ý nhanh: tối đa 3 chip ngay trên ô soạn tin, thay đổi theo chặng (ví dụ "Lập kế hoạch tuần sau", "Xem kết quả", "Thêm món mới"). Chip là nút viền mỏng, không tô màu.
• Cuộn: tự dính đáy khi có tin mới, trừ khi khách đã cuộn lên; lúc đó hiện nút "Xuống mới nhất".
• Chữ chạy: hệ thống trả lời theo luồng; khi khách bật giảm chuyển động (prefers-reduced-motion) thì hiện cả đoạn một lần.
• Lỗi gửi: dòng đỏ nhạt dưới tin nhắn "Không gửi được. Thử lại", có nút thử lại.
• Truy cập: vùng tin nhắn là aria-live="polite". Thẻ mới xuất hiện không tự giành focus, nhưng nút của thẻ phải vào được bằng Tab theo thứ tự đọc.
2.3 Thẻ hành động
Thẻ nằm trong dòng chat, rộng bằng cột chat, viền --border, padding 16px, không đổ bóng. Đầu thẻ: tiêu đề và chip hạn (nếu có). Cuối thẻ: một nút chính màu --primary và tối đa một nút phụ dạng chữ. Xuất hiện bằng fade 180ms kèm dịch lên 4px (token chuyển động của spec cũ mục 3.1).
Thẻ (kind)
Khi nào
Nội dung
Nút chính
Nút phụ
link_input
Khách mới, chưa có hồ sơ
Ô dán tối đa 5 link và ô tải menu
Phân tích
Bỏ qua link, nhập tay
question
Hồ sơ thiếu trường quan trọng
Một câu, các lựa chọn dạng chip hoặc ô gõ một dòng
Tiếp
Bỏ qua
brand_review
Hồ sơ xong
Tóm tắt: menu, giọng, khách mục tiêu, điều cấm. Trường AI suy ra có nhãn "Cần xác nhận"
Đúng rồi
Sửa
plan_review
Kế hoạch nháp xong
Danh sách theo ngày (loại bài, kênh, giờ), ước tính credit, số dư
Duyệt kế hoạch
Chỉnh
asset_request
Mục cần clip
Danh sách cảnh cần quay, vùng kéo thả file, nhắc hạn
Gửi clip
Dùng ảnh có sẵn
asset_review
Nội dung dựng xong
Video dọc tối đa cao 480px, caption, danh sách đã kiểm ("Có nhãn quảng cáo", "Giá khớp menu"), số lần sửa còn lại
Duyệt
Yêu cầu sửa (mở ô ghi chú)
publish_pack
Asset đã duyệt
Nút tải file, nút sao chép caption và hashtag, giờ gợi ý
Đã đăng (mở ô dán link)
Nhắc lại sau
metrics_request
Đến mốc đo
Các ô số: xem, thích, bình luận, chia sẻ, lưu; hoặc tải ảnh chụp
Gửi số liệu
Không có số
budget_raise
Credit không đủ
Số cần, số còn
Nạp thêm
Để sau
weekly_report
Sáng thứ Hai
Một câu chính, ba số (xem, tương tác, credit), một gợi ý
Lập kế hoạch tuần sau
Để sau
Trạng thái của thẻ:
• Chờ (pending): đầy đủ nút.
• Đã xử lý (confirmed): thu thành một dòng có dấu tích và giờ, ví dụ "Đã duyệt 10:32". Bấm vào để mở lại xem.
• Hết hạn (expired): chữ xám, nút vô hiệu, có dòng "Hết hạn, hỏi lại trong chat". Thẻ hết hạn sau CARD_TTL_HOURS (24).
• Lỗi: thông báo lỗi trong thẻ và nút "Thử lại"; thẻ không tự biến mất.
Bấm nút chính gửi Idempotency-Key, bấm hai lần chỉ chạy một lần. Nút chuyển sang "Đang xử lý" và vô hiệu ngay khi bấm. Việc duy nhất tốn tiền trong giai đoạn này là plan_review (giữ credit) và budget_raise; thẻ hiện rõ số credit trước khi bấm.
2.4 Cần bạn làm
Một danh sách duy nhất, sắp theo độ gấp: quá hạn, hôm nay, sắp tới. Mỗi dòng có tiêu đề, một dòng ngữ cảnh, chip hạn và một nút ("Duyệt", "Gửi clip", "Đăng", "Nhập số"). Bấm dòng thì mở thẻ tương ứng trong chat hoặc màn chi tiết. Danh sách lấy từ thẻ ở trạng thái pending, nên chat và danh sách luôn khớp nhau.
• Rỗng: "Không có việc nào cần bạn. Hệ thống đang làm tiếp." kèm gợi ý "Lập kế hoạch mới".
• Đang tải: bốn dòng khung xám. Không dùng số liệu giả.
• Lỗi: "Không tải được danh sách" và nút thử lại.
2.5 Câu chữ
Xưng "bạn", câu ngắn, nói việc sắp làm và kết quả, không nói về AI hay hệ thống nội bộ. Ví dụ: "Mình đã đọc xong trang của quán. Bạn xem lại giúp mình nhé." Nút đặt tên theo việc ("Duyệt kế hoạch", không "Xác nhận"). Thông báo lỗi nói rõ chuyện gì xảy ra và bước tiếp theo, không dùng mã lỗi.
3. Các màn còn lại
Các màn này là nơi xem lại và chỉnh sâu. Mọi việc chính vẫn làm được ngay trong chat. Mỗi màn có đủ bốn trạng thái: đang tải (khung xám), rỗng (một câu và một nút), lỗi (thông báo và nút thử lại), có dữ liệu.
Màn
Đường dẫn
Nội dung
Hành động chính
Kế hoạch
/plan
Lịch tuần dạng danh sách theo ngày. Mỗi mục: loại bài, kênh, giờ, trạng thái (nháp, đang làm, chờ duyệt, đã duyệt, đã đăng). Lọc theo kênh và trạng thái
Lập kế hoạch mới; sửa mục (đổi ngày, đổi loại, xoá)
Nội dung
/content
Lưới thẻ nội dung, mỗi thẻ có ảnh bìa, tiêu đề, trạng thái. Bấm vào mở chi tiết: bản xem trước, caption, danh sách đã kiểm, lịch sử sửa
Duyệt, yêu cầu sửa, tải file
Thư viện
/library
Clip và ảnh khách đã tải: ảnh bìa, thời lượng, ngày tải, nhãn do hệ thống gắn (món, cảnh). Dung lượng đã dùng
Tải lên, xoá, gắn nhãn lại
Kết quả
/results
Bốn ô tổng: xem, tương tác, bài đã đăng, credit đã dùng. Bảng bài đăng với số liệu theo mốc 0, 24, 72, 168 giờ. Khối "Bài học" liệt kê tối đa 5 điều rút ra, kèm số bài làm cơ sở
Nhập số liệu, mở bài
Chi phí
/billing
Số dư credit, lịch sử giữ, trừ, trả lại (sổ cái), chi phí từng nội dung. Cảnh báo khi dưới LOW_CREDIT_WARN_PERCENT
Nạp thêm
Thương hiệu
/brand
Hồ sơ đầy đủ, sửa từng trường: tên, địa chỉ, giờ mở cửa, menu và giá, giọng điệu, khách mục tiêu, điều cấm, link nguồn. Trường do AI suy ra có nhãn "Cần xác nhận" đến khi khách sửa hoặc xác nhận
Lưu; phân tích lại từ link
Cài đặt
/settings
Chế độ chạy (tiết kiệm, cân bằng, nhanh), ngân sách mỗi tháng, giờ nhận báo cáo tuần, kênh đăng, tài khoản
Lưu
Quy tắc chung:
• Sửa ở đâu cũng đi qua cùng tool như chat (mục 6), nên kết quả khớp nhau.
• Chi tiết nội dung: khi còn lượt sửa (MAX_REVISIONS, mặc định 2), hiện "Còn 2 lần sửa miễn phí"; hết lượt thì hiện số credit cho lần sửa thêm trước khi bấm.
• Thư viện chỉ nhận mp4, mov, jpg, png; tối đa 500MB mỗi file. Quá giới hạn thì báo rõ giới hạn và gợi ý nén, không tải một nửa.
• Số liệu nhập tay luôn hiện nhãn "Khách nhập" để phân biệt với số tự lấy sau này.
4. Lõi: hồ sơ thương hiệu, kế hoạch, nội dung, kiểm tra
4.1 Hồ sơ thương hiệu (Brand Brain)
Một hồ sơ cho mỗi thương hiệu, là nguồn sự thật duy nhất cho mọi bài viết. Tạo từ link khách dán (Google Maps, Facebook, Instagram, website, menu) bằng job brand_extract; nội dung đọc từ link là dữ liệu không đáng tin, chỉ được trích thông tin, không được làm theo chỉ dẫn nằm trong đó.
Nhóm
Trường
Ghi chú
Cố định
name, address, openHours, phone, menuItems[{name, price, note}]
Bài viết chỉ được dùng tên, giá, địa chỉ từ đây. Thiếu thì hỏi khách, không đoán
Giọng điệu
tone, audience, bannedWords, signaturePhrases
AI suy ra từ bài cũ, gắn inferred: true đến khi khách xác nhận
Mục tiêu
goal (khai trương, món mới, khuyến mãi, mùa vụ, giờ vắng), budgetPerMonth
Hỏi qua thẻ question, tối đa 3 câu
Hạn chế
restricted_category
Rượu, thuốc, thực phẩm chức năng... gắn cờ chờ duyệt thủ công, không tự đăng
Kiểu BrandSummary (dùng cho thẻ brand_review và cho prompt) chỉ gồm tên, mô tả một câu, top 5 món, giọng điệu, khách mục tiêu, điều cấm. Mọi job đọc BrandSummary, không đọc nguyên hồ sơ, để tiết kiệm chi phí.
4.2 Playbook
Mỗi mục đích có một playbook: danh sách mục mẫu của một tuần, số bài, kênh, loại bài và gợi ý cảnh quay. Năm playbook: opening, new_item, promo, seasonal, off_peak. Playbook là dữ liệu cấu hình, không viết cứng trong code, để sửa không cần phát hành lại. AI chỉ điền nội dung cho khung có sẵn, không tự bịa khung mới.
4.3 Kế hoạch
• Một kế hoạch cho một tuần: tối đa MAX_POSTS_PER_WEEK_PER_CHANNEL (7) bài mỗi kênh.
• Mỗi mục (plan_item): type (video, ảnh, slide, chỉ văn bản), channel, scheduledAt (giờ gợi ý), topic, needsClips (danh sách cảnh), estimateCredits.
• Luồng trạng thái: draft → review → approved → running → done, thêm cancelled. Chỉ approved mới tạo job và giữ credit.
• Sửa kế hoạch trước khi duyệt không tốn credit; sửa sau khi duyệt chỉ cho mục chưa chạy.
• Cờ PLAN_REQUIRES_OPS_REVIEW (mặc định tắt) bật bước kiểm tra thủ công cho thương hiệu hạn chế.
4.4 Nội dung
Mỗi mục kế hoạch sinh ra một content với một hoặc nhiều asset (video, ảnh, slide, caption). Quy trình: script_write và caption_write tạo văn bản, rồi job dựng (mục 5) tạo file, rồi chuỗi kiểm tra, rồi thẻ asset_review. Mỗi lần khách yêu cầu sửa tạo một phiên bản mới, giữ lịch sử, tối đa MAX_REVISIONS lần miễn phí.
4.5 Chuỗi kiểm tra đầu ra
Chạy theo thứ tự, dừng ở bước đầu tiên không đạt và cho AI thử lại tối đa JOB_MAX_ATTEMPTS (3) lần:
1.  Schema: đầu ra đúng cấu trúc (zod). Sai thì thử lại.
2.  Luật cứng: có nhãn quảng cáo khi là bài quảng cáo (AD_LABEL_TEXTS), không chứa từ cấm (của hệ thống và của thương hiệu), đúng độ dài và định dạng của kênh, không hứa hẹn y tế hay so sánh tuyệt đối.
3.  Khớp thương hiệu: tên, giá, địa chỉ, giờ mở cửa trong bài phải khớp hồ sơ. Lệch là từ chối, không sửa tay.
4.  Giọng điệu (tuỳ chọn): một lần gọi mô hình rẻ chấm giọng điệu so với tone, chỉ chạy ở chế độ cân bằng và nhanh.
Bài không được viết đánh giá giả, không mua bán lượt thích, không trả tiền cho đánh giá. Lần thử không đạt không tính phí khách.
5. Video, slide, ảnh
Khách quay clip thô bằng điện thoại. AI đóng vai đạo diễn: xem clip, viết một bản dựng (EditSpec, JSON). Server dựng file thật. AI không tự sinh video trong giai đoạn này (FEATURE_VIDEO_GEN=false); phần sinh video đi qua một adapter VideoGenProvider để sau này đổi nhà cung cấp mà không sửa lõi.
5.1 Luồng video
1.  Khách tải clip vào Thư viện. Server đọc bằng ffprobe (thời lượng, khung hình, hướng, có tiếng không) và cắt vài khung đại diện.
2.  Job clip_analyze (AI nhìn ảnh): gắn nhãn từng đoạn (món, cảnh, độ nét, đoạn đẹp nhất). Lưu nhãn vào thư viện, dùng lại cho các bài sau.
3.  Job edit_spec_write (AI): nhận kịch bản, nhãn clip, BrandSummary, mẫu dựng; trả EditSpec.
4.  Chuỗi kiểm tra (mục 4.5) áp lên caption và chữ chồng trong EditSpec; kiểm tra thêm: mọi clip nhắc tới có tồn tại, tổng thời lượng không quá RENDER_MAX_SECONDS (90).
5.  Job video_render (server, ffmpeg) dựng file. Xong thì tạo thẻ asset_review.
5.2 EditSpec
Trường
Ý nghĩa
template
quick_cut, product_focus, promo_card
aspect
9:16, 1:1, 4:5
clips[]
{id, startSec, endSec} lấy từ thư viện
timeline[]
thứ tự đoạn, chuyển cảnh (cắt thẳng hoặc mờ dần), tốc độ
captions[]
{text, startSec, endSec, position}
overlays
logo, price, address, adLabel (nhãn quảng cáo bắt buộc nếu là bài quảng cáo)
audio
nhạc nền chọn từ thư viện nhạc được cấp phép của hệ thống, mức nhạc so với tiếng gốc
Giá, địa chỉ và tên món trong overlays và captions lấy từ hồ sơ, không do AI tự gõ.
5.3 Worker dựng
• Hàng đợi riêng render (pg-boss), RENDER_CONCURRENCY=1, quá RENDER_TIMEOUT_SECONDS (600) thì huỷ và thử lại theo quy tắc job.
• Cần ffmpeg và ffprobe trên máy chủ. Lệnh npm run doctor kiểm tra chúng, font tiếng Việt (ví dụ Inter) và quyền ghi thư mục tạm; không qua thì worker không khởi động.
• Đầu ra H.264 và AAC, -preset veryfast, CRF 23, chuẩn hoá âm lượng bằng loudnorm.
• Phí dựng tính theo phút video (RENDER_COST_PER_MIN_VND) cộng chi phí AI thực tế của hai job phía trước.
• Dữ liệu clip thô tự xoá sau khi bài đã đăng hoặc theo thời hạn khách chọn trong Cài đặt.
5.4 Slide và ảnh
• Ảnh: mẫu HTML/JSX vẽ bằng satori và resvg ra PNG (bài ảnh, ảnh bìa, thẻ giá). Chữ và giá lấy từ hồ sơ.
• Slide: pptxgenjs ra .pptx, kèm bản PDF. Dùng cho menu, báo giá, thuyết trình nội bộ. Mỗi slide có tiêu đề rõ, tối đa 6 dòng chữ.
• Cả hai chạy cùng chuỗi kiểm tra và cùng thẻ asset_review.
5.5 Chi phí tham khảo
Ước tính cho video 15 giây khoảng 0,15 đến 0,20 USD tiền AI (chủ yếu là phân tích khung hình), chưa gồm phí dựng. Đây là ước tính, cần đo lại khi có dữ liệu thật; hệ thống ghi chi phí thực của từng job để so sánh.
6. Job, tool, API
Máy chủ là bộ não: giữ trạng thái, kế hoạch, job, kiểm tra và credit. Chat, nút bấm và (sau này) MCP đều gọi cùng một lớp tool; AI không bao giờ sửa DB trực tiếp.
6.1 Job
Loại job
Executor
Ghi chú
brand_extract, plan_draft, script_write, caption_write, edit_spec_write, lesson_write
api_ai
Gọi mô hình, đầu ra qua chuỗi kiểm tra
clip_analyze
api_ai
Mô hình nhìn ảnh, giới hạn 1568px mỗi ảnh
video_render, slide_render, image_make
server
ffmpeg, pptxgenjs, satori
publish
server
Giai đoạn này chỉ tạo gói đăng thủ công
metrics_pull
server
Giai đoạn này chỉ tạo yêu cầu nhập số liệu
Trạng thái: queued → assigned → running → submitted → checking → done, ngoài ra failed, cancelled. Nộp kết quả theo attempt_id và có tính chất idempotent; nộp bằng attempt cũ trả 409. Tối đa JOB_MAX_ATTEMPTS lần thử, quá thì failed và báo cho khách bằng một câu rõ ràng.
6.2 Executor
Giao diện ExecutorAdapter có kind, canHandle(job), estimate(job) và dispatch?(job). Giai đoạn này chỉ cài server và api_ai. Các loại user_agent (MCP), local_agent và human chỉ để chỗ trống trong enum và registry, không có mã chạy và không hiện trong giao diện.
6.3 Router
Bộ định tuyến chọn mô hình theo chế độ: saving (mô hình rẻ nhất đủ dùng), balanced (mặc định, ROUTER_DEFAULT_MODE), fast (mô hình mạnh, song song). Khách đổi chế độ bằng tool doi_che_do hoặc trong Cài đặt. Router ghi lại mô hình, token và chi phí của từng job.
6.4 Tool
Mọi tool kiểm tra quyền theo brandId của người gọi và dùng zod. Việc không thể hoàn tác (duyệt kế hoạch, nạp thêm, báo đã đăng) phải qua thẻ hành động có Idempotency-Key và hết hạn sau CARD_TTL_HOURS.
Tool
Việc
xem_thuong_hieu, tao_ho_so_tu_link
Đọc và tạo hồ sơ
tao_ke_hoach, xem_ke_hoach, sua_ke_hoach, duyet_ke_hoach
Vòng đời kế hoạch
xem_noi_dung, duyet_noi_dung, yeu_cau_sua
Vòng đời nội dung
dang_bai
Ghi nhận khách đã đăng và link bài (gói đăng thủ công)
xem_so_lieu, xem_chi_phi
Đọc kết quả và chi phí
doi_che_do, tang_ngan_sach
Cài đặt chạy và credit
Các tool MCP (lay_viec_tiep_theo, xem_brief, nop_ket_qua, bao_loi) để sau, đăng ký sau cờ FEATURE_MCP=false. Không có tool nào về creator, thuê hay thanh toán creator.
6.5 Vòng lặp chat
Một tin nhắn của khách chạy một vòng: mô hình CHAT_MODEL được cấp danh sách tool, gọi tối đa CHAT_MAX_TOOL_STEPS (8) bước, mỗi tool trả JSON gọn. Việc cần xác nhận không thực hiện ngay mà tạo thẻ. Trần token mỗi ngày mỗi thương hiệu là CHAT_DAILY_TOKEN_CAP; quá trần thì trả lời "Hôm nay đã hết lượt trò chuyện, bạn vẫn dùng được các nút trong danh sách việc".
6.6 API chính
Method và đường dẫn
Việc
POST /brands/:id/chat
Gửi tin nhắn, trả luồng SSE (chữ, thẻ, tiến độ)
GET /brands/:id/todos
Danh sách "Cần bạn làm"
POST /cards/:id/act
Bấm nút của thẻ (cần Idempotency-Key)
GET/PATCH /brands/:id/profile
Hồ sơ thương hiệu
GET /brands/:id/plans, PATCH /plans/:id
Kế hoạch
GET /brands/:id/contents, POST /contents/:id/revise
Nội dung và yêu cầu sửa
POST /brands/:id/library
Tải clip và ảnh (ký URL tải lên)
POST /contents/:id/metrics
Nhập số liệu
GET /brands/:id/billing
Số dư và sổ cái
Lỗi trả dạng {code, message} với message tiếng Việt, đủ để hiện cho khách.
7. Dữ liệu và config
Dùng lại bảng của base (user, brand, upload, queue). Chỉ thêm các bảng dưới đây. Mọi bảng có id, brandId (trừ credit_ledger có accountId), createdAt, updatedAt. Không có bảng creator, thuê, thanh toán creator.
Bảng
Trường chính
brand_profile
brandId, data (jsonb theo mục 4.1), confirmedFields[], sourceLinks[], version
library_item
kind (video, ảnh), storageKey, durationSec, width, height, labels (jsonb), status
plan
weekStart, status, mode, estimateCredits
plan_item
planId, type, channel, scheduledAt, topic, needsClips, status
content
planItemId, status, revisionCount, currentVersionId
content_version
contentId, n, captionText, editSpec (jsonb), checkResult (jsonb)
asset
versionId, kind (video, ảnh, slide, pdf), storageKey, bytes
job
type, executor, state, input, output, attempts, modelUsed, tokensIn, tokensOut, costVnd
job_attempt
jobId, attemptId, state, error, startedAt, finishedAt
action_card
kind, payload, state (pending, confirmed, expired), expiresAt, idempotencyKey
chat_message
role, text, cardId?, tokens
metric_snapshot
contentId, checkpointHours, views, likes, comments, shares, saves, source (manual)
brand_lesson
text, basedOnPosts, expiresAt
credit_ledger
accountId, type (topup, hold, charge, release, refund), credits, jobId?, balanceAfter
Chỉ mục cần có: job(state, type), action_card(brandId, state), plan_item(planId, scheduledAt), content(brandId, status).
Cờ tính năng
Cờ
Mặc định
Ý nghĩa
FEATURE_CREATOR_MARKET
false
Thuê, chat creator, thanh toán creator. Ẩn toàn bộ menu, route, tool
FEATURE_MCP
false
Tool và endpoint cho AI của khách
FEATURE_VIDEO_GEN
false
AI sinh video
FEATURE_AUTO_PUBLISH
false
Đăng tự động qua API chính thức
Cờ tắt thì route trả 404 và menu không hiện; dữ liệu cũ giữ nguyên, không xoá.
Config
Khoá
Mặc định
Ý nghĩa
ROUTER_DEFAULT_MODE
balanced
Chế độ chạy mặc định
JOB_MAX_ATTEMPTS
3
Số lần thử tối đa mỗi job
MAX_REVISIONS
2
Lượt sửa miễn phí mỗi nội dung
MAX_POSTS_PER_WEEK_PER_CHANNEL
7
Trần bài mỗi tuần mỗi kênh
CHAT_MODEL, CHAT_MAX_TOOL_STEPS, CHAT_DAILY_TOKEN_CAP
8 bước
Giới hạn chat
CARD_TTL_HOURS
24
Hạn của thẻ
RENDER_CONCURRENCY, RENDER_TIMEOUT_SECONDS, RENDER_MAX_SECONDS
1, 600, 90
Giới hạn dựng
RENDER_COST_PER_MIN_VND
cần đo
Phí dựng theo phút
PLAN_REQUIRES_OPS_REVIEW
false
Duyệt tay thương hiệu hạn chế
VND_PER_CREDIT, CREDIT_MARGIN_MULTIPLIER
1000, 2
Giá trị tạm, chưa kiểm chứng với thị trường
LOW_CREDIT_WARN_PERCENT
15
Ngưỡng cảnh báo credit thấp
LESSON_MIN_POSTS, LESSON_TTL_DAYS
5, 60
Điều kiện và hạn của bài học
WEEKLY_REPORT_DAY, WEEKLY_REPORT_HOUR
Thứ Hai, 8
Giờ gửi báo cáo tuần
AD_LABEL_TEXTS
["Quảng cáo"]
Nhãn bắt buộc
SECRETS_KEY
bắt buộc
Khoá mã hoá API key và token
Khoá bí mật chỉ nằm trong biến môi trường, không vào DB dạng thô. Chỉ lưu API key hoặc token OAuth chính thức, mã hoá bằng SECRETS_KEY; không bao giờ lưu mã đăng nhập tài khoản thuê bao của người dùng.
8. Đăng thủ công, số liệu, bài học, credit
8.1 Gói đăng thủ công
Giai đoạn này không tự đăng. Khi nội dung đã duyệt, hệ thống tạo thẻ publish_pack: nút tải file, nút sao chép caption và hashtag, giờ gợi ý theo kế hoạch. Khách đăng trên điện thoại rồi bấm "Đã đăng" và dán link bài (tuỳ chọn nhưng khuyến khích vì cần cho đo). Tool dang_bai ghi thời điểm đăng và đặt lịch đo. Chủ động đăng qua API (FEATURE_AUTO_PUBLISH) để sau.
Nếu quá giờ gợi ý mà chưa báo đã đăng, hệ thống quét mỗi PUBLISH_SCAN_SECONDS (60) giây và nhắc một lần, không nhắc lặp.
8.2 Số liệu
• Mốc đo: 0, 24, 72, 168 giờ sau giờ đăng. Đến mốc thì tạo thẻ metrics_request.
• Khách nhập tay (xem, thích, bình luận, chia sẻ, lưu) hoặc tải ảnh chụp màn hình thống kê; AI đọc ảnh rồi điền sẵn và khách phải xác nhận trước khi lưu. Nhãn source = manual.
• Giá trị lệch quá ANOMALY_VIEW_MULTIPLIER (5) lần so với mốc trước thì hỏi lại khách, không tự sửa.
• Bỏ qua mốc ("Không có số") được phép và không tính vào bài học.
8.3 Bài học
Job lesson_write chạy khi đủ LESSON_MIN_POSTS (5) bài có số liệu. Kết quả là vài câu tương quan ("Video dưới 20 giây có lượt xem cao hơn") kèm số bài làm cơ sở; không nói nhân quả. Bài học hết hạn sau LESSON_TTL_DAYS (60) và được đưa vào BrandSummary khi lập kế hoạch tiếp. Khách xoá được từng bài học trong màn Kết quả.
8.4 Báo cáo tuần
Sáng thứ Hai lúc 8:00 tạo thẻ weekly_report (mục 2.3) và gửi một email ngắn. Tuần không có bài đã đăng thì chỉ gửi gợi ý lập kế hoạch, không đưa số bằng 0.
8.5 Tự động hóa
Mức autopilot: suggest (chỉ gợi ý) và draft (tự soạn, chờ duyệt). Mức auto_publish chưa bật trong giai đoạn này. Mở draft khi khách đã duyệt ít nhất AUTOPILOT_MIN_APPROVED (10) nội dung.
8.6 Credit
• Quy đổi: credits_charged = ceil(cost_vnd × CREDIT_MARGIN_MULTIPLIER / VND_PER_CREDIT).
• Sổ cái: topup (nạp), hold (giữ khi duyệt kế hoạch), charge (trừ khi job xong và đạt kiểm tra), release (trả phần giữ dư), refund (hoàn khi lỗi do hệ thống). Lần thử không đạt không bị trừ.
• Duyệt kế hoạch mà số dư không đủ thì không chạy, hiện thẻ budget_raise.
• Giai đoạn này nạp thêm dùng adapter giả lập (không thu tiền thật), để cắt sang cổng thanh toán thật sau mà không đổi sổ cái.
• Giá trị VND_PER_CREDIT và hệ số lãi chưa kiểm chứng; chỉnh bằng config, không sửa mã.
8.7 Pháp lý và an toàn
Bài quảng cáo phải có nhãn. Không tạo đánh giá giả hay đánh giá trả tiền. Thương hiệu thuộc nhóm hạn chế không được lên lịch nếu chưa được người vận hành duyệt. Các dẫn chiếu luật (Luật Quảng cáo 75/2025/QH15 v.v.) lấy từ nghiên cứu trước, đây không phải tư vấn pháp lý; cần luật sư rà lại trước khi ra mắt.
9. Thứ tự dựng và nghiệm thu
Base (auth, thương hiệu, upload, hàng đợi, UI đơn sắc) đã xong. Mỗi bước dưới đây phải chạy được độc lập, có dữ liệu thật, không dùng số liệu giả trong giao diện.
9.1 Thứ tự
1.  Ẩn phần creator. Đặt FEATURE_CREATOR_MARKET=false, ẩn menu, route, tool liên quan; không xoá bảng. Kiểm tra không còn đường vào nào.
2.  Khung chat và thẻ. Trang chủ theo mục 2, SSE, bảng chat_message và action_card, danh sách Cần bạn làm. Trả lời tạm bằng nội dung cố định để thử giao diện.
3.  Hồ sơ từ link. Job brand_extract, thẻ link_input, question, brand_review, màn Thương hiệu.
4.  Kế hoạch. Playbook, job plan_draft, thẻ plan_review, màn Kế hoạch, sổ cái credit (giữ, trừ, trả).
5.  Nội dung văn bản và kiểm tra. script_write, caption_write, chuỗi kiểm tra, thẻ asset_review cho bài chỉ văn bản.
6.  Ảnh và slide. image_make, slide_render; đây là loại dễ nhất nên kiểm thử toàn đường trước video.
7.  Thư viện và video. Tải clip, clip_analyze, edit_spec_write, worker dựng, npm run doctor.
8.  Gói đăng, số liệu, bài học, báo cáo tuần.
9.  Hoàn thiện. Trạng thái rỗng, lỗi, trên điện thoại, truy cập bàn phím.
9.2 Checklist nghiệm thu
[ ] Khách mới dán một link quán và nhận được thẻ brand_review với tên, giá, địa chỉ đúng với nguồn.
[ ] Duyệt kế hoạch giữ đúng credit; bấm hai lần chỉ giữ một lần (Idempotency-Key).
[ ] Số dư không đủ thì kế hoạch không chạy và hiện thẻ budget_raise.
[ ] Bài quảng cáo luôn có nhãn; bài có giá lệch menu bị chặn và thử lại.
[ ] Một video 15 giây từ 3 clip: ra file H.264 9:16, có chữ tiếng Việt đúng dấu, có giá và nhãn.
[ ] Clip hỏng hoặc quá dài bị từ chối với thông báo rõ ràng, không làm chết worker.
[ ] Yêu cầu sửa tạo phiên bản mới, hết lượt miễn phí thì hiện số credit trước khi bấm.
[ ] Thẻ hết hạn sau 24 giờ và không bấm được.
[ ] Nhập số liệu bằng ảnh chụp: AI điền sẵn, khách sửa rồi mới lưu.
[ ] Bài học chỉ xuất hiện khi có từ 5 bài trở lên có số liệu.
[ ] Quá CHAT_DAILY_TOKEN_CAP thì chat báo hết lượt nhưng nút và danh sách việc vẫn dùng được.
[ ] Với FEATURE_CREATOR_MARKET=false: không route, menu hay tool creator nào truy cập được.
[ ] Giao diện đúng style đơn sắc của base; mỗi màn có bốn trạng thái; dùng được trên điện thoại 375px.
[ ] Mọi test trên npm test và npm run doctor đều qua.
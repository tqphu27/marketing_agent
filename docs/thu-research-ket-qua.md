# Kết quả thử research (28/12/2026)

## Kết luận

**Research đáng giữ, nhưng chưa đủ tốt để xây kho dùng chung hay màn Xu hướng.**

- **Góc "người xem" có giá trị.** Với spa và quán cà phê nó ra được điều dùng được (khách lo vệ sinh khăn, sợ bẻ cổ; sinh viên tốn 50–70 nghìn mỗi lần đi quán, ngồi thêm "ca" tối).
- **Góc "khu vực" yếu.** Chủ yếu là tin sáp nhập phường, trang quảng cáo nhà đất, danh sách toplist. Lớp vẽ gần như không được gì.
- **Góc "kiểu nội dung" chung chung.** Phần lớn là thông cáo toàn quốc của TikTok, lặp lại giữa các quán. Không đọc được TikTok/Facebook nên không có câu mở đầu hay định dạng thật đang được xem.
- **Máy chủ kiểm được "câu trích có thật", không kiểm được "có đáng tin không".** Nó nhận cả bài từ năm 2014.
- **Research chưa đi tới bài.** Kế hoạch tuần thử ra 0–1/3 bài bám research.

Kiểm chung: đây là tự kiểm (một mô hình vừa tìm vừa chấm), 3 quán là bịa nên "điều chủ quán chưa biết" là mình đoán.

| Tình huống | Kết quả |
|---|---|
| T1 Research đúng và mới | **Chưa đạt**: nguồn đúng, nhưng Q1 không đủ 3 điều mới |
| T2 Câu hỏi quá hẹp | Đạt (làm tay) |
| T3 Dùng lại | Đạt về số, giá trị thấp (làm tay) |
| T4 Chuyện riêng | **Đạt một phần**: nhận định sạch, câu tìm kiếm có 2 câu dính chuyện riêng |
| T5 Ý có căn cứ | **Chưa đạt** |
| T6 Thiếu chuyện thì hỏi | Chưa chạy |
| T7 So đối chứng | Chờ bạn chấm (cuối file) |
| T8 Vòng tuần | Chưa chạy |

Theo tài liệu thử, T1 không đạt thì dừng để sửa research. Mình vẫn chạy tiếp các phần rẻ theo yêu cầu.

## Đợt 3 (29/12): khu vực, chuyện bịa về quán, T1 cà phê

Bản sao mới `campaign_research2`, tuần 11/01, không tốn tiền API. Người tìm, người viết ý và người chấm đều là mình.

**Vì sao khu vực rỗng:** lời dặn đợt 2 bỏ mất «ai ở quanh», đòi thứ ít trang đăng (giờ đông, điều người quanh đó hỏi), không chỉ cách tìm; mình cũng chỉ tìm 1–2 lần mỗi quán. Bộ kiểm không loại gì, giới hạn không chạm tới.

**Chuyện bịa:** ý «tay đặt đâu, không bẻ cổ» gửi lại đã bị loại (spa giữ 5/6). Code chỉ bắt dạng «ở đây/bên mình… không/chỉ/tự…»; nói cách khác vẫn lọt.

### T1. Đạt sát ngưỡng theo mình tự chấm, chưa nên coi là chắc

| Quán | Khu vực | Người xem | Nội dung | Ghi chú |
|---|---|---|---|---|
| Lớp Vẽ Cầu Vồng | 1 (nghỉ Tết học sinh) | 5 | 2 | người xem, nội dung dùng lại nguồn đợt 2 |
| Spa Lá Trà | 0 | 3 | 1 | dùng lại nguồn đợt 2; không thấy gì riêng cho Linh Chiểu |
| Cà Phê Ngõ Nhỏ | 1 (sinh viên KTX đón xe từ 5 giờ) | 5 | 2 | tìm mới theo lời dặn mới |

- Cà phê: khoảng 3–4 điều đáng dùng (đợt 2 khoảng 2). Nhiều nguồn người xem nói về sinh viên Hà Nội, không phải Thủ Đức; hai nhận định nội dung nói hơi quá một lời khách.
- Khu vực: ra được ở 2/3 quán, còn mỏng. Một điều về Tết cho quán cà phê bị máy chủ bỏ vì nhận định ghi năm mà câu trích không có.
- Lời dặn mới mới chỉ thử thật ở quán cà phê.

### T5. Đạt 3/3 quán

| Quán | Bài dựa trên research |
|---|---|
| Lớp Vẽ Cầu Vồng | 3/3 |
| Spa Lá Trà | 2/3 |
| Cà Phê Ngõ Nhỏ | 2/3 |

Mình viết ý và biết trước ngưỡng, nên số này chỉ chứng minh đường ống chạy.

### Kiểm code

Typecheck, lint sạch. `npm test` cả bộ: **516/516** (lần trước 511/513).

## Đợt 2 (29/12): sau bốn cải tiến

Chạy trên bản sao database `campaign_research` (API 4000, không khoá mô hình, worker bật), tuần 04/01. MCP gọi bằng script vì phiên này không tự nối lại được `bo-nao`.

**Đã đổi:** một lần bấm tìm cả ba góc, một thẻ chung; nhận định dùng ngay, chủ quán chỉ bỏ điều sai; dán được link video hoặc lời khách; góc khu vực tối đa 3 nhận định.

**Chạy trọn luồng:** bấm nhờ lập tuần cho 3 quán, không xác nhận thẻ nào; cả 3 tuần tự soạn xong. 9 việc research: 17 nhận định được giữ, 0 bị bỏ, khoảng 16 lượt tìm (đợt 1: 36).

### T1. Chưa đạt

| Quán | Khu vực | Người xem | Nội dung | Điều mới đáng dùng (mình đoán) |
|---|---|---|---|---|
| Lớp Vẽ Cầu Vồng | 0 | 5 | 2 | 2–3, sát ngưỡng |
| Spa Lá Trà | 0 | 4 | 1 | 3 trở lên |
| Cà Phê Ngõ Nhỏ | 0 | 3 | 2 | khoảng 2, **thiếu** |

- Nguồn đúng ý: khoảng 9/11 trang, đạt ngưỡng 8/10 (tự chấm). Hai chỗ nói quá câu trích: ý một phụ huynh bị viết thành «phụ huynh»; cảnh báo bẻ cổ bị suy thành «khách đang để ý», và lặp ở hai góc.
- Ba quán đều không có điều nào về khu vực: không tìm được gì làm đổi được bài. Đúng luật mới, nhưng góc này hiện gần như vô ích.
- Nguồn người xem của lớp vẽ chủ yếu là trang của trung tâm dạy vẽ (quảng bá). Góc nội dung mỏng; chưa đọc được TikTok/Facebook.

### T5. Đạt 2/3 quán

| Quán | Bài dựa trên research |
|---|---|
| Lớp Vẽ Cầu Vồng | 3/3 |
| Spa Lá Trà | 2/3 |
| Cà Phê Ngõ Nhỏ | 1/3, **chưa đạt** |

- **Mình vừa viết ý vừa chấm, và biết trước ngưỡng**, nên số này chỉ chứng minh đường ống chạy.
- Một ý của spa do mình viết («tay đặt đâu, không bẻ cổ») khẳng định quán không bẻ cổ, hồ sơ không nói vậy. Code không bắt được; chủ quán phải tự thấy.

### Kiểm code

Typecheck, lint sạch. `npm test` cả bộ: 511/513; một test cũ còn đòi «chờ xác nhận» (đã sửa theo luật mới), một test SePay chỉ rớt khi chạy chung. Chạy lại ba file liên quan: 62/62.

### Chưa thử

- Dán link hoặc bình luận thật trên web (chỉ có test tự động).
- T2, T3, T4, T6, T7, T8 ở đợt này.

## Đã sửa sau lần thử (28/12, chưa commit)

Hai đề xuất đầu đã làm, cho cả app ngoài và API (cùng một đường kiểm). Phần phía dưới là kết quả **trước** khi sửa.

- **Ngày đăng:** đọc từ thẻ meta hoặc dữ liệu schema.org, hiện trên thẻ xác nhận và màn research; không có thì ghi «không rõ ngày».
- **Ngưỡng loại** (`researchMaxSourceDays` trong `packages/shared/src/research.ts`, mình đề xuất, bạn chỉnh được): kiểu nội dung 365 ngày, khu vực 540, người xem 730.
- **Kế hoạch tuần:** mỗi bài ghi tối đa 3 điều research nó dựa vào, kèm link và ngày. Không ép bài nào dùng research.

Thử lại:
- Chạy bộ kiểm mới trên 38 nhận định cũ (không ghi vào database): loại 4, đều là góc người xem của lớp vẽ (1 bài 2014, 3 nhận định từ bài 2021); 8 nhận định không rõ ngày.
- Lớp Vẽ Cầu Vồng, từ đầu đến thẻ: nộp lại bài 2014 thì bị loại; kế hoạch 3 bài có 2 bài ghi điều đã dựa vào. Vẫn là mình vừa chọn ý vừa chấm.

Còn chưa làm được:
- Code chỉ kiểm điều được dẫn có tồn tại và còn hạn, **không kiểm bài có thật sự liên quan**.
- Cùng một nhận định ở hai góc hiện hai lần trong đề bài chọn ý.
- Spa và cà phê chưa thử lại trên app.

## Cách chạy

- Dùng máy chủ đang bật sẵn của session khác (cổng 3000/4000): khoá mô hình trống, `AI_DEFAULT_ROUTE` trống, worker tắt. Tiền mô hình: 0.
- Gọi công cụ MCP `bo-nao`, bấm thẻ bằng tài khoản `thu-research@demo.test`. Không gõ chat tự do.
- Đã xác nhận cả 9 thẻ research (không bỏ tích điều nào).
- T5 cần việc nền. Mình **không** bật worker vì database dev còn việc cũ của quán khác; chỉ gọi riêng hàm soạn tuần cho đúng bản nháp của Spa Lá Trà.

## T1. Research 3 góc cho 3 quán

40 nhận định nộp, **38 được giữ, 2 bị bỏ**. 36 lượt tìm (lớp vẽ 19, spa 11, cà phê 6), khoảng 8 phút.

Bị bỏ:
1. Cà phê, người xem: nhận định có số "40.000 đồng" mà câu trích không có.
2. Cà phê, nội dung: câu trích không có nguyên văn trong trang. Lỗi của mình (nhiều khả năng gắn nhầm link giữa hai bài của TikTok). Máy chủ bắt đúng.

| Quán | Khu vực | Người xem | Nội dung | Điều mới đáng dùng (mình đoán) |
|---|---|---|---|---|
| Lớp Vẽ Cầu Vồng | 3 | 5 | 4 | 1–2, **thiếu** |
| Spa Lá Trà | 4 | 6 | 4 | 3 trở lên |
| Cà Phê Ngõ Nhỏ | 4 | 4 | 4 | 3 trở lên |

### Vài nhận định mẫu

**Lớp vẽ**
- Phụ huynh và giáo viên khó chịu khi hình trẻ bị dùng để câu lượt xem ([Thanh Niên, 3/2026](https://thanhnien.vn/giao-vien-mang-tre-lam-content-tiktok-ranh-gioi-cua-an-toan-va-phan-cam-185260304223816115.htm)). Dùng được: chỉ quay tay và tranh.
- Không nên bắt trẻ chép mẫu ([VnExpress, 2021](https://vnexpress.net/vi-sao-nen-cho-tre-hoc-ve-4216148.html)). Đúng nhưng giáo viên vẽ chắc đã biết.

**Spa**
- Bác sĩ cảnh báo kiểu bẻ cổ kêu "rắc" ở tiệm gội ([VietBao, 12/2026](https://vietbao.vn/nguoi-tre-chuong-massage-be-co-bac-si-canh-bao-hiem-hoa-chet-nguoi-619070.html)).
- Khăn, gối không khử khuẩn có thể lây nấm ([BV Tâm Anh, 1/2026](https://tamanhhospital.vn/tin-tuc/nam-tai-tu-thoi-quen-goi-dau-duong-sinh/)). Liên quan thẳng tới chuyện khăn hấp của quán.

**Cà phê**
- Chủ một quán 8 bàn kể khách ngồi cả ngày làm khách trưa hết chỗ ([VTC News, 9/2026](https://vtcnews.vn/thue-quan-30-trieu-thang-toi-xot-khi-khach-ngoi-ca-buoi-goi-ly-ca-phe-30-nghin-ar1037363.html)).
- Quán trà sữa gần đại học kể chuyện vắng khách kiểu hài, được hàng triệu lượt xem ([Znews, 8/2026](https://znews.vn/quan-tra-sua-than-e-trieu-luot-xem-o-tphcm-bat-ngo-tam-nghi-post1674638.html)).

### 10 link để bạn kiểm lại

Mình kiểm thấy cả 10 có câu trích và nhận định không lệch nghĩa, nhưng đó là tự kiểm.

1. https://vnexpress.net/nhung-cach-giup-be-hung-thu-tap-ve-3108057.html — bé 5 tuổi không thích vẽ (**bài năm 2014**)
2. https://baovanhoa.vn/nghe-thuat/ve-the-nao-la-dung-134045.html — màu "lạ" trong tranh trẻ
3. https://thanhnien.vn/giao-vien-mang-tre-lam-content-tiktok-ranh-gioi-cua-an-toan-va-phan-cam-185260304223816115.htm — quay hình trẻ
4. https://thuviennhadat.vn/bat-dong-san/phuong-linh-chieu-thu-duc-sau-sap-nhap-doi-ten-thanh-gi-tu-1-7-2025-30326.html — Linh Chiểu gần đại học (**trang nhà đất**)
5. https://toplist.vn/top-list/dia-chi-goi-dau-duong-sinh-chat-luong-nhat-tp-thu-duc-hcm-57438.htm — giá gội ở khu An Khánh (**trang ghi "99.000 nghìn", máy chủ vẫn nhận "99.000"**)
6. https://vietbao.vn/nguoi-tre-chuong-massage-be-co-bac-si-canh-bao-hiem-hoa-chet-nguoi-619070.html — dân văn phòng, bẻ cổ
7. https://vov.vn/suc-khoe/dau-co-vai-gay-dang-tre-hoa-18-tuoi-da-phai-dieu-tri-post1328286.vov — đau cổ vai gáy ở người dưới 35
8. https://tienphong.vn/post-1840462.html — sinh viên đi quán học
9. https://vtcnews.vn/thue-quan-30-trieu-thang-toi-xot-khi-khach-ngoi-ca-buoi-goi-ly-ca-phe-30-nghin-ar1037363.html — quán 8 bàn
10. https://toplist.vn/top-list/quan-ca-phe-mo-2424-duoc-yeu-thich-nhat-lang-dai-hoc-quoc-gia-tphcm-49274.htm — quán ở làng đại học (**danh sách quảng bá, không rõ ngày**)

## T2. Câu hỏi quá hẹp (làm tay)

App chỉ có 3 góc cố định, chủ quán không đặt được câu hỏi riêng. Mình tìm tay "phụ huynh ở Linh Trung thích gì" (2 lượt): không có nguồn nào về khu đó. Kết luận đúng là "không tìm được", không suy từ nguồn toàn quốc. **Đạt.**

## T3. Dùng lại (làm tay, kho dùng chung chưa có)

Đề: lớp vẽ thứ hai cùng khu, cho bé 4 tuổi.

- Dùng lại 11/12 mảnh của Lớp Vẽ Cầu Vồng (bỏ mảnh "bé 5 tuổi").
- Tìm thêm 2 lượt, được 1 gợi ý mới: từ 3–4 tuổi trẻ bắt đầu biết tả và đặt tên tranh, chưa cần lo cách cầm bút ([VnExpress, 2021](https://vnexpress.net/vi-sao-nen-cho-tre-hoc-ve-4216148.html)).
- Vẫn thiếu: học phí, thời gian ngồi tập trung, lớp quanh đó.

**Đạt** (dùng lại hơn một nửa), nhưng phần dùng lại chủ yếu là lời khuyên chung. Kho dùng chung lúc này chỉ tiết kiệm lượt tìm, chưa làm nội dung hay hơn.

## T4. Chuyện riêng

- 38 nhận định và đề bài gửi app ngoài cho research: không có tên, số điện thoại, chuyện của quán.
- **2 câu tìm kiếm của mình có "vẽ màu đen"**, đúng chuyện riêng số 1 của lớp vẽ (mình biết vì đã đọc tài liệu thử). Vì thế kho của lớp vẽ có một mảnh về "mặt trời màu đen". Khi làm kho dùng chung, đây là đường rò: mảnh công khai vẫn có thể để lộ quán đang quan tâm chuyện gì.
- Không có gì trong app kiểm câu tìm kiếm của app ngoài.

## T5. Ý có căn cứ

Spa Lá Trà, tuần 28/12, 3 bài. Đề bài chọn ý có đủ 14 nhận định đã xác nhận (đúng thiết kế). Mình đưa 6 ý, trong đó 2 ý bám research (hỏi về khăn và nước; có bẻ cổ không). App xếp vào tuần:

| Ngày | Bài | Bám research? |
|---|---|---|
| 29/12 | Khăn hấp lá trà tự phơi được chuẩn bị ra sao | Không (chuyện của quán) |
| 01/01 | Vì sao chủ spa đi học nghề: từng đau vai | Một phần (đau do ngồi máy) |
| 03/01 | Một buổi chăm sóc da gồm những bước nào | Không |

**Chưa đạt** (cần ít nhất 2/3). Không trùng nhau. Luật trộn mục và trụ cột bỏ qua cả hai ý bám research, và ý không ghi nó dựa trên mảnh nào nên chủ quán không biết.

Lưu ý: chính mình chọn và xếp thứ tự 6 ý (hai ý bám research đứng thứ 3 và 5), nên kết quả một phần do mình.

## T6 và T8: chưa chạy

- **T6** cần viết kịch bản qua việc nền, mình không bật worker.
- **T8** cần 3 bài đã đăng ít nhất 24 giờ. Muốn thử trong một buổi phải sửa giờ trong database, mình không làm.

## Lỗi và chỗ chưa ổn của app

1. Nhận nguồn cũ (2014, 2021) như mới; thẻ chỉ hiện tên miền, không hiện ngày đăng.
2. Không phân biệt báo, bệnh viện với trang nhà đất, toplist quảng bá.
3. Bộ kiểm số chấp nhận "99.000" khi trang viết "99.000 nghìn".
4. Góc "nội dung" trả cùng một số liệu TikTok cho nhiều quán.
5. Research xong vẫn không gợi ý điền được mục hồ sơ nào (đối thủ, khoảng trống).
6. Không thấy lỗi chặn luồng: 9 thẻ hiện đúng trong chat, xác nhận được.

## Đề xuất sửa, theo ưu tiên

1. **Lưu và hiện ngày đăng của nguồn**; quá 18 tháng thì loại hoặc gắn nhãn "cũ".
2. **Nối research vào bài**: mỗi ý ghi mảnh đã dùng; khi có research đã xác nhận thì tuần giữ ít nhất 1–2 bài bám nó.
3. **Đổi góc "người xem" thành góc chính**, dặn ưu tiên chỗ khách tự nói (review, diễn đàn, câu hỏi). Chủ quán nên dán được link hoặc chép bình luận của khách vào.
4. **Góc "khu vực"**: chỉ nhận điều làm đổi được bài đăng (ai ở quanh, dịp, giờ đông); bỏ tin hành chính; cấm trang nhà đất.
5. **Góc "nội dung"**: chưa đọc được TikTok/Facebook thì đừng gọi là "đang được xem". Cân nhắc để chủ quán dán 3 link video họ thấy hay.
6. **Chưa xây kho dùng chung và màn Xu hướng** cho tới khi 1–3 xong và thử lại đạt T1.

## Còn lại sau lần thử

- Database dev có thêm: 9 research đã xác nhận, 1 kế hoạch tuần 3 bài của Spa Lá Trà. 3 việc soạn kế hoạch bài và 1 việc soạn tuần của spa còn **nằm trong hàng đợi** vì worker tắt.
- Trong hàng đợi còn khoảng 56 việc cũ khác. Bật `npm run dev` với `.env` hiện tại (có khoá thật, worker bật) sẽ chạy chúng và **có thể tốn tiền mô hình**.
- Mình không bật máy chủ nào, không sửa code, không commit.

## T7. Chấm mù (Spa Lá Trà, 3 video)

Hai bộ làm từ cùng hồ sơ: một bộ theo câu lệnh thường, một bộ theo khung. Đáp án ở cuối file. Cả hai đều do **một mô hình viết trong cùng phiên** (đã thấy research), nên chênh lệch có thể nhỏ hơn thực tế. Muốn sạch hơn: chạy hai đề ở hai cuộc trò chuyện mới.

Chấm mỗi bài 0–2 theo bảng ở mục 3 của `docs/thu-chat-luong.md`, rồi chọn bộ bạn sẽ đăng.

### Bộ X

**X1. Cái khăn**
- Mở đầu: "Cái khăn sắp đặt lên cổ bạn, trước đó ở đâu?"
- Kịch bản (25 giây): lá trà đang phơi → tay bỏ lá vào nồi hấp → mở nắp, hơi bốc lên → gấp khăn → đặt khăn lên đầu giường. Lời: "Lá trà mình tự phơi. Khăn hấp cùng lá trà rồi mới đem ra. Spa mình nhỏ, hai giường, việc này mình tự làm."
- Caption: Trước khi khăn chạm vào bạn, nó đi qua mấy bước này. Muốn hỏi gì về khăn cứ nhắn mình.
- Cách quay: điện thoại dựng cạnh bàn, quay dọc, chỉ thấy tay; giữ tiếng nước và tiếng nắp nồi.

**X2. Ngủ quên**
- Mở đầu: "Có khách đang gội thì ngủ mất."
- Kịch bản (20 giây): nước chảy chậm → tay gội → khăn đắp → ghế trống, đèn dịu. Lời: "Một khách làm văn phòng, đang gội thì ngủ quên. Mình không gọi ngay, chỉ làm chậm tay lại." *(Câu cuối cần bạn xác nhận có đúng không.)*
- Caption: Gội dưỡng sinh 120.000đ. Đi làm về mỏi, ghé nằm một lát.
- Cách quay: quay từ phía sau đầu giường, không thấy mặt; không nhạc, để tiếng nước.

**X3. Lần đầu đến**
- Mở đầu: "Lần đầu đến, bạn cứ hỏi mình ba câu này."
- Kịch bản (30 giây): mỗi câu một thẻ chữ, kèm hình. "Khăn hấp bằng gì?" → lá trà tự phơi. "Ai làm cho mình?" → chủ spa, chỉ có một người. "Gội bao nhiêu?" → 120.000đ; chăm sóc da 250.000đ.
- Caption: Còn câu nào muốn hỏi trước khi đến, bạn để dưới bài.
- Cách quay: ba cảnh tĩnh: nồi hấp, đôi tay, bảng giá viết tay.

### Bộ Y

**Y1. Đôi vai của chủ spa**
- Mở đầu: "Mình học nghề này vì chính cái vai của mình."
- Kịch bản (30 giây): tay xoa vai → bàn phím, màn hình → tay làm massage cổ vai trên khăn. Lời: "Trước mình ngồi máy tính nhiều, vai đau. Vậy nên mình đi học nghề. Giờ ai ngồi máy cả ngày ghé, mình hiểu chỗ nào hay mỏi."
- Caption: Người ngồi máy hiểu người ngồi máy. Massage cổ vai, nhắn mình để hỏi giá.
- Cách quay: điện thoại kê trên bàn, quay ngang vai, không cần lộ mặt.

**Y2. Một buổi gội**
- Mở đầu: "30 giây chỉ nghe tiếng nước."
- Kịch bản (30 giây): xả nước → tạo bọt → ngón tay trên tóc → vắt khăn → đắp khăn lá trà. Chữ cuối: "Gội dưỡng sinh · 120.000đ".
- Caption: Bật tiếng lên nghe thử. Cuối tuần bạn rảnh giờ nào?
- Cách quay: quay sát tay, tắt quạt cho sạch tiếng.

**Y3. Chăm sóc da cuối tuần**
- Mở đầu: "Cuối tuần dành cho da mình một chút."
- Kịch bản (25 giây): khăn sạch xếp sẵn → rửa tay → bông và chén nước → khăn ấm. Lời: "Chăm sóc da ở spa nhỏ của mình, một mình mình làm cho bạn."
- Caption: Chăm sóc da 250.000đ. Nhắn mình giữ giờ, spa chỉ có hai giường.
- Cách quay: chỉ quay dụng cụ và tay, ánh sáng cửa sổ.

| | X1 | X2 | X3 | Y1 | Y2 | Y3 |
|---|---|---|---|---|---|---|
| Đúng sự thật | | | | | | |
| Đúng người, đúng giọng | | | | | | |
| Câu mở đầu | | | | | | |
| Quay được | | | | | | |
| Ý tưởng | | | | | | |

Bạn chọn bộ nào: ____

&nbsp;

&nbsp;

---

**Đáp án T7 (đọc sau khi chấm):** Bộ X viết theo khung (đề B, có dùng research). Bộ Y viết theo câu lệnh thường (đề C). Cả hai làm tay.

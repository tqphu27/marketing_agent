# Thanh toán: SePay và Dodo Payments

Mã nguồn ở `apps/api/src/modules/billing/`, màn khách ở `apps/web/src/features/assistant/billing.tsx`, màn admin ở `/admin/billing`. Repo không đặt sẵn giá nào.

## Chủ repo cần làm

1. **Địa chỉ công khai https** cho web (`WEB_ORIGIN`); web chuyển tiếp `/api`. Màn Thanh toán, phần Cách trả, hiện đúng địa chỉ webhook và tên biến còn thiếu.
2. **SePay:** đăng ký tài khoản, nối tài khoản ngân hàng nhận tiền.
   - Công ty → Cấu hình chung → Cấu trúc mã thanh toán: tiền tố `BFL`, hậu tố 8 ký tự, loại "Số và chữ".
   - Tạo webhook tiền vào, địa chỉ `<WEB_ORIGIN>/api/v1/webhooks/billing/sepay`, xác thực HMAC-SHA256, bật "Tự động gửi lại khi server trả lỗi".
   - Điền `SEPAY_WEBHOOK_SECRET`, `SEPAY_BANK` (tên ngắn theo https://vietqr.app/banks.json), `SEPAY_ACCOUNT_NUMBER`, `SEPAY_ACCOUNT_NAME`. Nên có `SEPAY_API_TOKEN` để máy chủ tự tìm giao dịch bị lỡ webhook.
3. **Dodo Payments:** đăng ký và xác minh doanh nghiệp.
   - Mỗi gói bán USD cần một sản phẩm đúng giá và đúng loại. Gói tháng: thu mỗi tháng, thời hạn đăng ký dài (ví dụ 20 năm), không dùng thử. Tắt Adaptive Currency.
   - Tạo webhook `<WEB_ORIGIN>/api/v1/webhooks/billing/dodo`, chọn các sự kiện payment, refund, dispute, subscription.
   - Điền `DODO_PAYMENTS_API_KEY`, `DODO_PAYMENTS_WEBHOOK_KEY`, `DODO_PAYMENTS_ENVIRONMENT=live_mode`. Khoá thử và khoá thật khác nhau.
4. Vào `/admin/billing`, phần Gói: nhập giá, credit, hạn mức mô hình, mã sản phẩm Dodo, rồi bật Đang bán. Gói đang bán bắt buộc có hạn mức lớn hơn 0, để khách trả tiền xong thì chat cũng mở khoá.

Thiếu khoá, hoặc production còn dùng môi trường thử, thì cách trả đó tự ẩn và webhook của nó trả 404.

## Cách xử lý tiền

- Giá chốt trong đơn lúc tạo. Chỉ webhook có chữ ký đúng (lệch giờ tối đa 5 phút) hoặc câu trả lời từ máy chủ nhà cung cấp mới cộng credit.
- Mỗi mã giao dịch là một dòng duy nhất trong `billing_transactions`, ghi cùng transaction với credit và hạn mức, khoá theo thương hiệu.
- SePay: sai tiền, trễ quá 15 phút sau hạn đơn, sai mã, sai tài khoản, trả hai lần đều vào Cần đối soát. Chuyển thiếu rồi bù vừa đủ thì đơn tự hoàn tất.
- Dodo: gia hạn, thu lỗi, dừng gia hạn, đổi thẻ. Hoàn tiền thu lại credit theo tỉ lệ nhưng không để số dư âm; phần đã tiêu vào Cần đối soát. Khi hoàn hết, dòng hạn mức mô hình giảm còn 1 micro-USD vì bảng chỉ nhận số dương.
- Gói tháng trả bằng chuyển khoản là trả cho một tháng, không tự gia hạn.
- Job `billing.sweep` chạy mỗi 10 phút: đóng đơn quá hạn, hỏi lại SePay (nếu có token) và Dodo.
- Nạp giả lập cần `FEATURE_SIMULATED_TOPUP=true` và không chạy ở production.

## Tài liệu đã dùng

- SePay: https://developer.sepay.vn/vi/sepay-webhooks/tich-hop-webhook, [xác thực](https://developer.sepay.vn/vi/sepay-webhooks/xac-thuc), [xử lý lỗi](https://developer.sepay.vn/vi/sepay-webhooks/xu-ly-loi), [mã thanh toán](https://developer.sepay.vn/vi/sepay-webhooks/cau-hinh-ma-thanh-toan), [QR](https://developer.sepay.vn/vi/sepay-webhooks/tao-qr-va-form-thanh-toan), [API giao dịch v2](https://developer.sepay.vn/vi/sepay-api/v2/giao-dich/danh-sach)
- Dodo: https://docs.dodopayments.com/developer-resources/webhooks, [checkout](https://docs.dodopayments.com/developer-resources/checkout-session), [gói tháng](https://docs.dodopayments.com/developer-resources/subscription-integration-guide), [khiếu nại](https://docs.dodopayments.com/developer-resources/webhooks/intents/dispute), [môi trường thử](https://docs.dodopayments.com/miscellaneous/test-mode-vs-live-mode)

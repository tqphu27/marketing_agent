import { APP_NAME } from '@campaign/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Blank, LegalPage } from '@/features/landing/legal';
import { pageMetadata } from '@/lib/seo';

export const metadata: Metadata = pageMetadata('/privacy', 'Chính sách bảo mật', `${APP_NAME} lưu dữ liệu gì, gửi đi đâu và ai xem được.`);

export default function Privacy() {
  return <LegalPage title="Chính sách bảo mật" sections={[
    ['Ai chịu trách nhiệm', <p key="p">{APP_NAME} do <Blank>Tên pháp nhân</Blank>, mã số thuế <Blank>Mã số thuế</Blank>, địa chỉ <Blank>Địa chỉ trụ sở</Blank> vận hành. Liên hệ về dữ liệu: <Blank>Email nhận yêu cầu</Blank>.</p>],
    ['Dữ liệu chúng tôi lưu', <ul key="u">
      <li>Tài khoản: tên, email hoặc số điện thoại, phiên đăng nhập.</li>
      <li>Thương hiệu hoặc kênh: tên, ngành, món, sản phẩm, dịch vụ, giá, địa chỉ, giờ mở cửa, câu trả lời khảo sát, chuyện thật bạn kể, giọng viết, điều bạn dặn, chiến lược.</li>
      <li>Trò chuyện: tin nhắn với trợ lý, ảnh và tài liệu PDF bạn gửi, phần chữ đọc được từ chúng và bản tóm tắt hội thoại.</li>
      <li>Nội dung và kết quả: kế hoạch, kịch bản, caption, brief, các bản sửa, số liệu bài đăng bạn nhập, bài học rút ra.</li>
      <li>Vận hành: sổ credit, nhật ký thao tác, lượng token và chi phí của từng lần gọi mô hình AI, ngữ cảnh đã gửi cho mô hình khi trò chuyện.</li>
      <li>Liên hệ tư vấn: thông tin bạn điền trong biểu mẫu.</li>
    </ul>],
    ['Dùng để làm gì', <p key="p">Để đăng nhập, soạn kế hoạch và bài viết đúng với thương hiệu của bạn, tính credit, sửa lỗi, chống lạm dụng và liên hệ lại khi bạn yêu cầu. Khi ít nhất ba thương hiệu cùng ngành có bài học giống nhau, bài học đó có thể được soạn thành nguyên tắc chung cho ngành, do nhân viên xem lại trước khi dùng.</p>],
    ['Gửi cho nhà cung cấp AI', <div key="d" className="grid gap-2">
      <p>Trợ lý và bài viết chạy trên mô hình AI của bên thứ ba. Khi bạn trò chuyện hoặc đội soạn bài, phần dữ liệu cần dùng (hồ sơ thương hiệu, tin nhắn, ảnh và tài liệu bạn gửi, bài viết, số liệu) được gửi tới Anthropic, OpenAI hoặc Google, tuỳ mô hình đang dùng cho việc đó. Máy chủ của họ có thể đặt ngoài Việt Nam và họ xử lý theo điều khoản riêng của họ.</p>
      <p>Nhân viên vận hành cũng có thể dùng ứng dụng AI bên ngoài (như ChatGPT hoặc Claude) để soạn bài cho bạn; khi đó thông tin cần cho bài được chuyển tới ứng dụng ấy. Nếu bạn tự kết nối một ứng dụng ngoài để đọc bài đã giao, ứng dụng đó nhận các bài này.</p>
      <p>Đừng gửi trong trò chuyện hay tệp đính kèm giấy tờ tuỳ thân, số thẻ, mật khẩu hoặc thông tin nhạy cảm của khách hàng.</p>
    </div>],
    ['Bên khác nhận dữ liệu', <ul key="u">
      <li>Khi bạn dán link, máy chủ mở trang đó để đọc. Khi có tìm hiểu thị trường, câu tìm kiếm được gửi cho dịch vụ tìm web.</li>
      <li>Máy chủ và kho lưu trữ: <Blank>Nhà cung cấp và nơi đặt máy chủ</Blank>. Tin nhắn cũ hơn 12 tháng có thể được chuyển sang kho lưu trữ đám mây.</li>
      <li>Cơ quan nhà nước khi pháp luật yêu cầu.</li>
      <li>Chúng tôi không bán dữ liệu của bạn.</li>
    </ul>],
    ['Ai trong hệ thống xem được', <p key="p">Thành viên của thương hiệu. Nhân viên vận hành và quản trị có thể xem hồ sơ, bài viết và cuộc trò chuyện để hỗ trợ và kiểm tra chất lượng; việc mở xem cuộc trò chuyện của một thương hiệu được ghi vào nhật ký.</p>],
    ['Cookie', <p key="p">Một cookie phiên đăng nhập, cần để dùng ứng dụng. Trình duyệt cũng tự nhớ vài lựa chọn trên máy bạn, như giao diện sáng hay tối, thương hiệu và đoạn chat mở gần nhất. Trang không dùng cookie quảng cáo hay công cụ theo dõi của bên thứ ba.</p>],
    ['Thời gian lưu và quyền của bạn', <p key="p">Dữ liệu được giữ khi tài khoản còn dùng, sau đó <Blank>Thời hạn lưu sau khi đóng tài khoản</Blank>. Bạn có quyền hỏi, xem, sửa, xoá, rút lại đồng ý hoặc hạn chế việc xử lý dữ liệu theo pháp luật Việt Nam. Trong ứng dụng bạn sửa được hồ sơ; hiện chưa có nút tự xoá tài khoản, hãy gửi yêu cầu tới địa chỉ ở mục 1 hoặc qua <Link className="inline-link" href="/contact-sales">trang liên hệ</Link>.</p>],
    ['Thay đổi', <p key="p">Khi chính sách đổi, bản mới được đăng tại trang này kèm ngày cập nhật.</p>],
  ]} />;
}

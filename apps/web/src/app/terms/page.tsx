import { APP_NAME } from '@campaign/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Blank, LegalPage } from '@/features/landing/legal';
import { pageMetadata } from '@/lib/seo';

export const metadata: Metadata = pageMetadata('/terms', 'Điều khoản sử dụng', `Điều khoản sử dụng ${APP_NAME}.`);

export default function Terms() {
  return <LegalPage title="Điều khoản sử dụng" sections={[
    ['Bên cung cấp', <p key="p">{APP_NAME} do <Blank>Tên pháp nhân</Blank>, mã số thuế <Blank>Mã số thuế</Blank>, địa chỉ <Blank>Địa chỉ trụ sở</Blank> cung cấp. Tạo tài khoản hoặc dùng dịch vụ nghĩa là bạn đồng ý với điều khoản này.</p>],
    ['Dịch vụ', <p key="p">Trợ lý AI giúp lên kế hoạch và soạn kịch bản, caption, brief quay cho video ngắn. Dịch vụ không dựng video, không tạo ảnh và không đăng bài thay bạn. Tính năng có thể thay đổi.</p>],
    ['Tài khoản', <p key="p">Bạn cung cấp thông tin đúng, giữ quyền truy cập email hoặc số điện thoại của mình và chịu trách nhiệm về thao tác của thành viên trong thương hiệu.</p>],
    ['Nội dung do AI soạn', <p key="p">AI có thể viết sai hoặc trùng ý với nội dung nơi khác. Bạn đọc, kiểm và quyết định trước khi đăng; bạn chịu trách nhiệm về bài đã đăng, gồm tính đúng của thông tin, quy định quảng cáo, ghi nhãn quảng cáo và quy tắc của nền tảng mạng xã hội.</p>],
    ['Thông tin và nội dung của bạn', <p key="p">Bạn giữ quyền với thông tin, ảnh và tài liệu mình đưa vào, và cam kết có quyền dùng chúng. Bạn cho phép chúng tôi xử lý chúng để cung cấp dịch vụ như nêu trong <Link className="inline-link" href="/privacy">Chính sách bảo mật</Link>. Bạn được dùng bài đã giao cho hoạt động của mình.</p>],
    ['Không được làm', <ul key="u">
      <li>Soạn nội dung trái pháp luật, lừa đảo, mạo danh, xúc phạm hoặc xâm phạm quyền của người khác.</li>
      <li>Đưa vào dữ liệu cá nhân của người khác khi chưa được phép.</li>
      <li>Dò quét, phá hoại, tự động gọi hệ thống quá mức hoặc lách hạn mức.</li>
    </ul>],
    ['Credit và thanh toán', <p key="p">Mỗi bài tốn số credit hiển thị trước khi bạn duyệt, trừ một lần khi bài soạn xong và qua kiểm tra. Sửa quá số lượt miễn phí tốn thêm credit, được báo trước. Giá gói, cách thanh toán và hoàn tiền: <Blank>Bảng giá và chính sách hoàn tiền</Blank>.</p>],
    ['Không cam kết kết quả', <p key="p">Chúng tôi không cam kết lượt xem, khách hàng hay doanh số. Dịch vụ có thể gián đoạn khi bảo trì hoặc khi nhà cung cấp AI gặp sự cố.</p>],
    ['Giới hạn trách nhiệm và chấm dứt', <p key="p">Mức bồi thường tối đa: <Blank>Giới hạn trách nhiệm</Blank>. Chúng tôi có thể tạm khoá tài khoản vi phạm điều khoản. Bạn có thể ngừng dùng bất cứ lúc nào.</p>],
    ['Luật áp dụng và liên hệ', <p key="p">Áp dụng pháp luật Việt Nam. Tranh chấp được thương lượng trước, không được thì giải quyết tại <Blank>Toà án hoặc trọng tài có thẩm quyền</Blank>. Liên hệ: <Blank>Email hỗ trợ</Blank>.</p>],
  ]} />;
}

import { APP_NAME, publicBillingPackagesSchema } from '@campaign/shared';
import { ArrowRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { PublicHeader } from '@/components/shell';
import { LinkButton } from '@/components/ui';
import { PublicPlans } from '@/features/assistant/plans';
import messages from '@/messages/vi.json';
import { LandingExamples } from './examples';
import { SiteFooter } from './site-footer';

const copy = messages.teamLanding;

/* Every sentence here must be true of the product today: no video or image making, no posting for the user. Prices only ever come from the API. */
const steps = [
  ['Giới thiệu', 'Trả lời vài câu hoặc dán link website. Đội đọc rồi gửi lại để bạn chọn điều đúng.'],
  ['Duyệt kế hoạch tuần', 'Đội đề xuất các bài trong tuần, kèm ngày đăng và số credit. Bạn đổi ngày, bỏ bài rồi duyệt.'],
  ['Nhận bài', 'Mỗi bài có kịch bản, caption và brief quay. Khi bài cần một chuyện có thật, đội hỏi bạn.'],
  ['Quay và đăng', 'Bạn duyệt hoặc yêu cầu sửa, tự quay rồi tự đăng. Tới giờ, đội nhắc bạn trong ứng dụng.'],
  ['Gửi số liệu', 'Nhập lượt xem, tương tác. Khi đủ số liệu, đội đề xuất bài học để bạn xác nhận.'],
];

const creditRules = [
  ['Biết trước', 'Số credit của từng bài hiện trên kế hoạch trước khi bạn duyệt.'],
  ['Trừ một lần', 'Chỉ trừ khi bài đã soạn xong và qua kiểm tra. Huỷ trước lúc đó thì không mất credit.'],
  ['Sửa bài', 'Mỗi bài có một số lượt sửa miễn phí. Sửa thêm tốn credit, được báo trước khi bạn gửi.'],
  ['Trò chuyện', 'Nhắn tin với đội không trừ credit nhưng có hạn mức cho mỗi thương hiệu.'],
];

const questions: [string, string][] = [
  ['Tôi đang trò chuyện với ai?', 'Với trợ lý AI, không phải người thật. Kế hoạch và bài viết do AI soạn, bạn đọc và quyết định trước khi đăng.'],
  ['Ngành của tôi có dùng được không?', 'Được, cho mọi ngành và cả kênh cá nhân. Không bán món hay không có địa chỉ vẫn làm bài theo sản phẩm, dịch vụ hoặc chủ đề.'],
  ['Đội có quay, dựng hay đăng giúp không?', 'Chưa. Đội chưa dựng video, chưa tạo ảnh và chưa đăng thay bạn. Hiện đội tập trung vào video ngắn: kịch bản, caption và brief để bạn tự quay.'],
  ['Dán link nào thì đội đọc được?', 'Website của bạn. Với Facebook và Instagram, đội chỉ thấy dòng mô tả. TikTok và Google Maps chưa đọc được, bạn trả lời vài câu là được.'],
  ['Nội dung có thể sai không?', 'Có thể. Giá, số điện thoại, địa chỉ và con số không có trong thông tin của bạn bị chặn trước khi bài tới tay bạn, nhưng AI vẫn có thể viết sai điều khác. Hãy đọc kỹ trước khi đăng.'],
  ['Có cam kết lượt xem hay doanh số không?', 'Không. Kết quả phụ thuộc vào kênh, sản phẩm, video bạn quay và nhiều điều khác.'],
  ['Thông tin của tôi được gửi đi đâu?', 'Thông tin cần để viết bài được gửi tới nhà cung cấp mô hình AI. Chi tiết có trong Chính sách bảo mật.'],
];

/** Null when nothing is on sale or the API does not answer: the page then asks people to get in touch instead. */
async function plansOnSale() {
  try {
    const response = await fetch(`${process.env.API_ORIGIN ?? 'http://localhost:4000'}/api/v1/billing/packages`, { next: { revalidate: 60 }, signal: AbortSignal.timeout(2000) });
    const plans = publicBillingPackagesSchema.parse(await response.json());
    return plans.data.length ? plans : null;
  } catch {
    return null;
  }
}

export async function TeamLanding() {
  const plans = await plansOnSale();
  return <>
    <PublicHeader />
    <main id="main" className="landing-frame lp">
      <section className="landing-hero">
        <div className="landing-hero-intro hero-ui">
          <h1 className="display landing-headline">{copy.headline}{' '}<span>{copy.headlineSupport}</span></h1>
          <p className="lead landing-lead text-pretty">{copy.description}</p>
          <div className="landing-actions">
            <LinkButton href="/signup?role=brand_owner" variant="primary" className="landing-button min-h-11 sm:min-h-11">
              {copy.start}<ArrowRight className="size-4" aria-hidden />
            </LinkButton>
          </div>
          <p className="mt-4 text-sm text-muted">{copy.aiNote}</p>
        </div>
      </section>

      <section id="vi-du" className="landing-section lp-section">
        <header className="lp-heading">
          <h2 className="marketing-heading">Bạn nói một câu, đội gửi lại một bài</h2>
          <p className="text-muted">Ví dụ minh hoạ. Tên, câu chuyện và bài viết dưới đây không phải của khách hàng thật.</p>
        </header>
        <LandingExamples />
      </section>

      <section id="cach-hoat-dong" className="landing-section lp-section">
        <header className="lp-heading"><h2 className="marketing-heading">Cách hoạt động</h2></header>
        <ol className="lp-steps">
          {steps.map(([title, text], index) => <li key={title} className="panel lp-tile">
            <span className="mono text-muted" aria-hidden>{String(index + 1).padStart(2, '0')}</span>
            <h3 className="font-semibold">{title}</h3>
            <p className="text-sm text-muted">{text}</p>
          </li>)}
        </ol>
      </section>

      <section id="gia" className="landing-section lp-section">
        <header className="lp-heading">
          <h2 className="marketing-heading">Trả theo credit</h2>
          <p className="text-muted">{plans ? 'Dùng thử trước, chọn gói khi bạn thấy hợp.' : 'Bảng giá gói chưa được công bố. Liên hệ để hỏi giá cho thương hiệu hoặc kênh của bạn.'}</p>
        </header>
        {plans && <PublicPlans {...plans} start="/signup?role=brand_owner" />}
        <dl className="lp-rules">
          {creditRules.map(([title, text]) => <div key={title} className="panel lp-tile">
            <dt className="font-semibold">{title}</dt><dd className="text-sm text-muted">{text}</dd>
          </div>)}
        </dl>
        <LinkButton href="/contact-sales" className="min-h-11 justify-self-center sm:min-h-11">{plans ? 'Liên hệ tư vấn' : 'Hỏi giá'}</LinkButton>
      </section>

      <section id="hoi-dap" className="landing-section landing-grid">
        <h2 className="marketing-heading col-span-full lg:col-span-4">Câu hỏi thường gặp</h2>
        <div className="col-span-full divide-y divide-line border-y border-line lg:col-span-8">
          {questions.map(([question, answer]) => <details key={question} className="group py-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-medium">
              <span>{question}</span><Plus aria-hidden className="size-4 shrink-0 group-open:rotate-45" strokeWidth={1.5} />
            </summary>
            <p className="pb-2 text-sm text-muted">{answer}</p>
          </details>)}
          <p className="py-3 text-sm"><Link href="/privacy" className="inline-link">Chính sách bảo mật</Link>{' · '}<Link href="/terms" className="inline-link">Điều khoản sử dụng</Link></p>
        </div>
      </section>

      <section className="landing-section grid justify-items-center gap-6 text-center">
        <h2 className="marketing-heading">Thử {APP_NAME} cho thương hiệu của bạn</h2>
        <LinkButton href="/signup?role=brand_owner" className="min-h-11 sm:min-h-11">{copy.start}</LinkButton>
      </section>
    </main>
    <SiteFooter />
  </>;
}

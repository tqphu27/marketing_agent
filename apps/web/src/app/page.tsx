import { ArrowRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { BrandMark, PublicHeader } from '@/components/shell';
import { LandingShowcase } from '@/components/showcase';
import { LinkButton } from '@/components/ui';
import { creatorMarket } from '@/lib/features';
import messages from '@/messages/vi.json';

const copy = messages.landing;
const flow = [
  ['Tạo chiến dịch', 'Chọn mục tiêu, địa điểm, số lượng bài và ngân sách.'],
  ['Tìm người phù hợp', 'Mời người sáng tạo theo khu vực, kênh và tiêu chí.'],
  ['Duyệt nội dung', 'Góp ý theo checklist và duyệt bản nháp trước khi đăng.'],
  ['Đối soát và báo cáo', 'Theo dõi bài đã đăng, số liệu và các khoản chi.'],
];
const questions = [
  ['Chiến dịch tính chi phí như thế nào?', 'Thù lao tính theo số bài của từng gói việc. Bạn xem tổng ngân sách và phí nền tảng trước khi gửi duyệt.'],
  ['Ai đăng bài lên mạng xã hội?', 'Người sáng tạo tự đăng sau khi bản nháp được duyệt, rồi gửi link và ảnh số liệu qua ứng dụng.'],
  ['Tôi có thể góp ý bản nháp không?', 'Có. Chọn mục chưa đạt trong checklist, ghi lý do và gửi yêu cầu sửa cho người sáng tạo.'],
  ['Tôi có phải chuyển tiền để dùng bản thử không?', 'Bản thử dùng thanh toán và chi trả giả lập. Bạn có thể thử với tài khoản demo.'],
];

export default function Landing() {
  return <>
    <PublicHeader />
    <main id="main" className="landing-frame">
      <section className="landing-hero">
        <div className="landing-hero-intro">
          <h1 className="display landing-headline">{copy.headline}{' '}<span>{copy.headlineSupport}</span></h1>
          <p className="lead landing-lead text-pretty">{copy.description}</p>
          <div className="landing-actions">
            <LinkButton href="/signup?role=brand_owner" variant="primary" className="landing-button min-h-11 sm:min-h-11">
              {copy.create}<ArrowRight className="size-4" aria-hidden />
            </LinkButton>
            {creatorMarket && <LinkButton href="/signup?role=creator" className="landing-button min-h-11 sm:min-h-11">{copy.join}</LinkButton>}
          </div>
        </div>
        {creatorMarket && <div className="landing-preview"><LandingShowcase /></div>}
      </section>

      <section className="landing-section landing-process">
        <h2 className="marketing-heading">{copy.how}</h2>
        <ol className="landing-process-grid">
          {flow.map(([title, description], index) => <li key={title} className="landing-process-step">
            <span className="mono text-muted" aria-hidden>{String(index + 1).padStart(2, '0')}</span>
            <h3 className="mt-8 text-lg font-semibold leading-6 tracking-tight">{title}</h3>
            <p className="mt-2 text-sm leading-6 text-muted">{description}</p>
          </li>)}
        </ol>
      </section>

      <section className="landing-audiences grid border-b border-line md:grid-cols-2">
        <article id="thuong-hieu" className="landing-section landing-audience scroll-mt-16 border-line border-b md:border-r md:border-b-0">
          <h2 className="marketing-heading max-w-[17ch]">{copy.forBrand}</h2>
          <ul className="my-6 grid gap-2 text-muted">
            <li>Dùng mẫu brief theo mục tiêu của bạn.</li>
            <li>Duyệt bản nháp theo checklist của chiến dịch.</li>
            <li>Theo dõi tiến độ và tải báo cáo CSV.</li>
          </ul>
          <Link className="inline-link" href="/contact-sales">Liên hệ tư vấn</Link>
        </article>
        {creatorMarket && <article id="nguoi-sang-tao" className="landing-section landing-audience scroll-mt-16 border-b-0">
          <h2 className="marketing-heading max-w-[17ch]">{copy.forCreator}</h2>
          <ul className="my-6 grid gap-2 text-muted">
            <li>Xem thù lao và hạn trước khi nhận việc.</li>
            <li>Nộp nháp, sửa bài và gửi link trên điện thoại.</li>
            <li>Theo dõi từng khoản thu nhập.</li>
          </ul>
          <Link className="inline-link" href="/signup?role=creator">Đăng ký nhận lời mời</Link>
        </article>}
      </section>

      <section className="landing-section landing-grid">
        <h2 className="marketing-heading col-span-full lg:col-span-4">{copy.faq}</h2>
        <div className="col-span-full divide-y divide-line border-y border-line lg:col-span-8">
          {questions.map(([question, answer]) => <details key={question} className="group py-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-medium">
              <span>{question}</span><Plus aria-hidden className="size-4 shrink-0 group-open:rotate-45" strokeWidth={1.5} />
            </summary>
            <p className="pb-2 text-sm text-muted">{answer}</p>
          </details>)}
        </div>
      </section>
      <section className="landing-section grid justify-items-center gap-6 text-center">
        <h2 className="marketing-heading">Bắt đầu chiến dịch của bạn</h2>
        <LinkButton href="/signup?role=brand_owner" className="min-h-11 sm:min-h-11">Đăng ký thương hiệu</LinkButton>
      </section>
    </main>
    <footer className="landing-frame flex flex-wrap items-center justify-between gap-4 px-4 py-6 sm:px-6">
      <BrandMark /><Link href="/contact-sales" className="inline-link text-sm">Liên hệ tư vấn</Link>
    </footer>
  </>;
}

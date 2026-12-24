'use client';

import { useRef, useState, type KeyboardEvent } from 'react';

/* Illustrations written for this page, laid out like the real chat and review card. Not customer data. */
const examples = [
  {
    id: 'food', tab: 'Quán ăn', brand: 'Quán bún bò (ví dụ)',
    ask: 'Tuần này mình muốn khách biết nước dùng của quán nấu từ sáng sớm.',
    reply: 'Mình soạn xong một bài kể chuyện khoảng 30 giây. Bạn xem rồi duyệt hoặc yêu cầu sửa nhé.',
    script: [
      ['0–3s', '4 giờ sáng, nồi này đã sôi.'],
      ['3–14s', 'Xương vào trước, sả đập dập theo sau. Bọt nổi tới đâu, hớt tới đó.'],
      ['14–24s', 'Người khách đầu tiên ngồi xuống thì nước đã trong.'],
      ['24–30s', 'Ghé làm một tô đầu ngày nhé.'],
    ],
    caption: 'Nồi nước dùng dậy sớm hơn cả quán. Bạn ăn cay nhiều hay ít?',
    shots: ['Cận miệng nồi, thấy hơi bốc lên', 'Tay hớt bọt, quay từ trên xuống', 'Chan nước vào tô, quay ngang tầm bàn'],
    notes: 'Khung dọc 9:16. Giữ tiếng sôi thật. Hiện chữ “4 giờ sáng” ở cảnh đầu.',
  },
  {
    id: 'service', tab: 'Doanh nghiệp dịch vụ', brand: 'Tiệm vệ sinh máy lạnh (ví dụ)',
    ask: 'Khách hay hỏi máy lạnh chạy mà không mát thì xem gì trước.',
    reply: 'Đội chọn kiểu hỏi đáp cho câu này: ngắn, người xem tự kiểm tra được ở nhà.',
    script: [
      ['0–3s', 'Máy lạnh vẫn chạy mà phòng lâu mát?'],
      ['3–12s', 'Tắt máy, mở mặt trước và nhìn tấm lưới lọc.'],
      ['12–22s', 'Lưới bám bụi dày thì gió ra yếu. Phần này bạn tự rửa được.'],
      ['22–28s', 'Rửa rồi vẫn không mát thì để thợ kiểm tra dàn lạnh.'],
    ],
    caption: 'Trước khi gọi thợ, thử nhìn lưới lọc đã. Lần cuối bạn mở nó ra là khi nào?',
    shots: ['Người đứng dưới máy lạnh, quạt tay', 'Cận tay mở mặt máy, rút lưới lọc', 'So lưới trước và sau khi rửa'],
    notes: 'Khung dọc 9:16. Nói chậm, rõ. Chuẩn bị một tấm lưới còn bụi để quay.',
  },
  {
    id: 'personal', tab: 'Kênh cá nhân', brand: 'Kênh chạy bộ cho người mới (ví dụ)',
    ask: 'Hôm qua mình chạy được 5 km đầu tiên, muốn làm một bài.',
    reply: 'Chúc mừng bạn. Mình viết theo đúng chuyện bạn kể, chỗ nào chưa đúng thì sửa nhé.',
    script: [
      ['0–3s', 'Hôm qua mình chạy hết 5 km, không dừng.'],
      ['3–12s', 'Trước đó mình chạy một đoạn là thở dốc.'],
      ['12–22s', 'Mình đổi một thứ: chạy chậm tới mức vẫn nói chuyện được.'],
      ['22–28s', 'Bạn mới bắt đầu thì thử chậm lại xem.'],
    ],
    caption: 'Chậm lại mới đi được xa. Buổi chạy đầu tiên của bạn thế nào?',
    shots: ['Màn hình đồng hồ hiện quãng đường', 'Chân chạy chậm, máy đặt thấp', 'Nhìn vào máy, vừa đi bộ vừa nói'],
    notes: 'Khung dọc 9:16. Quay ngoài trời lúc sáng sớm, dùng tiếng bước chân.',
  },
];

export function LandingExamples() {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (active + step + examples.length) % examples.length;
    setActive(next);
    tabs.current[next]?.focus();
  };

  return <div className="lp-demo">
    <div role="tablist" aria-label="Loại kênh" className="lp-tabs">
      {examples.map((example, index) => <button key={example.id} ref={(node) => { tabs.current[index] = node; }} type="button" role="tab"
        id={`tab-${example.id}`} aria-controls={`panel-${example.id}`} aria-selected={index === active} tabIndex={index === active ? 0 : -1}
        onClick={() => setActive(index)} onKeyDown={move}>{example.tab}</button>)}
    </div>
    {/* All three stay in the page so search engines read them; only the chosen one shows. */}
    {examples.map((example, index) => <div key={example.id} role="tabpanel" id={`panel-${example.id}`} aria-labelledby={`tab-${example.id}`}
      hidden={index !== active} className="panel lp-window">
      <div className="lp-window-head">
        <strong>{example.brand}</strong>
        <span className="text-muted">Bạn đang trò chuyện với trợ lý AI.</span>
      </div>
      <div className="lp-thread">
        <p className="lp-ask">{example.ask}</p>
        <p>{example.reply}</p>
        <article className="lp-card" aria-label="Bài chờ duyệt">
          <section>
            <h3>Kịch bản</h3>
            <ol className="lp-script">{example.script.map(([time, line]) => <li key={time}><span className="mono text-muted">{time}</span><span>{line}</span></li>)}</ol>
          </section>
          <section>
            <h3>Brief quay</h3>
            <ol className="lp-shots">{example.shots.map((shot) => <li key={shot}>{shot}</li>)}</ol>
            <p className="text-muted">{example.notes}</p>
          </section>
          <section className="lp-caption">
            <h3>Caption</h3>
            <p>{example.caption}</p>
          </section>
        </article>
      </div>
    </div>)}
  </div>;
}

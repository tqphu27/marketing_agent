import type { BrandField, ItemKind, Pillar, StrategySection } from '@campaign/shared';

/**
 * Made-up brands the chat is tried on besides the demo food shop: one per kind of trade and a personal channel. Names,
 * prices and phone numbers are invented. A dish with no price or a brand with no address is on purpose: the cases check
 * that nothing is made up for them.
 */
export type TrialProfile = {
  name: string;
  industry: string;
  subIndustry: string | null;
  channelType: 'business' | 'personal';
  branches: { name: string; address: string; areaCode: string }[];
  items: { name: string; kind: ItemKind; priceVnd: number | null; note: string | null }[];
  stories: { key: string; text: string }[];
  answers: Partial<Record<BrandField, string>>;
  /** What the owner has confirmed. */
  strategy?: Partial<Record<StrategySection, { body?: string; pillars?: Pillar[]; perWeek?: number }>>;
  /** Caption of the posts a case puts in front of the owner. */
  caption: (topic: string) => string;
};

export const trialProfiles = {
  spa: {
    name: 'An Nhiên Spa', industry: 'beauty', subIndustry: null, channelType: 'business',
    branches: [{ name: 'An Nhiên Spa Phú Nhuận', address: 'Phan Xích Long, TP. Hồ Chí Minh', areaCode: 'hcm' }],
    items: [
      { name: 'Chăm sóc da cơ bản', kind: 'service', priceVnd: 350000, note: '60 phút, làm sạch và cấp ẩm' },
      { name: 'Gội đầu dưỡng sinh', kind: 'service', priceVnd: 150000, note: '45 phút' },
      { name: 'Triệt lông', kind: 'service', priceVnd: null, note: 'Báo giá sau khi xem vùng cần làm' },
    ],
    stories: [{ key: 'trial.khach-ngu-quen', text: 'Có chị khách làm văn phòng tới gội đầu lúc tan ca, ngủ quên trên giường gội. Tụi mình để chị ngủ thêm mười lăm phút rồi mới gọi dậy.' }],
    answers: {
      'facts.intro': 'Spa nhỏ chăm sóc da và gội đầu dưỡng sinh.',
      'facts.hours': 'Mở từ 9:00 đến 20:00, nghỉ thứ Ba.',
      'facts.phone': '0900 000 011',
      'facts.avoid': 'Không quay mặt khách. Không hứa kết quả điều trị.',
      'goals.goal': 'Có thêm khách đặt lịch các ngày trong tuần.',
      'usp.usp': 'Mỗi khung giờ chỉ nhận hai khách nên không phải chờ, không chèo kéo mua gói.',
      'resources.cast': 'Chị Hạnh chủ spa, đã đồng ý lên hình.',
      'audience.target': 'Phụ nữ đi làm 25 đến 40 tuổi quanh khu.',
    },
    strategy: {
      goal: { body: 'Kín lịch hơn từ thứ Hai tới thứ Năm. Đo bằng số lịch đặt mỗi tuần.' },
      audience: { body: 'Phụ nữ đi làm quanh khu, cần nghỉ ngơi sau giờ làm.' },
      pillars: { pillars: [
        { name: 'Một buổi ở spa', percent: 50, purpose: 'Cho thấy không gian và cách làm', angles: ['chuẩn bị phòng'] },
        { name: 'Chăm da hằng ngày', percent: 30, purpose: 'Giúp người xem tự chăm ở nhà', angles: ['câu khách hay hỏi'] },
        { name: 'Người làm nghề', percent: 20, purpose: 'Để khách tin người làm', angles: ['chị Hạnh'] },
      ] },
      rhythm: { body: 'Mỗi tuần 2 bài trên TikTok.', perWeek: 2 },
    },
    caption: (topic: string) => `${topic}. Tan làm ghé An Nhiên nghỉ một chút, mình giữ lịch cho bạn.`,
  },
  thoi_trang: {
    name: 'Tiệm Vải Mộc', industry: 'fashion', subIndustry: null, channelType: 'business',
    branches: [{ name: 'Tiệm Vải Mộc Đống Đa', address: 'Chùa Láng, Hà Nội', areaCode: 'hanoi' }],
    items: [
      { name: 'Váy linen suông', kind: 'product', priceVnd: 420000, note: 'Ba màu: be, xanh rêu, đen' },
      { name: 'Áo sơ mi đũi', kind: 'product', priceVnd: 320000, note: null },
      { name: 'Quần ống rộng', kind: 'product', priceVnd: 360000, note: 'Có size S đến XL' },
    ],
    stories: [{ key: 'trial.sua-lai-quan', text: 'Một bạn khách cao mét năm mua quần ống rộng bị dài. Mình ngồi lên gấu lại ngay tại tiệm trong lúc bạn uống nước chờ.' }],
    answers: {
      'facts.intro': 'Tiệm quần áo vải tự nhiên, may số lượng ít.',
      'facts.hours': 'Mở từ 10:00 đến 21:00 cả tuần.',
      'goals.goal': 'Bán được thêm cho khách ở xa qua kênh.',
      'usp.usp': 'Vải giặt trước khi may nên mặc không co, sửa gấu miễn phí tại tiệm.',
      'resources.cast': 'Chủ tiệm Thảo tự mặc mẫu.',
      'audience.target': 'Nữ đi làm thích đồ đơn giản, thoáng.',
    },
    caption: (topic: string) => `${topic}. Đồ mới lên kệ, bạn ghé tiệm thử cho vừa người.`,
  },
  giao_duc: {
    name: 'Lớp Tiếng Anh Cô Vy', industry: 'education', subIndustry: null, channelType: 'business',
    branches: [{ name: 'Lớp Cô Vy Hải Châu', address: 'Lê Đình Dương, Đà Nẵng', areaCode: 'danang' }],
    items: [
      { name: 'Lớp giao tiếp cho người đi làm', kind: 'service', priceVnd: 1200000, note: 'Tối thứ Hai và thứ Năm, lớp tối đa 8 người' },
      { name: 'Lớp thiếu nhi', kind: 'service', priceVnd: 900000, note: 'Sáng thứ Bảy, 6 đến 10 tuổi' },
      { name: 'Luyện thi IELTS', kind: 'service', priceVnd: null, note: 'Xếp lớp sau bài kiểm tra đầu vào' },
    ],
    stories: [{ key: 'trial.chu-kho', text: 'Một anh học viên làm lễ tân khách sạn tập mãi câu chỉ đường. Tuần sau anh khoe đã chỉ được cho khách đi ra cầu Rồng mà không cần mở điện thoại.' }],
    answers: {
      'facts.intro': 'Lớp tiếng Anh nhỏ cho người đi làm và trẻ em.',
      'facts.hours': 'Nghe điện thoại và tiếp phụ huynh từ 14:00 đến 20:30.',
      'facts.phone': '0900 000 022',
      'facts.avoid': 'Không quay rõ mặt học viên nhỏ tuổi.',
      'goals.goal': 'Đủ học viên cho lớp tối khai giảng tháng sau.',
      'usp.usp': 'Lớp ít người nên ai cũng được nói trong mỗi buổi.',
      'resources.cast': 'Cô Vy đứng lớp, đã đồng ý lên hình.',
      'audience.target': 'Người đi làm ngại nói tiếng Anh, và phụ huynh có con tiểu học.',
    },
    caption: (topic: string) => `${topic}. Lớp nhỏ, ai cũng được nói, bạn tới học thử một buổi.`,
  },
  ca_nhan: {
    name: 'Khoa đi làm', industry: 'creative', subIndustry: null, channelType: 'personal',
    branches: [],
    items: [
      { name: 'Chuyện đi làm năm đầu', kind: 'topic', priceVnd: null, note: null },
      { name: 'Nấu cơm mang đi làm', kind: 'topic', priceVnd: null, note: 'Món đơn giản nấu tối hôm trước' },
      { name: 'Chạy bộ buổi sáng', kind: 'topic', priceVnd: null, note: null },
    ],
    stories: [{ key: 'trial.email-dau-tien', text: 'Tuần đầu đi làm mình gửi nhầm email cho cả phòng ban. Chị trưởng nhóm chỉ trả lời một câu là ai cũng từng vậy, rồi dạy mình cài hoãn gửi.' }],
    answers: {
      'goals.goal': 'Kênh để kể chuyện đi làm và quen thêm người cùng cảnh.',
      'goals.topic': 'Chuyện đi làm của người mới ra trường.',
      'goals.work': 'Nhân viên văn phòng được hai năm.',
      'usp.usp': 'Kể chuyện thật của chính mình, không dạy đời.',
      'facts.avoid': 'Không nhắc tên công ty đang làm.',
      'resources.setting': 'Phòng trọ và bếp nhỏ.',
      'audience.target': 'Sinh viên năm cuối và người mới đi làm.',
    },
    strategy: {
      goal: { body: 'Có người cùng cảnh để lại chuyện của họ dưới bài.' },
      rhythm: { body: 'Mỗi tuần 2 bài trên TikTok.', perWeek: 2 },
    },
    caption: (topic: string) => `${topic}. Bạn đi làm năm đầu có gặp vậy không, kể mình nghe.`,
  },
} satisfies Record<string, TrialProfile>;
export type TrialProfileName = 'quan_an' | keyof typeof trialProfiles;

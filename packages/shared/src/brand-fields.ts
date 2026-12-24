import { z } from 'zod';

/**
 * What a brand's profile asks (plan section 14): modules 02 and 07 of the content handbook plus spec 4.1. Only the codes
 * and short labels live here. The wording of each question is a `question_set` in the knowledge store, tied to its field
 * by `field`; until one is published the label is what the form shows.
 */
export const brandFieldGroups = ['facts', 'goals', 'usp', 'resources', 'audience'] as const;
export type BrandFieldGroup = (typeof brandFieldGroups)[number];

export const brandFieldLabels = {
  'facts.intro': 'Giới thiệu một câu', 'facts.hours': 'Giờ mở cửa', 'facts.phone': 'Số điện thoại', 'facts.links': 'Link trang, kênh',
  'facts.avoid': 'Điều cần tránh khi làm bài',
  'goals.goal': 'Mục đích làm kênh', 'goals.topic': 'Chủ đề chính', 'goals.work': 'Nghề và kinh nghiệm', 'goals.strengths': 'Điểm mạnh',
  'goals.weaknesses': 'Điểm chưa tốt', 'goals.hobbies': 'Sở thích', 'goals.journey': 'Hành trình', 'goals.personality': 'Tính cách, quan điểm',
  'goals.image': 'Hình ảnh muốn được nhớ',
  'usp.products': 'Sản phẩm chủ lực', 'usp.usp': 'Điểm khác biệt', 'usp.price': 'Cách định giá', 'usp.praise': 'Khách hay khen',
  'usp.complaints': 'Khách hay chê hoặc hỏi', 'usp.problems': 'Khó khăn đang gặp', 'usp.people': 'Con người', 'usp.stance': 'Điều không thay đổi',
  'usp.untold': 'Điều chưa từng kể',
  'resources.time': 'Thời gian quay', 'resources.setting': 'Nơi quay', 'resources.spots': 'Góc quay', 'resources.crew': 'Người quay và dựng',
  'resources.cast': 'Người lên hình và sự đồng ý', 'resources.interaction': 'Người nói sau máy', 'resources.gear': 'Thiết bị',
  'resources.skills': 'Kỹ năng trước máy', 'resources.props': 'Đạo cụ', 'resources.actions': 'Việc thường làm', 'resources.archive': 'Tư liệu sẵn có',
  'resources.capacity': 'Số buổi quay, số video mỗi tháng',
  'audience.target': 'Người xem chính', 'audience.secondary': 'Người xem khác', 'audience.profile': 'Tuổi, nghề, hoàn cảnh', 'audience.pain': 'Vấn đề họ gặp',
  'audience.wish': 'Điều họ mong muốn', 'audience.interests': 'Mối quan tâm', 'audience.behavior': 'Vì sao họ xem và theo dõi',
  'audience.competitors': 'Kênh cùng nhóm người xem', 'audience.market': 'Cách các kênh đó làm', 'audience.gap': 'Khoảng trống',
} as const;
export type BrandField = keyof typeof brandFieldLabels;
export const brandFields = Object.keys(brandFieldLabels) as BrandField[];
export const brandFieldSchema = z.enum(brandFields as [BrandField, ...BrandField[]]);
export const brandFieldGroupOf = (field: BrandField) => field.split('.')[0] as BrandFieldGroup;

/** Asked first, and needed before a content strategy (Q11). A question in the store may say otherwise with `required`. */
export function brandFieldRequired(field: BrandField, channelType: string) {
  if (field === 'goals.topic') return channelType === 'personal';
  if (field === 'usp.products') return channelType !== 'personal';
  return ['goals.goal', 'usp.usp', 'audience.target', 'resources.setting', 'resources.crew', 'resources.cast', 'resources.capacity'].includes(field);
}

const plainQuestions: Partial<Record<BrandField, string>> = {
  'goals.goal': 'Bạn muốn kênh giúp được gì cho mình?', 'usp.usp': 'Điều gì làm bạn khác với những kênh hay những nơi tương tự?', 'audience.target': 'Bạn muốn ai xem bài nhất?',
  'goals.topic': 'Kênh của bạn nói về chủ đề gì là chính?', 'usp.products': 'Bạn bán sản phẩm hoặc dịch vụ nào là chính?',
  'resources.cast': 'Ai sẽ lên hình, và họ đã đồng ý chưa?', 'resources.capacity': 'Mỗi tháng bạn quay được mấy buổi, làm được khoảng bao nhiêu video?',
  'resources.crew': 'Ai quay và dựng video?', 'resources.setting': 'Thường quay ở đâu?',
};
/** What a form asks when the store has no published question for the field: a plain one for the needed fields, else the label. */
export const brandFieldQuestion = (field: BrandField) => plainQuestions[field] ?? brandFieldLabels[field];

/**
 * What a web page may fill in. Left out: what a page cannot know (the goal, the filming resources, the market), the links
 * themselves, and what to avoid, because that one tells writers what to do and a page must not.
 */
export const linkFields = [
  'facts.intro', 'facts.hours', 'facts.phone', 'goals.topic', 'goals.work', 'goals.journey', 'goals.image',
  'usp.products', 'usp.usp', 'usp.praise', 'usp.people', 'usp.stance', 'audience.target', 'audience.secondary',
] as const satisfies readonly BrandField[];

/** What the brand mainly sells or talks about; naming the first thing to post about answers it. */
export const mainItemField = (channelType: string): BrandField => channelType === 'personal' ? 'goals.topic' : 'usp.products';
/** Asked together with a new post while they are empty (plan 14.3): without them a post could be anybody's. */
export const postFields = ['usp.usp', 'audience.target'] as const satisfies readonly BrandField[];

/**
 * May stay empty, so it does not count as missing: questions about the person for a business (they matter only when
 * somebody there goes on camera), selling for a personal channel, and the market, which the team looks into itself.
 */
export function brandFieldOptional(field: BrandField, channelType: string) {
  if (['facts.avoid', 'audience.competitors', 'audience.market', 'audience.gap'].includes(field)) return true;
  if (channelType === 'personal') return ['facts.hours', 'facts.phone', 'usp.products', 'usp.price'].includes(field);
  return brandFieldGroupOf(field) === 'goals' && !['goals.goal', 'goals.image'].includes(field);
}

/**
 * Who reads a field. `words`: whoever writes what is said. Phone, links and the reason behind a price stay out, because
 * posts take contacts and prices from typed facts only. `shoot`: the filming brief. `idea`: picking the next post.
 */
export type BrandFieldUse = 'words' | 'shoot' | 'idea' | 'chat';
export function brandFieldReadBy(field: BrandField, use: BrandFieldUse) {
  if (use === 'chat') return true;
  if (['facts.phone', 'facts.links', 'usp.price'].includes(field)) return false;
  const resource = brandFieldGroupOf(field) === 'resources';
  if (use === 'shoot') return resource || field === 'facts.avoid';
  return use === 'idea' || !resource;
}

/** Something new said about these adds to what is on file; for any other field it takes its place. */
export const brandFieldAdds = (field: BrandField) => field === 'facts.avoid' || field === 'audience.target';

export const brandAnswerLimit = 600;
export const brandAnswerSourceSchema = z.enum(['owner', 'staff', 'chat', 'link', 'research']);
export type BrandAnswerSource = z.infer<typeof brandAnswerSourceSchema>;
/** One `confirmed` and at most one `proposed` per field; `replaced` and `rejected` are its history. */
export const brandAnswerStatusSchema = z.enum(['proposed', 'confirmed', 'rejected', 'replaced']);

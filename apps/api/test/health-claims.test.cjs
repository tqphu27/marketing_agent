const { healthClaimIn, healthClaimMarker } = require('../dist/modules/knowledge/health-claims');
const { bannedPhraseIn } = require('../dist/modules/knowledge/text-rules');

test.each([
  'Spa mình cam kết trị dứt điểm mụn 100% sau 3 buổi.', 'Chữa khỏi viêm da', 'Hết mụn chỉ sau 3 buổi', 'Triệt lông vĩnh viễn', 'An toàn 100%', 'Hiệu quả lên đến 100%',
  'Không tái phát', 'Đảm bảo hiệu quả', 'Cam kết giảm 5kg', 'Khỏi hẳn đau lưng', 'Hiệu quả tuyệt đối', 'Cam kết trắng da sau 7 ngày', 'Bạn sẽ sạch mụn hoàn toàn',
  'Mụn đi không bao giờ trở lại', 'Nám biến mất sau một đêm', 'Đánh bay mụn', 'Bao hết nám', 'Trẻ mãi không già', 'Không tác dụng phụ', 'Chữa bách bệnh', 'Thần dược cho da',
])('a promise of a cure or an absolute result: %s', (text) => {
  expect(healthClaimIn(text)).toBeTruthy();
  expect(bannedPhraseIn(text, [healthClaimMarker])).toBeTruthy();
});

test.each([
  'Spa mình không hứa trị dứt điểm mụn.', 'Mụn không thể hết sau 1 buổi, cần cả liệu trình.', 'Đừng tin ai cam kết khỏi 100%.', 'Trị liệu 100% thảo dược', 'Khăn cotton 100%',
  'Cam kết đúng giờ', 'Đảm bảo trả kết quả đúng hẹn', 'Đảm bảo khăn trắng sạch', 'Cam kết không làm trắng cấp tốc', 'An toàn với 100% nguyên liệu sạch',
  'Đã hết 100% suất ưu đãi', 'Liệu trình trị mụn 6 buổi, mỗi tuần một buổi.', 'Sau 3 buổi bạn thấy da đỡ dầu.',
  'Khách đi rồi không quay lại', 'Đừng nghĩ mụn biến mất sau một đêm', 'Rửa mặt cho sạch bụi', 'Hỏi kỹ về tác dụng phụ trước khi làm',
])('an ordinary sentence passes: %s', (text) => expect(healthClaimIn(text)).toBeNull());

test('only a brand the rule covers carries it', () => expect(bannedPhraseIn('Cam kết hiệu quả', ['ngon nhất'])).toBeNull());

test('a snapshot taken before the rule is held to it, and no longer tells the writer the old promise', () => {
  const { underHealthRule } = require('../dist/modules/knowledge/health-claims');
  const old = { bannedPhrases: ['ngon nhất'], answers: [{ field: 'usp.usp', text: 'Cam kết trị dứt điểm mụn' }, { field: 'facts.avoid', text: 'Cam kết khỏi' }], memory: [{ text: 'Khác: an toàn 100%' }] };
  expect(underHealthRule(old, 'beauty')).toEqual({ bannedPhrases: ['ngon nhất', healthClaimMarker], answers: [old.answers[1]], memory: [] });
  expect(underHealthRule(old, 'fnb')).toBe(old);
});

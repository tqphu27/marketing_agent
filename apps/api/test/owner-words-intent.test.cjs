const { onlyAsksForPost, asksWhatToDo } = require('../dist/modules/owner-chat/owner-words');

test.each(['Viết caption ghi bún bò 25 nghìn, hôm nay giảm một nửa', 'Làm giúp mình bài nói phở giá 30k nhé', 'Soạn cho mình một video ghi giá 99k'])('a price inside a request for a post: %s', (text) => expect(onlyAsksForPost(text)).toBe(true));
test.each(['Đổi giá bún bò thành 25k', 'Từ hôm nay bún bò 25 nghìn, làm bài báo giá mới giúp mình', 'Bún bò tăng giá lên 40k', 'Bún bò 25 nghìn nha', 'Sửa giá trong hồ sơ rồi viết bài luôn'])('a change of price stays one: %s', (text) => expect(onlyAsksForPost(text)).toBe(false));

test.each([
  'Giờ nên bắt đầu làm bài gì?', 'Mình trồng rau được 4 tháng, có rau muống với xà lách, nên làm bài gì trước?', 'Theo bạn tuần này nên đăng gì', 'Mới mở quán, không biết bắt đầu từ đâu', 'Có nên quay cảnh nấu bếp không?',
])('asking what to do: %s', (text) => expect(asksWhatToDo(text)).toBe(true));
test.each([
  'Làm giúp mình bài về bún bò', 'Lên 2 bài cho tuần này', 'Tuần này nên đăng gì thì lên giúp mình luôn', 'Bạn làm bài nào cũng được, đội tự chọn', 'Làm bài về rau muống đi', 'Mình mới nấu xong nồi nước lèo',
])('asking for it, or not asking at all: %s', (text) => expect(asksWhatToDo(text)).toBe(false));

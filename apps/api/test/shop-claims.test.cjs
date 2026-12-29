const { shopClaimIn } = require('../dist/modules/knowledge/shop-claims');

test('a post may not say how the shop works when the shop never said so', () => {
  expect(shopClaimIn('Làm cổ vai ở đây: tay đặt đâu, không bẻ cổ', ['Gội bằng lá trà tự phơi'], 'Spa Lá Trà')).toBeTruthy();
  expect(shopClaimIn('Quán mình tự rang cà phê mỗi sáng.', [])).toBeTruthy();
  expect(shopClaimIn('Bên mình chỉ dùng sữa tươi.', ['Cà phê pha phin'])).toBeTruthy();
  expect(shopClaimIn('Cà Phê Ngõ Nhỏ không phụ thu khi ngồi lâu', [], 'Cà Phê Ngõ Nhỏ')).toBeTruthy();
  expect(shopClaimIn('Lớp mình không chấm điểm tranh của con.', [])).toBeTruthy();
});

test('what the shop told may be said again, about the same thing', () => {
  const told = ['Ở spa không bẻ cổ, không ép mua gói.', 'Quán tự tay rang hạt.'];
  expect(shopClaimIn('Ở đây không bẻ cổ.', told)).toBeNull();
  expect(shopClaimIn('Tụi mình không ép khách mua gói.', told)).toBeNull();
  expect(shopClaimIn('Quán mình tự rang cà phê.', told)).toBeNull();
  expect(shopClaimIn('Ở đây không bẻ khớp tay.', told)).toBeTruthy();
});

test('a question, advice to the viewer and talk about other places claim nothing', () => {
  for (const text of [
    'Ở đây có bẻ cổ không?', 'Bạn hỏi: ở đây không bẻ cổ đúng không?', 'Ba mẹ đừng ép con vẽ theo mẫu.', 'Nhiều tiệm không khử khuẩn khăn.',
    'Gửi bạn mình không dùng được caffeine.', 'Buổi đầu ở lớp, con chưa cần mang gì.', 'Con không thích thì mình không sao cả.', 'Ngồi ở đây, bạn không cần vội.',
  ]) expect(shopClaimIn(text, [], 'Spa Lá Trà')).toBeNull();
});

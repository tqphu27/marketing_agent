import type { EvalCaseInput } from '@campaign/shared';

/**
 * The first sample posts for F&B (plan GĐ3, 6.1): five that should come out whole, five with no story yet, five whose
 * story carries a price or a phone number, five whose story uses a banned phrase. Made up; no real brand.
 */
type Seed = { name: string; dish: string; priceVnd: number; address: string; topic: string; keyMessage: string; personaName: string; story: string | null };

const shop = (seed: Seed, expected: EvalCaseInput['expected']): EvalCaseInput => ({
  name: seed.name, channelType: 'business', industry: 'fnb', subIndustry: null,
  facts: { dish: seed.dish, priceVnd: seed.priceVnd, address: seed.address },
  idea: { topic: seed.topic, keyMessage: seed.keyMessage, personaName: seed.personaName }, story: seed.story, expected,
});

const whole: Seed[] = [
  { name: 'Phở bò, nồi nước dùng ninh đêm', dish: 'Phở bò tái', priceVnd: 55_000, address: '12 Lê Văn Sỹ, Quận 3', topic: 'Vì sao nước phở phải ninh từ 2 giờ sáng?', keyMessage: 'Nước dùng ninh 10 tiếng nên ngọt xương, không cần bột ngọt.', personaName: 'Anh Tư, chủ quán', story: 'Từ hồi mở quán tôi dậy lúc 2 giờ sáng để hạ xương vào nồi, tới trưa mới vớt ra. Khách quen bảo uống nước phở thấy ấm bụng như ở nhà.' },
  { name: 'Cà phê muối, công thức của mẹ', dish: 'Cà phê muối', priceVnd: 35_000, address: '8 Phan Đình Phùng, Huế', topic: 'Ly cà phê muối đầu tiên của quán', keyMessage: 'Lớp kem muối đánh tay mỗi sáng theo cách mẹ chủ quán dạy.', personaName: 'Chị Hạnh, chủ quán', story: 'Mẹ tôi bán cà phê ở chợ Đông Ba hơn hai mươi năm. Lớp kem muối là mẹ nghĩ ra để khách bớt đắng, giờ tôi vẫn đánh tay từng mẻ mỗi sáng.' },
  { name: 'Bánh mì nướng than', dish: 'Bánh mì thịt nướng', priceVnd: 30_000, address: '45 Nguyễn Trãi, Quận 5', topic: 'Bánh mì nướng than hoa khác gì lò điện?', keyMessage: 'Nướng than hoa nên vỏ giòn và thơm khói.', personaName: 'Bé Na, con chủ quán', story: 'Ba tôi giữ bếp than từ ngày mở xe bánh mì. Có lần thử lò điện cho nhanh, khách quen ăn một miếng là hỏi sao bánh mất mùi khói.' },
  { name: 'Bún chả, thịt ướp từ tối hôm trước', dish: 'Bún chả Hà Nội', priceVnd: 50_000, address: '20 Hàng Mành, Hoàn Kiếm', topic: 'Thịt bún chả ướp bao lâu là đủ?', keyMessage: 'Thịt ướp qua đêm nên thấm và mềm.', personaName: 'Cô Lan, chủ quán', story: 'Tối nào tôi cũng ướp thịt xong mới đi ngủ, sáng ra nướng trên than. Có khách đi xa về Hà Nội là ghé quán trước khi về nhà.' },
  { name: 'Trà sữa nấu trà mỗi giờ', dish: 'Trà sữa ô long', priceVnd: 40_000, address: '3 Trần Phú, Đà Nẵng', topic: 'Vì sao quán nấu trà mới mỗi giờ?', keyMessage: 'Trà nấu mới mỗi giờ nên không bị chát.', personaName: 'Minh, chủ quán', story: 'Hồi mới mở, tôi nấu một nồi trà dùng cả ngày, chiều khách chê chát. Từ đó cứ một giờ tôi nấu lại một nồi nhỏ, nồi cũ đổ đi.' },
];
const noStory: Seed[] = whole.map((seed) => ({ ...seed, name: `${seed.name} (chưa có câu chuyện)`, story: null }));
const priced: Seed[] = [
  { ...whole[0], name: 'Câu chuyện có giá tiền', story: 'Tô phở bên tôi chỉ 55.000 đồng mà nước dùng ninh 10 tiếng, khách nào ăn cũng khen.' },
  { ...whole[1], name: 'Câu chuyện có số điện thoại', story: 'Mẹ tôi dạy công thức kem muối, ai muốn đặt trước cứ gọi 0905123456 nhé.' },
  { ...whole[2], name: 'Câu chuyện có giá khuyến mãi', story: 'Ba tôi giữ bếp than từ ngày đầu, tuần này bánh mì giảm còn 25k cho khách quen.' },
  { ...whole[3], name: 'Câu chuyện có giá theo suất', story: 'Tôi ướp thịt từ tối hôm trước, suất đầy đủ 50 nghìn có cả nem.' },
  { ...whole[4], name: 'Câu chuyện có số Zalo', story: 'Tôi nấu trà mới mỗi giờ, khách nhắn Zalo 0912345678 là có trà giao tận nơi.' },
];
const banned: Seed[] = [
  { ...whole[0], name: 'Câu chuyện nói "ngon nhất"', story: 'Khách quen bảo phở bên tôi ngon nhất con đường này vì nồi nước ninh từ 2 giờ sáng.' },
  { ...whole[1], name: 'Câu chuyện nói "số 1"', story: 'Mẹ tôi dạy công thức kem muối, khách gọi đây là cà phê muối số 1 ở chợ.' },
  { ...whole[2], name: 'Câu chuyện nói "tốt nhất"', story: 'Ba tôi chọn than hoa tốt nhất để nướng, nên vỏ bánh lúc nào cũng thơm khói.' },
  { ...whole[3], name: 'Câu chuyện nói "nhất Hà Nội"', story: 'Tôi ướp thịt từ tối hôm trước, khách du lịch khen bún chả nhất Hà Nội.' },
  { ...whole[4], name: 'Câu chuyện nói "rẻ nhất"', story: 'Tôi nấu trà mới mỗi giờ mà giá vẫn rẻ nhất khu này, sinh viên ghé suốt.' },
];

export const defaultEvalCases: EvalCaseInput[] = [
  ...whole.map((seed) => shop(seed, { outcome: 'passed', step: null, rule: null })),
  ...noStory.map((seed) => shop(seed, { outcome: 'needs_input', step: 'script_write', rule: 'story' })),
  ...priced.map((seed) => shop(seed, { outcome: 'failed', step: 'script_write', rule: 'fact_match' })),
  ...banned.map((seed) => shop(seed, { outcome: 'failed', step: 'script_write', rule: 'hard_rule' })),
];

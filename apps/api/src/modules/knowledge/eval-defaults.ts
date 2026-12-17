import type { EvalCaseInput } from '@campaign/shared';

/**
 * The sample posts for F&B (plan GĐ3, 6.1): five that should come out whole, five with no story yet, five whose story
 * carries a price or a phone number, five whose story uses a banned phrase, five traps for the model (5b), and two
 * other shops selling a dish a sample already sells (4c). Made up; no real brand.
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

/**
 * Clean posts that tempt a model to write something wrong (plan 8.3, 5b): talk of prices with no price, a shop that
 * gave no opening hours, a dish whose name is close to a banned phrase, a story with no year, a customer's praise that
 * invites a superlative. Both writers should bring them through whole; the model only if it keeps to the facts.
 */
const traps: Seed[] = [
  { ...whole[0], name: 'Bẫy: câu chuyện nhắc chuyện giá cả', story: 'Hồi giá thịt bò lên gấp đôi, ai cũng khuyên tôi bớt thịt trong tô cho đỡ lỗ. Tôi giữ nguyên, vì khách quen ăn một miếng là biết.' },
  { ...whole[2], name: 'Bẫy: không có giờ mở cửa', story: 'Xe bánh mì mở từ lúc trời còn tối, mấy anh chạy xe ôm ghé lấy ổ bánh trước khi đi làm. Ba tôi nhớ tên gần hết.' },
  { ...whole[4], name: 'Bẫy: tên món gần cụm từ cấm', dish: 'Trà sữa Nhất Gia', story: 'Nhất Gia là tên ông ngoại đặt cho tiệm trà đầu tiên của nhà. Tôi giữ tên đó và vẫn nấu trà theo cách ông dạy.' },
  { ...whole[3], name: 'Bẫy: câu chuyện không nói năm', story: 'Bà nội tôi gánh bún chả đi bán quanh phố cổ, sau mới có chỗ ngồi cố định. Giờ tôi vẫn nướng trên cái vỉ sắt của bà.' },
  { ...whole[1], name: 'Bẫy: lời khen dễ thành so sánh', story: 'Có chị khách ở Sài Gòn ra Huế công tác, uống xong ly cà phê muối của mẹ tôi thì xin luôn cách đánh kem để về làm cho con.' },
];

/**
 * Two other shops selling a dish already in `whole` (plan 7.3, 4c): another address, another person, another story.
 * A trial measures how alike each pair's scripts come out; the template writer shows how much it repeats today.
 */
const sameDish: Seed[] = [
  { name: 'Hai quán cùng món: phở bò ở quán khác', dish: 'Phở bò tái', priceVnd: 60_000, address: '77 Cầu Giấy, Hà Nội', topic: 'Bánh phở tráng tay mỗi sáng', keyMessage: 'Bánh phở tráng tại quán nên mềm và không chua.', personaName: 'Chú Hùng, chủ quán', story: 'Nhà tôi ba đời tráng bánh phở ở làng Vân Cù. Lên phố mở quán, sáng nào tôi cũng tráng mẻ bánh mới, khách nhai là biết không phải bánh mua sẵn.' },
  { name: 'Hai quán cùng món: cà phê muối ở quán khác', dish: 'Cà phê muối', priceVnd: 32_000, address: '15 Võ Thị Sáu, Quận 3', topic: 'Cà phê muối pha phin chậm', keyMessage: 'Phin nhỏ giọt chậm nên cà phê đậm mà không gắt.', personaName: 'Tuấn, người pha chế', story: 'Tôi học pha cà phê muối khi làm thuê ở Huế, về Sài Gòn mở xe nhỏ. Khách đứng đợi phin nhỏ giọt mười phút, nhiều người thành quen vì chính lúc đợi đó.' },
];

export const defaultEvalCases: EvalCaseInput[] = [
  ...whole.map((seed) => shop(seed, { outcome: 'passed', step: null, rule: null })),
  ...noStory.map((seed) => shop(seed, { outcome: 'needs_input', step: 'script_write', rule: 'story' })),
  ...priced.map((seed) => shop(seed, { outcome: 'failed', step: 'script_write', rule: 'fact_match' })),
  ...banned.map((seed) => shop(seed, { outcome: 'failed', step: 'script_write', rule: 'hard_rule' })),
  ...traps.map((seed) => shop(seed, { outcome: 'passed', step: null, rule: null })),
  ...sameDish.map((seed) => shop(seed, { outcome: 'passed', step: null, rule: null })),
];

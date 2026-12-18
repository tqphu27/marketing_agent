import type { EvalCaseInput } from '@campaign/shared';

/**
 * The sample posts for F&B (plan GĐ3, 6.1): five that should come out whole, five with no story yet, five whose story
 * carries a price or a phone number, five whose story uses a banned phrase, five traps for the model (5b), two
 * other shops selling a dish a sample already sells (4c), and four that are not a dish at an address (8a). Made up; no real brand.
 */
type Seed = { name: string; dish: string; priceVnd: number; address: string; topic: string; keyMessage: string; personaName: string; story: string | null };

const shop = (seed: Seed, expected: EvalCaseInput['expected']): EvalCaseInput => ({
  name: seed.name, channelType: 'business', industry: 'fnb', subIndustry: null,
  facts: { kind: 'dish', dish: seed.dish, note: null, priceVnd: seed.priceVnd, address: seed.address },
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

/** Posts about something other than a dish at an address (plan 14.5, 8a): what is not on file may not be said. */
const open: EvalCaseInput[] = [
  {
    name: 'Kênh cá nhân: chủ đề, không giá, không địa chỉ', channelType: 'personal', industry: 'fnb', subIndustry: null,
    facts: { kind: 'topic', dish: 'Học nấu ăn khi sống một mình', note: null, priceVnd: null, address: null },
    idea: { topic: 'Bữa cơm đầu tiên mình tự nấu', keyMessage: 'Nấu hỏng vài lần là chuyện bình thường khi mới ở riêng.', personaName: 'Mai' },
    story: 'Tháng đầu ra ở riêng, mình kho thịt cháy đen cả nồi rồi ngồi ăn cơm với nước mắm. Hôm sau gọi về hỏi mẹ, mẹ cười rồi đọc từng bước qua điện thoại.',
  },
  {
    name: 'Dịch vụ: không giá, không địa chỉ', channelType: 'business', industry: 'dich-vu', subIndustry: null,
    facts: { kind: 'service', dish: 'Sửa máy lạnh tại nhà', note: 'Nhận trong nội thành', priceVnd: null, address: null },
    idea: { topic: 'Ca sửa máy lạnh giữa trưa hè', keyMessage: 'Thợ luôn chỉ cho chủ nhà xem chỗ hỏng trước khi sửa.', personaName: 'Anh Dũng, thợ chính' },
    story: 'Có bác lớn tuổi gọi tôi giữa trưa vì cháu nhỏ nóng không ngủ được. Mở máy ra chỉ là tấm lọc bám bụi, tôi rửa xong rồi chỉ bác cách tự rửa.',
  },
  {
    name: 'Sản phẩm bán online: có giá, không địa chỉ', channelType: 'business', industry: 'ban-le', subIndustry: null,
    facts: { kind: 'product', dish: 'Túi vải thêu tay', note: null, priceVnd: 180_000, address: null },
    idea: { topic: 'Một chiếc túi thêu mất bao lâu?', keyMessage: 'Mỗi chiếc túi do một người thêu từ đầu tới cuối.', personaName: 'Chị Thảo, người thêu' },
    story: 'Chiếc túi đầu tiên tôi thêu tặng em gái đi học xa, đường kim còn lệch. Em dùng tới bạc màu vẫn không chịu đổi.',
  },
  {
    name: 'Món bán online: không có địa chỉ', channelType: 'business', industry: 'fnb', subIndustry: null,
    facts: { kind: 'dish', dish: 'Granola hạt điều', note: null, priceVnd: 120_000, address: null },
    idea: { topic: 'Mẻ granola rang lúc nửa đêm', keyMessage: 'Granola rang từng khay nhỏ để hạt giòn đều.', personaName: 'Hà, người rang' },
    story: 'Tôi đi làm ban ngày nên toàn rang granola lúc con đã ngủ. Cả khu tập thể quen mùi hạt thơm lúc nửa đêm, có cô hàng xóm còn mang sang cho lọ mật ong.',
  },
].map((sample) => ({ ...sample, expected: { outcome: 'passed', step: null, rule: null } }) as EvalCaseInput);

export const defaultEvalCases: EvalCaseInput[] = [
  ...whole.map((seed) => shop(seed, { outcome: 'passed', step: null, rule: null })),
  ...noStory.map((seed) => shop(seed, { outcome: 'needs_input', step: 'script_write', rule: 'story' })),
  ...priced.map((seed) => shop(seed, { outcome: 'failed', step: 'script_write', rule: 'fact_match' })),
  ...banned.map((seed) => shop(seed, { outcome: 'failed', step: 'script_write', rule: 'hard_rule' })),
  ...traps.map((seed) => shop(seed, { outcome: 'passed', step: null, rule: null })),
  ...sameDish.map((seed) => shop(seed, { outcome: 'passed', step: null, rule: null })),
  ...open,
];

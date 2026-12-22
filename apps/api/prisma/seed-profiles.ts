import {
  assumptionsText, cardBodySchemas, pillarsText, strategyDataSchema, strategySections, strategyWaitDays, type StrategyData, type StrategySection,
  knowledgeSlots, profileAnswerInputSchema, profileDishInputSchema, profileStoryInputSchema, voicePayloadSchema, type BrandField, type ProfileDishInput, type VoicePayload,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { createAssistantCard } from '../src/modules/assistant/assistant-cards';
import { hasContactOrPrice } from '../src/modules/knowledge/text-rules';

/**
 * Made-up profiles for the demo brands (plan section 14): a full one, one filled in halfway with proposals waiting, and a
 * personal channel with no price or address. Phone numbers and links are invented.
 */
export type DemoProfile = {
  subIndustry?: string;
  items: ProfileDishInput[];
  answers: Partial<Record<BrandField, string>>;
  /** Picked up by the team, waiting for the owner's yes. */
  proposals?: Partial<Record<BrandField, string>>;
  stories: Record<string, string>;
  voice?: VoicePayload;
  /** What the owner confirmed, and what the team put on a card for them. `from`: the profile answers it rests on. */
  strategy?: { confirmed: DemoStrategy; proposed?: DemoStrategy };
};
type DemoStrategy = Partial<Record<StrategySection, { body?: string; data?: StrategyData; from: BrandField[] }>>;

export const demoProfiles = {
  bepLaMo: {
    subIndustry: 'quan-an',
    items: [
      { name: 'Bánh cuốn nóng', kind: 'dish', priceVnd: 40000, note: 'Nhân thịt mộc nhĩ, tráng khi khách gọi' },
      { name: 'Cơm thịt kho', kind: 'dish', priceVnd: 45000, note: 'Chỉ bán buổi trưa' },
      { name: 'Canh chua cá', kind: 'dish', priceVnd: 55000, note: 'Chỉ bán buổi trưa' },
      { name: 'Chè đậu xanh', kind: 'dish', priceVnd: 18000, note: null },
      { name: 'Trà tắc', kind: 'dish', priceVnd: 15000, note: null },
    ],
    answers: {
      'facts.intro': 'Quán ăn sáng và cơm nhà ở Sài Gòn, bánh cuốn tráng tay mỗi sáng.',
      'facts.hours': 'Mở từ 6:00 đến 13:30 mỗi ngày.',
      'facts.phone': '0900 000 001',
      'facts.links': 'https://www.facebook.com/beplamo.demo',
      'facts.avoid': 'Không quay cảnh bếp lúc đông khách.\nKhông quay rõ mặt khách khi chưa hỏi.',
      'goals.goal': 'Có thêm khách ăn sáng trong tuần và để người quanh khu nhớ tới quán.',
      'goals.image': 'Quán nhà làm, sạch sẽ, gặp vài lần là nhớ mặt nhau.',
      'usp.products': 'Bánh cuốn nóng buổi sáng, cơm nhà buổi trưa.',
      'usp.usp': 'Bánh chỉ tráng khi khách gọi nên lên bàn còn nóng, nước chấm nấu mỗi sáng.',
      'usp.price': 'Tính theo tiền thịt và gạo trong tháng, cộng công. Không giảm giá sốc.',
      'usp.praise': 'Vỏ bánh mỏng, nước chấm không gắt, cô bếp nhớ khách quen ăn gì.',
      'usp.complaints': 'Cuối tuần phải chờ 10 đến 15 phút. Khách hay hỏi chỗ để xe.',
      'usp.problems': 'Từ thứ Hai tới thứ Tư vắng khách hơn cuối tuần.',
      'usp.people': 'Cô Sáu đứng bếp bánh cuốn, Minh Anh lo quầy và tiếp khách.',
      'usp.stance': 'Hết bột trong ngày thì nghỉ bán, không trữ bánh qua buổi.',
      'usp.untold': 'Công thức nước chấm là của bà ngoại, cả nhà thử lại nhiều lần mới ra vị cũ.',
      'resources.time': 'Sáng thứ Ba và thứ Năm, từ 5:30 tới 7:00.',
      'resources.setting': 'Bếp tráng bánh, quầy phía trước và hai bàn sát cửa sổ.',
      'resources.spots': 'Cạnh nồi hấp có ánh sáng cửa sổ, quay từ bên trái là đẹp.',
      'resources.crew': 'Minh Anh quay bằng điện thoại, đội dựng.',
      'resources.cast': 'Cô Sáu và Minh Anh, cả hai đã đồng ý lên hình.',
      'resources.gear': 'Một điện thoại, một chân máy, chưa có micro rời.',
      'resources.skills': 'Minh Anh nói tự nhiên. Cô Sáu ngại nói, chỉ quay tay làm.',
      'resources.actions': 'Tráng bánh, cuốn bánh, pha nước chấm, dọn bàn, đón khách quen.',
      'resources.capacity': 'Hai buổi quay mỗi tháng, khoảng 8 video.',
      'audience.target': 'Dân văn phòng 25 đến 40 tuổi quanh quán, ăn sáng trước 8 giờ.',
      'audience.secondary': 'Gia đình trong khu ăn sáng cuối tuần.',
      'audience.pain': 'Buổi sáng vội, ngại chờ lâu, ngán đồ ăn nhiều dầu.',
      'audience.wish': 'Một bữa sáng nóng, gọn, ăn xong kịp giờ làm.',
    },
    stories: {
      'demo.thuc-day-som': 'Mỗi sáng cô Sáu dậy từ 4 giờ để xay bột. Có hôm mưa lớn, quán vắng tới 8 giờ mới có người khách đầu tiên, cô vẫn tráng từng cái một và đứng chờ khách ăn thử rồi mới quay vào bếp.',
      'demo.nuoc-cham-ba-ngoai': 'Nước chấm của quán là công thức bà ngoại để lại, nhưng bà chỉ dặn miệng. Cả nhà nấu đi nấu lại gần hai tháng, tới khi mẹ nếm thử rồi im lặng một lúc, tụi mình biết là đúng vị.',
    },
    voice: {
      selfPronoun: 'quán', audiencePronoun: 'cả nhà', greeting: 'Chào cả nhà, Bếp Lá Mơ đây.',
      language: 'Giọng miền Nam, gần gũi, câu ngắn.', emotion: 'Ấm, vui vừa phải.', closing: 'Mời ghé ăn sáng, không hối thúc.',
      length: 'Mỗi câu dưới 15 chữ.', catchphrases: 'Nóng mới ngon', avoidWords: 'siêu phẩm, đỉnh cao, cháy hàng',
    },
    strategy: { confirmed: {
      goal: { body: 'Sáng thứ Hai tới thứ Tư đông khách hơn. Đo bằng số bàn có khách trước 9 giờ, chủ quán ghi mỗi tuần.', from: ['goals.goal', 'usp.problems'] },
      audience: { body: 'Dân văn phòng quanh quán, cần bữa sáng nóng và nhanh trước 8 giờ.\nGia đình trong khu, ăn sáng cuối tuần.', from: ['audience.target', 'audience.secondary'] },
      position: { body: 'Bánh chỉ tráng khi khách gọi nên lên bàn còn nóng.\nNước chấm theo cách của bà ngoại, nấu mỗi sáng.', from: ['usp.usp', 'usp.untold'] },
      pillars: { data: { pillars: [
        { name: 'Bếp buổi sáng', percent: 45, purpose: 'Cho thấy bánh làm tại chỗ, còn nóng', angles: ['tay tráng bánh', 'nồi hấp', 'pha nước chấm'] },
        { name: 'Người trong quán', percent: 30, purpose: 'Để khách nhớ mặt và quay lại', angles: ['cô Sáu', 'khách quen'] },
        { name: 'Ăn sáng kịp giờ làm', percent: 25, purpose: 'Nhắc dân văn phòng ghé đầu tuần', angles: ['bữa sáng gọn', 'chỗ để xe'] },
      ] }, from: ['usp.products', 'audience.pain', 'resources.actions'] },
      rhythm: { body: 'Mỗi tuần 2 bài trên TikTok và Facebook, đăng tối Chủ nhật và tối thứ Ba.', data: { perWeek: 2 }, from: ['resources.capacity', 'resources.time'] },
      tried: { body: 'Chủ quán nói cảnh tráng bánh được khen nhiều, ảnh thực đơn ít người để ý.', from: ['usp.praise'] },
    } },
  },
  boHien: {
    subIndustry: 'ca-phe',
    items: [
      { name: 'Cà phê muối', kind: 'dish', priceVnd: 35000, note: null },
      { name: 'Bạc xỉu', kind: 'dish', priceVnd: 32000, note: null },
      { name: 'Trà sen', kind: 'dish', priceVnd: 39000, note: 'Theo mùa' },
    ],
    answers: {
      'facts.hours': 'Mở từ 7:00 đến 22:00, cả tuần.',
      'goals.goal': 'Để sinh viên và người làm việc tự do biết tới quán.',
      'usp.products': 'Cà phê muối và các loại trà theo mùa.',
      'resources.setting': 'Khoảng hiên trước quán và quầy pha chế.',
    },
    proposals: {
      'usp.usp': 'Có khoảng hiên yên tĩnh nhiều cây, ngồi làm việc cả buổi được.',
      'audience.target': 'Sinh viên và người làm việc tự do ở gần quán.',
    },
    stories: {
      'demo.mai-hien': 'Khoảng hiên trước quán ngày trước chỉ để xe. Một chiều mưa có bạn khách xin kê tạm cái ghế ra đó ngồi đọc sách, hôm sau bạn quay lại, rồi quán dọn hẳn xe đi để kê bàn.',
    },
  },
  bepMoc: {
    subIndustry: 'quan-an',
    items: [],
    answers: {
      'facts.hours': 'Mở từ 6:00 đến 11:00, nghỉ thứ Hai.',
      'goals.goal': 'Có thêm khách mới buổi sáng.',
      'usp.products': 'Bánh cuốn nóng.',
      'usp.usp': 'Tráng bánh theo mẻ nhỏ nên bánh tới bàn vẫn nóng.',
      'resources.setting': 'Bếp và quầy phía trước.',
      'resources.crew': 'Mai quay bằng điện thoại, đội dựng.',
      'resources.cast': 'Mai lên hình và đã đồng ý.',
      'resources.capacity': 'Một buổi quay mỗi tháng, khoảng 4 video.',
      'audience.target': 'Người đi làm ghé ăn sáng.',
    },
    stories: {},
    strategy: {
      confirmed: {
        goal: { body: 'Có thêm khách mới buổi sáng. Đo bằng số khách lạ mỗi sáng, chủ quán ghi cuối tuần.', from: ['goals.goal'] },
        audience: { body: 'Người đi làm ghé ăn sáng, cần nhanh và nóng.', from: ['audience.target'] },
      },
      proposed: {
        position: { body: 'Tráng bánh theo mẻ nhỏ nên bánh tới bàn vẫn nóng.', from: ['usp.usp'] },
        pillars: { data: { pillars: [
          { name: 'Mẻ bánh mới', percent: 50, purpose: 'Cho thấy bánh nóng vì làm mẻ nhỏ', angles: ['tay tráng bánh', 'khói bếp'] },
          { name: 'Chuyện của Mai', percent: 30, purpose: 'Để khách biết ai đứng bếp', angles: ['dậy sớm', 'khách quen'] },
          { name: 'Ghé trước giờ làm', percent: 20, purpose: 'Rủ người đi làm ghé thử', angles: ['bữa sáng gọn'] },
        ] }, from: ['usp.usp', 'resources.cast', 'audience.target'] },
        rhythm: { body: 'Mỗi tuần 1 bài, vừa với một buổi quay mỗi tháng.', data: { perWeek: 1 }, from: ['resources.capacity'] },
        assumptions: { data: { assumptions: [
          { id: '5b0a6f0e-3f0c-4a55-9a43-0a4a5f6d1c01', kind: 'guess', section: 'audience', text: 'Khách chính làm việc ngay quanh quán.', question: 'Mình đang cho rằng khách chính làm việc ngay quanh quán, đúng không bạn?', status: 'open' },
        ] }, from: [] },
      },
    },
  },
  minhAnh: {
    items: [
      { name: 'Nấu ăn cho người bận rộn', kind: 'topic', priceVnd: null, note: null },
      { name: 'Mở quán nhỏ, chuyện thật', kind: 'topic', priceVnd: null, note: null },
    ],
    answers: {
      'facts.intro': 'Kênh của Minh Anh, kể chuyện bếp núc và chuyện mở quán nhỏ.',
      'goals.goal': 'Có người theo dõi tin mình, sau này mở lớp nấu ăn nhỏ.',
      'goals.topic': 'Nấu ăn nhanh cho người đi làm và chuyện mở quán.',
      'goals.work': 'Chủ quán ăn sáng, trước đó làm kế toán sáu năm.',
      'goals.strengths': 'Kể chuyện gần gũi, nấu gọn, tính chi phí kỹ.',
      'goals.weaknesses': 'Nói hơi nhanh khi hồi hộp.',
      'goals.personality': 'Thẳng, hay tự cười mình, không thích làm quá.',
      'goals.image': 'Một người bạn biết nấu ăn và nói thật.',
      'usp.usp': 'Nói cả lúc làm hỏng và số giờ bỏ ra, không chỉ khoe thành quả.',
      'resources.setting': 'Bếp ở nhà và quán.',
      'resources.crew': 'Tự quay, đội dựng.',
      'resources.cast': 'Chỉ Minh Anh, đã đồng ý.',
      'resources.capacity': 'Bốn buổi tối mỗi tháng, khoảng 6 video.',
      'audience.target': 'Người đi làm 25 đến 35 tuổi, muốn tự nấu hoặc đang tính mở quán nhỏ.',
      'facts.avoid': 'Không nói về người yêu cũ và chuyện gia đình riêng.',
    },
    stories: {
      'demo.nghi-viec': 'Ngày mình nghỉ việc kế toán, mình ngồi ở bãi xe gần một tiếng mới dám về nói với mẹ. Mẹ chỉ hỏi đã ăn gì chưa rồi đi nấu tô mì. Lúc đó mình biết là mình sẽ mở quán.',
    },
    voice: {
      selfPronoun: 'mình', audiencePronoun: 'mọi người', greeting: 'Chào mọi người, Minh Anh đây.',
      language: 'Như nói với bạn thân, ít từ nước ngoài.', closing: 'Hỏi lại một câu để mọi người kể chuyện của họ.',
    },
  },
} satisfies Record<string, DemoProfile>;

/**
 * Puts a demo profile on a brand. Safe to run again: demo answers are written anew, while anything a person has answered,
 * added or changed is left as it is. The caller holds the brand's lock.
 */
export async function seedProfile(tx: Prisma.TransactionClient, brandId: string, profile: DemoProfile, userId: string) {
  if (profile.subIndustry) await tx.brand.updateMany({ where: { id: brandId, subIndustry: null }, data: { subIndustry: profile.subIndustry } });

  for (const item of profile.items) {
    const { name, ...data } = profileDishInputSchema.parse(item);
    await tx.menuItem.upsert({ where: { brandId_name: { brandId, name } }, update: {}, create: { brandId, name, ...data } });
  }

  for (const [key, story] of Object.entries(profile.stories)) {
    const { text } = profileStoryInputSchema.parse({ text: story });
    if (hasContactOrPrice(text)) throw new Error(`Chuyện mẫu ${key} có giá hoặc liên hệ.`);
    await tx.brandMaterial.upsert({ where: { brandId_key: { brandId, key } }, update: {}, create: { brandId, key, text, confirmedById: userId } });
  }

  await tx.brandAnswer.deleteMany({ where: { brandId, isDemo: true } });
  const own = new Set((await tx.brandAnswer.findMany({ where: { brandId }, select: { field: true } })).map((row) => row.field));
  const rows = (answers: Partial<Record<BrandField, string>>, status: 'confirmed' | 'proposed') => Object.entries(answers)
    .filter(([field]) => !own.has(field))
    .map(([field, value]) => ({
      brandId, field, text: profileAnswerInputSchema.parse({ text: value, seenId: null }).text, status, createdById: userId, isDemo: true,
      ...(status === 'confirmed' ? { source: 'owner', confirmedAt: new Date(), confirmedById: userId } : { source: 'staff' }),
    }));
  await tx.brandAnswer.createMany({ data: [...rows(profile.answers, 'confirmed'), ...rows(profile.proposals ?? {}, 'proposed')] });

  if (profile.strategy) await seedStrategy(tx, brandId, profile.strategy, userId);

  const scope = `brand:${brandId}`;
  const key = knowledgeSlots.brandVoice;
  if (profile.voice && !await tx.knowledgeItem.count({ where: { scope, key } })) {
    await tx.knowledgeItem.create({
      data: {
        scope, key, level: 'brand', brandId, kind: 'voice', version: 1, title: 'Giọng thương hiệu', payload: voicePayloadSchema.parse(profile.voice),
        status: 'published', publishedAt: new Date(), publishedById: userId, createdById: userId, changeNote: 'Dữ liệu demo', isDemo: true,
      },
    });
  }
}

/** The demo strategy, written anew; a section a person has worked on is left as it is. What is proposed comes on a card, as from the team. */
async function seedStrategy(tx: Prisma.TransactionClient, brandId: string, strategy: NonNullable<DemoProfile['strategy']>, userId: string) {
  if (await tx.brandStrategySection.count({ where: { brandId, isDemo: true, status: 'proposed' } })) {
    await tx.actionCard.updateMany({ where: { brandId, kind: 'strategy_review', state: 'pending' }, data: { state: 'expired' } });
  }
  await tx.brandStrategySection.deleteMany({ where: { brandId, isDemo: true } });
  const own = new Set((await tx.brandStrategySection.findMany({ where: { brandId }, select: { section: true } })).map((row) => row.section));
  const answers = new Map((await tx.brandAnswer.findMany({ where: { brandId, status: 'confirmed' } })).map((row) => [row.field, row]));
  const add = async (rows: DemoStrategy, status: 'confirmed' | 'proposed') => {
    const made = [];
    for (const section of strategySections) {
      const row = rows[section];
      if (!row || own.has(section)) continue;
      const data = strategyDataSchema.parse(row.data ?? {});
      const body = row.body ?? (data.pillars ? pillarsText(data.pillars) : assumptionsText(data.assumptions ?? []));
      if (hasContactOrPrice(body)) throw new Error(`Chiến lược mẫu ${section} có giá hoặc liên hệ.`);
      made.push(await tx.brandStrategySection.create({ data: {
        brandId, section, body, data, status, isDemo: true,
        sources: row.from.flatMap((field) => { const answer = answers.get(field); return answer ? [{ type: 'owner', ref: answer.id, quote: answer.text.slice(0, 300) }] : []; }),
        ...(status === 'confirmed' ? { confirmedAt: new Date(), confirmedById: userId } : {}),
      } }));
    }
    return made;
  };
  await add(strategy.confirmed, 'confirmed');
  const waiting = await add(strategy.proposed ?? {}, 'proposed');
  if (!waiting.length) return;
  const body = cardBodySchemas.strategy_review.parse({ sections: waiting.map((row) => ({
    id: row.id, section: row.section, body: row.body, pillars: strategyDataSchema.parse(row.data).pillars, before: null, reason: null, sources: (row.sources as unknown[]).length ? ['owner'] : [],
  })) });
  await createAssistantCard(tx, brandId, 'strategy_review', { title: 'Chiến lược cho kênh', body },
    'Đội soạn xong chiến lược cho kênh rồi. Bạn bỏ tích mục nào chưa đúng rồi duyệt nhé.', new Date(Date.now() + strategyWaitDays * 86_400_000));
}

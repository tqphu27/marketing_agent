import { copyFile, mkdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { showcaseDraftIds } from '@campaign/shared';
import { PrismaClient, type CampaignStatus, type CreatorTier, type Prisma, type Role, type TaskStatus } from '@prisma/client';
import { lockBrand } from '../src/modules/assistant/credit-balance';
import { defaultBusinessSettings, defaultMeta, settingKeys } from '../src/modules/settings/defaults';
import { demoProfiles, seedProfile } from './seed-profiles';

const demoAccounts: { email: string; name: string; role: Role }[] = [
  { email: 'owner@demo.test', name: 'Minh Anh', role: 'brand_owner' },
  { email: 'member@demo.test', name: 'Gia Hân', role: 'brand_member' },
  { email: 'ops@demo.test', name: 'Hoàng Nam', role: 'ops' },
  { email: 'finance@demo.test', name: 'Thu Trang', role: 'finance' },
  { email: 'admin@demo.test', name: 'Quốc Bảo', role: 'admin' },
  { email: 'owner2@demo.test', name: 'Khánh Duy', role: 'brand_owner' },
];

const creatorNames = [
  'Thảo Vy', 'An Nhiên', 'Hải Đăng', 'Mai Chi', 'Thanh Bình',
  'Hoài An', 'Minh Khoa', 'Trúc Linh', 'Gia Bảo', 'Hạ Mi',
  'Kim Ngân', 'Vân Anh', 'Ngọc Tú', 'Hương Giang', 'Anh Tú',
  'Mộc Lan', 'Khánh Ngọc', 'Quang Huy', 'Bảo Châu', 'Nam Phong',
];

const taskStatuses: TaskStatus[] = [
  'invited', 'waitlisted', 'accepted', 'drafting', 'in_review', 'changes_requested', 'ready_to_post',
  'posted', 'approved', 'paid', 'overdue', 'disputed', 'declined', 'expired', 'replaced', 'cancelled',
];

const campaignFixtures: { name: string; status: CampaignStatus; branch: number; slots: number; tasks?: TaskStatus[] }[] = [
  { name: 'Khai trương Bếp Lá Mơ', status: 'running', branch: 0, slots: 12 },
  { name: 'Ra mắt bún cuốn mùa hè', status: 'draft', branch: 1, slots: 5 },
  { name: 'Cà phê sáng cùng Bờ Hiên', status: 'pending_review', branch: 2, slots: 4 },
  { name: 'Thử món mới cuối tuần', status: 'pending_payment', branch: 1, slots: 4 },
  { name: 'Mâm trưa mùa mưa', status: 'reconciling', branch: 0, slots: 3 },
  { name: 'Bữa sáng bánh mì chảo', status: 'running', branch: 0, slots: 8, tasks: ['posted', 'posted', 'in_review', 'drafting', 'accepted'] },
  { name: 'Đêm lẩu nấm tại Lê Văn Sỹ', status: 'running', branch: 1, slots: 10, tasks: ['posted', 'posted', 'posted', 'ready_to_post', 'in_review', 'accepted'] },
  { name: 'Hẹn nhau bên ly cà phê muối', status: 'recruiting', branch: 1, slots: 6, tasks: ['invited', 'invited', 'accepted'] },
  { name: 'Thực đơn chay ngày rằm', status: 'pending_review', branch: 0, slots: 4 },
  { name: 'Gỏi cuốn cho bữa xế', status: 'draft', branch: 1, slots: 5 },
  { name: 'Cuối tuần cùng cơm niêu', status: 'running', branch: 0, slots: 7, tasks: ['posted', 'in_review', 'changes_requested', 'drafting'] },
  { name: 'Chạm vị trà sen', status: 'pending_payment', branch: 1, slots: 6 },
  { name: 'Hộp cơm văn phòng', status: 'recruiting', branch: 0, slots: 9, tasks: ['invited', 'invited', 'accepted', 'accepted'] },
  { name: 'Bánh flan nhà làm', status: 'draft', branch: 1, slots: 3 },
  { name: 'Mùa dâu ở Bờ Hiên', status: 'running', branch: 2, slots: 4, tasks: ['posted', 'drafting'] },
];

const HOUR = 3_600_000;
function demoId(group: number, number: number) {
  return `7c8b6a15-11c7-4f54-9${String(group).padStart(3, '0')}-${String(number).padStart(12, '0')}`;
}

async function seedPeople(tx: Prisma.TransactionClient) {
  const brands = await Promise.all(['Bếp Lá Mơ', 'Cà phê Bờ Hiên'].map((name, index) => {
    const id = index === 0 ? 'f7f73a41-6a1a-40ba-b648-c956ee894e0b' : demoId(1, index);
    return tx.brand.upsert({
      where: { id },
      update: {},
      create: { id, name, industry: defaultMeta.industries[0].id, verificationStatus: 'approved' },
    });
  }));
  const accounts = new Map<string, string>();
  for (const account of demoAccounts) {
    const user = await tx.user.upsert({ where: { email: account.email }, update: {}, create: account });
    accounts.set(account.email, user.id);
    if (account.role === 'brand_owner' || account.role === 'brand_member') {
      const brandId = brands[account.email === 'owner2@demo.test' ? 1 : 0].id;
      await tx.brandMember.upsert({
        where: { brandId_userId: { brandId, userId: user.id } },
        update: {},
        create: { brandId, userId: user.id, role: account.role },
      });
    }
  }

  const tiers: CreatorTier[] = ['new', 'trusted', 'priority'];
  const creators = [];
  for (const [index, name] of creatorNames.entries()) {
    const email = index === 0 ? 'creator@demo.test' : `creator${index + 1}@demo.test`;
    const user = await tx.user.upsert({ where: { email }, update: {}, create: { email, name, role: 'creator' } });
    const creator = await tx.creatorProfile.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        areaCode: index < 16 ? 'hcm' : 'hanoi',
        tier: tiers[index % tiers.length],
        verificationStatus: index === 19 ? 'pending' : 'approved',
        interests: ['Món Việt', 'Cà phê'],
        onTimeRate: index % 3 === 0 ? 0 : 0.95,
        passRate: index % 3 === 0 ? 0 : 0.9,
        payoutAccountMasked: `•••• ${String(3200 + index)}`,
      },
    });
    await tx.socialAccount.upsert({
      where: { creatorId_channel: { creatorId: creator.id, channel: 'tiktok' } },
      update: {},
      create: {
        creatorId: creator.id, channel: 'tiktok',
        url: `https://www.tiktok.com/@campaign_demo_${index + 1}`,
        followersDeclared: 1200 + 240 * index,
      },
    });
    creators.push(creator);
  }

  const branches = await Promise.all([
    { name: 'Bếp Lá Mơ Nguyễn Tri Phương', address: 'Nguyễn Tri Phương, TP. Hồ Chí Minh', brandId: brands[0].id },
    { name: 'Bếp Lá Mơ Lê Văn Sỹ', address: 'Lê Văn Sỹ, TP. Hồ Chí Minh', brandId: brands[0].id },
    { name: 'Bờ Hiên Tựu Liệt', address: 'Tựu Liệt, Hà Nội', brandId: brands[1].id },
  ].map((branch, index) => {
    const id = demoId(2, index);
    return tx.branch.upsert({
      where: { id },
      update: {},
      create: { id, ...branch, areaCode: index === 2 ? 'hanoi' : 'hcm' },
    });
  }));

  return { accounts, creators, branches };
}

async function seedCampaigns(tx: Prisma.TransactionClient, people: Awaited<ReturnType<typeof seedPeople>>, now: number) {
  const fee = 500_000n;
  const date = (hours: number) => new Date(now + hours * HOUR);
  const packages = [];
  for (const [index, fixture] of campaignFixtures.entries()) {
    const id = demoId(3, index);
    const branch = people.branches[fixture.branch];
    const totalAmount = fee * BigInt(fixture.slots);
    const dates = { startAt: date(index === 0 ? -24 : fixture.status === 'running' ? -96 : index === 4 ? -240 : 48), endAt: date(index === 4 ? -24 : 180) };
    await tx.campaign.upsert({
      where: { id },
      update: index === 0 ? { isDemo: true } : {},
      create: {
        id, isDemo: index === 0, name: fixture.name, status: fixture.status, brandId: branch.brandId, branchId: branch.id,
        areaCode: branch.areaCode, template: index === 0 ? 'opening' : 'new_dish', totalAmount, ...dates,
        brief: 'Ghé quán, thử món và kể lại trải nghiệm của bạn bằng video ngắn.',
        checklist: ['Ghi rõ tên món', 'Gắn nhãn quảng cáo ở đầu caption'],
        forbidden: ['Nêu cam kết sức khoẻ chưa được kiểm chứng'],
      },
    });
    const work = await tx.workPackage.upsert({
      where: { id: demoId(4, index) },
      update: {},
      create: {
        id: demoId(4, index), campaignId: id, channel: 'tiktok', contentType: 'short_video',
        slots: fixture.slots, fee, dueAt: date(index === 4 ? -120 : 132), keepDays: 14,
      },
    });
    packages.push(work);

    if (['running', 'recruiting', 'reconciling'].includes(fixture.status)) {
      const idempotencyKey = `seed:funding:${id}`;
      const payment = await tx.payment.upsert({
        where: { idempotencyKey },
        update: {},
        create: { campaignId: id, amount: totalAmount, status: 'succeeded', provider: 'simulated', providerRef: `demo-${index}`, idempotencyKey },
      });
      await tx.ledgerEntry.createMany({
        data: { campaignId: id, paymentId: payment.id, type: 'funding', amount: totalAmount, idempotencyKey },
        skipDuplicates: true,
      });
    }
  }
  return packages;
}

async function seedTasks(
  tx: Prisma.TransactionClient,
  people: Awaited<ReturnType<typeof seedPeople>>,
  packages: Awaited<ReturnType<typeof seedCampaigns>>,
  now: number,
) {
  const date = (hours: number) => new Date(now + hours * HOUR);
  const reviewerId = people.accounts.get('owner@demo.test')!;
  const withPost: TaskStatus[] = ['posted', 'approved', 'paid'];
  const examples = taskStatuses.map((status, index) => ({ index, status, creatorIndex: index,
    packageIndex: status === 'approved' || status === 'paid' ? 4 : 0 }));
  for (const [packageIndex, fixture] of campaignFixtures.entries()) {
    for (const [slot, status] of (fixture.tasks ?? []).entries()) {
      examples.push({ index: packageIndex * 100 + slot, status, packageIndex,
        creatorIndex: fixture.branch === 2 ? 16 + slot % 4 : (packageIndex + slot) % 16 });
    }
  }
  for (const { index, status, creatorIndex, packageIndex } of examples) {
    const id = demoId(5, index);
    const creator = people.creators[creatorIndex];
    const work = packages[packageIndex];
    const postedAt = withPost.includes(status) ? date(status === 'posted' ? -25 : -250) : null;
    const hasDraft = withPost.includes(status) || ['in_review', 'changes_requested', 'ready_to_post', 'disputed'].includes(status);
    const task = await tx.task.upsert({
      where: { id },
      update: {},
      create: {
        id, status, packageId: work.id, creatorId: creator.id, postedAt,
        inviteExpiresAt: date(status === 'expired' ? -2 : 9),
        waitlistedAt: status === 'waitlisted' ? date(-1) : null,
        dueAt: date(status === 'overdue' ? -4 : status === 'approved' || status === 'paid' ? -120 : 36),
        experiencedAt: hasDraft ? date(-26) : null,
        previousStatus: status === 'overdue' ? 'drafting' : status === 'disputed' ? 'changes_requested' : null,
        revisionCount: status === 'changes_requested' || status === 'disputed' ? 1 : 0,
      },
    });
    await tx.auditEvent.createMany({
      data: { id: demoId(6, index), entity: 'task', entityId: id, to: status, rule: 'seed', at: task.createdAt },
      skipDuplicates: true,
    });

    if (hasDraft) {
      const draft = await tx.submission.upsert({
        where: { taskId_type_round: { taskId: id, type: 'draft', round: 1 } },
        update: {},
        create: { taskId: id, type: 'draft', round: 1, caption: '#quangcao ' + campaignFixtures[packageIndex].name, experiencedConfirmed: true },
      });
      if (status !== 'in_review') {
        const changes = status === 'disputed' || status === 'changes_requested';
        await tx.review.upsert({
          where: { submissionId: draft.id },
          update: {},
          create: {
            submissionId: draft.id, reviewerId, decision: changes ? 'changes_requested' : 'approved',
            reason: changes ? 'Bổ sung tên món ở phần mở đầu.' : null,
            failedItems: changes ? ['Ghi rõ tên món'] : [],
          },
        });
      }
    }

    if (status === 'disputed') {
      await tx.dispute.upsert({
        where: { id: demoId(7, index) },
        update: {},
        create: {
          id: demoId(7, index), taskId: id, openedBy: creator.userId,
          reason: 'Tôi đã nêu tên món trong phần đầu, nhờ vận hành kiểm tra lại.',
        },
      });
    }

    if (postedAt) {
      await tx.submission.upsert({
        where: { taskId_type_round: { taskId: id, type: 'post', round: 1 } },
        update: {},
        create: { taskId: id, type: 'post', round: 1, url: `https://www.tiktok.com/@campaign_demo_${index + 1}/video/${7010000000000 + index}` },
      });
      const checkpoints = status === 'posted' ? [0, 24] : defaultBusinessSettings.METRIC_CHECKPOINTS_HOURS;
      await tx.metricSnapshot.createMany({
        data: checkpoints.map((checkpointHours) => ({
          taskId: id, checkpointHours, capturedAt: new Date(postedAt.getTime() + checkpointHours * HOUR),
          views: packageIndex >= 5 ? 1900 + index * 7 + checkpointHours * 31 : status === 'posted' ? 22000 + checkpointHours : 1220 + 12 * checkpointHours,
          likes: packageIndex >= 5 ? 42 + index % 240 : 34, comments: 5 + index % 7, shares: 4, source: 'manual',
        })),
        skipDuplicates: true,
      });
      const payout = await tx.payout.upsert({
        where: { taskId: id },
        update: {},
        create: {
          taskId: id, gross: work.fee, net: work.fee,
          status: status === 'approved' ? 'ready' : status === 'paid' ? 'paid' : 'reconciling',
          providerRef: status === 'paid' ? 'demo-transfer-01' : null,
          paidAt: status === 'paid' ? date(-2) : null,
          idempotencyKey: `seed:payout:${id}`,
        },
      });
      if (status === 'paid') {
        await tx.ledgerEntry.createMany({
          data: {
            campaignId: work.campaignId, payoutId: payout.id, type: 'payout',
            amount: work.fee, idempotencyKey: payout.idempotencyKey,
          },
          skipDuplicates: true,
        });
      }

      if (status === 'posted' && packageIndex === 0) {
        await tx.anomalyFlag.upsert({
          where: { id: demoId(8, index) },
          update: {},
          create: { id: demoId(8, index), taskId: id, rule: 'view_multiplier', note: 'Lượt xem cao bất thường cần đối chiếu.' },
        });
      }
    }
  }
}

async function seedShowcase(tx: Prisma.TransactionClient, people: Awaited<ReturnType<typeof seedPeople>>, work: Awaited<ReturnType<typeof seedCampaigns>>[number]) {
  const descriptions = ['Bánh cuốn nóng tại Bếp Lá Mơ', 'Một buổi sáng ở Nguyễn Tri Phương', 'Từ bếp đến bàn ăn'];
  for (const [index, id] of showcaseDraftIds.entries()) {
    const creatorId = people.creators[16 + index].id;
    const task = await tx.task.upsert({
      where: { packageId_creatorId: { packageId: work.id, creatorId } },
      update: {},
      create: { id: demoId(11, index), packageId: work.id, creatorId, status: 'in_review',
        dueAt: work.dueAt, inviteExpiresAt: work.dueAt, experiencedAt: new Date() },
    });
    if (task.id !== demoId(11, index)) continue;
    await tx.submission.upsert({
      where: { id },
      create: { id, taskId: task.id, round: 1, type: 'draft', caption: descriptions[index], experiencedConfirmed: true },
      update: {},
    });
  }
}

async function seedBriefPhoto(tx: Prisma.TransactionClient, ownerId: string) {
  const source = resolve(__dirname, '../../web/public/demo/banh-cuon.webp');
  const storageDirectory = resolve(process.env.STORAGE_LOCAL_DIR ?? '.storage');
  const storageKey = 'demo-brief-banh-cuon.webp';
  await mkdir(storageDirectory, { recursive: true });
  await copyFile(source, resolve(storageDirectory, storageKey));
  const { size } = await stat(source);
  const file = await tx.file.upsert({
    where: { storageKey },
    create: { id: demoId(12, 0), ownerId, storageKey, purpose: 'brief', mime: 'image/webp', size, status: 'ready' },
    update: { size },
  });
  await tx.campaign.updateMany({
    where: { id: demoId(3, 0), isDemo: true, briefImageId: null },
    data: { briefImageId: file.id },
  });
}


/* Demo plans, posts and numbers for the brand's weekly view (groups 20-25). Times are relative to `now`, weeks are Vietnam Mondays. */
const VN_OFFSET = 7 * 3_600_000;
const DAY = 86_400_000;
const vnDay = (at: number) => new Date(at + VN_OFFSET).toISOString().slice(0, 10);
const plusDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const mondayOf = (at: number) => { const date = vnDay(at); return plusDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7)); };
const vnAt = (date: string, time: string) => Date.parse(`${date}T${time}:00+07:00`);
const dayMonth = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const weekdayNames = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

type DemoPost = {
  at: number; type: 'video' | 'image' | 'slide'; channel: string; topic: string; credits: number; media: string[];
  content?: 'drafting' | 'review' | 'approved' | 'posted'; clips?: string[]; key?: string;
};

/** Files built by scripts/demo-media.sh. Videos have a .jpg poster next to them. */
const demoVideos: Record<string, { topic: string; seconds: number }> = {
  'mon-moi': { topic: 'Bánh cuốn nóng mới tráng', seconds: 12 }, 'hanh-phi': { topic: 'Hành phi giòn trên bánh cuốn', seconds: 15 },
  'nuoc-cham': { topic: 'Nước chấm pha tay mỗi sáng', seconds: 8 }, 'goc-quan': { topic: 'Góc quán buổi sáng', seconds: 12 },
  'bep-sang': { topic: 'Tráng bánh lúc 6 giờ', seconds: 9 }, 'rau-thom': { topic: 'Rau thơm vườn nhà', seconds: 10 },
  'don-mon': { topic: 'Dọn món cho khách', seconds: 11 }, 'khach-ghe': { topic: 'Khách quen ghé sớm', seconds: 14 },
};
const demoPhotos: Record<string, string> = {
  'anh-dia-banh': 'Đĩa bánh cuốn đầy đặn', 'anh-rau-thom': 'Rổ rau sáng nay', 'anh-nuoc-cham': 'Chén nước chấm',
  'anh-mat-tien': 'Mặt tiền quán', 'anh-ban-ghe': 'Bàn ghế đón khách', 'anh-cuon-nong': 'Bánh cuốn vừa cuốn', 'anh-combo': 'Combo sáng cuối tuần',
};
const demoClips: Record<string, { title: string; seconds: number; labels: string[] }> = {
  'clip-dia-banh': { title: 'Cận cảnh đĩa bánh', seconds: 6, labels: ['Món', 'Cận cảnh'] },
  'clip-nuoc-cham': { title: 'Rót nước chấm', seconds: 5, labels: ['Món', 'Chuyển động'] },
  'clip-mat-tien': { title: 'Mặt tiền buổi sáng', seconds: 7, labels: ['Quán', 'Toàn cảnh'] },
  'clip-cuon-banh': { title: 'Tay cuốn bánh', seconds: 6, labels: ['Bếp', 'Cận cảnh'] },
};
const photoLabels: Record<string, string[]> = {
  'anh-dia-banh': ['Món'], 'anh-rau-thom': ['Nguyên liệu'], 'anh-nuoc-cham': ['Món', 'Cận cảnh'], 'anh-mat-tien': ['Quán'],
  'anh-ban-ghe': ['Quán', 'Không gian'], 'anh-cuon-nong': ['Món', 'Bếp'], 'anh-combo': ['Món', 'Khuyến mãi'],
};

/** Copies the demo files into storage and registers them; returns file ids by name (poster ids under `<name>.jpg`). */
async function seedMediaFiles(tx: Prisma.TransactionClient, ownerId: string) {
  const source = resolve(__dirname, 'demo-media');
  const storageDirectory = resolve(process.env.STORAGE_LOCAL_DIR ?? '.storage');
  await mkdir(storageDirectory, { recursive: true });
  const ids = new Map<string, string>();
  const names = [
    ...[...Object.keys(demoVideos), ...Object.keys(demoClips)].flatMap((name) => [`${name}.mp4`, `${name}.jpg`]),
    ...Object.keys(demoPhotos).map((name) => `${name}.jpg`),
  ];
  for (const [index, name] of names.entries()) {
    const storageKey = `demo-media-${name}`;
    await copyFile(resolve(source, name), resolve(storageDirectory, storageKey));
    const { size } = await stat(resolve(source, name));
    const mime = name.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg';
    const file = await tx.file.upsert({
      where: { storageKey }, update: { size, status: 'ready' },
      create: { id: demoId(26, index), ownerId, storageKey, purpose: 'content', mime, size, status: 'ready' },
    });
    ids.set(name, file.id);
  }
  return ids;
}

/** Small deterministic generator so demo numbers vary but stay the same on every seed. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const captions: Record<string, string> = {
  video: 'Sáng nay bếp Lá Mơ tráng mẻ bánh đầu tiên lúc 6 giờ. Bánh mỏng, nhân thịt mộc nhĩ, rắc hành phi giòn. Ghé sớm cho nóng nhé.',
  image: 'Một đĩa bánh cuốn đầy đặn cho bữa sáng. Quán mở từ 6:00 đến 13:30 mỗi ngày.',
  slide: 'Thực đơn tuần này của Bếp Lá Mơ: bánh cuốn nóng mỗi sáng, cơm nhà buổi trưa, chè đậu xanh tráng miệng.',
};
const hashtags = ['#beplamo', '#banhcuon', '#ansangsaigon', '#comnha'];
const passedChecks = ['Có nhãn quảng cáo', 'Giá khớp menu', 'Giờ mở cửa khớp hồ sơ', 'Không chứa từ cấm'];

/* Demo plans, posts, files and numbers for the brand (groups 20-28). Times are relative to `now`, weeks are Vietnam Mondays. */
async function seedPlans(tx: Prisma.TransactionClient, brandId: string, now: number) {
  const hour = 3_600_000;
  const thisWeek = mondayOf(now);
  const lastWeek = plusDays(thisWeek, -7);
  const nextWeek = plusDays(thisWeek, 7);
  const today = vnDay(now);
  const owner = await tx.brandMember.findFirstOrThrow({ where: { brandId }, orderBy: { createdAt: 'asc' }, select: { userId: true } });

  await tx.plan.deleteMany({ where: { brandId, isDemo: true } });
  await tx.brandLesson.deleteMany({ where: { brandId, isDemo: true } });
  await tx.brandFact.deleteMany({ where: { brandId, isDemo: true } });
  await tx.libraryItem.deleteMany({ where: { brandId, isDemo: true } });
  await tx.creditLedger.deleteMany({ where: { accountId: brandId, isDemo: true } });
  const files = await seedMediaFiles(tx, owner.userId);

  // Eight past weeks: three or four posts each, rotating through the demo videos and photos.
  const videoNames = Object.keys(demoVideos);
  const photoNames = Object.keys(demoPhotos);
  const slots: [number, string, DemoPost['type'], string][] = [
    [0, '06:30', 'video', 'tiktok'], [2, '11:30', 'image', 'facebook'], [4, '06:30', 'video', 'instagram'], [5, '18:00', 'slide', 'facebook'],
  ];
  const posts: DemoPost[] = [];
  let videoTurn = 0;
  let photoTurn = 0;
  for (let week = 8; week >= 1; week -= 1) {
    const monday = plusDays(thisWeek, -7 * week);
    for (const [index, [day, time, type, channel]] of slots.entries()) {
      if (index === 3 && week % 2 === 1) continue; // slides every other week
      if (type === 'video') {
        const name = videoNames[videoTurn++ % videoNames.length];
        posts.push({ at: vnAt(plusDays(monday, day), time), type, channel, topic: demoVideos[name].topic, credits: 35, media: [name], content: 'posted' });
      } else if (type === 'image') {
        const name = photoNames[photoTurn++ % photoNames.length];
        posts.push({ at: vnAt(plusDays(monday, day), time), type, channel, topic: demoPhotos[name], credits: 15, media: [name], content: 'posted' });
      } else {
        posts.push({ at: vnAt(plusDays(monday, day), time), type, channel, topic: week % 4 === 0 ? 'Thực đơn tuần này' : '3 lý do khách quay lại', credits: 25,
          media: ['anh-dia-banh', 'anh-cuon-nong', 'anh-combo'], content: 'posted' });
      }
    }
  }
  // This week, around today: two posted, one approved (publish pack), one in review, one being made, one approved photo.
  posts.push(
    { at: vnAt(plusDays(today, -3), '06:30'), type: 'image', channel: 'facebook', topic: 'Rau sạch về quán lúc 5 giờ', credits: 15, media: ['anh-rau-thom'], content: 'posted' },
    { at: vnAt(plusDays(today, -1), '11:30'), type: 'video', channel: 'tiktok', topic: 'Sáng nay quán đông khách', credits: 35, media: ['khach-ghe'], content: 'posted', key: 'metrics' },
    { at: vnAt(plusDays(today, 1), '06:30'), type: 'video', channel: 'tiktok', topic: 'Bánh cuốn nóng mới tráng', credits: 30, media: ['mon-moi'], content: 'approved', key: 'publish' },
    { at: vnAt(plusDays(today, 1), '18:00'), type: 'image', channel: 'facebook', topic: 'Combo sáng cuối tuần', credits: 15, media: ['anh-combo'], content: 'approved' },
    { at: vnAt(plusDays(today, 2), '06:30'), type: 'video', channel: 'tiktok', topic: 'Dọn món cho khách', credits: 30, media: ['don-mon'], content: 'review', key: 'review' },
    { at: vnAt(plusDays(today, 3), '11:30'), type: 'video', channel: 'instagram', topic: 'Cận cảnh bếp buổi sáng', credits: 30, media: [], content: 'drafting', key: 'request',
      clips: ['Cận cảnh món vừa dọn ra', 'Tay gắp thức ăn', 'Khách đang ăn', 'Mặt tiền quán'] },
  );
  const upcoming: DemoPost[] = [
    { at: vnAt(nextWeek, '06:30'), type: 'video', channel: 'tiktok', topic: 'Giới thiệu món mới', credits: 35, media: [] },
    { at: vnAt(plusDays(nextWeek, 2), '11:30'), type: 'image', channel: 'facebook', topic: 'Góc quán buổi sáng', credits: 15, media: [] },
    { at: vnAt(plusDays(nextWeek, 4), '06:30'), type: 'video', channel: 'instagram', topic: 'Cách pha nước chấm', credits: 40, media: [] },
    { at: vnAt(plusDays(nextWeek, 5), '18:00'), type: 'slide', channel: 'facebook', topic: 'Combo cuối tuần', credits: 30, media: [] },
  ];

  // Ledger: two top-ups, a charge for every post made, one refund.
  let balance = 0;
  let ledger = 0;
  const entries: { at: number; type: string; credits: number; note: string }[] = [
    { at: now - 63 * 86_400_000, type: 'topup', credits: 600, note: 'Nạp thử (giả lập)' },
    { at: now - 30 * 86_400_000, type: 'topup', credits: 400, note: 'Nạp thêm (giả lập)' },
    { at: now - 17 * 86_400_000, type: 'refund', credits: 10, note: 'Hoàn: lần dựng video bị lỗi hệ thống' },
    ...posts.filter((post) => post.content === 'posted' || post.content === 'approved').map((post) => ({ at: post.at - 20 * hour, type: 'charge', credits: -post.credits, note: `Làm bài: ${post.topic}` })),
  ].sort((a, b) => a.at - b.at);
  for (const entry of entries) {
    balance += entry.credits;
    await tx.creditLedger.create({ data: { id: demoId(20, ledger++), accountId: brandId, type: entry.type, credits: entry.credits, balanceAfter: balance, note: entry.note, isDemo: true, createdAt: new Date(entry.at) } });
  }

  const ids = { plan: 0, item: 0, content: 0, metric: 0, asset: 0 };
  const links: Record<string, string> = {};
  const plans = new Map<string, string>();
  const statusOf = (week: string) => (week === nextWeek ? 'review' : week < thisWeek ? 'done' : 'running');
  for (const [index, post] of [...posts, ...upcoming].sort((a, b) => a.at - b.at).entries()) {
    const week = mondayOf(post.at);
    if (!plans.has(week)) {
      const plan = await tx.plan.create({ data: { id: demoId(21, ids.plan++), brandId, weekStart: new Date(`${week}T00:00:00Z`), status: statusOf(week), isDemo: true } });
      plans.set(week, plan.id);
    }
    const item = await tx.planItem.create({ data: {
      id: demoId(22, ids.item++), brandId, planId: plans.get(week)!, type: post.type, channel: post.channel, scheduledAt: new Date(post.at),
      topic: post.topic, needsClips: post.clips ?? [], estimateCredits: post.credits, status: post.content === 'posted' ? 'done' : statusOf(week) === 'review' ? 'draft' : 'approved', isDemo: true,
    } });
    if (!post.content) continue;
    const posted = post.content === 'posted';
    const postedAt = post.at + 8 * 60_000;
    const content = await tx.content.create({ data: {
      id: demoId(23, ids.content++), brandId, planItemId: item.id, status: post.content, isDemo: true,
      caption: post.content === 'drafting' ? '' : `${post.topic}. ${captions[post.type]}`, hashtags: post.content === 'drafting' ? [] : hashtags,
      checks: post.content === 'drafting' ? [] : passedChecks, revisionCount: index % 5 === 0 ? 1 : 0,
      postedAt: posted ? new Date(postedAt) : null,
      postUrl: posted ? { tiktok: `https://www.tiktok.com/@beplamo/video/${7400000000 + index}`, facebook: `https://www.facebook.com/beplamo/posts/${9100000 + index}`, instagram: `https://www.instagram.com/p/BLM${index}x/` }[post.channel] ?? null : null,
    } });
    if (post.key) links[post.key] = content.id;
    for (const [position, name] of post.media.entries()) {
      const video = name in demoVideos;
      await tx.contentAsset.create({ data: {
        id: demoId(27, ids.asset++), brandId, contentId: content.id, position, isDemo: true,
        kind: video ? 'video' : post.type === 'slide' ? 'slide' : 'image',
        fileId: files.get(`${name}${video ? '.mp4' : '.jpg'}`)!, posterFileId: video ? files.get(`${name}.jpg`)! : null,
        durationSec: video ? demoVideos[name].seconds : null, width: video ? 540 : 864, height: video ? 960 : 1080,
      } });
    }
    if (!posted) continue;
    // Numbers: videos reach further than photos, TikTok further than Facebook, 6:30 posts are saved more (what the lessons say).
    const roll = random(index + 11);
    const morning = new Date(post.at + VN_OFFSET).getUTCHours() < 9;
    const base = { video: 2200, image: 650, slide: 1000 }[post.type] * ({ tiktok: 1.35, instagram: 0.95, facebook: 0.75 }[post.channel] ?? 1) * (0.7 + roll() * 0.7);
    const shares = [0.08, 0.55, 0.82, 1];
    for (const [step, hours] of [0, 24, 72, 168].entries()) {
      if (postedAt + hours * hour > now) break;
      if (hours === 72 && index % 7 === 3) continue; // the shop skipped one checkpoint ("Không có số")
      const views = Math.round(base * shares[step]);
      await tx.contentMetric.create({ data: {
        id: demoId(24, ids.metric++), brandId, contentId: content.id, checkpointHours: hours, isDemo: true,
        views, likes: Math.round(views * (0.045 + roll() * 0.02)), comments: Math.round(views * 0.007), shares: Math.round(views * 0.005), saves: Math.round(views * (morning ? 0.019 : 0.011)),
      } });
    }
  }

  await tx.brandLesson.createMany({ data: [
    { id: demoId(25, 0), brandId, status: 'confirmed', confirmedAt: new Date(now - 3 * 86_400_000), text: 'Video dưới 15 giây có lượt xem cao hơn ảnh khoảng 3 lần.', basedOnPosts: 18, expiresAt: new Date(now + 60 * 86_400_000), isDemo: true },
    { id: demoId(25, 1), brandId, status: 'confirmed', confirmedAt: new Date(now - 4 * 86_400_000), text: 'Bài đăng lúc 6:30 được lưu nhiều hơn bài buổi trưa và tối.', basedOnPosts: 14, expiresAt: new Date(now + 55 * 86_400_000), isDemo: true },
    { id: demoId(25, 2), brandId, text: 'Bài TikTok thường có lượt xem cao hơn Facebook với cùng một video.', basedOnPosts: 12, expiresAt: new Date(now + 48 * 86_400_000), isDemo: true },
    { id: demoId(25, 3), brandId, text: 'Bài có cảnh tráng bánh nhận nhiều bình luận hỏi giờ mở cửa.', basedOnPosts: 6, expiresAt: new Date(now + 40 * 86_400_000), isDemo: true },
  ] });

  // What the team remembers (plan 7.4): notes that belong to no field of the profile. Two confirmed, one still a proposal.
  await tx.brandFact.createMany({ data: [
    { id: demoId(29, 0), brandId, topic: 'branch', text: 'Trước quán có chỗ để khoảng mười xe máy.', status: 'confirmed', lastConfirmedAt: new Date(now - 5 * 86_400_000), isDemo: true },
    { id: demoId(29, 1), brandId, topic: 'tone', text: 'Caption không dùng quá hai biểu tượng cảm xúc.', status: 'confirmed', lastConfirmedAt: new Date(now - 2 * 86_400_000), isDemo: true },
    { id: demoId(29, 2), brandId, topic: 'promotion', text: 'Khách quen đi nhóm từ bốn người được tặng trà tắc.', isDemo: true },
  ] });

  // Library: the clips and photos the shop sent.
  let libraryIndex = 0;
  for (const [name, clip] of Object.entries(demoClips)) {
    await tx.libraryItem.create({ data: {
      id: demoId(28, libraryIndex), brandId, kind: 'video', title: clip.title, fileId: files.get(`${name}.mp4`)!, posterFileId: files.get(`${name}.jpg`)!,
      durationSec: clip.seconds, width: 540, height: 960, labels: clip.labels, isDemo: true, createdAt: new Date(now - (20 - libraryIndex++) * 86_400_000),
    } });
  }
  for (const [name, title] of Object.entries(demoPhotos)) {
    await tx.libraryItem.create({ data: {
      id: demoId(28, libraryIndex), brandId, kind: 'image', title, fileId: files.get(`${name}.jpg`)!,
      width: 864, height: 1080, labels: photoLabels[name] ?? [], isDemo: true, createdAt: new Date(now - (40 - libraryIndex++ * 2) * 86_400_000),
    } });
  }

  // Figures for the demo cards, read back from what was just written.
  const lastRange = { gte: new Date(vnAt(lastWeek, '00:00')), lt: new Date(vnAt(thisWeek, '00:00')) };
  const lastPosts = await tx.content.findMany({ where: { brandId, status: 'posted', postedAt: lastRange }, include: { metrics: true } });
  const latestOf = (rows: { checkpointHours: number; views: number; likes: number; comments: number; shares: number; saves: number }[]) =>
    rows.reduce<(typeof rows)[number] | null>((best, row) => (!best || row.checkpointHours > best.checkpointHours ? row : best), null);
  const series = Array.from({ length: 7 }, (_, offset) => {
    const date = plusDays(lastWeek, offset);
    const views = lastPosts.filter((row) => vnDay(row.postedAt!.getTime()) === date).reduce((sum, row) => sum + (latestOf(row.metrics)?.views ?? 0), 0);
    return { label: ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'][offset], views };
  });
  const figures = lastPosts.map((row) => latestOf(row.metrics));
  return {
    balance, links,
    lastWeek: {
      label: `Tuần ${dayMonth(lastWeek)}-${dayMonth(plusDays(lastWeek, 6))}.`,
      views: figures.reduce((sum, row) => sum + (row?.views ?? 0), 0),
      engagement: figures.reduce((sum, row) => sum + (row ? row.likes + row.comments + row.shares + row.saves : 0), 0),
      credits: posts.filter((post) => mondayOf(post.at) === lastWeek).reduce((sum, post) => sum + post.credits, 0),
      series,
    },
    nextWeek: {
      title: `Kế hoạch tuần ${dayMonth(nextWeek)}`,
      credits: upcoming.reduce((sum, post) => sum + post.credits, 0),
      days: [...new Set(upcoming.map((post) => vnDay(post.at)))].map((date) => ({
        day: `${weekdayNames[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${dayMonth(date)}`,
        items: upcoming.filter((post) => vnDay(post.at) === date).map((post) => ({
          type: { video: 'Video', image: 'Ảnh', slide: 'Slide' }[post.type], channel: { tiktok: 'TikTok', facebook: 'Facebook', instagram: 'Instagram' }[post.channel] ?? post.channel,
          time: new Date(post.at + VN_OFFSET).toISOString().slice(11, 16), topic: post.topic,
        })),
      })),
    },
  };
}

async function seedAssistant(tx: Prisma.TransactionClient, brandId: string, now: number) {
  const hour = 3_600_000;
  const week = await seedPlans(tx, brandId, now);
  const demo: { kind: string; text: string; payload: Prisma.InputJsonObject; dueInHours?: number }[] = [
    { kind: 'question', text: 'Mình cần hỏi thêm một điều để làm nội dung đúng ý bạn.', payload: {
      title: 'Quán đông nhất vào lúc nào?', context: 'Mình sẽ ưu tiên đăng bài trước giờ này.',
      body: { question: 'Khung giờ nào quán đông khách nhất?', options: ['Trưa (11-13h)', 'Chiều (15-17h)', 'Tối (18-21h)'] } } },
    { kind: 'brand_review', text: 'Mình đã đọc xong trang của quán. Bạn xem lại giúp mình nhé.', payload: {
      title: 'Hồ sơ quán', context: 'Có 2 mục mình suy ra, cần bạn xác nhận.',
      body: { name: 'Bếp Lá Mơ', description: 'Quán ăn sáng và cơm nhà, bánh cuốn tráng tay mỗi sáng.', topItems: ['Bánh cuốn nóng', 'Cơm thịt kho', 'Canh chua cá', 'Chè đậu xanh', 'Trà tắc'],
        tone: 'Gần gũi, ấm áp', audience: 'Dân văn phòng 25-40 tuổi gần quán', banned: ['rẻ nhất', 'ngon nhất'], unconfirmed: ['Giọng điệu', 'Khách mục tiêu'] } } },
    { kind: 'plan_review', text: 'Đây là kế hoạch cho tuần ra món mới. Bạn duyệt giúp mình nhé.', dueInHours: 20, payload: {
      title: week.nextWeek.title, context: '4 bài trong 7 ngày.', dueAt: new Date(now + 20 * hour).toISOString(),
      body: { estimateCredits: week.nextWeek.credits, balance: week.balance, days: week.nextWeek.days } } },
    { kind: 'asset_request', text: 'Mình cần vài cảnh quay ngắn từ bạn.', dueInHours: 5, payload: {
      title: 'Clip cho bài "Cận cảnh bếp buổi sáng"', context: 'Quay dọc bằng điện thoại, mỗi cảnh 5-8 giây.', dueAt: new Date(now + 5 * hour).toISOString(),
      body: { scenes: ['Cận cảnh món vừa dọn ra', 'Tay gắp thức ăn', 'Khách đang ăn', 'Mặt tiền quán'], contentId: week.links.request } } },
    { kind: 'asset_review', text: 'Video đã dựng xong. Bạn xem và duyệt giúp mình.', payload: {
      title: 'Video "Dọn món cho khách"', context: 'TikTok, 11 giây, đăng 6:30 ngày kia.',
      body: { caption: `Dọn món cho khách. ${captions.video}`, checks: passedChecks, revisionsLeft: 2, contentId: week.links.review } } },
    { kind: 'publish_pack', text: 'Bài đã sẵn sàng để đăng.', payload: {
      title: 'Gói đăng TikTok', context: 'Bánh cuốn nóng mới tráng, giờ gợi ý 6:30 sáng mai.', dueAt: new Date(vnAt(plusDays(vnDay(now), 1), '06:30')).toISOString(),
      body: { caption: `Bánh cuốn nóng mới tráng. ${captions.video}`, hashtags, suggestedAt: '6:30 sáng mai', contentId: week.links.publish } } },
    { kind: 'metrics_request', text: 'Đã đến mốc 24 giờ, bạn cho mình xin số liệu của bài.', payload: { title: 'Số liệu bài sau 24 giờ', context: 'Bài TikTok "Sáng nay quán đông khách" đăng hôm qua.', body: { contentId: week.links.metrics, checkpointHours: 24 } } },
    { kind: 'budget_raise', text: 'Số dư credit chưa đủ để chạy kế hoạch này.', payload: { title: 'Cần nạp thêm credit', context: 'Kế hoạch hai tuần tới (8 bài) cần 400 credit.', body: { need: 400, have: week.balance } } },
    { kind: 'weekly_report', text: 'Báo cáo tuần đã sẵn sàng.', payload: {
      title: 'Báo cáo tuần', context: week.lastWeek.label, body: { headline: 'Video ngắn được xem nhiều hơn ảnh.', views: week.lastWeek.views, engagement: week.lastWeek.engagement, credits: week.lastWeek.credits, suggestion: 'Tuần sau làm thêm 2 video dưới 15 giây, đăng lúc 6:30.', series: week.lastWeek.series } } },
  ];
  // Demo cards are reset on every seed so their states and ids stay predictable (own id groups 7 and 8).
  await tx.chatMessage.deleteMany({ where: { brandId, isDemo: true } });
  await tx.actionCard.deleteMany({ where: { brandId, isDemo: true } });
  for (const [index, item] of demo.entries()) {
    const id = demoId(7, index);
    await tx.actionCard.create({ data: { id, brandId, kind: item.kind, payload: item.payload, isDemo: true, expiresAt: new Date(now + 365 * 24 * hour) } });
    await tx.chatMessage.create({
      data: { id: demoId(8, index), brandId, role: 'assistant', text: item.text, cardId: id, isDemo: true, createdAt: new Date(now - (demo.length - index) * 60_000) },
    });
  }
}

/** Profiles for the demo brands, plus a personal channel so the first owner has two brands to switch between. */
async function seedProfiles(tx: Prisma.TransactionClient, accounts: Map<string, string>) {
  const owner = accounts.get('owner@demo.test')!;
  const personal = demoId(1, 2);
  await tx.brand.upsert({
    where: { id: personal }, update: {},
    create: { id: personal, name: 'Minh Anh kể chuyện bếp', industry: 'creative', channelType: 'personal', members: { create: { userId: owner, role: 'brand_owner' } } },
  });
  for (const [brandId, profile, userId] of [
    ['f7f73a41-6a1a-40ba-b648-c956ee894e0b', demoProfiles.bepLaMo, owner],
    [demoId(1, 1), demoProfiles.boHien, accounts.get('owner2@demo.test')!],
    [personal, demoProfiles.minhAnh, owner],
  ] as const) {
    await lockBrand(tx, brandId);
    await seedProfile(tx, brandId, profile, userId);
  }
}

async function seed() {
  if (process.env.NODE_ENV === 'production') throw new Error('Seed chỉ dùng để phát triển và kiểm thử.');
  const database = new PrismaClient();
  try {
    await database.$transaction(async (tx) => {
      await tx.setting.createMany({
        data: [
          { key: settingKeys.meta, value: defaultMeta },
          ...Object.entries(defaultBusinessSettings).map(([key, value]) => ({ key, value })),
        ],
        skipDuplicates: true,
      });
      const people = await seedPeople(tx);
      await seedProfiles(tx, people.accounts);
      const now = Date.now();
      const packages = await seedCampaigns(tx, people, now);
      await seedTasks(tx, people, packages, now);
      await seedShowcase(tx, people, packages[0]);
      await seedBriefPhoto(tx, people.accounts.get("owner@demo.test")!);
      await seedAssistant(tx, 'f7f73a41-6a1a-40ba-b648-c956ee894e0b', now);
    }, { timeout: 30_000 });
  } finally {
    await database.$disconnect();
  }
}

seed().catch((error: unknown) => {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'SEED_FAILED';
  console.error(`Không thể tạo dữ liệu demo (${code}).`);
  process.exitCode = 1;
});

import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const otp = process.env.DEV_OTP_CODE;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');

async function signIn(page: Page, account: string) {
  if (!otp) throw new Error('Thiếu DEV_OTP_CODE.');
  await page.goto('/login');
  await page.getByLabel('Email hoặc số điện thoại').fill(account);
  await page.getByRole('button', { name: 'Gửi mã', exact: true }).click();
  await page.getByLabel('Mã xác nhận').fill(otp);
  await page.getByRole('button', { name: 'Xác nhận mã' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

function local(hours: number) {
  return new Date(Date.now() + (hours + 7) * 3_600_000).toISOString().slice(0, 16);
}

async function choose(page: Page, field: string, option: string) {
  await page.getByRole('combobox', { name: field, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function chooseDate(page: Page, field: string, value: string) {
  await page.getByRole('button', { name: field, exact: true }).click();
  const date = new Date(value.slice(0, 10));
  const label = new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  const day = page.getByRole('button', { name: label, exact: true });
  if (!await day.count()) {
    const months = await page.getByText(/^\d{2}\/\d{4}$/).allTextContents();
    const [month, year] = months[0].split('/').map(Number);
    const delta = date.getUTCFullYear() * 12 + date.getUTCMonth() - (year * 12 + month - 1);
    for (let index = 0; index < Math.abs(delta); index++) await page.getByRole('button', { name: delta < 0 ? 'Tháng trước' : 'Tháng sau' }).click();
  }
  await day.click();
  await page.getByLabel('Giờ (24 tiếng)', { exact: true }).fill(value.slice(11));
  await page.getByRole('button', { name: 'Áp dụng ngày giờ', exact: true }).click();
}

async function evidence(page: Page, label: string) {
  await page.getByLabel(label, { exact: true }).setInputFiles({ name: 'minh-chung.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByText('Đã tải lên · minh-chung.png')).toBeVisible();
}

test('brand to mobile creator to finance on the real API', async ({ browser, baseURL }) => {
  const owner = await browser.newPage({ baseURL });
  const ops = await browser.newPage({ baseURL });
  const creator = await browser.newPage({ baseURL, viewport: { width: 360, height: 800 }, isMobile: true, deviceScaleFactor: 2, hasTouch: true });
  const finance = await browser.newPage({ baseURL });
  const name = 'Thử món Playwright ' + randomUUID().slice(0, 8);
  await signIn(owner, 'owner@demo.test');
  await owner.getByRole('link', { name: 'Tạo chiến dịch' }).click();
  await owner.getByLabel('Tên chiến dịch').fill(name);
  await choose(owner, 'Mục tiêu', 'Món mới');
  await choose(owner, 'Chi nhánh', 'Bếp Lá Mơ Nguyễn Tri Phương');
  await chooseDate(owner, 'Bắt đầu (giờ Việt Nam)', local(-2));
  await chooseDate(owner, 'Kết thúc (giờ Việt Nam)', local(36));
  await owner.getByRole('button', { name: 'Lưu và tiếp tục' }).click();
  await owner.getByRole('button', { name: 'Thêm gói việc' }).click();
  await owner.getByLabel('Thù lao mỗi suất').fill('500000');
  await chooseDate(owner, 'Hạn nộp (giờ Việt Nam)', local(28));
  await owner.getByLabel('Số ngày giữ bài').fill('7');
  await owner.getByRole('button', { name: 'Lưu và tiếp tục' }).click();
  await owner.getByLabel('Nội dung brief').fill('Trải nghiệm món mới và mô tả ngắn gọn.');
  await owner.getByLabel('Checklist').fill('Nêu tên món');
  await owner.getByRole('button', { name: 'Lưu và tiếp tục' }).click();
  await choose(owner, 'Cách chọn người', 'Tôi duyệt ứng viên trước khi mời');
  await owner.getByRole('button', { name: 'Lưu và tiếp tục' }).click();
  await expect(owner.getByText('Tổng ngân sách')).toBeVisible();
  await owner.getByRole('button', { name: 'Gửi duyệt' }).click();
  await expect(owner).toHaveURL(/\/brand\/campaigns\/[\da-f-]{36}$/);
  await expect(owner.getByRole('heading', { name, exact: true, level: 1 })).toBeVisible();
  const detail = new URL(owner.url()).pathname;
  const id = detail.split('/').at(-1);

  await owner.getByRole('button', { name: 'Người tham gia' }).click();
  const candidate = owner.getByRole('row').filter({ hasText: 'Thảo Vy' });
  await candidate.getByRole('button', { name: 'Duyệt ứng viên' }).click();
  await expect(candidate.getByRole('button', { name: 'Bỏ chọn' })).toBeVisible();

  await signIn(ops, 'ops@demo.test');
  await ops.goto('/admin/campaigns/' + id);
  await ops.getByRole('button', { name: 'Duyệt chiến dịch' }).click();
  await expect(ops.getByText('Chờ thanh toán', { exact: true })).toBeVisible();
  await owner.reload();
  await owner.getByRole('button', { name: 'Thanh toán giả lập' }).click();
  await owner.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(owner.getByText('Đang tuyển', { exact: true })).toBeVisible();

  await signIn(creator, 'creator@demo.test');
  await expect.poll(async () => {
    await creator.goto('/creator');
    return creator.getByRole('article').filter({ hasText: name }).getByRole('link').first()
      .waitFor({ state: 'visible', timeout: 2000 }).then(() => 1, () => 0);
  }, { timeout: 18_000, intervals: [500, 1000, 2000] }).toBe(1);
  await creator.getByRole('article').filter({ hasText: name }).getByRole('link').click();
  await creator.getByRole('button', { name: 'Nhận việc', exact: true }).click();
  await expect(creator).toHaveURL(/\/creator\/tasks\//);
  const taskUrl = new URL(creator.url()).pathname;
  expect(await creator.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  await expect(creator.getByRole('button', { name: 'Bắt đầu làm' })).toBeDisabled();
  await creator.getByLabel('Tôi đã trải nghiệm hoặc hiểu rõ sản phẩm.').check();
  await creator.getByRole('button', { name: 'Bắt đầu làm' }).click();
  await evidence(creator, 'Tệp bản nháp');
  await creator.getByLabel('Caption').fill('Món mới #quangcao');
  await creator.getByRole('button', { name: 'Nộp nháp' }).click();
  await expect(creator.getByRole('main').getByRole('alert')).toContainText('ở đầu bài');
  await creator.getByLabel('Caption').fill('#quangcao Một món mới tại quán');
  await creator.getByRole('button', { name: 'Nộp nháp' }).click();
  await expect(creator.getByText('Đã gửi nháp để thương hiệu duyệt.')).toBeVisible();

  await owner.goto('/brand/reviews');
  await owner.getByRole('navigation', { name: 'Bài chờ duyệt' }).getByRole('button', { name: new RegExp(name) }).click();
  const review = owner.locator('section').filter({ has: owner.getByRole('heading', { name, exact: true }) });
  await review.getByRole('button', { name: 'Yêu cầu sửa' }).click();
  await owner.getByRole('dialog').getByLabel('Nêu tên món').check();
  await owner.getByRole('dialog').getByLabel('Lý do').fill('Nêu tên món ở câu đầu.');
  await owner.getByRole('dialog').getByRole('button', { name: 'Gửi yêu cầu sửa' }).click();
  await expect(review).toHaveCount(0);
  await creator.reload();
  await evidence(creator, 'Tệp bản nháp');
  await creator.getByLabel('Caption').fill('#quangcao Bún cuốn là món mình thử lần này.');
  await creator.getByRole('button', { name: 'Nộp nháp' }).click();
  await expect(creator.getByText('Đã gửi nháp để thương hiệu duyệt.')).toBeVisible();
  await owner.reload();
  await owner.getByRole('navigation', { name: 'Bài chờ duyệt' }).getByRole('button', { name: new RegExp(name) }).click();
  await review.getByRole('button', { name: 'Duyệt', exact: true }).click();
  await expect(review).toHaveCount(0);

  await creator.reload();
  await creator.getByLabel('Dán link bài đăng').fill('https://www.tiktok.com/@campaign_demo_1/video/' + Date.now());
  await creator.getByRole('button', { name: 'Nộp link bài đăng' }).click();
  await choose(creator, 'Mốc ghi số liệu', '0 giờ');
  await creator.getByLabel('Lượt xem').fill('1300');
  await evidence(creator, 'Ảnh chụp số liệu');
  await creator.getByRole('button', { name: 'Nộp số liệu' }).click();
  await expect(creator.getByText('1.300 lượt xem · Nộp tay')).toBeVisible();

  await ops.goto('/admin');
  await choose(ops, 'Loại ngoại lệ', 'Bài đã đăng');
  await ops.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Mở', exact: true }).click();
  await ops.getByRole('dialog').getByRole('button', { name: 'Xác nhận đạt', exact: true }).click();
  await ops.getByRole('dialog').getByLabel('Lý do').fill('Đã đối chiếu bài đăng và ảnh chụp.');
  await ops.getByRole('dialog').getByRole('button', { name: 'Xác nhận đạt', exact: true }).click();

  await signIn(finance, 'finance@demo.test');
  const payRow = finance.getByRole('row').filter({ hasText: name });
  await expect.poll(async () => {
    await finance.goto('/admin/payouts');
    return payRow.waitFor({ state: 'visible', timeout: 2000 }).then(() => 1, () => 0);
  }, { timeout: 18_000, intervals: [500, 1000, 2000] }).toBe(1);
  await payRow.getByRole('checkbox').check();
  await finance.getByRole('button', { name: 'Xem trước chi trả' }).click();
  await finance.getByRole('dialog').getByLabel('Mã tham chiếu giao dịch').fill('demo-' + id);
  await finance.getByRole('dialog').getByRole('button', { name: 'Xác nhận đã trả' }).click();
  await expect(finance.getByText('Đã ghi nhận các khoản chi giả lập.')).toBeVisible();
  await creator.goto(taskUrl);
  await expect(creator.getByText('Đã trả', { exact: true }).last()).toBeVisible();
});

test('landing on a 360px viewport, theme and access paths', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Đăng yêu cầu một lần, phần còn lại nền tảng lo' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole('button', { name: 'Chuyển sang chế độ tối' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goto('/brand');
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, 'creator@demo.test');
  await page.goto('/admin/payouts');
  await expect(page.getByRole('heading', { name: '403 · Không có quyền' })).toBeVisible();
});

test('ops queue keeps urgency order and supports keyboard navigation', async ({ page }) => {
  await signIn(page, 'ops@demo.test');
  const queue = await page.request.get('/api/v1/admin/queue');
  expect(queue.ok()).toBeTruthy();
  const { ordered } = await queue.json() as { ordered: { id: string; urgency: number; waitingSince: string }[] };
  expect(ordered.length).toBeGreaterThan(1);
  expect(ordered.map(({ urgency }) => urgency)).toEqual(ordered.map(({ urgency }) => urgency).sort((left, right) => left - right));

  const subjects = page.locator('button[data-queue-item]:visible');
  await expect(subjects.first()).toBeVisible();
  await subjects.first().focus();
  await page.keyboard.press('j');
  await expect(subjects.nth(1)).toBeFocused();
  await page.keyboard.press('k');
  await expect(subjects.first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

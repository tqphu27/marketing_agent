import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';

async function signIn(page: Page, email: string) {
  const otp = process.env.DEV_OTP_CODE;
  if (!otp) throw new Error('Thiếu DEV_OTP_CODE.');
  await page.goto('/login');
  await page.getByLabel('Email hoặc số điện thoại').fill(email);
  await page.getByRole('button', { name: 'Gửi mã', exact: true }).click();
  await page.getByLabel('Mã xác nhận').fill(otp);
  await page.getByRole('button', { name: 'Xác nhận mã' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

test('chat fits desktop and mobile, and a turn card follows its reply', async ({ browser, baseURL }) => {
  const database = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
  const ownerPage = await browser.newPage({ baseURL });
  const adminPage = await browser.newPage({ baseURL });
  try {
    const owner = await database.user.create({ data: { name: 'Chủ thử chat', email: `${randomUUID()}@chat-e2e.test`, role: 'brand_owner' } });
    const admin = await database.user.create({ data: { name: 'Admin thử chat', email: `${randomUUID()}@chat-e2e.test`, role: 'admin' } });
    const brand = await database.brand.create({ data: { name: 'Thương hiệu thử chat', industry: 'fnb', members: { create: { userId: owner.id, role: 'brand_owner' } } } });
    await database.aiRoute.create({ data: { task: 'chat_reply', scopeKey: brand.id, brandId: brand.id, provider: 'openai', model: 'gpt-6.1-terra', effort: 'low', enabled: false, updatedById: admin.id } });
    const now = Date.now();
    const question = await database.chatMessage.create({ data: { brandId: brand.id, role: 'user', text: 'Nạp thêm để làm bài nhé.', authorId: owner.id, createdAt: new Date(now - 3000) } });
    const card = await database.actionCard.create({ data: { brandId: brand.id, kind: 'budget_raise', expiresAt: new Date(now + 86_400_000), payload: { title: 'Nạp thêm credit', body: { need: 150, have: 0 } } } });
    await database.chatMessage.createMany({ data: [
      { brandId: brand.id, role: 'assistant', text: 'Nút nạp ở đây.', cardId: card.id, replyToId: question.id, createdAt: new Date(now - 2000) },
      { brandId: brand.id, role: 'assistant', text: 'Mình đã tạo thẻ theo yêu cầu.', replyToId: question.id, createdAt: new Date(now - 1000) },
    ] });

    await signIn(ownerPage, owner.email!);
    await signIn(adminPage, admin.email!);
    for (const width of [1280, 375]) {
      await ownerPage.setViewportSize({ width, height: 850 });
      await ownerPage.goto(`/brand?brand=${brand.id}`);
      await expect(ownerPage.getByText('Bạn đang trò chuyện với trợ lý AI.', { exact: true })).toBeVisible();
      await expect(ownerPage.getByRole('textbox', { name: 'Nội dung tin nhắn' })).toHaveAccessibleDescription('Bạn đang trò chuyện với trợ lý AI.');
      const thread = ownerPage.getByRole('log', { name: 'Tin nhắn' });
      await expect(thread).toContainText('Mình đã tạo thẻ theo yêu cầu.');
      await expect(thread).toContainText('Nút nạp ở đây.');
      const rendered = await thread.innerText();
      expect(rendered.indexOf('Mình đã tạo thẻ theo yêu cầu.')).toBeLessThan(rendered.indexOf('Nút nạp ở đây.'));
      expect(await ownerPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      await adminPage.setViewportSize({ width, height: 850 });
      await adminPage.goto(`/admin/brain?mode=chat&brand=${brand.id}`);
      await adminPage.getByRole('button', { name: 'Nạp thêm để làm bài nhé.', exact: true }).filter({ visible: true }).click();
      await expect(adminPage.getByText('Mình đã tạo thẻ theo yêu cầu.', { exact: false })).toBeVisible();
      expect(await adminPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }

    await ownerPage.getByRole('textbox', { name: 'Nội dung tin nhắn' }).fill('Chào đội');
    const response = ownerPage.waitForResponse((reply) => reply.request().method() === 'POST' && reply.url().endsWith(`/brands/${brand.id}/chat`));
    await ownerPage.getByRole('button', { name: 'Gửi', exact: true }).click();
    const stream = await (await response).text();
    expect((stream.match(/"type":"text"/g) ?? []).length).toBeGreaterThan(1);
    expect(stream).toContain('"type":"done"');
  } finally {
    await database.$disconnect();
    await ownerPage.close();
    await adminPage.close();
  }
});

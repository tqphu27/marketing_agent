import { creatorMarket } from './features';
import type { Role } from '@campaign/shared';

const number = new Intl.NumberFormat('vi-VN');
const time = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh',
});

export const integer = (value: number) => number.format(value);
export const money = (value: number) => `${integer(value)}đ`;
export const dateTime = (value: string | null | undefined) => value ? time.format(new Date(value)) : '—';
const day = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
export const dateOnly = (value: string) => day.format(new Date(value));
export const roleHome = (role: Role) => role.startsWith('brand_') ? '/brand' : role === 'creator' ? '/creator'
  : !creatorMarket ? (role === 'finance' ? '/admin/audit' : '/admin/brands') : role === 'finance' ? '/admin/payouts' : '/admin';

export function toLocalInput(date?: string | null) {
  if (!date) return '';
  const local = new Date(new Date(date).getTime() + 7 * 60 * 60_000);
  return local.toISOString().slice(0, 16);
}

export function fromLocalInput(date: string) {
  return date ? new Date(`${date}:00+07:00`).toISOString() : null;
}

import { APP_NAME } from '@campaign/shared';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { creatorMarket } from '@/lib/features';

export const alt = APP_NAME;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/* The image renderer reads woff, not woff2, and needs the Vietnamese letters as their own font file. */
const font = (file: string) => readFile(join(process.cwd(), '../../node_modules/@fontsource/be-vietnam-pro/files', file));

export default async function Image() {
  const faces = await Promise.all(['latin', 'latin-ext', 'vietnamese'].flatMap((subset) => ([400, 600] as const).map(async (weight) =>
    ({ name: subset, weight, style: 'normal' as const, data: await font(`be-vietnam-pro-${subset}-${weight}-normal.woff`) }))));
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 80, background: '#141416', color: '#EDEDEF', fontFamily: 'latin, latin-ext, vietnamese' }}>
      <div style={{ display: 'flex', fontSize: 36, fontWeight: 600 }}>{APP_NAME}</div>
      <div style={{ display: 'flex', fontSize: 68, lineHeight: 1.25, fontWeight: 600, maxWidth: 1040 }}>
        {creatorMarket ? 'Kết nối thương hiệu với người sáng tạo nội dung' : 'Đội marketing AI cho thương hiệu và kênh của bạn'}
      </div>
      <div style={{ display: 'flex', fontSize: 32, color: '#9C9CA5' }}>
        {creatorMarket ? 'Chiến dịch, duyệt nội dung và đối soát tại một nơi' : 'Kế hoạch, kịch bản, caption, brief quay. Bạn duyệt.'}
      </div>
    </div>,
    { ...size, fonts: faces },
  );
}

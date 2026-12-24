'use client';

import {
  totpCodeSchema, totpRecoveryCodesSchema, totpSetupResponseSchema, totpStatusSchema, type SessionUser,
} from '@campaign/shared';
import { useQueryClient } from '@tanstack/react-query';
import qrcode from 'qrcode-generator';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { z } from 'zod';
import { Button, ErrorText, Field, Load, PageHeader, Section } from '@/components/ui';
import { api } from '@/lib/api';
import { useApi } from '@/lib/use-api';

type Setup = z.infer<typeof totpSetupResponseSchema>;

const post = <T,>(path: string, body: unknown, schema: z.ZodType<T>) => api(`/auth/totp/${path}`, { method: 'POST', body, schema });
export const verifyTotp = <T,>(code: string, schema: z.ZodType<T>) => post('verify', totpCodeSchema.parse({ code }), schema);

/** Drawn here so the secret never leaves the page. Always black on white: cameras need it in the dark theme too. */
function Qr({ value }: { value: string }) {
  const { size, path } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(value);
    code.make();
    const count = code.getModuleCount();
    let d = '';
    for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { size: count + 8, path: d };
  }, [value]);
  return <svg role="img" aria-label="Mã QR cho ứng dụng xác thực" viewBox={`0 0 ${size} ${size}`} className="size-52 rounded-md border border-line" shapeRendering="crispEdges">
    <path fill="#fff" d={`M0 0h${size}v${size}H0z`} /><path fill="#000" d={path} />
  </svg>;
}

/** One code and one button; used by every step that asks for a code. */
export function CodeForm({ label, hint, action, variant = 'primary', numeric, onSubmit, children }: {
  label: string; hint?: string; action: string; variant?: 'primary' | 'secondary'; numeric?: boolean; onSubmit: (code: string) => Promise<void>; children?: ReactNode;
}) {
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const valid = totpCodeSchema.safeParse({ code });
    if (!valid.success) { setError(new Error('Nhập 6 chữ số trong ứng dụng, hoặc một mã khôi phục.')); return; }
    setError(undefined);
    setPending(true);
    try { await onSubmit(valid.data.code); setCode(''); } catch (failure) { setError(failure); } finally { setPending(false); }
  }
  return <form className="grid gap-4" onSubmit={submit}>
    <Field label={label} hint={hint}>{(props) => <input {...props} className="control mono" value={code} required maxLength={24} autoFocus
      inputMode={numeric ? 'numeric' : 'text'} autoComplete="one-time-code" onChange={(e) => setCode(e.currentTarget.value)} />}</Field>
    <ErrorText error={error} />
    <div className="flex flex-wrap gap-2"><Button variant={variant} pending={pending} type="submit">{action}</Button>{children}</div>
  </form>;
}

function RecoveryCodes({ codes, action, onDone }: { codes: string[]; action: string; onDone: () => void }) {
  return <div className="grid gap-4">
    <p>Lưu 10 mã khôi phục này ở nơi an toàn. Mỗi mã dùng được một lần khi bạn mất điện thoại. Bạn chỉ thấy các mã này lần này.</p>
    <ul className="mono grid gap-1 border-y border-line py-3 text-sm sm:grid-cols-2">{codes.map((code) => <li key={code}>{code}</li>)}</ul>
    <div><Button variant="primary" onClick={onDone}>{action}</Button></div>
  </div>;
}

/** Scan, enter the first code, keep the recovery codes. `code` proves the app in use when a new one replaces it. */
export function TotpSetup({ code, action, onDone, onCancel }: { code?: string; action: string; onDone: () => void; onCancel?: () => void }) {
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const start = async () => {
    setPending(true);
    setError(undefined);
    try { setSetup(await post('setup', { code }, totpSetupResponseSchema)); } catch (failure) { setError(failure); } finally { setPending(false); }
  };
  if (codes) return <RecoveryCodes codes={codes} action={action} onDone={onDone} />;
  if (!setup) return <div className="grid gap-4">
    <p className="text-muted">Bạn cần một ứng dụng xác thực trên điện thoại, ví dụ Google Authenticator, Microsoft Authenticator hoặc 1Password.</p>
    <ErrorText error={error} />
    <div className="flex flex-wrap gap-2"><Button variant="primary" pending={pending} onClick={() => void start()}>Hiện mã QR</Button>
      {onCancel && <Button variant="ghost" onClick={onCancel}>Để sau</Button>}</div>
  </div>;
  return <div className="grid gap-4">
    <p>Quét mã này bằng ứng dụng xác thực, rồi nhập 6 chữ số ứng dụng hiện ra.</p>
    <Qr value={setup.uri} />
    <p className="text-sm text-muted">Không quét được? Nhập tay khoá: <span className="mono break-words text-ink">{setup.secret.match(/.{1,4}/g)?.join(' ')}</span></p>
    <CodeForm label="Mã 6 chữ số" action="Bật xác thực hai bước" numeric onSubmit={async (value) => {
      setCodes((await post('confirm', { code: value }, totpRecoveryCodesSchema)).recoveryCodes);
    }}>{onCancel && <Button variant="ghost" onClick={onCancel}>Để sau</Button>}</CodeForm>
  </div>;
}

/** Admin › Bảo mật: a staff member's own second factor. */
export function SecurityScreen({ user }: { user?: SessionUser }) {
  const client = useQueryClient();
  const status = useApi('/auth/totp', totpStatusSchema);
  const [step, setStep] = useState<'view' | 'setup' | 'replace' | 'renew' | 'disable'>('view');
  const [proof, setProof] = useState<string>();
  const [codes, setCodes] = useState<string[]>();
  const done = () => { setStep('view'); setProof(undefined); setCodes(undefined); void client.invalidateQueries({ queryKey: ['/auth/totp'] }); };
  const cancel = <Button variant="ghost" onClick={done}>Huỷ</Button>;
  const data = status.data;
  return <>
    <PageHeader title="Bảo mật" description={user?.email ? `Bảo vệ tài khoản ${user.email}.` : undefined} />
    <Load loading={status.isLoading} error={status.error} retry={() => void status.refetch()}>
      {data && <Section title="Xác thực hai bước">
        <div className="grid max-w-prose gap-4">
          {codes ? <RecoveryCodes codes={codes} action="Đã lưu" onDone={done} />
            : step === 'setup' || (step === 'replace' && proof) ? <TotpSetup code={proof} action="Đã lưu" onDone={done} onCancel={done} />
            : step === 'replace' ? <CodeForm label="Mã trong ứng dụng đang dùng" hint="Hoặc một mã khôi phục." action="Tiếp tục" onSubmit={async (code) => setProof(code)}>{cancel}</CodeForm>
            : step === 'renew' ? <CodeForm label="Mã trong ứng dụng" hint="Các mã khôi phục cũ sẽ hết dùng được." action="Tạo mã mới"
                onSubmit={async (code) => setCodes((await post('recovery-codes', { code }, totpRecoveryCodesSchema)).recoveryCodes)}>{cancel}</CodeForm>
            : step === 'disable' ? <CodeForm label="Mã trong ứng dụng" hint="Sau khi tắt, chỉ cần mã gửi qua email để đăng nhập." action="Tắt xác thực hai bước"
                onSubmit={async (code) => { await post('disable', { code }, totpStatusSchema); done(); }}>{cancel}</CodeForm>
            : !data.enabled ? <>
              <p className="text-muted">Khi đăng nhập, ngoài mã gửi qua email bạn nhập thêm mã từ ứng dụng trên điện thoại. Người chiếm được email của bạn vẫn không vào được.</p>
              {data.ready ? <div><Button variant="primary" onClick={() => setStep('setup')}>Bật xác thực hai bước</Button></div>
                : <p className="text-sm">Máy chủ chưa có khoá mã hoá (KEY_ENCRYPTION_SECRET) nên chưa bật được.</p>}
            </> : <>
              <p>Đang bật{data.required ? ' và bắt buộc với tài khoản nội bộ' : ''}. Còn {data.recoveryCodesLeft} mã khôi phục.</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setStep('replace')}>Đổi điện thoại</Button>
                <Button onClick={() => setStep('renew')}>Tạo mã khôi phục mới</Button>
                {!data.required && <Button variant="destructive" onClick={() => setStep('disable')}>Tắt</Button>}
              </div>
            </>}
        </div>
      </Section>}
    </Load>
  </>;
}

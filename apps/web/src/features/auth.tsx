'use client';

import {
  meResponseSchema, otpRequestResponseSchema, otpRequestSchema, otpVerifyResponseSchema, otpVerifySchema, signupSchema,
  type ChannelType, type Role, type SessionUser,
} from '@campaign/shared';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { PublicHeader } from '@/components/shell';
import { Button, ErrorText, Field } from '@/components/ui';
import { KindAndIndustry } from '@/features/brand/survey';
import { CodeForm, TotpSetup, verifyTotp } from '@/features/totp';
import { api, ApiFailure } from '@/lib/api';
import { creatorMarket } from '@/lib/features';
import { roleHome } from '@/lib/format';
import { useSession } from '@/lib/use-api';

/** Seconds before another code can be asked for: mail often takes that long to arrive. */
const RESEND_SECONDS = 30;

/** Only a path on this site, so a link cannot send someone elsewhere after they sign in. */
const safeNext = (value?: string) => (value && value.startsWith('/') && !value.startsWith('//') ? value : undefined);

export function AuthScreen({ signup, initialRole, next }: { signup?: boolean; initialRole?: 'brand_owner' | 'creator'; next?: string }) {
  const router = useRouter();
  const cache = useQueryClient();
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [role, setRole] = useState<'brand_owner' | 'creator'>(creatorMarket ? initialRole ?? 'brand_owner' : 'brand_owner');
  const [name, setName] = useState('');
  const [brandName, setBrandName] = useState('');
  const [channelType, setChannelType] = useState<ChannelType>('business');
  const [industry, setIndustry] = useState('');
  const [step, setStep] = useState<'request' | 'verify' | 'profile' | 'totp' | 'totp_setup'>('request');
  const [simulated, setSimulated] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [proof, setProof] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();

  // A staff session waiting for its authenticator step comes back here from any page; it does not start over.
  const session = useSession();
  const waiting = session.error instanceof ApiFailure ? session.error.code : undefined;
  useEffect(() => {
    if (waiting === 'TOTP_REQUIRED') setStep((now) => (now === 'request' ? 'totp' : now));
    if (waiting === 'TOTP_SETUP_REQUIRED') setStep((now) => (now === 'request' ? 'totp_setup' : now));
  }, [waiting]);
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn(resendIn - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  async function requestCode() {
    const valid = otpRequestSchema.safeParse({ identifier });
    if (!valid.success) throw new Error('Nhập email hợp lệ.');
    const sent = await api('/auth/otp/request', { method: 'POST', body: valid.data, schema: otpRequestResponseSchema });
    setSimulated(sent.simulated);
    setResendIn(RESEND_SECONDS);
    setCode('');
    setStep('verify');
  }

  async function resend() {
    setError(undefined);
    setPending(true);
    try { await requestCode(); } catch (failure) { setError(failure); } finally { setPending(false); }
  }

  async function startOver() {
    await api('/auth/logout', { method: 'POST' }).catch(() => null);
    cache.clear();
    setCode(''); setError(undefined); setStep('request');
  }

  function go(user: SessionUser, newRole?: Role) {
    cache.clear();
    cache.setQueryData(['/auth/me'], { user });
    router.replace(newRole ? `${roleHome(newRole)}/onboarding` : safeNext(next) ?? roleHome(user.role));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    setPending(true);
    try {
      if (step === 'request') {
        await requestCode();
      } else if (step === 'verify') {
        const valid = otpVerifySchema.safeParse({ identifier, code });
        if (!valid.success) throw new Error('Nhập mã xác nhận gồm 6 chữ số.');
        const result = await api('/auth/otp/verify', { method: 'POST', body: valid.data, schema: otpVerifyResponseSchema });
        if (result.status === 'signed_in') go(result.user);
        else if (result.status === 'signup_required') { setProof(result.signupToken); setStep('profile'); }
        else setStep(result.status === 'totp_required' ? 'totp' : 'totp_setup');
      } else {
        const data = signupSchema.safeParse({ signupToken: proof, name, role, ...(role === 'brand_owner' ? { brandName, channelType, industry: industry || undefined } : {}) });
        if (!data.success) throw new Error(industry || role !== 'brand_owner' ? 'Điền tên của bạn và tên thương hiệu hoặc kênh.' : 'Chọn ngành của bạn.');
        const result = await api('/auth/signup', { method: 'POST', body: data.data, schema: meResponseSchema });
        go(result.user, role);
      }
    } catch (failure) {
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  if (step === 'totp' || step === 'totp_setup') return <><PublicHeader /><main id="main" className="border-y border-line px-4 py-12 sm:py-20">
    <div className="mx-auto grid max-w-[440px] gap-6">
      <div>
        <h1>{step === 'totp' ? 'Nhập mã trong ứng dụng' : 'Bật xác thực hai bước'}</h1>
        <p className="mt-2 text-sm text-muted">{step === 'totp' ? 'Mở ứng dụng xác thực trên điện thoại và nhập mã đang hiện.' : 'Tài khoản nội bộ cần thêm một bước xác thực trước khi vào.'}</p>
      </div>
      {step === 'totp'
        ? <CodeForm label="Mã 6 chữ số" hint="Mất điện thoại? Nhập một mã khôi phục." action="Đăng nhập" onSubmit={async (value) => go((await verifyTotp(value, meResponseSchema)).user)} />
        : <TotpSetup action="Đã lưu, vào trang quản trị" onDone={() => void api('/auth/me', { schema: meResponseSchema }).then((result) => go(result.user), setError)} />}
      <ErrorText error={error} />
      <div><Button variant="ghost" onClick={() => void startOver()}>Dùng tài khoản khác</Button></div>
    </div>
  </main></>;

  const showRoles = creatorMarket && ((signup && step === 'request') || step === 'profile');
  return <><PublicHeader /><main id="main" className="border-y border-line px-4 py-12 sm:py-20">
    <div className="mx-auto max-w-[440px]">
      <h1>{step === 'verify' ? 'Nhập mã xác nhận' : signup || step === 'profile' ? 'Tạo tài khoản' : 'Đăng nhập'}</h1>
      <p className="mt-2 text-sm text-muted">{step === 'request' ? 'Nhập email để nhận mã xác nhận.' :
        step === 'verify' ? simulated ? `Mã dành cho ${identifier}.` : `Mình đã gửi mã tới ${identifier}. Chưa thấy thì bạn xem cả mục thư rác.` :
          creatorMarket ? 'Chọn vai trò và nhập thông tin để bắt đầu.' : 'Nhập thông tin để bắt đầu.'}</p>
      <form className="mt-6 grid gap-4" onSubmit={submit}>
        {showRoles && <fieldset><legend className="mb-2 text-sm font-semibold">Tôi là</legend><div className="grid grid-cols-2 gap-2">
          {([{ id: 'brand_owner', label: 'Thương hiệu' }, { id: 'creator', label: 'Người sáng tạo' }] as const).map(({ id, label }) =>
            <label className={`panel flex min-h-12 cursor-pointer items-center gap-1.5 p-2 text-sm sm:gap-2 sm:p-3 ${role === id ? 'border-(--accent)! font-semibold' : ''}`} key={id}>
              <input type="radio" name="role" value={id} checked={role === id} onChange={() => setRole(id)} className="sr-only" />
              {label}
            </label>)}
        </div></fieldset>}
        {step === 'request' && <Field label="Email">{(props) => <input {...props} className="control" value={identifier} required inputMode="email" autoComplete="username" onChange={(e) => setIdentifier(e.currentTarget.value)} />}</Field>}
        {step === 'verify' && <>
          {simulated && <p className="border-l border-line pl-3 text-sm text-muted">OTP giả lập. Dùng mã DEV_OTP_CODE của môi trường.</p>}
          <Field label="Mã xác nhận">{(props) => <input {...props} className="control mono" value={code} required maxLength={6} inputMode="numeric" autoComplete="one-time-code" onChange={(e) => setCode(e.currentTarget.value)} />}</Field>
        </>}
        {step === 'profile' && <>
          <Field label="Tên của bạn">{(props) => <input {...props} className="control" value={name} required onChange={(e) => setName(e.currentTarget.value)} />}</Field>
          {role === 'brand_owner' && <>
            <Field label="Tên thương hiệu hoặc kênh">{(props) => <input {...props} className="control" value={brandName} required onChange={(e) => setBrandName(e.currentTarget.value)} />}</Field>
            <KindAndIndustry channelType={channelType} onChannelType={setChannelType} industry={industry} onIndustry={setIndustry} />
          </>}
        </>}
        <ErrorText error={error} />
        <Button variant="primary" pending={pending} type="submit">{step === 'request' ? 'Gửi mã' : step === 'verify' ? 'Xác nhận mã' : 'Tạo tài khoản'}<ArrowRight className="size-4" /></Button>
        {step === 'verify' && <div className="grid grid-cols-2 gap-2">
          <Button variant="ghost" disabled={resendIn > 0 || pending} onClick={() => void resend()}>{resendIn > 0 ? `Gửi lại mã (${resendIn})` : 'Gửi lại mã'}</Button>
          <Button variant="ghost" onClick={() => { setStep('request'); setError(undefined); setCode(''); }}>Đổi email</Button>
        </div>}
      </form>
      {(signup || step === 'profile') && <p className="mt-4 text-center text-sm text-muted">
        Khi tạo tài khoản, bạn đồng ý với <Link className="inline-link" href="/terms">Điều khoản</Link> và <Link className="inline-link" href="/privacy">Chính sách bảo mật</Link>.
      </p>}
      {step === 'request' && <p className="mt-5 text-center text-sm text-muted">
        {signup ? 'Đã có tài khoản? ' : 'Chưa có tài khoản? '}
        <Link className="inline-link" href={signup ? '/login' : '/signup'}>{signup ? 'Đăng nhập' : 'Tạo tài khoản'}</Link>
      </p>}
    </div>
  </main></>;
}

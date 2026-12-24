'use client';

import {
  meResponseSchema, otpRequestResponseSchema, otpRequestSchema, otpVerifyResponseSchema, otpVerifySchema, signupSchema,
  type Role, type SessionUser,
} from '@campaign/shared';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { PublicHeader } from '@/components/shell';
import { Button, ErrorText, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { creatorMarket } from '@/lib/features';
import { roleHome } from '@/lib/format';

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
  const [step, setStep] = useState<'request' | 'verify' | 'profile'>('request');
  const [proof, setProof] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();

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
        const valid = otpRequestSchema.safeParse({ identifier });
        if (!valid.success) throw new Error('Nhập email hoặc số điện thoại hợp lệ.');
        await api('/auth/otp/request', { method: 'POST', body: valid.data, schema: otpRequestResponseSchema });
        setStep('verify');
      } else if (step === 'verify') {
        const valid = otpVerifySchema.safeParse({ identifier, code });
        if (!valid.success) throw new Error('Nhập mã xác nhận gồm 6 chữ số.');
        const result = await api('/auth/otp/verify', { method: 'POST', body: valid.data, schema: otpVerifyResponseSchema });
        if (result.status === 'signed_in') go(result.user);
        else { setProof(result.signupToken); setStep('profile'); }
      } else {
        const data = signupSchema.safeParse({ signupToken: proof, name, role, brandName: role === 'brand_owner' ? brandName : undefined });
        if (!data.success) throw new Error('Điền tên của bạn và tên thương hiệu nếu cần.');
        const result = await api('/auth/signup', { method: 'POST', body: data.data, schema: meResponseSchema });
        go(result.user, role);
      }
    } catch (failure) {
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  const showRoles = creatorMarket && ((signup && step === 'request') || step === 'profile');
  return <><PublicHeader /><main id="main" className="border-y border-line px-4 py-12 sm:py-20">
    <div className="mx-auto max-w-[440px]">
      <h1>{step === 'verify' ? 'Nhập mã xác nhận' : signup || step === 'profile' ? 'Tạo tài khoản' : 'Đăng nhập'}</h1>
      <p className="mt-2 text-sm text-muted">{step === 'request' ? 'Dùng email hoặc số điện thoại để nhận mã xác nhận.' :
        step === 'verify' ? `Mã dành cho ${identifier}.` : 'Chọn vai trò và nhập thông tin để bắt đầu.'}</p>
      <form className="mt-6 grid gap-4" onSubmit={submit}>
        {showRoles && <fieldset><legend className="mb-2 text-sm font-semibold">Tôi là</legend><div className="grid grid-cols-2 gap-2">
          {([{ id: 'brand_owner', label: 'Thương hiệu' }, { id: 'creator', label: 'Người sáng tạo' }] as const).map(({ id, label }) =>
            <label className={`panel flex min-h-12 cursor-pointer items-center gap-1.5 p-2 text-sm sm:gap-2 sm:p-3 ${role === id ? 'border-(--accent)! font-semibold' : ''}`} key={id}>
              <input type="radio" name="role" value={id} checked={role === id} onChange={() => setRole(id)} className="sr-only" />
              {label}
            </label>)}
        </div></fieldset>}
        {step === 'request' && <Field label="Email hoặc số điện thoại">{(props) => <input {...props} className="control" value={identifier} required autoComplete="username" onChange={(e) => setIdentifier(e.currentTarget.value)} />}</Field>}
        {step === 'verify' && <>
          <p className="border-l border-line pl-3 text-sm text-muted">OTP giả lập. Dùng mã DEV_OTP_CODE của môi trường.</p>
          <Field label="Mã xác nhận">{(props) => <input {...props} className="control mono" value={code} required maxLength={6} inputMode="numeric" autoComplete="one-time-code" onChange={(e) => setCode(e.currentTarget.value)} />}</Field>
        </>}
        {step === 'profile' && <>
          <Field label="Tên của bạn">{(props) => <input {...props} className="control" value={name} required onChange={(e) => setName(e.currentTarget.value)} />}</Field>
          {role === 'brand_owner' && <Field label="Tên thương hiệu">{(props) => <input {...props} className="control" value={brandName} required onChange={(e) => setBrandName(e.currentTarget.value)} />}</Field>}
        </>}
        <ErrorText error={error} />
        <Button variant="primary" pending={pending} type="submit">{step === 'request' ? 'Gửi mã' : step === 'verify' ? 'Xác nhận mã' : 'Tạo tài khoản'}<ArrowRight className="size-4" /></Button>
        {step === 'verify' && <Button variant="ghost" onClick={() => { setStep('request'); setError(undefined); setCode(''); }}>Đổi địa chỉ hoặc gửi lại mã</Button>}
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

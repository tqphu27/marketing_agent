'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { channelTypeLabels, leadInputSchema, metaResponseSchema, type LeadInput } from '@campaign/shared';
import { useForm } from 'react-hook-form';
import { PublicHeader } from '@/components/shell';
import { Button, ErrorText, Field, LinkButton, PageHeader } from '@/components/ui';
import { useApi, useApiAction } from '@/lib/use-api';
import { SiteFooter } from './site-footer';

export function ContactForm() {
  const form = useForm<LeadInput>({ resolver: zodResolver(leadInputSchema), defaultValues: { channelType: 'business', industry: '' } });
  const meta = useApi('/meta', metaResponseSchema);
  const action = useApiAction();
  const errors = form.formState.errors;
  return <><PublicHeader /><main id="main" className="border-y border-line px-4 py-10 sm:py-16">
    <div className="mx-auto max-w-xl">
      {action.isSuccess ? <><PageHeader title="Đã gửi yêu cầu" description="Thông tin của bạn đã được lưu. Chúng tôi sẽ liên hệ qua địa chỉ bạn đã cung cấp." />
        <LinkButton href="/">Về trang chủ</LinkButton></> : <>
        <PageHeader title="Liên hệ tư vấn" description="Hỏi giá hoặc kể cho chúng tôi về thương hiệu, kênh của bạn." />
        <form className="grid gap-4" onSubmit={form.handleSubmit((body) => action.mutate({ path: '/leads', body }))}>
          <Field label="Tên của bạn" error={errors.name?.message}>{(props) => <input className="control" autoComplete="name" {...props} {...form.register('name')} />}</Field>
          <Field label="Loại kênh" error={errors.channelType?.message}>{(props) => <select className="control" {...props} {...form.register('channelType')}>
            {Object.entries(channelTypeLabels).reverse().map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>}</Field>
          <Field label="Tên thương hiệu hoặc kênh" error={errors.business?.message}>{(props) => <input className="control" {...props} {...form.register('business')} />}</Field>
          <Field label="Ngành" error={errors.industry?.message}>{(props) => <select className="control" {...props} {...form.register('industry')}>
            <option value="">{meta.isLoading ? 'Đang tải' : 'Chọn ngành'}</option>
            {meta.data?.industries.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>}</Field>
          <ErrorText error={meta.error} />
          <Field label="Email hoặc số điện thoại" error={errors.contact?.message}>{(props) => <input className="control" {...props} {...form.register('contact')} />}</Field>
          <Field label="Bạn cần hỗ trợ gì?" error={errors.need?.message}>{(props) => <textarea className="control" {...props} {...form.register('need')} />}</Field>
          <ErrorText error={action.error} />
          <Button type="submit" variant="primary" pending={action.isPending}>Gửi yêu cầu tư vấn</Button>
        </form>
      </>}
    </div>
  </main><SiteFooter /></>;
}

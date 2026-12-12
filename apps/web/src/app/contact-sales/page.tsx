'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { leadInputSchema, type LeadInput } from '@campaign/shared';
import { useForm } from 'react-hook-form';
import { PublicHeader } from '@/components/shell';
import { Button, ErrorText, Field, LinkButton, PageHeader } from '@/components/ui';
import { useApiAction } from '@/lib/use-api';

export default function Page() {
  const form = useForm<LeadInput>({ resolver: zodResolver(leadInputSchema), defaultValues: { branchCount: 1 } });
  const action = useApiAction();
  const errors = form.formState.errors;
  return <><PublicHeader /><main id="main" className="border-y border-line px-4 py-10 sm:py-16">
    <div className="mx-auto max-w-xl">
      {action.isSuccess ? <><PageHeader title="Đã gửi yêu cầu" description="Thông tin của bạn đã được lưu. Đội ngũ tư vấn sẽ liên hệ qua địa chỉ bạn đã cung cấp." />
        <LinkButton href="/">Về trang chủ</LinkButton></> : <>
        <PageHeader title="Liên hệ tư vấn" description="Chia sẻ về thương hiệu và điều bạn muốn thực hiện." />
        <form className="grid gap-4" onSubmit={form.handleSubmit((body) => action.mutate({ path: '/leads', body }))}>
          <Field label="Tên của bạn" error={errors.name?.message}>{(props) => <input className="control" {...props} {...form.register('name')} />}</Field>
          <Field label="Doanh nghiệp" error={errors.business?.message}>{(props) => <input className="control" {...props} {...form.register('business')} />}</Field>
          <Field label="Email hoặc số điện thoại" error={errors.contact?.message}>{(props) => <input className="control" {...props} {...form.register('contact')} />}</Field>
          <Field label="Số chi nhánh" error={errors.branchCount?.message}>{(props) => <input className="control" type="number" min="1" {...props} {...form.register('branchCount', { valueAsNumber: true })} />}</Field>
          <Field label="Bạn cần hỗ trợ gì?" error={errors.need?.message}>{(props) => <textarea className="control" {...props} {...form.register('need')} />}</Field>
          <ErrorText error={action.error} />
          <Button type="submit" variant="primary" pending={action.isPending}>Gửi yêu cầu tư vấn</Button>
        </form>
      </>}
    </div>
  </main></>;
}

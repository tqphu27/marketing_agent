'use client';

import { brandLinksSchema } from '@campaign/shared';
import { Button, ErrorText, Load, Section, Table } from '@/components/ui';
import { useApi, useApiAction } from '@/lib/use-api';

export function BrandLinks({ brandId }: { brandId: string }) {
  const path = `/brands/${brandId}/links`;
  const links = useApi(path, brandLinksSchema);
  const action = useApiAction();
  return <Section title="Liên kết thương hiệu">
    <p className="mb-3 text-sm text-muted">Cho cuộc trò chuyện của thương hiệu đang chọn đọc tên món hoặc sản phẩm, địa chỉ và chuyện đã lưu từ thương hiệu được liên kết.</p>
    <ErrorText error={action.error} />
    <Load loading={links.isLoading} error={links.error} retry={() => void links.refetch()}>
      {links.data?.length ? <Table rows={links.data} keyOf={(row) => row.id} columns={[
        { label: 'Thương hiệu', render: (row) => row.name },
        { label: 'Chia sẻ hồ sơ', render: (row) => <Button variant="secondary" pending={action.isPending}
          onClick={() => action.mutate({ path: `${path}/${row.id}`, method: row.linked ? 'DELETE' : 'PUT' })}>
          {row.linked ? 'Ngừng liên kết' : 'Liên kết'}
        </Button> },
      ]} /> : <p className="text-sm text-muted">Thêm một thương hiệu vào tài khoản để tạo liên kết.</p>}
    </Load>
  </Section>;
}

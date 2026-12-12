'use client';
import { useState } from 'react';
import { ThemeToggle } from '@/components/shell';
import { Button, Field, MoneyInput, PageHeader, Section, StatusBadge, Stepper } from '@/components/ui';

export default function Page() {
  const [amount, setAmount] = useState(500000);
  return <main className="container-public grid gap-4 py-12" id="main">
    <PageHeader title="Thành phần giao diện" action={<ThemeToggle />} />
    <Section title="Tiếng Việt"><h1>Ẩm thực, khuyến mãi, quản trị</h1><h2>TIẾP NHẬN · LỄ HỘI · QUỴ</h2><p>Ẩm thực Việt Nam, đã duyệt bài nộp.</p><small>Ậ, Ễ, ỵ</small><p className="mono">Ậ, Ễ, ỵ · 500.000đ</p></Section>
    <Section title="Điều khiển"><div className="flex flex-wrap gap-2"><Button variant="primary">Lưu thay đổi</Button><Button disabled>Đã khoá</Button><Button pending>Đang tải</Button><Button variant="destructive">Xoá</Button></div></Section>
    <Section title="Trạng thái"><div className="flex flex-wrap gap-2"><StatusBadge status="approved" /><StatusBadge status="changes_requested" /><StatusBadge status="overdue" /><StatusBadge status="running" /></div></Section>
    <Section title="Nhập tiền"><Field label="Thù lao">{(props) => <MoneyInput {...props} value={amount} onChange={setAmount} />}</Field></Section>
    <Section title="Tiến độ"><Stepper steps={['Mục tiêu', 'Gói việc', 'Brief', 'Chọn người', 'Xem lại']} current={1} /></Section>
  </main>;
}

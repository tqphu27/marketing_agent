'use client';

import { Check } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui';

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return <Button onClick={() => {
    navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false));
    setTimeout(() => setCopied(null), 2500);
  }}>
    {copied ? <><Check className="size-4" aria-hidden />Đã chép</> : copied === false ? 'Không chép được, hãy chọn và chép tay' : 'Sao chép caption và hashtag'}
  </Button>;
}

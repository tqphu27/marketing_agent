'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui';
import messages from '@/messages/vi.json';
import { reportError } from '@/lib/report-error';

export default function ErrorPage({ error, retry }: { error: Error; retry: () => void }) {
  useEffect(() => reportError(error), [error]);
  return (
    <main id="main" className="container-public py-12">
      <h1 className="text-xl font-semibold">{messages.errorPage.title}</h1>
      <p className="mt-2 mb-4">{messages.errorPage.description}</p>
      <Button variant="primary" onClick={() => retry()}>{messages.errorPage.retry}</Button>
    </main>
  );
}

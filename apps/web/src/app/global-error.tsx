'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui';
import messages from '@/messages/vi.json';
import { reportError } from '@/lib/report-error';
import './globals.css';

/** Replaces the root layout when the layout itself fails, so it brings its own document and styles. */
export default function GlobalError({ error, retry }: { error: Error; retry: () => void }) {
  useEffect(() => reportError(error), [error]);
  return (
    <html lang="vi">
      <body>
        <main id="main" className="container-public py-12">
          <h1 className="text-xl font-semibold">{messages.errorPage.title}</h1>
          <p className="mt-2 mb-4">{messages.errorPage.description}</p>
          <Button variant="primary" onClick={() => retry()}>{messages.errorPage.retry}</Button>
        </main>
      </body>
    </html>
  );
}

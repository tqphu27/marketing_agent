import { reportError } from '@/lib/report-error';

window.addEventListener('error', (event) => reportError(event.error));
window.addEventListener('unhandledrejection', (event) => {
  // A refused request is an answer the page already shows, not a fault in the page.
  if (event.reason?.name !== 'AbortError' && event.reason?.constructor?.name !== 'ApiFailure') reportError(event.reason);
});

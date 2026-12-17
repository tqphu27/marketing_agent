'use client';

/**
 * The brand the user is working on, kept in localStorage. Every API call sends it as X-Brand-Id, and the query cache
 * hashes it into each key, so two brands never share a cached answer.
 */
const KEY = 'campaign-brand-id';
const listeners = new Set<() => void>();

export function chosenBrandId(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

export function chooseBrand(id: string | null) {
  if (id === chosenBrandId()) return;
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch { /* Storage can be disabled. */ }
  listeners.forEach((listener) => listener());
}

export function subscribeBrandChoice(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === KEY) listener(); };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

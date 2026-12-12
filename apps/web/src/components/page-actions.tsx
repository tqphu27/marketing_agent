'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Puts page-owned buttons into the app header (desktop toolbar and the phone/tablet header both carry a slot). */
export function PageActions({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<Element[]>([]);
  useEffect(() => { setSlots([...document.querySelectorAll('[data-page-actions]')]); }, []);
  return <>{slots.map((slot, index) => createPortal(children, slot, `page-action-${index}`))}</>;
}

export function useMedia(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

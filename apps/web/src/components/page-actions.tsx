'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Puts page-owned buttons into the app header (desktop toolbar and the phone/tablet header both carry a slot). */
export function PageActions({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<Element[]>([]);
  useEffect(() => { setSlots([...document.querySelectorAll('[data-page-actions]')]); }, []);
  return <>{slots.map((slot, index) => createPortal(children, slot, `page-action-${index}`))}</>;
}

/** Puts the chat's conversation list into the sidebar while the shell is in chat mode (desktop and tablet). */
export function SidebarThreads({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<Element | null>(null);
  useEffect(() => { setSlot(document.querySelector('[data-sidebar-threads]')); }, []);
  return slot ? createPortal(children, slot) : null;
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

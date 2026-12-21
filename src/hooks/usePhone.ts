import { useSyncExternalStore } from 'react';

/** Largeur de téléphone (sous le `sm` de Tailwind). */
export const usePhone = () => useSyncExternalStore(subscribePhone, isPhone, () => false);

const PHONE = '(max-width: 639.98px)';
function subscribePhone(cb: () => void) {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}
const isPhone = () => window.matchMedia(PHONE).matches;

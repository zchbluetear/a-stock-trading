import { useSyncExternalStore } from 'react';

// Match Tailwind's lg breakpoint, including landscape phones.
const compact = window.matchMedia('(max-width: 1023px)');
function subscribe(update: () => void) {
  compact.addEventListener('change', update);
  return () => compact.removeEventListener('change', update);
}
export function useMobile() {
  return useSyncExternalStore(subscribe, () => compact.matches);
}

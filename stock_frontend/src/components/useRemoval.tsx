import { useState } from 'react';
import { useWatchlistStore } from '../store/watchlistStore';
import RemovalSheet, { type Removal } from './RemovalSheet';

export function useRemoval() {
  const [request, setRequest] = useState<Removal | null>(null);
  const confirmation = request && <RemovalSheet request={request} close={() => setRequest(null)} />;
  return { askRemoval: setRequest, confirmation };
}

export function useWatchlistRemoval() {
  const { askRemoval, confirmation } = useRemoval();
  function removeStock(code: string, name?: string, afterRemove?: () => void) {
    askRemoval({
      title: '移出自选？', name: name || code, detail: name && name !== code ? code : undefined,
      watchlist: true,
      action: async () => {
        await useWatchlistStore.getState().removeStock(code);
        afterRemove?.();
      },
    });
  }
  return { removeStock, confirmation };
}

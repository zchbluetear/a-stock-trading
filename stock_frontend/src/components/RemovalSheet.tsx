import { useState } from 'react';
import BottomSheet from './BottomSheet';

export interface Removal {
  title: string;
  name: string;
  detail?: string;
  note?: string;
  action: () => Promise<void>;
  watchlist?: boolean;
}

export default function RemovalSheet({ request, close }: { request: Removal; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const verb = request.watchlist ? '移除' : '删除';

  async function submit() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await request.action();
      close();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return <BottomSheet title={request.title} onClose={close} busy={busy} className="removal-sheet">
    <div className="mb-5 mt-1">
      <p>{request.name} {request.detail && <span className="m-sub">{request.detail}</span>}</p>
      {request.note && <p className="m-sub mt-2">{request.note}</p>}
      {failed && <p className="mt-2 text-sm text-[var(--m-up)]" role="alert">{verb}失败，请重试。</p>}
    </div>
    <div className="m-actions">
      <button type="button" className="m-action" disabled={busy} onClick={close}>取消</button>
      <button type="button" className="m-primary confirm-remove" disabled={busy} onClick={submit}>
        {busy ? verb + '中…' : '确认' + verb}
      </button>
    </div>
  </BottomSheet>;
}

import { useState } from 'react';

export default function StrategyRefreshButton({ onRefresh, compact = false, disabled = false }: {
  onRefresh: () => Promise<void>;
  compact?: boolean;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  async function refresh() {
    if (busy) return;
    setBusy(true);
    try {
      // 最小旋转时长：请求瞬间完成或失败时，也能看到完整的加载反馈。
      const minSpin = new Promise(resolve => setTimeout(resolve, 1000));
      await Promise.allSettled([onRefresh(), minSpin]);
    } finally {
      setBusy(false);
    }
  }

  const label = busy ? '刷新中' : '刷新';
  return (
    <button type="button" onClick={refresh} disabled={busy || disabled} aria-busy={busy} aria-label={label}
      className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-sm transition-colors sm:px-3 ${
        busy
          ? 'bg-blue-600 text-white'
          : 'bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-60 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'
      }`}>
      <svg aria-hidden="true" className={`h-4 w-4 ${busy ? 'motion-safe:animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
      </svg>
      <span className={compact ? 'hidden min-w-[3em] lg:inline' : 'min-w-[3em]'}>{label}</span>
    </button>
  );
}

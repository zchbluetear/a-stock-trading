export default function WatchlistStar({ name, saved, busy, onClick }: {
  name: string; saved: boolean; busy: boolean; onClick: () => void;
}) {
  const label = '将' + name + (saved ? '移出自选' : '加入自选');
  return <button type="button" className="watchlist-star" title={label} aria-label={label}
    aria-busy={busy} aria-pressed={saved} aria-haspopup={saved ? 'dialog' : undefined}
    disabled={busy} onClick={onClick}>
    {busy ? <span className="h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" /> :
      <svg width="22" height="22" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'}
        stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="m12 2 3.1 6.3 7 1-5.1 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5.1-5 7-1Z" />
      </svg>}
  </button>;
}

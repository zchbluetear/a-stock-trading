import { useEffect } from 'react';
import { Link, useLocation, useNavigationType } from 'react-router-dom';
import { getStrategyTab, strategyHome } from '../strategyTabs';
import { isReviewPage, reviewHome } from '../reviewTabs';

const tabs = [
  ['/', '行情', 'M3 4v16h18M6 15l5-6 4 3 6-8'],
  ['/watchlist', '自选', 'm12 2 3.1 6.3 7 1-5.1 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5.1-5 7-1Z'],
  [strategyHome, '策略', 'M5 3v4m0 9v5M12 3v9m0 6v3M19 3v2m0 10v6M3 7h4v9H3zM10 12h4v6h-4zM17 5h4v10h-4z'],
  [reviewHome, '复盘', 'M6 3h14v18H6zM3 7h5M3 12h5M3 17h5M11 8h5m-5 5h4'],
  ['/sectors', '板块', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
];

const titles: Record<string,string> = {
  '/': '静水流深', '/watchlist': '我的自选', '/review': '交易复盘', '/sectors': '板块强度',
  '/market-movers': '市场异动',
};

export function Arrow() {
  return <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>;
}

export default function MobileNavigation() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const strategy = getStrategyTab(pathname);
  const review = isReviewPage(pathname);
  const active = strategy ? strategyHome : review ? reviewHome
    : pathname.startsWith('/stock/') ? '/watchlist' : pathname;

  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigationType]);

  return (
    <>
      <header className="m-header">
        <Link to="/"><img alt="" width="31" height="31" src="/market.svg" />
          {strategy ? '策略中心' : review ? '交易复盘' : titles[pathname] || '静水流深'}
        </Link>
        {pathname === '/' && <time>{new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'Asia/Shanghai' })}</time>}
      </header>
      <nav className="m-tabs" aria-label="主导航">
        {tabs.map(([to, label, path]) => (
          <Link key={to} to={to} aria-current={active === to ? 'page' : undefined}>
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={path} />
            </svg>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

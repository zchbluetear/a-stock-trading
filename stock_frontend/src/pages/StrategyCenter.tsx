import { Suspense } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { getStrategyTab, managementTabs, strategySections, strategyTabs } from '../strategyTabs';
import { useMobile } from '../utils/useMobile';

export default function StrategyCenter() {
  const { pathname } = useLocation();
  const mobile = useMobile();
  const activeTab = getStrategyTab(pathname) ?? strategyTabs[0];
  const ActiveComponent = activeTab.component;
  const managing = managementTabs.some(tab => tab.path === activeTab.path);
  const sectionPath = managing ? managementTabs[0].path : activeTab.path;

  return (
    <div className="space-y-4">
      <div className="strategy-nav">
        <nav aria-label="策略功能" className={mobile ? 'm-card m-segments' : 'flex gap-2 border-b border-gray-200 dark:border-gray-700'}>
          {strategySections.map(tab => {
            const active = tab.path === sectionPath;
            return (
              <Link key={tab.path} to={tab.path} aria-current={active ? (managing ? 'location' : 'page') : undefined}
                className={mobile ? undefined : `inline-flex min-h-11 items-center border-b-2 px-4 text-sm font-medium transition-colors ${active
                  ? 'border-blue-600 text-blue-700 dark:text-blue-300'
                  : 'border-transparent text-gray-600 hover:border-gray-300 dark:text-gray-400 dark:hover:text-gray-200'}`}>
                {tab.label}
              </Link>
            );
          })}
        </nav>
        {managing && (
          <nav aria-label="策略管理功能" className="strategy-management">
            {managementTabs.map(tab => (
              <Link key={tab.path} to={tab.path} aria-current={tab.path === activeTab.path ? 'page' : undefined}>
                {tab.label}
              </Link>
            ))}
          </nav>
        )}
      </div>
      <Suspense fallback={<div role="status" className="py-12 text-center text-sm text-gray-500 dark:text-gray-400">加载中…</div>}>
        <ActiveComponent />
      </Suspense>
    </div>
  );
}

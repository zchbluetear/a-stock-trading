import { lazy } from 'react';

const selectionTabs = [
  { path: '/auction', label: '今日涨停', component: lazy(() => import('./pages/Auction')) },
  { path: '/strategy', label: '策略选股', component: lazy(() => import('./pages/Strategy')) },
];

export const managementTabs = [
  { path: '/strategy-toggle', label: '策略启停', component: lazy(() => import('./pages/StrategyToggle')) },
  { path: '/strategy-config', label: '参数配置', component: lazy(() => import('./pages/StrategyConfig')) },
];

export const strategyTabs = [...selectionTabs, ...managementTabs];
export const strategySections = [
  ...selectionTabs,
  { path: managementTabs[0].path, label: '策略管理' },
];
export const strategyHome = strategyTabs[0].path;

export function getStrategyTab(pathname: string) {
  const path = pathname.replace(/\/+$/, '');
  return strategyTabs.find(tab => tab.path === path);
}

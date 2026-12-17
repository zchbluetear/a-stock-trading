export const reviewTabs = [
  { path: '/premarket-plan', label: '盘前计划' },
  { path: '/trading-logs', label: '交易记录' },
  { path: '/postmarket-summary', label: '盘后总结' },
];

export const reviewHome = reviewTabs[0].path;
export const isReviewPage = (pathname: string) => reviewTabs.some(tab => tab.path === pathname);

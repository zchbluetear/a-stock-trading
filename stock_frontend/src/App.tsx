import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Home from './pages/Home';
import Layout from './components/Layout';
import { reviewHome } from './reviewTabs';
import StrategyCenter from './pages/StrategyCenter';
import { strategyTabs } from './strategyTabs';
import './index.css';
import './mobile.css';

const Watchlist = lazy(() => import('./pages/Watchlist'));
const StockDetail = lazy(() => import('./pages/StockDetail'));
const AICenter = lazy(() => import('./pages/AICenter'));
const SectorResearch = lazy(() => import('./pages/SectorResearch'));
const MarketMovers = lazy(() => import('./pages/MarketMovers'));
const AIDebate = lazy(() => import('./pages/AIDebate'));
const TradingLogs = lazy(() => import('./pages/TradingLogs'));
const JournalPage = lazy(() => import('./pages/Journal'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 30000, // 30秒
    },
  },
});

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Layout>
          <Suspense fallback={<div role="status" className="py-12 text-center text-sm text-gray-500 dark:text-gray-400">加载中…</div>}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/review" element={<Navigate to={reviewHome} replace />} />
            <Route path="/more" element={<Navigate to="/sectors" replace />} />
            <Route path="/watchlist" element={<Watchlist />} />
            <Route path="/stock/:code" element={<StockDetail />} />
            <Route path="/tasks" element={<AICenter />} />
            <Route path="/settings" element={<AICenter />} />
            <Route path="/sentiment" element={<Navigate to="/" replace />} />
            <Route path="/sectors" element={<SectorResearch />} />
            <Route path="/market-movers" element={<MarketMovers />} />
            {strategyTabs.map(({ path }) => <Route key={path} path={path} element={<StrategyCenter />} />)}
            <Route path="/ai-debate" element={<AIDebate />} />
            <Route path="/trading-logs" element={<TradingLogs />} />
            <Route
              path="/premarket-plan"
              element={
                <JournalPage
                  key="plan"
                  type="plan"
                  title="盘前计划"
                  hint="开盘前写下今天的操作计划。"
                  placeholder={'例如：\n· 大盘预判与今日仓位上限\n· 重点关注的标的及买点\n· 止损位与止盈目标\n· 今天坚决不做什么（纪律）'}
                />
              }
            />
            <Route
              path="/postmarket-summary"
              element={
                <JournalPage
                  key="review"
                  type="review"
                  title="盘后总结"
                  hint="收盘后结合计划和实际交易复盘与反思。"
                  placeholder={'例如：\n· 今天做对了什么\n· 哪里偏离了盘前计划\n· 当时的情绪与心态\n· 明天要改进的一件事'}
                />
              }
            />
          </Routes>
          </Suspense>
        </Layout>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;

import { useQuery } from '@tanstack/react-query';
import { stockAPI } from '../services/api';
import { useWatchlistStore } from '../store/watchlistStore';
import { continuousBadgeClass } from '../utils/continuousBadge';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import LoadingSpinner from '../components/LoadingSpinner';
import MobileResults from '../components/MobileResults';
import { price, percent } from '../components/MobileQuotes';
import { useMobile } from '../utils/useMobile';

interface StrongStock {
  code: string;
  name: string;
  t1_limit_time: string;
  t2_limit_time: string;
  consecutive_days: number;
  industry: string;
  current_price: number | null;
  change_percent: number | null;
  amount: number | null;
  strength_type: string | null;
  amplitude_250: number | null;
  breakout_60: boolean | null;
  resonance_score: number | null;
  sector_name: string | null;
  sector_rank: number | null;
  sector_limit_ups: number | null;
  market_up_count: number | null;
  seal_capital: number | null;
  score: number;
}

interface StrongStocksResponse {
  strategy: string;
  description: string;
  params: {
    limit_time: string;
  };
  trade_dates: {
    T: string;
    'T-1': string;
    'T-2': string;
  };
  count: number;
  stocks: StrongStock[];
}

interface NineTurnStock {
  code: string;
  name: string;
  current_price: number | null;
  change_percent: number | null;
  industry: string;
  td_count: number;
  direction: 'buy' | 'sell';
  direction_label: string;
  ma5: number | null;
  above_ma5: boolean;
  score: number;
  score_label: string;
}

interface NineTurnResponse {
  strategy: string;
  description: string;
  params: { threshold: number };
  count: number;
  scanned: number;
  stocks: NineTurnStock[];
}

interface TrendStock {
  code: string;
  name: string;
  current_price: number;
  change_percent: number;
  ma5: number;
  ma10: number;
  ma20: number;
  ma60: number;
  ma20_slope: number;
  pullback_pct: number;
  macd_ok: boolean;
  vol_ratio: number;
  score: number;
}

interface BreakoutStock {
  code: string;
  name: string;
  current_price: number;
  change_percent: number;
  platform_high: number;
  platform_low: number;
  amplitude: number;
  breakout_pct: number;
  vol_surge: number;
  ma20_up: boolean;
  score: number;
}

interface NShapeStock {
  code: string;
  name: string;
  current_price: number;
  change_percent: number;
  first_limit_up_date: string;
  first_limit_up_pct: number;
  middle_days: number;
  middle_low: number;
  first_limit_up_low: number;
  middle_volume_ratio: number;
  second_start_pct: number;
}

type StrategyTab = 'n_shape' | 'strong_stocks' | 'nine_turn' | 'trend_following' | 'breakout';

const STRATEGY_TABS: { key: StrategyTab; label: string }[] = [
  { key: 'n_shape', label: 'N形启动' },
  { key: 'strong_stocks', label: '二板分歧' },
  { key: 'nine_turn', label: '九九归一' },
  { key: 'trend_following', label: '趋势跟踪' },
  { key: 'breakout', label: '突破策略' },
];

const TIME_OPTIONS = [
  '09:30', '09:45', '10:00', '10:15', '10:30', '10:45',
  '11:00', '11:15', '11:30', '13:00', '13:30', '14:00', '14:30', '15:00'
];

function StrategyStatus({ loading, error, retry }: {
  loading: boolean;
  error: Error | null;
  retry: () => void;
}) {
  return (
    <div role={error && !loading ? 'alert' : 'status'}
      className="m-card flex min-h-40 flex-col items-center justify-center gap-3 px-5 py-8 text-center text-sm text-[var(--m-sub)]">
      {loading ? (
        <>
          <LoadingSpinner />
          <p>正在筛选股票…</p>
        </>
      ) : error ? (
        <>
          <p>选股结果加载失败，请稍后重试</p>
          <button type="button" className="m-primary px-6" onClick={() => retry()}>重试</button>
        </>
      ) : (
        <>
          <svg aria-hidden="true" width="36" height="36" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="10" cy="10" r="7" />
            <path d="m15 15 6 6M7 10h6" />
          </svg>
          <p>暂无符合条件的股票</p>
        </>
      )}
    </div>
  );
}

export default function Strategy() {
  const mobile = useMobile();
  const [strategyType, setStrategyType] = useState<StrategyTab>('n_shape');
  const [limitTime, setLimitTime] = useState('11:30');
  const [addingMap, setAddingMap] = useState<Record<string, boolean>>({});
  const [addedMap, setAddedMap] = useState<Record<string, boolean>>({});

  const isStrongStocks = strategyType === 'strong_stocks';
  const isNineTurn = strategyType === 'nine_turn';
  const isTrend = strategyType === 'trend_following';
  const isBreakout = strategyType === 'breakout';
  const isNShape = strategyType === 'n_shape';

  const {
    data: nShapeData,
    isLoading: nShapeLoading,
    error: nShapeError,
    refetch: nShapeRefetch,
    isFetching: nShapeIsFetching,
    dataUpdatedAt: nShapeUpdatedAt,
  } = useQuery<{ strategy: string; description: string; count: number; scanned: number; stocks: NShapeStock[] }>({
    queryKey: ['n-shape-start'],
    queryFn: () => stockAPI.getNShapeStart(),
    enabled: isNShape,
    refetchInterval: isNShape ? 120000 : false,
    staleTime: 120000,
  });

  const { data, isLoading, error, refetch, isFetching } = useQuery<StrongStocksResponse>({
    queryKey: ['strong-stocks', limitTime],
    queryFn: () => stockAPI.getStrongStocks(limitTime),
    enabled: isStrongStocks,
    refetchInterval: isStrongStocks ? 10000 : false,
    refetchIntervalInBackground: true,
  });

  const {
    data: nineData,
    isLoading: nineLoading,
    error: nineError,
    refetch: nineRefetch,
    isFetching: nineIsFetching,
    dataUpdatedAt: nineUpdatedAt,
  } = useQuery<NineTurnResponse>({
    queryKey: ['nine-turn'],
    queryFn: () => stockAPI.getNineTurnStocks(),
    enabled: isNineTurn,
    refetchInterval: isNineTurn ? 120000 : false,
    refetchIntervalInBackground: true,
    staleTime: 60000,
  });

  const {
    data: trendData,
    isLoading: trendLoading,
    error: trendError,
    refetch: trendRefetch,
    isFetching: trendIsFetching,
    dataUpdatedAt: trendUpdatedAt,
  } = useQuery<{ strategy: string; description: string; count: number; scanned: number; stocks: TrendStock[] }>({
    queryKey: ['trend-following'],
    queryFn: () => stockAPI.getTrendFollowing(),
    enabled: isTrend,
    refetchInterval: isTrend ? 120000 : false,
    staleTime: 120000,
  });

  const {
    data: breakoutData,
    isLoading: breakoutLoading,
    error: breakoutError,
    refetch: breakoutRefetch,
    isFetching: breakoutIsFetching,
    dataUpdatedAt: breakoutUpdatedAt,
  } = useQuery<{ strategy: string; description: string; count: number; scanned: number; stocks: BreakoutStock[] }>({
    queryKey: ['breakout'],
    queryFn: () => stockAPI.getBreakout(),
    enabled: isBreakout,
    refetchInterval: isBreakout ? 120000 : false,
    staleTime: 120000,
  });

  const strategyIsFetching = isStrongStocks ? isFetching : isNineTurn ? nineIsFetching : isTrend ? trendIsFetching : isBreakout ? breakoutIsFetching : nShapeIsFetching;

  // 格式化涨停时间显示到分钟（将092500转为09:25）
  const formatLimitTime = (time: string | null | undefined): string => {
    if (!time) return '-';
    const str = String(time);
    if (str.includes(':')) return str.slice(0, 5);
    if (str.length === 6) {
      return `${str.slice(0, 2)}:${str.slice(2, 4)}`;
    } else if (str.length === 5) {
      return `0${str.slice(0, 1)}:${str.slice(1, 3)}`;
    }
    return str;
  };

  const handleAddWatchlist = async (code: string, name: string) => {
    if (addingMap[code]) return;
    setAddingMap((prev) => ({ ...prev, [code]: true }));
    try {
      await stockAPI.addWatchlist(code, name);
      setAddedMap((prev) => ({ ...prev, [code]: true }));
      useWatchlistStore.getState().fetchWatchlist();
    } catch (e) {
      console.error('加入自选失败:', e);
      alert('加入自选失败');
    } finally {
      setAddingMap((prev) => ({ ...prev, [code]: false }));
    }
  };

  const actions = { adding: addingMap, added: addedMap, onAdd: handleAddWatchlist };
  // 首次加载或请求失败时，也可以查看当前策略的条件。
  const rule = {
    n_shape: nShapeData?.description || '首板收盘涨停，随后整理 3–5 个交易日。每天成交量低于首板日，涨跌幅在 -2.5% 至 +2.5% 之间，最低价不低于首板最低价。二次启动日涨幅达到 5% 或以上。',
    strong_stocks: data?.description || `前两个交易日均在 ${limitTime} 前涨停，今日未涨停。`,
    nine_turn: nineData?.description || '仅显示完成 TD Sequential 9 转信号（TD = 9）的股票。',
    trend_following: trendData?.description || '均线多头排列，回调不破 MA20，MACD 在零轴上方。',
    breakout: breakoutData?.description || '突破 20 日平台，放量确认，MA20 向上。',
  }[strategyType];
  return (
    <div className="min-w-0 strategy-page">
      {/* 策略切换标签 */}
      <div className="strategy-picker-bar mb-4 border-b border-gray-200 dark:border-gray-700">
        <div className="strategy-picks flex gap-2">
          {STRATEGY_TABS.map((tab) => {
            const active = tab.key === strategyType;
            return (
              <button
                key={tab.key}
                aria-pressed={active}
                onClick={() => {
                  if (mobile && !active) window.scrollTo(0, 0);
                  setStrategyType(tab.key);
                }}
                className={`inline-flex min-h-10 items-center border-b-2 px-4 text-sm font-medium transition-colors ${
                  active
                    ? 'border-blue-600 text-blue-700 dark:text-blue-300'
                    : 'border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 筛选结果标题和刷新按钮 - 根据策略切换 */}
      <div className="strategy-tools mb-4 w-full min-w-0">
        <div className="flex w-full min-w-0 flex-nowrap items-center justify-between gap-1 sm:gap-3">
        <h2 className="min-w-0 shrink-0 whitespace-nowrap text-sm font-semibold text-gray-900 dark:text-white sm:text-xl">
          {isStrongStocks && data && <span className="text-xs font-normal text-gray-500 dark:text-gray-400 sm:text-sm">共{data.count}只</span>}
          {isNineTurn && nineData && <span className="text-xs font-normal text-gray-500 dark:text-gray-400 sm:text-sm">共{nineData.count}只</span>}
          {isTrend && trendData && <span className="text-xs font-normal text-gray-500 dark:text-gray-400 sm:text-sm">共{trendData.count}只</span>}
          {isBreakout && breakoutData && <span className="text-xs font-normal text-gray-500 dark:text-gray-400 sm:text-sm">共{breakoutData.count}只</span>}
          {isNShape && nShapeData && <span className="text-xs font-normal text-gray-500 dark:text-gray-400 sm:text-sm">共{nShapeData.count}只</span>}
        </h2>
        <div className="flex min-w-0 shrink-0 flex-nowrap items-center gap-1 sm:gap-3">
          {isStrongStocks && (
            <label className="flex shrink-0 items-center gap-1 text-sm text-gray-600 dark:text-gray-300 sm:gap-2">
              <span className="sm:hidden">截止</span>
              <span className="hidden sm:inline">涨停截止时间</span>
              <select
                value={limitTime}
                onChange={(e) => setLimitTime(e.target.value)}
                className="w-[76px] rounded-lg border border-gray-300 bg-white px-1 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-white sm:w-auto sm:px-3 sm:py-2"
              >
                {TIME_OPTIONS.map((time) => (
                  <option key={time} value={time}>{time}</option>
                ))}
              </select>
            </label>
          )}
          {isNineTurn && nineUpdatedAt > 0 && (
            <span className="shrink-0 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400 sm:text-sm">
              更新于 {new Date(nineUpdatedAt).toLocaleTimeString('zh-CN', { hour12: false })}
            </span>
          )}
          {isTrend && trendUpdatedAt > 0 && (
            <span className="shrink-0 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400 sm:text-sm">
              更新于 {new Date(trendUpdatedAt).toLocaleTimeString('zh-CN', { hour12: false })}
            </span>
          )}
          {isBreakout && breakoutUpdatedAt > 0 && (
            <span className="shrink-0 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400 sm:text-sm">
              更新于 {new Date(breakoutUpdatedAt).toLocaleTimeString('zh-CN', { hour12: false })}
            </span>
          )}
          {isNShape && nShapeUpdatedAt > 0 && (
            <span className="shrink-0 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400 sm:text-sm">
              更新于 {new Date(nShapeUpdatedAt).toLocaleTimeString('zh-CN', { hour12: false })}
            </span>
          )}
          <button
            onClick={() => {
              if (isStrongStocks) refetch();
              else if (isNineTurn) nineRefetch();
              else if (isTrend) trendRefetch();
              else if (isBreakout) breakoutRefetch();
              else nShapeRefetch();
            }}
            disabled={strategyIsFetching}
            className="flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-2 py-1.5 text-sm text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:gap-2 sm:px-4 sm:py-2"
          >
            <svg className={`h-4 w-4 sm:h-5 sm:w-5 ${strategyIsFetching ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <span className="sm:hidden">{strategyIsFetching ? '刷新中' : '刷新'}</span>
            <span className="hidden sm:inline">{strategyIsFetching ? '刷新中...' : '刷新'}</span>
          </button>
        </div>
        </div>
      </div>

      <details key={strategyType} className={mobile ? 'm-card m-rule mb-3' : 'mb-4 rounded-lg bg-white text-gray-700 dark:bg-gray-800 dark:text-gray-300'}>
        <summary className="cursor-pointer px-4 py-3 text-sm">选股条件</summary>
        <p className="px-4 pb-4 text-sm leading-relaxed">{rule}</p>
      </details>

      {isNShape && (
        nShapeLoading || nShapeError || !nShapeData?.stocks.length ? (
          <StrategyStatus loading={nShapeLoading} error={nShapeError} retry={nShapeRefetch} />
        ) : mobile ? (
              <MobileResults rows={nShapeData.stocks} {...actions} metricName="整理" metric={s => s.middle_days + '天'}
                quote={s => s.current_price}
                facts={s => [
                  ['首板日期', s.first_limit_up_date], ['首板涨幅', percent(s.first_limit_up_pct)],
                  ['整理天数', s.middle_days + ' 天'], ['整理均量 / 首板量', price(s.middle_volume_ratio) + '×'],
                  ['整理最低', price(s.middle_low)], ['首板最低', price(s.first_limit_up_low)],
                  ['二次启动', percent(s.second_start_pct)],
                ]} />
            ) : (
              <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden shadow">
                <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="N形启动选股结果">
                  <table className="min-w-full whitespace-nowrap divide-y divide-gray-200 dark:divide-gray-700">
                    <thead className="bg-gray-50 dark:bg-gray-900"><tr>
                      {['名称', '当前价', '首板日期', '首板涨幅', '整理天数', '整理最低价 / 首板最低价', '整理均量 / 首板成交量', '二次启动涨幅', '操作'].map((label) => <th key={label} className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400">{label}</th>)}
                    </tr></thead>
                    <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                      {nShapeData.stocks.map((stock) => <tr key={stock.code} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                        <td className="px-4 py-2.5 text-sm font-medium text-gray-900 dark:text-white">{stock.name} <span className={stock.change_percent >= 0 ? 'text-red-600' : 'text-green-600'}>{stock.change_percent >= 0 ? '+' : ''}{stock.change_percent.toFixed(2)}%</span></td>
                        <td className="px-4 py-2.5 text-sm text-gray-900 dark:text-white">{stock.current_price.toFixed(2)}</td>
                        <td className="px-4 py-2.5 text-sm text-gray-700 dark:text-gray-300">{stock.first_limit_up_date || '-'}</td>
                        <td className="px-4 py-2.5 text-sm text-red-600 dark:text-red-400">+{stock.first_limit_up_pct.toFixed(2)}%</td>
                        <td className="px-4 py-2.5 text-sm text-gray-700 dark:text-gray-300">{stock.middle_days} 天</td>
                        <td className="px-4 py-2.5 text-sm text-gray-700 dark:text-gray-300">{stock.middle_low.toFixed(2)} / {stock.first_limit_up_low.toFixed(2)}</td>
                        <td className="px-4 py-2.5 text-sm text-gray-700 dark:text-gray-300">{stock.middle_volume_ratio.toFixed(2)}x</td>
                        <td className="px-4 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400">+{stock.second_start_pct.toFixed(2)}%</td>
                        <td className="px-4 py-2.5 text-sm">
                          <div className="flex items-center gap-2">
                            <Link to={`/stock/${stock.code}`} className="inline-flex items-center px-3 py-1 text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700">详情</Link>
                            <button onClick={() => handleAddWatchlist(stock.code, stock.name)} disabled={addingMap[stock.code] || addedMap[stock.code]} className="inline-flex items-center px-3 py-1 text-sm font-medium rounded-md text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50">{addedMap[stock.code] ? '已加入' : addingMap[stock.code] ? '加入中' : '加入自选'}</button>
                          </div>
                        </td>
                      </tr>)}
                    </tbody>
                  </table>
                </div>
              </div>
            )
      )}

      {/* 二板分歧策略 - 股票列表 */}
      {isStrongStocks && (
        isLoading || error || !data?.stocks.length ? (
          <StrategyStatus loading={isLoading} error={error} retry={refetch} />
        ) : mobile ? (
          <MobileResults rows={data.stocks} {...actions} metricName="评分" metric={s => s.score} streak={s => s.consecutive_days}
            quote={s => s.current_price}
            facts={s => [
              ['评分', s.score], ['建议', s.score >= 80 ? '重点关注' : s.score >= 60 ? '可关注' : s.score >= 40 ? '一般' : '回避'],
              ['板块', s.sector_name || s.industry || '—'], ['强度', s.strength_type],
              ['T-1 封板', formatLimitTime(s.t1_limit_time)], ['T-2 封板', formatLimitTime(s.t2_limit_time)],
              ['250 日振幅', s.amplitude_250 == null ? '—' : s.amplitude_250 + '×'],
              ['60 日平台', s.breakout_60 == null ? '—' : s.breakout_60 ? '已突破' : '未突破'],
            ]} />
        ) : (
          <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden shadow">
            <p className="px-3 pt-3 mb-2 text-xs text-gray-500 dark:text-gray-400 lg:hidden">左右滑动表格，查看完整信息</p>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="可横向滚动的数据表格">
              <table className="min-w-full whitespace-nowrap divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th className="px-4 py-2.5 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">建议</th>
                    <th className="px-4 py-2.5 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">评分</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">名称</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">所属板块</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">T-1/T-2</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">强度类型</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">250日振幅</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">突60日平台</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">当前价</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">操作</th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {data.stocks.map((stock) => {
                    const scoreColor = stock.score >= 80 ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' : stock.score >= 60 ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400' : stock.score >= 40 ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400';
                    const scoreLabel = stock.score >= 80 ? '重点关注' : stock.score >= 60 ? '可关注' : stock.score >= 40 ? '一般' : '回避';
                    return (
                    <tr key={stock.code} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                      <td className="px-4 py-2.5 text-center">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${scoreColor}`}>
                          {scoreLabel}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-center text-sm font-bold tabular-nums text-gray-900 dark:text-white">
                        {stock.score}
                      </td>
                      <td className="min-w-[150px] px-4 py-2.5 text-sm text-gray-900 dark:text-white">
                        <div className="flex items-center gap-2 whitespace-nowrap font-medium">
                          <span>{stock.name}</span>
                          <span className={`text-xs font-semibold ${stock.change_percent == null ? 'text-gray-400 dark:text-gray-500' : stock.change_percent >= 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`}>
                            {stock.change_percent != null ? `${stock.change_percent >= 0 ? '+' : ''}${stock.change_percent.toFixed(2)}%` : '-'}
                          </span>
                          {stock.consecutive_days > 0 && (
                            <span className={`ml-2 inline-flex items-center rounded-full px-2 py-0.5 align-middle text-xs font-bold ${continuousBadgeClass(stock.consecutive_days)}`}>
                              {stock.consecutive_days}连板
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{stock.sector_name || stock.industry || '-'}</td>
                      <td className="px-4 py-2.5 text-sm">
                        <div className="whitespace-nowrap text-gray-600 dark:text-gray-300">
                          {formatLimitTime(stock.t1_limit_time)} / {formatLimitTime(stock.t2_limit_time)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm">
                        {stock.strength_type ? (
                          <span className={`px-2 py-1 text-xs font-semibold rounded-full ${stock.strength_type === 'T字缩量' ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400' : stock.strength_type === 'T字板' ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400' : stock.strength_type === '缩量板' ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400'}`}>
                            {stock.strength_type}
                          </span>
                        ) : '-'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                        {stock.amplitude_250 != null ? (<span className={stock.amplitude_250 >= 2.0 ? 'text-orange-500 font-medium' : ''}>{stock.amplitude_250}x</span>) : '-'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm">
                        {stock.breakout_60 === null ? '-' : stock.breakout_60 ? (
                          <span className="px-2 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400">✓ 已突破</span>
                        ) : (
                          <span className="px-2 py-1 text-xs font-semibold rounded-full bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400">未突破</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">
                        {stock.current_price ? `${stock.current_price.toFixed(2)}` : '-'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm">
                        <div className="flex items-center gap-2">
                          <Link to={`/stock/${stock.code}`} className="inline-flex items-center px-3 py-1 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 transition-colors">详情</Link>
                          <button onClick={() => handleAddWatchlist(stock.code, stock.name)} disabled={addingMap[stock.code] || addedMap[stock.code]} className="inline-flex items-center px-3 py-1 border border-transparent text-sm font-medium rounded-md text-white bg-emerald-600 hover:bg-emerald-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                            {addedMap[stock.code] ? '已加入' : addingMap[stock.code] ? '加入中' : '加入自选'}
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* 九九归一 - 股票列表 */}
      {isNineTurn && (
        nineLoading || nineError || !nineData?.stocks.length ? (
          <StrategyStatus loading={nineLoading} error={nineError} retry={nineRefetch} />
        ) : mobile ? (
          <MobileResults rows={nineData.stocks} {...actions} metricName="评分" metric={s => s.score}
            quote={s => s.current_price}
            facts={s => [
              ['评分', s.score], ['建议', s.score_label],
              ['信号', s.direction_label + ' ' + s.td_count + '/9'], ['MA5', price(s.ma5)],
            ]} />
        ) : (
          <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden shadow">
            <p className="px-3 pt-3 mb-2 text-xs text-gray-500 dark:text-gray-400 lg:hidden">左右滑动表格，查看完整信息</p>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="九九归一数据表格">
              <table className="min-w-full whitespace-nowrap divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th className="px-4 py-2.5 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">建议</th>
                    <th className="px-4 py-2.5 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">评分</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">名称</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">信号</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">当前价</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">MA5</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">操作</th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {nineData.stocks.map((stock) => (
                    <tr key={stock.code} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                      <td className="px-4 py-2.5 text-center">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${stock.score >= 90 ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400' : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'}`}>
                          {stock.score_label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-center text-sm font-bold tabular-nums text-gray-900 dark:text-white">
                        {stock.score}
                      </td>
                      <td className="min-w-[150px] px-4 py-2.5 text-sm text-gray-900 dark:text-white">
                        <div className="flex items-center gap-2 whitespace-nowrap font-medium">
                          <span>{stock.name}</span>
                          <span className={`text-xs font-semibold ${stock.change_percent == null ? 'text-gray-400 dark:text-gray-500' : stock.change_percent >= 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`}>
                            {stock.change_percent != null ? `${stock.change_percent >= 0 ? '+' : ''}${stock.change_percent.toFixed(2)}%` : '-'}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm">
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          stock.direction === 'buy'
                            ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400'
                            : 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400'
                        }`}>
                          {stock.direction_label} {stock.td_count}/9
                        </span>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">
                        {stock.current_price ? `${stock.current_price.toFixed(2)}` : '-'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm">
                        {stock.ma5 != null ? (
                          <span className={stock.current_price != null && stock.current_price >= stock.ma5 ? 'text-red-600 dark:text-red-400 font-medium' : 'text-green-600 dark:text-green-400 font-medium'}>
                            {stock.ma5.toFixed(2)}
                          </span>
                        ) : '-'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-sm">
                        <div className="flex items-center gap-2">
                          <Link to={`/stock/${stock.code}`} className="inline-flex items-center px-3 py-1 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 transition-colors">详情</Link>
                          <button onClick={() => handleAddWatchlist(stock.code, stock.name)} disabled={addingMap[stock.code] || addedMap[stock.code]} className="inline-flex items-center px-3 py-1 border border-transparent text-sm font-medium rounded-md text-white bg-emerald-600 hover:bg-emerald-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                            {addedMap[stock.code] ? '已加入' : addingMap[stock.code] ? '加入中' : '加入自选'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* 趋势跟踪 - 股票列表 */}
      {isTrend && (
        trendLoading || trendError || !trendData?.stocks.length ? (
          <StrategyStatus loading={trendLoading} error={trendError} retry={trendRefetch} />
        ) : mobile ? (
          <MobileResults rows={trendData.stocks} {...actions} metricName="评分" metric={s => s.score}
            quote={s => s.current_price}
            facts={s => [
              ['评分', s.score], ['建议', s.score >= 75 ? '强趋势' : s.score >= 55 ? '可关注' : '一般'],
              ['MA20五日涨幅', percent(s.ma20_slope)], ['股价偏离MA20', price(s.pullback_pct) + '%'],
            ]} />
        ) : (
          <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden shadow">
            <p className="px-3 pt-3 mb-2 text-xs text-gray-500 dark:text-gray-400 lg:hidden">左右滑动表格，查看完整信息</p>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="趋势跟踪数据表格">
              <table className="min-w-full whitespace-nowrap divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th className="px-4 py-2.5 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">建议</th>
                    <th className="px-4 py-2.5 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">评分</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">名称</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">当前价</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">MA20五日涨幅</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">股价偏离MA20</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">MACD</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">操作</th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {trendData.stocks.map((stock) => {
                    const sc = stock.score >= 75 ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' : stock.score >= 55 ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400' : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400';
                    const sl = stock.score >= 75 ? '强趋势' : stock.score >= 55 ? '可关注' : '一般';
                    return (
                    <tr key={stock.code} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                      <td className="px-4 py-2.5 text-center">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${sc}`}>{sl}</span>
                      </td>
                      <td className="px-4 py-2.5 text-center text-sm font-bold tabular-nums text-gray-900 dark:text-white">
                        {stock.score}
                      </td>
                      <td className="min-w-[150px] px-4 py-2.5 text-sm text-gray-900 dark:text-white">
                        <div className="flex items-center gap-2 whitespace-nowrap font-medium">
                          <span>{stock.name}</span>
                          <span className={`text-xs font-semibold ${stock.change_percent >= 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`}>
                            {stock.change_percent >= 0 ? '+' : ''}{stock.change_percent.toFixed(2)}%
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-sm font-medium text-gray-900 dark:text-white">{stock.current_price.toFixed(2)}</td>
                      <td className="px-4 py-2.5 text-sm text-red-600 dark:text-red-400 font-medium">+{stock.ma20_slope.toFixed(2)}%</td>
                      <td className="px-4 py-2.5 text-sm text-gray-900 dark:text-white">{stock.pullback_pct.toFixed(1)}%</td>
                      <td className="px-4 py-2.5 text-sm">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${stock.macd_ok ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'}`}>
                          {stock.macd_ok ? 'DIF>DEA>0' : '未确认'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-sm">
                        <div className="flex items-center gap-2">
                          <Link to={`/stock/${stock.code}`} className="inline-flex items-center px-3 py-1 text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700">详情</Link>
                          <button onClick={() => handleAddWatchlist(stock.code, stock.name)} disabled={addingMap[stock.code] || addedMap[stock.code]} className="inline-flex items-center px-3 py-1 text-sm font-medium rounded-md text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50">
                            {addedMap[stock.code] ? '已加入' : addingMap[stock.code] ? '加入中' : '加入自选'}
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* 突破策略 - 股票列表 */}
      {isBreakout && (
        breakoutLoading || breakoutError || !breakoutData?.stocks.length ? (
          <StrategyStatus loading={breakoutLoading} error={breakoutError} retry={breakoutRefetch} />
        ) : mobile ? (
          <MobileResults rows={breakoutData.stocks} {...actions} metricName="评分" metric={s => s.score}
            quote={s => s.current_price}
            facts={s => [
              ['评分', s.score], ['建议', s.score >= 75 ? '强突破' : s.score >= 55 ? '可关注' : '一般'],
              ['平台高点', price(s.platform_high)], ['平台低点', price(s.platform_low)],
              ['突破幅度', percent(s.breakout_pct)], ['放量倍数', price(s.vol_surge) + '×'],
            ]} />
        ) : (
          <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden shadow">
            <p className="px-3 pt-3 mb-2 text-xs text-gray-500 dark:text-gray-400 lg:hidden">左右滑动表格，查看完整信息</p>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="突破策略数据表格">
              <table className="min-w-full whitespace-nowrap divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th className="px-4 py-2.5 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">建议</th>
                    <th className="px-4 py-2.5 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">评分</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">名称</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">当前价</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">平台上沿</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">突破幅度</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">放量倍数</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">操作</th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                  {breakoutData.stocks.map((stock) => {
                    const sc = stock.score >= 75 ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' : stock.score >= 55 ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400' : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400';
                    const sl = stock.score >= 75 ? '强突破' : stock.score >= 55 ? '可关注' : '一般';
                    return (
                    <tr key={stock.code} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                      <td className="px-4 py-2.5 text-center">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${sc}`}>{sl}</span>
                      </td>
                      <td className="px-4 py-2.5 text-center text-sm font-bold tabular-nums text-gray-900 dark:text-white">
                        {stock.score}
                      </td>
                      <td className="min-w-[150px] px-4 py-2.5 text-sm text-gray-900 dark:text-white">
                        <div className="flex items-center gap-2 whitespace-nowrap font-medium">
                          <span>{stock.name}</span>
                          <span className={`text-xs font-semibold ${stock.change_percent >= 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`}>
                            {stock.change_percent >= 0 ? '+' : ''}{stock.change_percent.toFixed(2)}%
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-sm font-medium text-gray-900 dark:text-white">{stock.current_price.toFixed(2)}</td>
                      <td className="px-4 py-2.5 text-sm text-gray-500 dark:text-gray-400">{stock.platform_high.toFixed(2)}</td>
                      <td className="px-4 py-2.5 text-sm font-medium text-red-600 dark:text-red-400">+{stock.breakout_pct.toFixed(2)}%</td>
                      <td className="px-4 py-2.5 text-sm">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${stock.vol_surge >= 2 ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' : 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400'}`}>
                          {stock.vol_surge.toFixed(1)}x
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-sm">
                        <div className="flex items-center gap-2">
                          <Link to={`/stock/${stock.code}`} className="inline-flex items-center px-3 py-1 text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700">详情</Link>
                          <button onClick={() => handleAddWatchlist(stock.code, stock.name)} disabled={addingMap[stock.code] || addedMap[stock.code]} className="inline-flex items-center px-3 py-1 text-sm font-medium rounded-md text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50">
                            {addedMap[stock.code] ? '已加入' : addingMap[stock.code] ? '加入中' : '加入自选'}
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}
    </div>
  );
}

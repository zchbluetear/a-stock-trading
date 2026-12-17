import { useQuery } from '@tanstack/react-query';
import { stockAPI, type StockComprehensive } from '../services/api';
import { marketRefresh } from '../utils/marketRefresh';
import LoadingSpinner from './LoadingSpinner';

const INDICATOR_REFRESH_MS = 5 * 60_000;

export function useStockDetails(code: string) {
  return useQuery({
    queryKey: ['comprehensive', code],
    queryFn: () => stockAPI.getComprehensive(code),
    enabled: !!code,
    staleTime: INDICATOR_REFRESH_MS,
    refetchInterval: ({ state }) => {
      if (state.fetchStatus !== 'idle') return false;
      // 重新打开弹层时沿用上次刷新时间，避免从打开时再等五分钟。
      const lastUpdate = Math.max(state.dataUpdatedAt, state.errorUpdatedAt);
      const remaining = lastUpdate + INDICATOR_REFRESH_MS - Date.now();
      return marketRefresh(remaining > 0 ? remaining : INDICATOR_REFRESH_MS);
    },
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
  });
}

type Metric = [label: string, value: unknown, unit?: string];

function ma120(daily: StockComprehensive['daily']) {
  if (!daily || daily.length < 120) return null;
  let total = 0;
  for (const { close } of daily.slice(-120)) {
    if (typeof close !== 'number' || !Number.isFinite(close)) return null;
    total += close;
  }
  return total / 120;
}

function MetricGrid({ items }: { items: Metric[] }) {
  return <dl className="stock-metrics-grid grid grid-cols-2 gap-4 md:grid-cols-4">
    {items.map(([label, value, unit = '']) => (
      <div key={label}>
        <dt className="text-sm text-gray-500 dark:text-gray-400">{label}</dt>
        <dd className="text-lg font-semibold text-gray-900 dark:text-white">
          {typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) + unit : '—'}
        </dd>
      </div>
    ))}
  </dl>;
}

export function StockMetrics({ details, technicalOnly = false }: {
  details: ReturnType<typeof useStockDetails>;
  technicalOnly?: boolean;
}) {
  const { data, isLoading, isError, refetch, isFetching } = details;
  const indicators = data?.indicators;
  const company = data?.fundamental;
  const ma = indicators?.MA;
  // 弹层固定每行三个指标，缺值时保留位置，避免不同股票之间错列。
  const technical: Metric[] = technicalOnly ? [
    ['MA5', ma?.MA5], ['MA10', ma?.MA10], ['MA20', ma?.MA20],
    ['MA30', ma?.MA30], ['MA60', ma?.MA60], ['MA120', ma?.MA120 ?? ma120(data?.daily)],
  ] : Object.entries(ma ?? {}).sort(([a], [b]) => Number(a.slice(2)) - Number(b.slice(2)));
  if (technicalOnly || indicators?.RSI != null) technical.push(['RSI', indicators?.RSI]);
  if (technicalOnly || indicators?.MACD) technical.push(['MACD DIF', indicators?.MACD?.DIF], ['MACD DEA', indicators?.MACD?.DEA]);
  if (technicalOnly || indicators?.KDJ) technical.push(['KDJ K', indicators?.KDJ?.K], ['KDJ D', indicators?.KDJ?.D], ['KDJ J', indicators?.KDJ?.J]);
  const hasTechnical = technical.some(([, value]) => Number.isFinite(value));
  const fundamental: Metric[] = [
    ['市盈率(PE)', company?.pe], ['市净率(PB)', company?.pb],
    ['净资产收益率(ROE)', company?.roe, '%'], ['每股收益(EPS)', company?.eps],
  ];
  const hasFundamental = fundamental.some(([, value]) => Number.isFinite(value));
  const empty = !hasTechnical && (technicalOnly || !hasFundamental);
  const section = technicalOnly ? '' : 'bg-white dark:bg-gray-800 rounded-lg shadow p-4 sm:p-6';
  const heading = technicalOnly ? 'stock-metrics-heading' : 'text-xl font-semibold mb-4 text-gray-900 dark:text-white';
  const label = technicalOnly ? '技术指标' : '个股详情';

  if (isLoading) return <div role="status" className={technicalOnly ? 'stock-metrics-status' : 'py-12 text-center text-sm text-gray-500 dark:text-gray-400'}>
    <LoadingSpinner size={technicalOnly ? 'small' : 'medium'} />
    正在加载{label}…
  </div>;

  return <>
    {(empty || isError) && <div role="status" className={technicalOnly ? 'stock-metrics-status' : 'py-12 text-center text-gray-500 dark:text-gray-400'}>
      {isError ? (empty ? label + '加载失败' : '更新失败，显示上次数据') : '暂无' + label}
      <button type="button" className="ml-2 min-h-11 text-blue-600 dark:text-blue-400"
        disabled={isFetching} onClick={() => refetch()}>{isFetching ? '加载中…' : '重新加载'}</button>
    </div>}
    {!empty && <>
      <section className={section}>
        <h2 className={heading}>技术指标</h2>
        {hasTechnical ? <MetricGrid items={technical} /> : <p className="m-sub">暂无技术指标</p>}
      </section>
      {!technicalOnly && <section className={section}>
        <h2 className={heading}>基本面数据</h2>
        {hasFundamental ? <MetricGrid items={fundamental} /> : <p className="m-sub">暂无基本面数据</p>}
      </section>}
    </>}
  </>;
}

export function SheetStockMetrics({ code }: { code: string }) {
  const details = useStockDetails(code);
  return <div className="stock-sheet-metrics"><StockMetrics details={details} technicalOnly /></div>;
}

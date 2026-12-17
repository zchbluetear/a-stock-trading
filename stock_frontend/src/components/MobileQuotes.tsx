import { memo, useId, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { stockAPI, type StockRealtime } from '../services/api';
import BottomSheet from './BottomSheet';
import { marketRefresh } from '../utils/marketRefresh';

export function price(n?: number | null) {
  return n != null && Number.isFinite(n) ? n.toFixed(2) : '—';
}
export function percent(n?: number | null) {
  return n != null && Number.isFinite(n) ? (n > 0 ? '+' : '') + n.toFixed(2) + '%' : '—';
}
export function tone(n?: number | null) {
  return !n ? '' : n > 0 ? 'm-rise' : 'm-fall';
}
export function money(amount?: number | null) {
  if (amount == null || !Number.isFinite(amount)) return '—';
  if (amount >= 1e12) return (amount / 1e12).toFixed(2) + ' 万亿';
  return amount >= 1e8 ? (amount / 1e8).toFixed(2) + ' 亿' : (amount / 1e4).toFixed(1) + ' 万';
}

export function useQuote(code: string, enabled = true) {
  return useQuery({
    queryKey: ['realtime', code], queryFn: () => stockAPI.getRealtime(code),
    enabled, staleTime: 5000, refetchInterval: () => marketRefresh(5000), refetchOnWindowFocus: true,
  });
}

export const Sparkline = memo(function Sparkline({ values, reference, label }: {
  values: (number | null)[]; reference?: number; label: string;
}) {
  const id = useId().replace(/:/g, '');
  const points = values.filter((n): n is number => n != null && Number.isFinite(n));
  if (!points.length) return <span className="m-no-line" aria-label="暂无走势">—</span>;
  const baseline = reference != null && reference > 0 ? reference : undefined;
  const limits = baseline != null ? [...points, baseline] : points;
  const low = Math.min(...limits);
  const range = Math.max(...limits) - low;
  const y = (n: number) => range ? 56 - (n - low) / range * 52 : 30;
  // Keep each minute in its original position and break the line at missing prices.
  const segments: { start: string; path: string }[] = [];
  let segment: typeof segments[number] | undefined;
  values.forEach((n, i) => {
    if (n == null || !Number.isFinite(n)) { segment = undefined; return; }
    const x = (i * 240 / Math.max(1, values.length - 1)).toFixed(2);
    const xy = x + ' ' + y(n).toFixed(2);
    if (segment) {
      segment.path += 'L' + xy;
    } else {
      segment = { start: x, path: 'M' + xy + 'h0' };
      segments.push(segment);
    }
  });
  const line = segments.map(s => s.path).join('');
  const area = segments.map(s => s.path + 'V60H' + s.start + 'Z').join('');
  return <svg className="m-spark" viewBox="0 0 240 60" preserveAspectRatio="none" role="img" aria-label={label}>
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop stopColor="currentColor" stopOpacity=".22" /><stop offset="1" stopColor="currentColor" stopOpacity=".01" />
    </linearGradient></defs>
    {baseline != null && <path d={'M0 ' + y(baseline) + 'H240'} stroke="currentColor" opacity=".34" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
    <path d={area} fill={'url(#' + id + ')'} />
    <path d={line} stroke="currentColor" fill="none" strokeWidth="1.7" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
});

export function Intraday({ code, quote, visible = true, details = false }: {
  code: string; quote?: StockRealtime; visible?: boolean; details?: boolean;
}) {
  const date = quote?.date ?? '';
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['intraday-closes', code, date],
    queryFn: ({ signal }) => stockAPI.getIntradayCloses(code, date, signal),
    enabled: visible && Boolean(date), staleTime: 60000, retry: false,
    refetchInterval: () => marketRefresh(60000), refetchOnWindowFocus: true,
  });
  const graph = isLoading ? <span className="m-pulse" /> :
    <Sparkline values={data?.data ?? []} reference={quote?.yesterday_close}
      label={`当日分时，每分钟收盘价，共 ${data?.count ?? 0} 个点${isError ? '，更新失败' : ''}`} />;
  if (!details) return graph;
  return <>
    <div className={'m-chart ' + tone(quote?.change_percent)}>{graph}</div>
    <div className="m-between m-sub">
      <span>1 分钟分时{data && ` · ${data.count} 个点`}{isError && data && ' · 上次更新'}</span>
      {isError && <button className="m-link" onClick={() => refetch()}>重试</button>}
    </div>
  </>;
}

export function useVisibleRow() {
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(!('IntersectionObserver' in window));
  useEffect(() => {
    if (!ref.current || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, visible };
}

export function QuoteHeading({ value, change, difference }: {
  value?: number | null; change?: number | null; difference?: number;
}) {
  return <div className={'m-between m-quote-heading ' + tone(change)}>
    <strong>{price(value)}</strong>
    <b className="flex flex-wrap justify-end items-baseline gap-x-3">
      {difference != null && <span className="text-base"><span className="sr-only">涨跌额</span>
        {difference > 0 ? '+' : ''}{price(difference)}
      </span>}
      {percent(change)}
    </b>
  </div>;
}

function TurnoverRate({ code, quote }: { code: string; quote: StockRealtime }) {
  const { data: shares, isLoading } = useQuery({
    queryKey: ['circulating-shares', code, quote.date],
    queryFn: ({ signal }) => stockAPI.getCirculatingShares(code, signal),
    enabled: quote.turnover_rate == null && Number.isFinite(quote.volume),
    staleTime: 30 * 60_000,
    retry: false,
  });
  const rate = quote.turnover_rate ?? (shares && Number.isFinite(quote.volume) ? quote.volume / shares * 100 : null);
  if (isLoading) return '…';
  return rate != null && Number.isFinite(rate) ? rate.toFixed(2) + '%' : '—';
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="m-facts">{items.map(([label,value]) =>
    <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}

export function QuoteSheet({ title, code, quote, close, children, showDetails }: {
  title: string; code: string; quote?: StockRealtime; close: () => void; children?: ReactNode; showDetails?: boolean;
}) {
  // 指数代码带交易所前缀，不能用其数字部分查询个股股本。
  const isStock = /^\d{6}$/.test(code);
  const difference = quote?.current_price != null && quote.yesterday_close != null
    ? quote.current_price - quote.yesterday_close : undefined;
  return <BottomSheet title={title} onClose={close} className={showDetails ? 'stock-sheet' : undefined}>
    {!isStock && <div className="m-sub">{code}　{quote ? [quote.date, quote.time].join(' ') : '行情暂不可用'}</div>}
    {isStock && !quote && <div className="m-sub">行情暂不可用</div>}
    <QuoteHeading value={quote?.current_price} change={quote?.change_percent} difference={isStock ? difference : undefined} />
    {quote && <>
      <Intraday code={code} quote={quote} details />
      <Facts items={[
        ['今开', price(quote.open)], ['昨收', price(quote.yesterday_close)],
        ['最高', price(quote.high)], ['最低', price(quote.low)],
        isStock ? ['换手率', <TurnoverRate code={code} quote={quote} />] : ['涨跌', price(difference)],
        ['成交额', money(quote.amount)],
      ]} />
    </>}
    {children}
  </BottomSheet>;
}

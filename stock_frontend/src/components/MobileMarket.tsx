import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { stockAPI } from '../services/api';
import SentimentPanel from './SentimentPanel';
import { Intraday, money, percent, price, QuoteSheet, Sparkline, tone, useQuote } from './MobileQuotes';
import MobileWatchlist from './MobileWatchlist';
import HotSectors from './HotSectors';
import { Arrow } from './MobileNavigation';
import BottomSheet from './BottomSheet';

function useSentiment() {
  return useQuery({
    queryKey: ['marketSentiment', true], queryFn: () => stockAPI.getMarketSentiment(30, true),
    staleTime: 300000, refetchInterval: 300000,
  });
}

function MoodCard() {
  const [open, setOpen] = useState(false);
  const { data, isLoading, refetch } = useSentiment();
  const history = data?.history.filter(point => !point.placeholder) ?? [];
  const latest = history.at(-1);
  return <>
    <button type="button" className="m-card m-mood" disabled={isLoading}
      onClick={() => latest ? setOpen(true) : refetch()}>
      <span className="m-section"><b>市场情绪</b>
        <span>{latest ? history.length + ' 个有效交易日' : isLoading ? '读取中…' : '点按重试'}<Arrow /></span>
      </span>
      <span className="m-mood-body">
        {latest ? <>
          <span><strong>{latest.smooth_score.toFixed(1)}</strong>
            <span className="m-sub">{latest.level.split('/')[0]}</span>
          </span>
          <Sparkline label="历史市场情绪趋势" values={history.map(p => p.smooth_score)} />
        </> : <span className="m-sub">{isLoading ? '正在汇总市场数据…' : '暂无有效情绪数据'}</span>}
      </span>
    </button>
    {open && <BottomSheet title="市场情绪" onClose={() => setOpen(false)}><SentimentPanel compact /></BottomSheet>}
  </>;
}

export default function MobileMarket() {
  const [open, setOpen] = useState<number | null>(null);
  const indices = [
    { code: 'sh000001', title: '上证指数', query: useQuote('sh000001') },
    { code: 'sz399001', title: '深证成指', query: useQuote('sz399001') },
    { code: 'sz399006', title: '创业板指', query: useQuote('sz399006') },
  ];
  const { data: sentiment } = useSentiment();
  const [sh, sz] = indices.map(i => i.query.data);
  const total = sh?.amount != null && sz?.amount != null && sh.date === sz.date ? sh.amount + sz.amount : null;
  const stats = sentiment?.history.at(-1);
  const metrics = stats && !stats.placeholder ? sentiment?.summary?.metrics : undefined;
  const selected = open === null ? null : indices[open];
  return <div className="m-stack">
    <section className="m-card" aria-label="市场指数">
      <div className="m-indices">
        {indices.map(({code,title,query}, i) => {
          const q = query.data;
          return <button key={code} onClick={() => q ? setOpen(i) : query.refetch()} disabled={query.isLoading}>
            <span>{title}</span>
            {q ? <span className={tone(q.change_percent)}>
              <strong>{price(q.current_price)}</strong>
              <b>{percent(q.change_percent)}</b>
              <span className="m-index-line"><Intraday code={code} quote={q} /></span>
            </span> : query.isLoading ? <span className="m-pulse" /> : <span className="m-sub">点按重试</span>}
          </button>;
        })}
      </div>
      <div className="m-band">
        <span>成交额 <b>{money(total)}</b></span>
        <span>涨停 <b className="m-rise">{metrics?.limit_up_count ?? '—'}</b></span>
        <span>跌停 <b className="m-fall">{metrics?.limit_down_count ?? '—'}</b></span>
      </div>
      {indices.some(i => i.query.isError) && <div className="m-stamp" role="status">部分行情更新失败</div>}
    </section>
    <MoodCard />
    <HotSectors />
    <MobileWatchlist preview />
    {selected && <QuoteSheet title={selected.title} code={selected.code} quote={selected.query.data} close={() => setOpen(null)} />}
  </div>;
}

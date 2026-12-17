import { useState, useEffect, type ReactNode } from 'react';
import { useWatchlistStore } from '../store/watchlistStore';
import BottomSheet from './BottomSheet';
import { continuousBadgeClass } from '../utils/continuousBadge';
import { Facts, percent, price, QuoteHeading, tone } from './MobileQuotes';

interface Candidate {
  code: string;
  name: string;
  change_percent: number | null;
}
interface ResultProps<T extends Candidate> {
  rows: T[];
  metricName: string;
  metric: (row: T) => ReactNode;
  streak?: (row: T) => number;
  limitUp?: (row: T) => { days: number; industry: string; star: ReactNode };
  quote: (row: T) => number | null;
  facts: (row: T) => [string, ReactNode][];
  adding: Record<string, boolean>;
  added?: Record<string, boolean>;
  onAdd: (code: string, name: string) => void;
  selected?: string[];
  toggle?: (code: string) => void;
}

export default function MobileResults<T extends Candidate>({
  rows, metricName, metric, streak, limitUp, quote, facts, adding, added, onAdd, selected, toggle,
}: ResultProps<T>) {
  const [activeCode, setActiveCode] = useState<string>();
  const [selecting, setSelecting] = useState(Boolean(selected?.length));
  const active = rows.find(row => row.code === activeCode);
  const { items, fetchWatchlist } = useWatchlistStore();
  const hasListActions = Boolean(limitUp);
  useEffect(() => { if (!hasListActions) fetchWatchlist(); }, [fetchWatchlist, hasListActions]);
  const saved = active && (added?.[active.code] || items.some(i => i.code === active.code));
  return <div className="m-stack">
    <section className={streak ? 'm-card m-list m-results has-streak' : 'm-card m-list m-results'}>
      {toggle && <div className="m-section">
        <span>{selected?.length ? '已选 ' + selected.length + ' 只' : '共 ' + rows.length + ' 只'}</span>
        {selected?.length ? <button className="m-link" onClick={() => selected.forEach(toggle)}>清空</button> : null}
        <button className="m-link" onClick={() => setSelecting(!selecting)}>{selecting ? '完成' : '多选'}</button>
      </div>}
      {limitUp ? <div className="limit-row limit-labels">
        <div className="limit-info"><span>股票</span><span>连板 / 封板</span><span>行业</span><span>现价</span></div>
        <span>{selecting ? '选择' : '自选'}</span>
      </div> : <div className="m-labels">
        <span>名称 / 代码</span>
        <span className="text-center">{selecting ? '选择' : metricName}</span><span>现价</span><span>涨跌幅</span>
      </div>}
      {rows.map(row => {
        const checked = selected?.includes(row.code) ?? false;
        if (limitUp) {
          const { days, industry, star } = limitUp(row);
          const info = (
            <>
              <span className="m-name"><b>{row.name}</b><small>{row.code}</small></span>
              <span>
                <b className={'limit-streak ' + continuousBadgeClass(days)}>
                  {days > 1 ? days + '连板' : days === 1 ? '首板' : '—'}
                </b>
                <small>{metric(row)}</small>
              </span>
              <span className="limit-industry">{industry || '—'}</span>
              <b className={'m-price limit-values ' + tone(row.change_percent)}>{price(quote(row))}</b>
            </>
          );
          return <div key={row.code} className="limit-row">
            {selecting && toggle ? (
              <button type="button" className="limit-info" aria-pressed={checked} onClick={() => toggle(row.code)}>
                {info}
                <span className="m-check">{checked ? '✓' : ''}</span>
              </button>
            ) : (
              <><div className="limit-info">{info}</div>{star}</>
            )}
          </div>;
        }
        const days = streak?.(row) ?? 0;
        return <button key={row.code} className="m-stock" type="button"
          aria-pressed={selecting ? checked : undefined} aria-haspopup={selecting ? undefined : 'dialog'}
          onClick={() => selecting && toggle ? toggle(row.code) : setActiveCode(row.code)}>
          <span className="m-name">
            <b>{row.name}
              {days > 0 && <span className={'stock-streak ' + continuousBadgeClass(days)}>{days}连板</span>}
            </b>
            <small>{row.code}</small>
          </span>
          {selecting ? <span className="m-check">{checked ? '✓' : ''}</span> : <span className="m-metric">{metric(row)}</span>}
          <span className="m-price">{price(quote(row))}</span>
          <span className={'m-change ' + tone(row.change_percent)}>{percent(row.change_percent)}</span>
        </button>;
      })}
    </section>
    {active && <BottomSheet title={active.name} onClose={() => setActiveCode(undefined)}>
      <p className="m-sub">{active.code}</p>
      <QuoteHeading value={quote(active)} change={active.change_percent} />
      <Facts items={facts(active)} />
      <div className="m-actions">
        <button className="m-primary" disabled={saved || adding[active.code]} onClick={() => onAdd(active.code, active.name)}>
          {saved ? '已加入自选' : adding[active.code] ? '加入中…' : '加入自选'}
        </button>
      </div>
    </BottomSheet>}
  </div>;
}

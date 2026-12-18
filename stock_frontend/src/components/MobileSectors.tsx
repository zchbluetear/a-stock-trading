import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Sort, useSectorBoard } from '../pages/useSectorBoard';
import type { SectorPoint, SectorResearchData, SectorRow } from '../services/sectorResearch';
import BottomSheet from './BottomSheet';
import LoadingSpinner from './LoadingSpinner';
import StrategyRefreshButton from './StrategyRefreshButton';
import './MobileSectors.css';

type Board = ReturnType<typeof useSectorBoard>;
const shortDate = (day: string) => day.slice(5).replace('-', '/');
const band = (n: number | null) => !n ? '' : n <= 3 ? 'gold' : n <= 6 ? 'purple' : 'cyan';
const rankText = (p: SectorPoint) => !p.complete ? '数据不全' : p.rank ? '第 ' + p.rank + ' 名' : '未上榜';

function SectorFilters({ board, close }: { board: Board; close: () => void }) {
  const [search, setSearch] = useState(board.search);
  const [period, setPeriod] = useState(board.window);
  const data = board.query.data;
  return <BottomSheet title="筛选板块" className="switch-editor sb-filters" onClose={close}>
    <form onSubmit={e => {
      e.preventDefault();
      board.setWindow(period);
      board.setSearch(search.trim());
      close();
      window.scrollTo(0, 0);
    }}>
      <label>搜索板块
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="板块名称或代码" />
      </label>
      <fieldset>
        <legend>时间范围</legend>
        <div className="m-actions mt-2">
          {[5, 10, 20].map(n => <button type="button" key={n} className="m-action"
            aria-pressed={period === n} onClick={() => setPeriod(n)}>近 {n} 日</button>)}
        </div>
      </fieldset>
      {data && <p className="m-sub">抓取于 {new Date(data.fetched_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}（北京时间）</p>}
      <div className="m-actions mt-4">
        <button className="m-action" type="button" onClick={() => { setSearch(''); setPeriod(5); }}>重置</button>
        <button className="m-primary">确定</button>
      </div>
    </form>
  </BottomSheet>;
}

function SectorHistory({ row, data, close }: { row: SectorRow; data: SectorResearchData; close: () => void }) {
  const pct = data.value_type === 'pct';
  return <BottomSheet title={row.name} className="sb-details" onClose={close}>
    <p className="m-sub">{row.code} · {data.source_name} · 截至 {data.date}</p>
    <div className="sb-summary">
      <div>上榜次数<b>{row.appearances} / {data.complete_count}</b></div>
      <div>最佳排名<b>{row.best_rank ? '第 ' + row.best_rank + ' 名' : '—'}</b></div>
      <div>连续上榜<b>{row.streak} 次</b></div>
    </div>
    <div className="sb-day m-sub"><span>日期</span><span>历史排名</span><span>{pct ? '涨幅' : '强度'}</span></div>
    {[...row.history].reverse().map(p => <div className="sb-day" key={p.date}>
      <time>{p.date}</time>
      <span data-tier={p.complete ? band(p.rank) : ''}>{rankText(p)}</span>
      <b className={pct && p.complete && p.value ? (p.value > 0 ? 'm-rise' : 'm-fall') : ''}>
        {!p.complete || p.value == null ? '—' : pct ? (p.value > 0 ? '+' : '') + p.value.toFixed(2) + '%' : p.value}
      </b>
    </div>)}
  </BottomSheet>;
}

function RankRow({ row, total, open }: { row: SectorRow; total: number; open: () => void }) {
  const delta = row.rank_change;
  return <button type="button" className="sb-grid sb-row" onClick={open} aria-haspopup="dialog">
    <span className="sb-name">
      <span className={row.rank && row.rank <= 3 ? 'sb-top' : ''}>{row.rank ?? '—'}</span>
      <span className="m-name"><b>{row.name}</b>
        <small>{row.code}{row.streak >= 3 && <span>连续{row.streak}次</span>}</small>
      </span>
    </span>
    <span className="sb-trail" aria-hidden="true">
      {row.history.map(p => <i key={p.date} data-missing={!p.complete} data-ranked={!!p.rank && p.complete}
        style={p.complete && p.rank ? { height: 30 - p.rank * 2, opacity: 1.03 - p.rank * .055 } : undefined} />)}
    </span>
    {row.is_new ? <span className="sb-new">新进</span>
      : !delta ? <span className="m-sub">{delta === 0 ? '持平' : '—'}</span>
      : <b className={delta > 0 ? 'm-rise' : 'm-fall'}>{delta > 0 ? '↑' : '↓'}{Math.abs(delta)}</b>}
    <span><b>{row.appearances}</b><span className="m-sub"> / {total}</span></span>
  </button>;
}

function Rotation({ rows, setDate, open }: {
  rows: SectorRow[]; setDate: (day: string) => void; open: (row: SectorRow) => void;
}) {
  const dates = rows[0]?.history || [];
  const head = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Keep the date bar sticky on the page while only the history columns scroll sideways.
  useLayoutEffect(() => {
    const scroller = body.current!;
    const header = head.current!;
    // Preserve the visible time range when a scrollbar appears or the phone rotates.
    let position = 1;
    let width = 0;
    const align = () => {
      width = scroller.clientWidth;
      scroller.scrollLeft = (scroller.scrollWidth - width) * position;
      header.scrollLeft = scroller.scrollLeft;
    };
    const sync = () => {
      header.scrollLeft = scroller.scrollLeft;
      const range = scroller.scrollWidth - width;
      if (range > 0 && width === scroller.clientWidth) {
        position = Math.max(0, Math.min(1, scroller.scrollLeft / range));
      }
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(scroller);
    scroller.addEventListener('scroll', sync);
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', sync);
    };
  }, [dates.length]);
  return <section className={'m-card sb-rotation' + (dates.length > 5 ? ' wide' : '')} style={{ '--days': dates.length } as CSSProperties}>
    <div className="m-section"><h2>板块轮动</h2><span>{dates.length > 5 && '左右滑动 · '}近 {dates.length} 日</span></div>
    <div className="sb-legend">
      <span data-tier="gold">1–3 名</span><span data-tier="purple">4–6 名</span>
      <span data-tier="cyan">7–10 名</span><span>— 未上榜</span>
      {dates.some(p => !p.complete) && <span>? 数据不全</span>}
    </div>
    <div className="sb-datebar" ref={head}>
      <div className="sb-heat">
        <span>板块 / 上榜</span>
        {dates.map(p => <button key={p.date} aria-label={'复盘 ' + p.date} onClick={() => setDate(p.date)}>{shortDate(p.date)}</button>)}
      </div>
    </div>
    <div className="sb-scroll" role="region" aria-label="板块轮动矩阵" ref={body}>
      {rows.map(row => <div className="sb-heat" key={row.code}>
        <button className="sb-sector" onClick={() => open(row)} aria-haspopup="dialog">
          <b>{row.name}</b><span>{row.appearances}次</span>
        </button>
        {row.history.map(p => <span key={p.date} data-tier={p.complete ? band(p.rank) : ''}
          aria-label={p.date + ' ' + rankText(p)}>{!p.complete ? '?' : p.rank ?? '—'}</span>)}
      </div>)}
    </div>
  </section>;
}

export default function MobileSectors({ board }: { board: Board }) {
  const { source, switchSource, activeDateIndex: idx, setDate, filter, setFilter, search, setSearch,
    sort, setSort, rows, heatRows, query: { data, error, isPending, refetch } } = board;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selected, setSelected] = useState('');
  const detail = data?.rows.find(row => row.code === selected);
  const refresh = async () => { await refetch(); };
  const goToDay = (day: string) => {
    setDate(day === data?.latest_date ? '' : day);
    window.scrollTo(0, 0);
  };

  return <div className="m-stack sb-page">
    <div className="sb-sticky">
      <div className="m-card m-segments" role="group" aria-label="数据来源">
        {(['kaipan', 'ths'] as const).map(key => <button key={key} aria-pressed={source === key}
          aria-current={source === key ? 'true' : undefined} onClick={() => {
            if (source !== key) { switchSource(key); window.scrollTo(0, 0); }
          }}>
          {key === 'kaipan' ? '开盘啦强度' : '同花顺涨幅'}
        </button>)}
      </div>
      <div className="sb-tools">
        <button className="m-link" aria-label="上一交易日" disabled={!data?.dates[idx + 1]} onClick={() => data && goToDay(data.dates[idx + 1])}>‹</button>
        <label className="sb-select">
          {data ? shortDate(data.date) : '日期'}
          <select aria-label="榜单日期" value={data?.date ?? ''} disabled={!data} onChange={e => goToDay(e.target.value)}>
            {data?.dates.map(day => <option key={day}>{day}</option>)}
          </select>
        </label>
        <button className="m-link" aria-label="下一交易日" disabled={idx <= 0} onClick={() => data && goToDay(data.dates[idx - 1])}>›</button>
        {idx > 0 && <button className="m-link" onClick={() => goToDay('')}>最新</button>}
        <button className="m-link sb-filter" aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>
          近{board.window}日 · 筛选
        </button>
        <StrategyRefreshButton compact onRefresh={refresh} disabled={isPending} />
      </div>
    </div>
    {error && <div className="m-card m-empty" role="alert">
      {data ? '更新失败，暂时显示上次成功的榜单' : '板块数据加载失败，请稍后重试'}
      <button className="m-link ml-2" onClick={refresh}>重试</button>
    </div>}
    {isPending && <div role="status" className="m-card m-empty flex min-h-40 flex-col items-center justify-center gap-3">
      <LoadingSpinner />正在加载板块排名…
    </div>}
    {data && <>
      {data.complete_count < data.sample_count && <p className="m-caption" role="status">部分榜单数据不全，仅统计 {data.complete_count} 期完整榜单。</p>}
      <section className="m-card sb-ranking" aria-label="板块趋势">
        <div className="sb-tabs" role="group" aria-label="榜单筛选">
          <button aria-pressed={filter !== 'persistent'} onClick={() => setFilter('today')}>板块排名</button>
          <button aria-pressed={filter === 'persistent'} onClick={() => setFilter('persistent')}>持续活跃</button>
        </div>
        <div className="m-section">
          <span role="status">共 {rows.length} 个板块{filter === 'persistent' && ' · 连续上榜 ≥ 3 次'}</span>
          <label className="sb-select">
            {{rank: '按排名', appearances: '按上榜次数', change: '按排名提升'}[sort]}
            <select aria-label="排序方式" value={sort} onChange={e => setSort(e.target.value as Sort)}>
              <option value="rank">按排名</option><option value="appearances">按上榜次数</option><option value="change">按排名提升</option>
            </select>
          </label>
        </div>
        {search && <button className="sb-search" aria-label="清除搜索" onClick={() => setSearch('')}>{search} <span className="ml-2">×</span></button>}
        <div className="sb-grid sb-labels"><span>排名 / 板块</span><span>近期轨迹</span><span>变化</span><span>上榜</span></div>
        {rows.map(row => <RankRow key={row.code} row={row} total={data.complete_count} open={() => setSelected(row.code)} />)}
        {!rows.length && <div role="status" className="m-empty flex min-h-40 flex-col items-center justify-center gap-3">
          <svg aria-hidden="true" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6M7 10h6" />
          </svg>
          {search ? '未找到匹配的板块' : filter === 'persistent' ? '暂无连续上榜 3 次的板块' : '暂无板块排名'}
        </div>}
      </section>
      {heatRows.length > 0 && <Rotation rows={heatRows} open={row => setSelected(row.code)} setDate={goToDay} />}
      {detail && <SectorHistory row={detail} data={data} close={() => setSelected('')} />}
    </>}
    {filtersOpen && <SectorFilters board={board} close={() => setFiltersOpen(false)} />}
  </div>;
}

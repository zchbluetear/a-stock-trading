import { useState } from 'react';
import { byAppearances, useSectorResearch, type SectorResearchData, type SectorRow } from '../services/sectorResearch';
import BottomSheet from './BottomSheet';
import { Arrow } from './MobileNavigation';
import './HotSectors.css';

const shortDate = (date: string) => date.slice(5).replace('-', '/');
const rankBand = (rank: number | null) => !rank ? '' : rank <= 3 ? 'hot' : rank <= 6 ? 'warm' : 'cool';

function FiveDayRanking({ rows, data }: { rows: SectorRow[]; data: SectorResearchData }) {
  const [selected, setSelected] = useState('');
  const days = rows[0]?.history.map(point => point.date) ?? [];
  return <>
    <div className="m-sub">{data.source_name} · 按上榜次数排序
      {data.complete_count < 5 && ` · 仅统计 ${data.complete_count} 期完整榜单`}
    </div>
    <div className="hs-grid hs-labels">
      <span>板块</span><span>上榜</span>
      {days.map(day => <span key={day}>{shortDate(day)}</span>)}
    </div>
    {rows.map(row => {
      const expanded = selected === row.code;
      return <div key={row.code}>
        <button type="button" className="hs-grid hs-history" aria-expanded={expanded}
          onClick={() => setSelected(expanded ? '' : row.code)}>
          <b>{row.name}</b><span>{row.appearances}次</span>
          {row.history.map(p => <span key={p.date} className="hs-number" data-band={p.complete ? rankBand(p.rank) : ''}
            aria-label={`${shortDate(p.date)} ${!p.complete ? '数据不全' : p.rank ? '第' + p.rank + '名' : '未上榜'}`}>
            {p.complete ? p.rank ?? '–' : '?'}
          </span>)}
        </button>
        {expanded && <div className="hs-details m-between m-sub">
          <span>最佳排名 第 {row.best_rank} 名</span><span>当前连续上榜 {row.streak} 次</span>
        </div>}
      </div>;
    })}
    <div className="hs-legend m-sub">
      <span data-band="hot">1–3 名</span><span data-band="warm">4–6 名</span>
      <span data-band="cool">7–10 名</span><span>– 未上榜</span>
      {data.complete_count < data.sample_count && <span>? 数据不全</span>}
    </div>
  </>;
}

function YesterdayRanking({ board }: { board: SectorResearchData }) {
  const rows = board.rows.filter(r => r.rank !== null).sort((a, b) => a.rank! - b.rank!);
  return <>
    <div className="m-sub">{board.source_name} · {board.date}
      {!board.complete && ' · 榜单不完整'}
    </div>
    <div className="hs-day hs-labels"><span>排名</span><span>板块</span><span>强度</span><span>排名变化</span></div>
    {rows.map(r => <div className="hs-day hs-day-row" key={r.code}>
      <span className="hs-number" data-band={rankBand(r.rank)}>{r.rank}</span>
      <b>{r.name}</b><span>{r.value ?? '—'}</span>
      <span className={r.is_new ? 'hs-new' : !r.rank_change ? 'm-sub' : r.rank_change > 0 ? 'm-rise' : 'm-fall'}>
        {r.is_new ? '新进' : r.rank_change === null ? '—' : r.rank_change === 0 ? '持平'
          : `${r.rank_change > 0 ? '↑' : '↓'} ${Math.abs(r.rank_change)} 位`}
      </span>
    </div>)}
    {!rows.length && <p className="m-empty">该日暂无排名数据</p>}
  </>;
}

export default function HotSectors() {
  const [sheet, setSheet] = useState<'five' | 'yesterday' | null>(null);
  const latest = useSectorResearch('kaipan', 5);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const day = latest.data?.dates.find(d => d < today);
  // Re-anchor the full five-snapshot window instead of dropping one column from today's board.
  const needsHistory = !!day && day !== latest.data?.date;
  const history = useSectorResearch('kaipan', 5, day, needsHistory);
  const { data: board, isPending, isError, refetch } = needsHistory ? history : latest;
  const data = day && board?.date === day ? board : undefined;
  const leaders = (data?.rows ?? []).filter(r => r.appearances > 0).sort(byAppearances).slice(0, 10);
  return <>
    <section className="m-card hs-card" aria-label="近期热门">
      <button type="button" className="hs-main" disabled={isPending} aria-haspopup="dialog"
        onClick={() => leaders.length ? setSheet('five') : refetch()}>
        <span className="m-section"><b>近期热门</b></span>
        {leaders.length ? <span className="hs-leaders">
          {leaders.slice(0, 3).map(row => <span key={row.code}>
            <b>{row.name}</b>
            <span data-band={row.appearances === 5 ? 'hot' : row.appearances === 4 ? 'warm' : 'cool'}>
              {row.appearances}次
            </span>
          </span>)}
        </span> : <span className="m-sub hs-status">
          {isPending ? '正在读取近 5 日榜单…' : isError ? '加载失败，点按重试' : '暂无完整榜单，点按重试'}
        </span>}
      </button>
      <button type="button" className="hs-yesterday" disabled={!data} aria-haspopup="dialog"
        onClick={() => setSheet('yesterday')}>昨日排名<Arrow /></button>
      {isError && data && <button className="m-link hs-status" onClick={() => refetch()}>更新失败，点按重试</button>}
    </section>
    {sheet && data && <BottomSheet className="hs-sheet" title={sheet === 'five' ? '近 5 日热门板块' : '昨日排名'} onClose={() => setSheet(null)}>
      {sheet === 'five' ? <FiveDayRanking rows={leaders} data={data} /> : <YesterdayRanking board={data} />}
    </BottomSheet>}
  </>;
}

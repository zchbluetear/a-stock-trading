import { useState, type ReactNode } from 'react';
import type { TradeAction, TradeTag, TradingLog, TradingLogStatistics } from '../services/api';
import { getDateRange, profitLabel, tradeStatus } from '../utils/tradingLog';
import BottomSheet from './BottomSheet';
import { percent, price, tone } from './MobileQuotes';
import './MobileTrades.css';

const amount = new Intl.NumberFormat('zh-CN', {
  signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2,
});

function money(value: number | null) {
  return value == null ? '—' : amount.format(value);
}

function shortDate(value: string) {
  return value.slice(value.startsWith(String(new Date().getFullYear())) ? 5 : 0, 10).replaceAll('-', '/');
}

export function TradeSummary({ stats }: { stats: TradingLogStatistics }) {
  return <section className="m-card tr-summary" aria-label="交易统计">
    <div className="m-between m-sub">
      <span>持仓中 {stats.open_trades} 笔 · 已清仓 {stats.closed_trades} 笔</span>
      <span>仅统计已清仓</span>
    </div>
    {stats.closed_trades ? <>
      <dl>
        <div><dt>净盈亏</dt><dd className={tone(stats.net_profit)}>{money(stats.net_profit)}</dd></div>
        <div><dt>胜率</dt><dd>{stats.win_rate}%</dd></div>
      </dl>
      <dl>
        <div><dt>最大盈利</dt><dd className={tone(stats.max_single_profit)}>{stats.win_count ? money(stats.max_single_profit) : '—'}</dd>
          <small>{stats.max_single_profit_name}</small></div>
        <div><dt>最大亏损</dt><dd className={tone(stats.max_single_loss)}>{stats.loss_count ? money(stats.max_single_loss) : '—'}</dd>
          <small>{stats.max_single_loss_name}</small></div>
        <div><dt>平均持仓</dt><dd>{stats.avg_holding_days} 天</dd>
          <small>{stats.win_count} 盈 · {stats.loss_count} 亏</small></div>
      </dl>
    </> : <p className="m-empty">当前筛选范围内暂无已清仓记录</p>}
  </section>;
}

type Filters = { from: string; to: string; tag: number | null };
const ranges = [['clear', '全部'], ['week', '本周'], ['month', '本月'], ['3month', '近3月'], ['year', '今年']];

export function TradeFilters({ current, tags, onClose, onApply, onManage }: {
  current: Filters; tags: TradeTag[]; onClose: () => void;
  onApply: (values: Filters) => void; onManage: () => void;
}) {
  const [draft, setDraft] = useState(current);
  const invalid = Boolean(draft.from && draft.to && draft.from > draft.to);
  const tag = tags.some(t => t.id === draft.tag) ? draft.tag : null;
  return <BottomSheet title="筛选条件" onClose={onClose} className="tr-sheet">
    <h3>买入日期</h3>
    <div className="tr-options tr-ranges">
      {ranges.map(([key, label]) => {
        const { from, to } = getDateRange(key);
        return <button key={key} aria-pressed={draft.from === from && draft.to === to}
          onClick={() => setDraft({ ...draft, from, to })}>{label}</button>;
      })}
    </div>
    <div className="tr-dates">
      <input type="date" aria-label="开始日期" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} />
      <span>至</span>
      <input type="date" aria-label="结束日期" value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} />
    </div>
    {invalid && <p role="alert">开始日期不能晚于结束日期</p>}
    <div className="m-between"><h3>交易标签</h3><button className="m-link" onClick={onManage}>标签管理</button></div>
    <div className="tr-options">
      <button aria-pressed={!tag} onClick={() => setDraft({ ...draft, tag: null })}>全部标签</button>
      {tags.map(t => <button key={t.id} aria-pressed={tag === t.id}
        onClick={() => setDraft({ ...draft, tag: t.id === tag ? null : t.id })}>{t.name}</button>)}
    </div>
    <div className="m-actions tr-footer">
      <button className="m-action" onClick={() => setDraft({ from: '', to: '', tag: null })}>重置</button>
      <button className="m-primary" disabled={invalid} onClick={() => onApply({ ...draft, tag })}>确定</button>
    </div>
  </BottomSheet>;
}

export function TradeRow({ log, open }: { log: TradingLog; open: () => void }) {
  const closed = log.status === 'closed';
  const sold = Boolean(log.sell_quantity);
  const tags = log.tags ?? [];
  const color = tone(log.net_profit);
  return <button className="tr-row" onClick={open} aria-haspopup="dialog">
    <span className="tr-title">
      <b>{log.name || log.code}</b>
      <span className={'tr-badge ' + (closed ? '' : sold ? 'partial' : 'holding')}>{tradeStatus(log)}</span>
    </span>
    <strong className={color}><span className="sr-only">{profitLabel(log)}</span>{money(log.net_profit)}</strong>
    <span className="tr-code">{log.name && log.code}
      {tags.length > 0 && <span>{tags.slice(0, 2).map(t => t.name).join(' · ')}</span>}
    </span>
    <span className={'tr-return ' + color}>{sold ? percent(log.profit_percent) : `持仓 ${log.holding_quantity ?? log.buy_quantity} 股`}</span>
    <span className="tr-meta">
      <span>{shortDate(log.buy_time)} 买入 · {closed && log.sell_time
        ? shortDate(log.sell_time) + ' 清仓'
        : sold ? '剩余 ' + log.holding_quantity + ' 股' : '均价 ' + price(log.buy_price)}</span>
      <svg width="15" height="15" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" fill="none" aria-hidden="true"><path d="m7 4 6 6-6 6" /></svg>
    </span>
  </button>;
}

type Entry = { code: string; name: string; time: string; price: string; quantity: string; logic: string };
export function TradeEntry({ log, side, saving, onClose, submit, children }: {
  log?: TradingLog; side: 'buy' | 'sell'; saving: boolean; onClose: () => void;
  submit: (entry: Entry) => void; children?: ReactNode;
}) {
  const label = side === 'sell' ? '卖出' : '买入';
  const [logic, setLogic] = useState('');
  return <BottomSheet className="tr-sheet" title={(log ? '追加' : '新增') + label} onClose={onClose}>
    {log && <p className="m-sub">{log.name} {log.code} · 当前持仓 {log.holding_quantity} 股</p>}
    <form className="tr-form" onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const field = (key: string) => String(data.get(key) ?? '').trim();
      if (!saving) submit({ code: field('code'), name: field('name'), time: field('time'),
        price: field('price'), quantity: field('quantity'), logic });
    }}>
      {!log && <div className="tr-pair">
        <label>股票代码<input name="code" inputMode="numeric" placeholder="如 600519" maxLength={6} required /></label>
        <label>股票名称<input name="name" placeholder="选填" /></label>
      </div>}
      <label>{label}时间<input type="datetime-local" name="time" required /></label>
      <div className="tr-pair">
        <label>{label}价格<input name="price" type="number" inputMode="decimal" step="0.01" min="0.01" placeholder="0.00" required /></label>
        <label>数量（股）<input name="quantity" type="number" inputMode="numeric" min="1" max={side === 'sell' ? log?.holding_quantity : undefined} placeholder="股数" required /></label>
      </div>
      <label>{label}逻辑 <small>{logic.length}/100</small>
        <textarea value={logic} onChange={e => setLogic(e.target.value)} rows={3} maxLength={100} placeholder="选填" /></label>
      {children}
      <div className="m-actions tr-footer">
        <button className="m-action" type="button" disabled={saving} onClick={onClose}>取消</button>
        <button className="m-primary" disabled={saving}>{saving ? '保存中…' : '保存'}</button>
      </div>
    </form>
  </BottomSheet>;
}

export function TradeDetail({ log, actions, timelineState, tags, busy, onClose, onAdd, onDelete, onDeleteAction, onTag, children }: {
  log: TradingLog; actions: TradeAction[]; timelineState?: ReactNode; tags: TradeTag[]; busy: boolean;
  onClose: () => void; onAdd: (side: 'buy' | 'sell') => void; onDelete: () => void;
  onDeleteAction: (id: number) => void; onTag: (tag: TradeTag, remove: boolean) => void;
  children?: ReactNode;
}) {
  const [editingTags, setEditingTags] = useState(false);
  const open = log.status === 'open';
  const color = tone(log.net_profit);
  const facts = [
    ['总买入', log.buy_quantity + ' 股'], ['总卖出', (log.sell_quantity ?? 0) + ' 股'],
    ['当前持仓', (log.holding_quantity ?? log.buy_quantity) + ' 股'],
    ['买入均价', price(log.buy_price)], ['卖出均价', price(log.sell_price)], ['累计手续费', price(log.total_fee)],
  ];
  return <BottomSheet className="stock-sheet tr-sheet tr-detail" title={log.name || log.code} onClose={onClose}>
    <div className="m-between m-sub"><span>{log.code} · {tradeStatus(log)}</span><span>{profitLabel(log)}</span></div>
    <div className={'m-between tr-profit ' + color}>
      <strong>{money(log.net_profit)}</strong><b>{percent(log.profit_percent)}</b>
    </div>
    {open && <p className="m-sub">{log.sell_quantity
      ? '按已卖出部分计算，扣除累计手续费，不含剩余持仓浮盈亏。' : '尚未卖出，暂无已实现盈亏。'}</p>}
    <dl>{facts.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    <div className="m-between"><h3>交易标签</h3>
      <button className="m-link" aria-expanded={editingTags} onClick={() => setEditingTags(!editingTags)}>{editingTags ? '完成' : '编辑'}</button>
    </div>
    {editingTags ? <div className="tr-options">
      {tags.map(tag => {
        const selected = log.tags?.some(t => t.id === tag.id) ?? false;
        return <button key={tag.id} aria-pressed={selected} disabled={busy} onClick={() => onTag(tag, selected)}>{tag.name}</button>;
      })}
      {!tags.length && <p className="m-sub">可在「筛选」的标签管理中添加标签</p>}
    </div> : <p className="m-sub">{log.tags?.map(t => '#' + t.name).join('　') || '暂无标签'}</p>}
    {children}
    <h3>交易时间线</h3>
    {timelineState ?? <ol className="tr-history">
      {actions.map((action, index) => {
        const buy = action.action_type === 'buy';
        const time = action.action_time.replace('T', ' ').slice(0, 16);
        const logic = action.logic || (index === 0 && buy ? log.buy_logic : '');
        return <li key={action.id}>
          <div className="m-between">
            <div><b className={buy ? 'm-rise' : 'm-fall'}>{buy ? '买入' : '卖出'}</b> <time>{time}</time></div>
            <button aria-label={`删除 ${time} 的分批记录`} disabled={busy} onClick={() => onDeleteAction(action.id)}>
              <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7m4-7v7" /></svg>
            </button>
          </div>
          <div className="m-between"><b>{price(action.price)} × {action.quantity} 股</b><span className="m-sub">手续费 {price(action.fee)}</span></div>
          {logic && <p>{logic}</p>}
        </li>;
      })}
      {!actions.length && <li>{log.buy_logic || '暂无操作记录'}</li>}
    </ol>}
    <button className="tr-delete" disabled={busy} onClick={onDelete}>删除交易记录</button>
    {open && <div className="m-actions stock-sheet-actions">
      <button className="m-action" disabled={busy} onClick={() => onAdd('buy')}>追加买入</button>
      <button className="m-primary" disabled={busy} onClick={() => onAdd('sell')}>追加卖出</button>
    </div>}
  </BottomSheet>;
}

import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { stockAPI, type WatchlistItem } from '../services/api';
import { useWatchlistStore } from '../store/watchlistStore';
import AIAnalyzeButton from './AIAnalyzeButton';
import { SheetStockMetrics } from './StockMetrics';
import { Arrow } from './MobileNavigation';
import { Intraday, percent, price, QuoteSheet, tone, useQuote, useVisibleRow } from './MobileQuotes';

function WatchRow({ item, selecting, checked, toggle }: {
  item: WatchlistItem; selecting: boolean; checked: boolean; toggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { ref, visible } = useVisibleRow();
  const { data, isLoading, isError, refetch } = useQuote(item.code, visible || open);
  const name = item.name || data?.name || item.code;
  const color = tone(data?.change_percent);

  async function remove() {
    if (!window.confirm('将「' + name + '」移出自选？')) return;
    setRemoving(true);
    await useWatchlistStore.getState().removeStock(item.code);
    setRemoving(false);
    setOpen(false);
  }

  return <>
    <button type="button" className="m-stock" ref={ref} aria-pressed={selecting ? checked : undefined}
      aria-haspopup={selecting ? undefined : 'dialog'} onClick={() => selecting ? toggle() : setOpen(true)}>
      <span className="m-name"><b>{name}</b><small>{item.code}{isError && data && ' · 缓存'}</small></span>
      {selecting ? <span className="m-check">{checked ? '✓' : ''}</span> :
        <span className={'m-line ' + color}><Intraday code={item.code} quote={data} visible={visible} /></span>}
      <span className="m-price">{isLoading ? '…' : price(data?.current_price)}</span>
      <span className={'m-change ' + color}>{percent(data?.change_percent)}</span>
    </button>
    {open && <QuoteSheet title={name} code={item.code} quote={data} showDetails close={() => setOpen(false)}>
      {isError && <button className="m-link" onClick={() => refetch()}>重新获取行情</button>}
      <SheetStockMetrics code={item.code} />
      <div className="m-actions stock-sheet-actions">
        <button className="m-action" onClick={remove} disabled={removing}>{removing ? '移除中…' : '移出自选'}</button>
        <AIAnalyzeButton code={item.code} className="justify-center !min-h-11 !text-sm !shadow-none" />
      </div>
    </QuoteSheet>}
  </>;
}

export default function MobileWatchlist({ preview = false, onCompare }: {
  preview?: boolean; onCompare?: (codes: string[]) => void;
}) {
  const { items, loading, error, fetchWatchlist, addStock } = useWatchlistStore();
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => { fetchWatchlist(); }, [fetchWatchlist]);

  async function add(event: FormEvent) {
    event.preventDefault();
    const code = value.trim();
    if (adding) return;
    if (!/^[0-9]{6}$/.test(code)) return setMessage('请输入 6 位股票代码');
    if (items.some(item => item.code === code)) return setMessage('该股票已在自选列表中');
    setMessage('');
    setAdding(true);
    try {
      const quote = await stockAPI.getRealtime(code);
      await addStock(code, quote.name);
      if (!useWatchlistStore.getState().error) setValue('');
    } catch {
      setMessage('未查到行情，请核对代码或稍后重试');
    } finally {
      setAdding(false);
    }
  }

  return <section className="m-stack" aria-label="我的自选">
    {!preview && <form className="m-add" onSubmit={add}>
      <input aria-label="股票代码" type="text" inputMode="numeric" placeholder="输入 6 位股票代码" maxLength={6}
        value={value} onChange={e => {setValue(e.target.value); setMessage('');}} />
      <button className="m-primary" disabled={adding}>{adding ? '添加中…' : '添加自选'}</button>
    </form>}
    {message && <p className="m-caption" role="alert">{message}</p>}
    <div className="m-card m-list">
      {preview ? <div className="m-section"><h2>我的自选</h2><Link to="/watchlist">全部 {items.length} <Arrow /></Link></div>
        : <div className="m-section">
          <span>{selecting ? '已选 ' + selected.length + ' 只' : '共 ' + items.length + ' 只'}</span>
          {selecting && <button className="m-link" disabled={selected.length < 2} onClick={() => onCompare?.(selected)}>多选一 AI 分析</button>}
          {items.length >= 2 && <button className="m-link" onClick={() => { setSelecting(!selecting); setSelected([]); }}>{selecting ? '取消' : '多选'}</button>}
        </div>}
      {error && <div role="alert" className="m-empty">自选列表更新失败 <button className="m-link" onClick={fetchWatchlist}>重新加载</button></div>}
      {!items.length && !error && <div className="m-empty">{loading ? '正在读取自选…' :
        preview ? <Link className="m-link" to="/watchlist">添加第一只自选股</Link> : '暂无自选股'}</div>}
      {!preview && items.length > 0 && <div className="m-labels"><span>名称 / 代码</span><span>{selecting ? '选择' : '分时'}</span><span>现价</span><span>涨跌幅</span></div>}
      {(preview ? items.slice(0,3) : items).map(item => <WatchRow key={item.code} item={item}
        selecting={selecting} checked={selected.includes(item.code)} toggle={() => setSelected(prev =>
          prev.includes(item.code) ? prev.filter(c => c !== item.code) : [...prev, item.code])} />)}
    </div>
  </section>;
}

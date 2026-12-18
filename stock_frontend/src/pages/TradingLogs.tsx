import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import StrategyRefreshButton from '../components/StrategyRefreshButton';
import BottomSheet from '../components/BottomSheet';
import { useRemoval } from '../components/useRemoval';
import { TradeDetail, TradeEntry, TradeFilters, TradeRow, TradeSummary } from '../components/MobileTrades';
import { useMobile } from '../utils/useMobile';
import { tone, percent } from '../components/MobileQuotes';
import { stockAPI } from '../services/api';
import type { TradingLog, TradeTag } from '../services/api';
import { getDateRange, profitLabel, signedAmount, tradeStatus } from '../utils/tradingLog';

const defaultBuyForm = {
  code: '', name: '', buy_time: '', buy_price: '', buy_quantity: '', buy_logic: '',
};

const defaultActionForm = {
  action_type: 'buy' as 'buy' | 'sell',
  action_time: '', price: '', quantity: '', logic: '',
};

export default function TradingLogs() {
  const { askRemoval, confirmation } = useRemoval();
  const [filtering, setFiltering] = useState(false);
  const mobile = useMobile();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['trading-logs'] });

  // 筛选
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState(''); // 输入框的实时值
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [tagFilter, setTagFilter] = useState<number | null>(null);

  // 手动触发搜索（按回车或失焦时）
  const handleSearchSubmit = () => {
    const next = searchInput.trim();
    if (search !== next) {
      setSearch(next);
      changePage(1);
    }
  };

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const filters = {
    status: statusFilter || undefined,
    code: search || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    tag_id: tagFilter ?? undefined,
  };
  const list = useQuery({
    queryKey: ['trading-logs', 'list', filters, page, perPage],
    queryFn: () => stockAPI.getTradingLogs({ ...filters, page, per_page: perPage }),
    gcTime: 0,
  });
  const total = list.data?.total ?? 0;
  const statistics = useQuery({
    queryKey: ['trading-logs', 'statistics', filters],
    queryFn: () => stockAPI.getTradingStatistics(filters),
    gcTime: 0,
  });
  const stats = statistics.isError ? undefined : statistics.data;
  const { data: allTags = [] } = useQuery({
    queryKey: ['trade-tags'],
    queryFn: () => stockAPI.getTradeTags(),
    staleTime: 0,
  });
  const [showTagManager, setShowTagManager] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#6366f1');

  // 新增买入表单
  const [isAdding, setIsAdding] = useState(false);
  const [buyForm, setBuyForm] = useState(defaultBuyForm);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 详情面板
  const [detailId, setDetailId] = useState<number | null>(null);
  // 列表和详情共用同一条记录。标签请求期间叠加预期值，失败后自动恢复。
  const tagChange = useMutation({
    mutationFn: ({ logId, tag, remove }: { logId: number; tag: TradeTag; remove: boolean }) =>
      remove ? stockAPI.removeLogTag(logId, tag.id) : stockAPI.addLogTag(logId, tag.id),
    onSuccess: refresh,
  });
  const pending = tagChange.isPending ? tagChange.variables : undefined;
  const logs = (list.data?.items ?? []).map(log => {
    if (!pending || pending.logId !== log.id) return log;
    const tags = (log.tags ?? []).filter(tag => tag.id !== pending.tag.id);
    if (!pending.remove) tags.push(pending.tag);
    return { ...log, tags };
  });
  const detailLog = logs.find(log => log.id === detailId);
  const actions = useQuery({
    queryKey: ['trading-logs', 'actions', detailId],
    queryFn: () => stockAPI.getTradeActions(detailId!),
    enabled: !!detailLog,
    gcTime: 0,
  });
  const detailActions = actions.data ?? [];

  function changePage(next: number) {
    setPage(next);
    setDetailId(null);
  }

  // 删除末条或持仓状态变化后，当前页和选中记录可能已经失效。
  if (list.isSuccess && !list.isFetching) {
    const lastPage = Math.max(1, Math.ceil(total / perPage));
    if (page > lastPage) changePage(lastPage);
    else if (detailId !== null && !detailLog) setDetailId(null);
  }
  const [showActionForm, setShowActionForm] = useState(false);
  const [actionForm, setActionForm] = useState(defaultActionForm);
  const [showDashboard, setShowDashboard] = useState(false);

  const showMsg = (ok: boolean, text: string) => {
    setSaveMsg({ ok, text });
    setTimeout(() => setSaveMsg(null), 3000);
  };

  const handleStartDetail = (item: TradingLog) => {
    if (tagChange.isError) tagChange.reset();
    setDetailId(item.id);
    setIsAdding(false);
    setShowActionForm(false);
    setActionForm(defaultActionForm);
  };

  // 新增买入
  const handleAdd = async (entry: typeof buyForm) => {
    if (!entry.code.trim()) { showMsg(false, '股票代码不能为空'); return; }
    if (!entry.buy_time) { showMsg(false, '买入时间不能为空'); return; }
    if (!entry.buy_price) { showMsg(false, '买入价格不能为空'); return; }
    if (!entry.buy_quantity) { showMsg(false, '买入数量不能为空'); return; }
    setSaving(true);
    try {
      await stockAPI.createTradingLog({
        code: entry.code.trim(),
        name: entry.name.trim() || undefined,
        buy_time: entry.buy_time,
        buy_price: parseFloat(entry.buy_price),
        buy_quantity: parseInt(entry.buy_quantity),
        buy_logic: entry.buy_logic || undefined,
      });
      showMsg(true, '买入记录添加成功');
      setIsAdding(false);
      setBuyForm(defaultBuyForm);
      if (mobile) changePage(1);
      await refresh();
    } catch (e) {
      showMsg(false, `添加失败: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  // 追加分批买卖
  const handleAddAction = async (entry: typeof actionForm) => {
    if (detailId === null) return;
    if (!entry.action_time) { showMsg(false, '时间不能为空'); return; }
    if (!entry.price) { showMsg(false, '价格不能为空'); return; }
    if (!entry.quantity) { showMsg(false, '数量不能为空'); return; }
    setSaving(true);
    try {
      await stockAPI.addTradeAction(detailId, {
        action_type: entry.action_type,
        action_time: entry.action_time,
        price: parseFloat(entry.price),
        quantity: parseInt(entry.quantity),
        logic: entry.logic || undefined,
      });
      showMsg(true, `${entry.action_type === 'buy' ? '买入' : '卖出'}操作添加成功`);
      setShowActionForm(false);
      setActionForm(defaultActionForm);

      await refresh();
    } catch (e) {
      showMsg(false, `添加失败: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAction = (actionId: number) => {
    const action = detailActions.find(item => item.id === actionId);
    if (!detailLog || !action) return;
    askRemoval({
      title: '删除分批记录？', name: detailLog.name || detailLog.code,
      detail: `${formatTime(action.action_time)} · ${action.action_type === 'buy' ? '买入' : '卖出'} ${action.quantity} 股`,
      note: detailActions.length === 1 ? '这是最后一条分批记录，删除后整笔交易记录也会被删除。' : '删除后将重新计算这笔交易的持仓和盈亏。',
      action: async () => {
        if (!(await stockAPI.deleteTradeAction(detailLog.id, actionId)).success) throw new Error('删除失败');
        showMsg(true, '操作已删除');
        await refresh();
      },
    });
  };

  const handleDelete = (log: TradingLog) => askRemoval({
    title: '删除交易记录？', name: log.name || log.code,
    detail: `${formatTime(log.buy_time)} 买入`,
    note: '这笔交易的所有分批记录也会被删除。',
    action: async () => {
      if (!(await stockAPI.deleteTradingLog(log.id)).success) throw new Error('删除失败');
      showMsg(true, '删除成功');
      if (detailId === log.id) setDetailId(null);
      await refresh();
    },
  });

  // 标签操作
  const handleCreateTag = async () => {
    if (!newTagName.trim()) return;
    try {
      await stockAPI.createTradeTag({ name: newTagName.trim(), color: newTagColor });
      setNewTagName('');
      await queryClient.invalidateQueries({ queryKey: ['trade-tags'] });
    } catch (e) {
      showMsg(false, `创建标签失败: ${(e as Error).message}`);
    }
  };

  const handleDeleteTag = (tag: TradeTag) => askRemoval({
    title: '删除交易标签？', name: tag.name,
    note: '此标签会从所有关联的交易记录中移除，交易记录会保留。',
    action: async () => {
      if (!(await stockAPI.deleteTradeTag(tag.id)).success) throw new Error('删除失败');
      if (tagFilter === tag.id) {
        setTagFilter(null);
        changePage(1);
      }
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['trade-tags'] }), refresh()]);
    },
  });

  const handleCancel = () => {
    setIsAdding(false);
    setBuyForm(defaultBuyForm);
  };

  const handleDateQuick = (key: string) => {
    const { from, to } = getDateRange(key);
    setDateFrom(from); changePage(1);
    setDateTo(to);
  };

  const formatTime = (t: string | null) => {
    if (!t) return '-';
    return t.replace('T', ' ').substring(0, 16);
  };

  const fmtNum = (n: number | null | undefined, decimals = 2) => {
    if (n == null) return '-';
    return n.toFixed(decimals);
  };

  if (list.isPending) {
    return (
      <div className="flex items-center justify-center py-20 text-gray-500 dark:text-gray-400">
        <svg className="animate-spin h-6 w-6 mr-3" viewBox="0 0 24 24" fill="none">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
        </svg>
        加载交易记录中...
      </div>
    );
  }

  if (list.isError) {
    return (
      <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 p-4 sm:p-6">
        <p className="font-semibold text-red-700 dark:text-red-400 mb-1">加载失败</p>
        <p className="text-sm text-red-600 dark:text-red-300">{list.error.message}</p>
        <button onClick={() => refresh()} className="mt-4 px-4 py-2 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700">重试</button>
      </div>
    );
  }

  if (mobile) {
    const filterCount = Number(Boolean(dateFrom || dateTo)) + Number(Boolean(tagFilter));
    const pages = Math.ceil(total / perPage);
    const busy = saving || tagChange.isPending;
    const feedback = saveMsg && <p className="tr-feedback" role={saveMsg.ok ? 'status' : 'alert'}>{saveMsg.text}</p>;
    const closeAction = () => setShowActionForm(false);
    return <div className="m-stack tr-page">
      {confirmation}
      <div className="m-between tr-tools">
        <span className="m-sub" role="status">共 {total} 笔</span>
        <button className="m-link" aria-expanded={showDashboard} onClick={() => setShowDashboard(!showDashboard)}>
          统计看板
          <svg width="16" height="16" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" fill="none" aria-hidden="true">
            <path d={showDashboard ? 'm5 12 5-5 5 5' : 'm5 8 5 5 5-5'} />
          </svg>
        </button>
        <button className="m-action" aria-haspopup="dialog" aria-label="新增买入" onClick={() => { setSaveMsg(null); setIsAdding(true); }}>＋ 新增</button>
      </div>
      {showDashboard && (stats ? <TradeSummary stats={stats} /> : statistics.isError
        ? <button className="m-link" onClick={() => statistics.refetch()}>统计加载失败，点击重试</button>
        : <p className="m-empty">正在加载统计…</p>)}
      <div className="tr-search">
        <form role="search" onSubmit={e => { e.preventDefault(); handleSearchSubmit(); }}>
          <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
          <input aria-label="搜索代码或名称" type="search" enterKeyHint="search" placeholder="搜索代码 / 名称"
            value={searchInput} onChange={e => { setSearchInput(e.target.value); if (!e.target.value) { setSearch(''); changePage(1); } }}
            onBlur={handleSearchSubmit} />
        </form>
        <button aria-haspopup="dialog" className={filterCount ? 'm-action' : ''} onClick={() => setFiltering(true)}>
          <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" aria-hidden="true"><path d="M3 5h18M6 12h12M10 19h4" /></svg>
          筛选{filterCount > 0 && ' ' + filterCount}
        </button>
        <StrategyRefreshButton compact onRefresh={refresh} disabled={busy} />
      </div>
      <section className="m-card tr-records" aria-label="交易记录">
        <div className="m-segments" role="group" aria-label="持仓状态">
          {[['', '全部'], ['open', '持仓中'], ['closed', '已清仓']].map(([key, label]) =>
            <button key={key} aria-pressed={statusFilter === key} onClick={() => { setStatusFilter(key); changePage(1); }}>{label}</button>)}
        </div>
        {!logs.length && <p className="m-empty">{search || filterCount || statusFilter ? '没有符合条件的交易记录' : '暂无交易记录'}</p>}
        {logs.map(log => <TradeRow key={log.id} log={log} open={() => { setSaveMsg(null); handleStartDetail(log); }} />)}
        {total > 0 && <nav className="tr-pages" aria-label="交易记录分页">
          <select aria-label="每页条数" value={perPage} onChange={e => { setPerPage(Number(e.target.value)); changePage(1); }}>
            {[5, 10, 20].map(n => <option value={n} key={n}>{n}条/页</option>)}
          </select>
          <button aria-label="上一页" disabled={page <= 1} onClick={() => changePage(page - 1)}>‹</button>
          <span>{page} / {pages}</span>
          <button aria-label="下一页" disabled={page >= pages} onClick={() => changePage(page + 1)}>›</button>
        </nav>}
      </section>
      {!isAdding && !detailLog && !filtering && feedback}
      {filtering && <TradeFilters current={{ from: dateFrom, to: dateTo, tag: tagFilter }} tags={allTags}
        onClose={() => setFiltering(false)} onManage={() => { setSaveMsg(null); setShowTagManager(true); }}
        onApply={({ from, to, tag }) => {
          setDateFrom(from); setDateTo(to); setTagFilter(tag); changePage(1); setFiltering(false);
        }} />}
      {showTagManager && <BottomSheet className="tr-sheet" title="标签管理" onClose={() => setShowTagManager(false)}>
        <form className="tr-tag-form" onSubmit={e => { e.preventDefault(); void handleCreateTag(); }}>
          <input placeholder="标签名称" aria-label="标签名称" value={newTagName} maxLength={10} onChange={e => setNewTagName(e.target.value)} />
          <input type="color" aria-label="标签颜色" value={newTagColor} onChange={e => setNewTagColor(e.target.value)} />
          <button className="m-primary" disabled={!newTagName.trim()}>添加</button>
        </form>
        {feedback}
        {allTags.map(tag => <div className="tr-tag-item" key={tag.id}>
          <span style={{ background: tag.color }} />{tag.name}
          <button className="m-link" disabled={busy} aria-label={'删除标签' + tag.name}
            onClick={() => handleDeleteTag(tag)}>删除</button>
        </div>)}
      </BottomSheet>}
      {isAdding && <TradeEntry side="buy" saving={saving} onClose={handleCancel}
        submit={entry => handleAdd({ code: entry.code, name: entry.name, buy_time: entry.time,
          buy_price: entry.price, buy_quantity: entry.quantity, buy_logic: entry.logic })}>{feedback}</TradeEntry>}
      {detailLog && <TradeDetail log={detailLog} actions={detailActions} tags={allTags} busy={busy}
        timelineState={actions.isError ? <button className="m-link" onClick={() => actions.refetch()}>加载失败，点击重试</button>
          : actions.isPending ? <p role="status">正在加载操作记录…</p> : null}
        onClose={() => { setDetailId(null); setShowActionForm(false); }}
        onAdd={side => { setSaveMsg(null); setActionForm({ ...defaultActionForm, action_type: side }); setShowActionForm(true); }}
        onTag={(tag, remove) => tagChange.mutate({ logId: detailLog.id, tag, remove })}
        onDelete={() => handleDelete(detailLog)} onDeleteAction={handleDeleteAction}>
        {tagChange.isError && tagChange.variables.logId === detailLog.id && <p role="alert">标签更新失败，已恢复原状态，请重试。</p>}
        {!showActionForm && feedback}
      </TradeDetail>}
      {showActionForm && detailLog?.status === 'open' && <TradeEntry log={detailLog} side={actionForm.action_type}
        saving={saving} onClose={closeAction} submit={entry => handleAddAction({ action_type: actionForm.action_type,
          action_time: entry.time, price: entry.price, quantity: entry.quantity, logic: entry.logic })}>{feedback}</TradeEntry>}
    </div>;
  }

  return (
    <div className="trade-page space-y-4">
      {confirmation}
      {/* 看板控制按钮 */}
      {stats && stats.total_trades > 0 && (
        <div className="flex justify-end">
          <button
            onClick={() => setShowDashboard(!showDashboard)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {showDashboard ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
              )}
            </svg>
            {showDashboard ? '隐藏看板' : '显示看板'}
          </button>
        </div>
      )}

      {/* 统计卡片（交易看板） */}
      {statistics.isError && (
        <button className="m-link" onClick={() => statistics.refetch()}>统计加载失败，点击重试</button>
      )}
      {showDashboard && stats && stats.total_trades > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <p className="col-span-full text-sm text-gray-500 dark:text-gray-400">
            共{stats.total_trades}笔 · 持仓中{stats.open_trades}笔 · 已清仓{stats.closed_trades}笔
            <span className="block text-xs">{stats.closed_trades ? '以下指标仅统计已清仓记录' : '当前筛选范围内暂无已清仓记录'}</span>
          </p>
          {stats.closed_trades > 0 && [
            { label: '净盈亏', value: signedAmount(stats.net_profit), color: tone(stats.net_profit) },
            { label: '胜率', value: `${stats.win_rate}%`, sub: `${stats.win_count}盈 / ${stats.loss_count}亏`, color: 'text-gray-900 dark:text-white' },
            { label: '最大盈利', value: stats.win_count ? signedAmount(stats.max_single_profit) : '—', sub: stats.max_single_profit_name, color: tone(stats.max_single_profit) },
            { label: '最大亏损', value: stats.loss_count ? signedAmount(stats.max_single_loss) : '—', sub: stats.max_single_loss_name, color: tone(stats.max_single_loss) },
            { label: '平均持仓', value: `${stats.avg_holding_days}天`, color: 'text-gray-900 dark:text-white' },
          ].map((card, i) => (
            <div key={i} className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 p-3">
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{card.label}</p>
              <p className={`text-lg font-bold ${card.color}`}>{card.value}</p>
              {card.sub && <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5 truncate">{card.sub}</p>}
            </div>
          ))}
        </div>
      )}

      {/* 工具栏 */}
      <div className="trade-tools flex flex-wrap items-center gap-2 sm:gap-3">
        {/* 第一组：搜索框 + 状态筛选（手机端同行） */}
        <div className="flex gap-2 flex-1 sm:flex-none">
          <div className="relative min-w-0 flex-1 sm:w-48">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
            </svg>
            <input type="text" value={searchInput} onChange={e => setSearchInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSearchSubmit()}
              onBlur={handleSearchSubmit}
              placeholder="搜索代码 / 名称"
              className="w-full pl-9 pr-4 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none" />
          </div>
          <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); changePage(1); }}
            className="py-2 px-3 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none whitespace-nowrap">
            <option value="">全部</option>
            <option value="open">持仓中</option>
            <option value="closed">已清仓</option>
          </select>
        </div>

        {/* 第二组：日期筛选 + 快捷按钮 */}
        <div className="flex items-center gap-1">
          <input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); changePage(1); }}
            className="py-2 px-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none" />
          <span className="text-gray-400 text-sm">~</span>
          <input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); changePage(1); }}
            className="py-2 px-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none" />
        </div>
        <div className="flex gap-1">
          {['week', 'month', '3month', 'year'].map(k => (
            <button key={k} onClick={() => handleDateQuick(k)}
              className="px-2 py-1 text-xs rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600">
              {k === 'week' ? '本周' : k === 'month' ? '本月' : k === '3month' ? '近3月' : '今年'}
            </button>
          ))}
          {(dateFrom || dateTo) && (
            <button onClick={() => { handleDateQuick('clear'); }}
              className="px-2 py-1 text-xs rounded bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300">
              清除日期
            </button>
          )}
        </div>

        {/* 标签筛选 */}
        {allTags.length > 0 && (
          <select value={tagFilter || ''} onChange={e => { setTagFilter(e.target.value ? Number(e.target.value) : null); changePage(1); }}
            className="py-2 px-3 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none">
            <option value="">全部标签</option>
            {allTags.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}

        <StrategyRefreshButton onRefresh={refresh} disabled={saving || tagChange.isPending} />
        {/* 桌面端：新增买入 + 标签管理同行 */}
        <div className="hidden sm:flex gap-2 whitespace-nowrap">
          <button onClick={() => { setIsAdding(!isAdding); setDetailId(null); setBuyForm(defaultBuyForm); }}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-blue-600 px-2 py-2 text-sm text-white hover:bg-blue-700 sm:gap-1.5 sm:px-3">
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            新增买入
          </button>
          <button onClick={() => setShowTagManager(!showTagManager)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-purple-600 px-2 py-2 text-sm text-white hover:bg-purple-700 sm:px-3">
            标签管理
          </button>
        </div>
      </div>

      {/* 标签管理模态 */}
      {showTagManager && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 border border-purple-200 dark:border-purple-800">
          <h3 className="font-medium text-gray-900 dark:text-white mb-3">标签管理</h3>
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 mb-3">
            <input type="text" value={newTagName} onChange={e => setNewTagName(e.target.value)}
              placeholder="标签名称" maxLength={10}
              className="w-full sm:w-auto px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded text-sm bg-white dark:bg-gray-700 dark:text-white" />
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <label className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">颜色:</label>
              <input type="color" value={newTagColor} onChange={e => setNewTagColor(e.target.value)}
                className="w-10 h-10 sm:w-8 sm:h-8 rounded cursor-pointer border border-gray-300 dark:border-gray-600 p-0.5" />
              <span className="text-xs text-gray-400 font-mono">{newTagColor}</span>
            </div>
            <button onClick={handleCreateTag}
              className="w-full sm:w-auto px-3 py-1.5 bg-purple-600 text-white text-sm rounded hover:bg-purple-700">添加</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {allTags.map(t => (
              <span key={t.id} className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs text-white"
                style={{ backgroundColor: t.color }}>
                {t.name}
                <button aria-label={'删除标签' + t.name} disabled={tagChange.isPending} onClick={() => handleDeleteTag(t)} className="hover:opacity-70">×</button>
              </span>
            ))}
            {allTags.length === 0 && <span className="text-sm text-gray-400">暂无标签</span>}
          </div>
        </div>
      )}

      {/* 新增买入表单 */}
      {isAdding && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 border border-blue-100 dark:border-blue-900">
          <h3 className="font-medium text-gray-900 dark:text-white mb-3">新增买入记录</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">股票代码*</label>
              <input type="text" value={buyForm.code} onChange={e => setBuyForm({ ...buyForm, code: e.target.value })}
                className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white"
                placeholder="如: 600519" maxLength={6} />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">股票名称</label>
              <input type="text" value={buyForm.name} onChange={e => setBuyForm({ ...buyForm, name: e.target.value })}
                className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white"
                placeholder="如: 贵州茅台" />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">买入时间*</label>
              <input type="datetime-local" value={buyForm.buy_time} onChange={e => setBuyForm({ ...buyForm, buy_time: e.target.value })}
                className="w-[95%] sm:w-full min-w-0 px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white [&::-webkit-calendar-picker-indicator]:opacity-50 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-datetime-edit]:p-0 [&::-webkit-datetime-edit-fields-wrapper]:p-0"
                style={{ font: 'inherit' }} />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">买入价格*</label>
              <input type="number" step="0.01" value={buyForm.buy_price} onChange={e => setBuyForm({ ...buyForm, buy_price: e.target.value })}
                className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white"
                placeholder="如: 1800.50" />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">买入数量（股）*</label>
              <input type="number" value={buyForm.buy_quantity} onChange={e => setBuyForm({ ...buyForm, buy_quantity: e.target.value })}
                className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white"
                placeholder="如: 100" />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">买入逻辑 <span className="text-gray-400">({buyForm.buy_logic.length}/100)</span></label>
              <textarea maxLength={100} rows={2} value={buyForm.buy_logic} onChange={e => setBuyForm({ ...buyForm, buy_logic: e.target.value })}
                className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white resize-none"
                placeholder="如: 突破均线放量买入" />
            </div>
          </div>
          <div className="flex items-end gap-2 mt-4">
            <button onClick={() => handleAdd(buyForm)} disabled={saving}
              className="px-4 py-1.5 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50">
              {saving ? '保存中' : '保存'}
            </button>
            <button onClick={handleCancel}
              className="px-4 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-sm rounded hover:bg-gray-300 dark:hover:bg-gray-600">
              取消
            </button>
          </div>
        </div>
      )}

      {/* 详情面板 */}
      {detailId !== null && detailLog && (
        <div id="trade-detail" className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 border border-yellow-200 dark:border-yellow-800 space-y-4">
          {/* 区域 A：基本信息 */}
          <div className="flex items-center justify-between">
            <h3 className="font-medium text-gray-900 dark:text-white">
              {detailLog.name || '-'}（{detailLog.code}）- 交易详情
            </h3>
            <button onClick={() => setDetailId(null)}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 text-sm">关闭</button>
          </div>

          {/* 区域 C：持仓汇总 */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <div className="text-center">
              <p className="text-xs text-gray-500 dark:text-gray-400">总买入</p>
              <p className="text-sm font-bold text-gray-900 dark:text-white">{detailLog.buy_quantity}股</p>
            </div>
            <div className="text-center">
              <p className="text-xs text-gray-500 dark:text-gray-400">总卖出</p>
              <p className="text-sm font-bold text-gray-900 dark:text-white">{detailLog.sell_quantity || 0}股</p>
            </div>
            <div className="text-center">
              <p className="text-xs text-gray-500 dark:text-gray-400">当前持仓</p>
              <p className="text-sm font-bold text-blue-600 dark:text-blue-400">{detailLog.holding_quantity ?? detailLog.buy_quantity}股</p>
            </div>
            <div className="text-center">
              <p className="text-xs text-gray-500 dark:text-gray-400">持仓均价</p>
              <p className="text-sm font-bold text-gray-900 dark:text-white">{fmtNum(detailLog.buy_price)}</p>
            </div>
            <div className="text-center">
              <p className="text-xs text-gray-500 dark:text-gray-400">累计手续费</p>
              <p className="text-sm font-bold text-yellow-600 dark:text-yellow-400">{fmtNum(detailLog.total_fee)}</p>
            </div>
            <div className="text-center">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {profitLabel(detailLog)}
              </p>
              <p className={`text-sm font-bold ${tone(detailLog.net_profit)}`}>
                {signedAmount(detailLog.net_profit)}
              </p>
            </div>
          </div>
          {detailLog.status === 'open' && (
            <p className="m-sub">{detailLog.sell_quantity
              ? '已实现净盈亏按已卖出部分计算，扣除累计手续费，不含剩余持仓浮盈亏。'
              : '尚未卖出，暂无已实现盈亏。'}</p>
          )}

          {/* 标签选择 */}
          {allTags.length > 0 && (
            <div className="border-t border-gray-200 dark:border-gray-700 pt-3">
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">标签</p>
              {tagChange.isError && tagChange.variables.logId === detailId && (
                <p role="alert" className="text-sm text-red-500">标签更新失败，已恢复原状态，请重试。</p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {allTags.map(tag => {
                  const has = detailLog.tags?.some(dt => dt.id === tag.id) ?? false;
                  return (
                    <button key={tag.id} aria-pressed={has} disabled={tagChange.isPending || saving} onClick={() => tagChange.mutate({ logId: detailId, tag, remove: has })}
                      className={`px-2 py-0.5 rounded-full text-xs transition-all ${
                        has ? 'text-white shadow-sm' : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 opacity-50'
                      }`}
                      style={has ? { backgroundColor: tag.color } : {}}>
                      {tag.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 区域 B：操作时间线 */}
          <div className="border-t border-gray-200 dark:border-gray-700 pt-3">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs text-gray-500 dark:text-gray-400 font-medium">交易操作时间线</p>
              <div className="flex gap-2">
                {detailLog.status === 'open' && (
                  <button onClick={() => { setActionForm({ ...defaultActionForm, action_type: 'buy' }); setShowActionForm(true); }}
                    className="px-2 py-1 text-xs bg-red-600 text-white rounded hover:bg-red-700">追加买入</button>
                )}
                {detailLog.status === 'open' && (
                  <button onClick={() => { setActionForm({ ...defaultActionForm, action_type: 'sell' }); setShowActionForm(true); }}
                    className="px-2 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700">追加卖出</button>
                )}
              </div>
            </div>

            {/* 追加表单 */}
            {showActionForm && detailLog.status === 'open' && (
              <div className="mb-3 p-3 bg-gray-50 dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700">
                <p className="text-xs font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {actionForm.action_type === 'buy' ? '追加买入' : '追加卖出'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">时间*</label>
                    <input type="datetime-local" value={actionForm.action_time}
                      onChange={e => setActionForm({ ...actionForm, action_time: e.target.value })}
                      className="w-[95%] sm:w-full min-w-0 px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm bg-white dark:bg-gray-700 dark:text-white [&::-webkit-calendar-picker-indicator]:opacity-50 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-datetime-edit]:p-0 [&::-webkit-datetime-edit-fields-wrapper]:p-0"
                      style={{ font: 'inherit' }} />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">价格*</label>
                    <input type="number" step="0.01" value={actionForm.price}
                      onChange={e => setActionForm({ ...actionForm, price: e.target.value })}
                      className="w-full px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm bg-white dark:bg-gray-700 dark:text-white" />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">数量（股）*</label>
                    <input type="number" value={actionForm.quantity}
                      onChange={e => setActionForm({ ...actionForm, quantity: e.target.value })}
                      className="w-full px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm bg-white dark:bg-gray-700 dark:text-white" />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">逻辑 <span className="text-gray-400">({(actionForm.logic || '').length}/100)</span></label>
                    <textarea maxLength={100} rows={2} value={actionForm.logic}
                      onChange={e => setActionForm({ ...actionForm, logic: e.target.value })}
                      className="w-full px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm bg-white dark:bg-gray-700 dark:text-white resize-none" />
                  </div>
                </div>
                <div className="flex gap-2 mt-2">
                  <button onClick={() => handleAddAction(actionForm)} disabled={saving}
                    className="px-3 py-1 bg-blue-600 text-white text-xs rounded hover:bg-blue-700 disabled:opacity-50">
                    {saving ? '保存中' : '确认添加'}
                  </button>
                  <button onClick={() => { setShowActionForm(false); setActionForm(defaultActionForm); }}
                    className="px-3 py-1 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-xs rounded">
                    取消
                  </button>
                </div>
              </div>
            )}

            {/* 时间线列表 */}
            <div className="space-y-2">
              {actions.isError ? (
                <button onClick={() => actions.refetch()} className="m-link">操作记录加载失败，点击重试</button>
              ) : actions.isPending ? (
                <p role="status">正在加载操作记录…</p>
              ) : detailActions.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-4">暂无操作记录</p>
              ) : detailActions.map(action => (
                <div key={action.id} className="p-3 rounded bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 space-y-2">
                  {/* 第一行：操作类型 + 时间 */}
                  <div className="flex items-center gap-2">
                    <span className={`shrink-0 px-2 py-0.5 rounded text-xs font-bold ${
                      action.action_type === 'buy'
                        ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400'
                        : 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400'
                    }`}>
                      {action.action_type === 'buy' ? '买入' : '卖出'}
                    </span>
                    <span className="text-xs text-gray-500 dark:text-gray-400">{formatTime(action.action_time)}</span>
                  </div>
                  
                  {/* 第二行：价格数量 + 手续费 */}
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-gray-900 dark:text-white">{fmtNum(action.price)} × {action.quantity}股</span>
                    <span className="text-xs text-yellow-600 dark:text-yellow-400">费{fmtNum(action.fee)}</span>
                  </div>
                  
                  {/* 第三行：买卖逻辑（仅在有内容时显示） */}
                  {action.logic && (
                    <div className="text-xs text-gray-600 dark:text-gray-400 bg-white dark:bg-gray-800 p-2 rounded border border-gray-200 dark:border-gray-700">
                      {action.logic}
                    </div>
                  )}
                  
                  {/* 第四行：删除按钮 */}
                  <div className="flex justify-end">
                    <button onClick={() => handleDeleteAction(action.id)}
                      className="text-gray-300 hover:text-red-500 transition-colors" title="删除">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 提示信息 */}
      {saveMsg && (
        <div className={`px-4 py-2 rounded-lg text-sm ${saveMsg.ok
          ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-700'
          : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-700'
          }`}>
          {saveMsg.ok ? '✓ ' : '✗ '}{saveMsg.text}
        </div>
      )}

      {/* 表格 */}
      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow dark:border-gray-700 dark:bg-gray-800">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="可横向滚动的数据表格">
          <table className="w-full min-w-[1100px] whitespace-nowrap divide-y divide-gray-200 text-sm dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">股票名称</th>
                <th className="px-4 py-3 text-center text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">状态</th>
                <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">标签</th>
                <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">买入时间</th>
                <th className="px-4 py-3 text-right text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">买入价</th>
                <th className="px-4 py-3 text-right text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">持仓/总量</th>
                <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">买入逻辑</th>
                <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">卖出时间</th>
                <th className="px-4 py-3 text-right text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">卖出价</th>
                <th className="px-4 py-3 text-right text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">手续费</th>
                <th className="px-4 py-3 text-right text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">已实现净盈亏</th>
                <th className="w-20 px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-gray-800">
              {logs.length === 0 ? (
                <tr><td colSpan={12} className="py-12 text-center text-gray-400 dark:text-gray-500">暂无交易记录</td></tr>
              ) : logs.map((item) => {
                const displayProfit = item.net_profit;
                const profitColor = tone(displayProfit);
                return (
                  <tr key={item.id} className={`transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/50 ${detailId === item.id ? 'bg-yellow-50 dark:bg-yellow-900/10' : ''}`}>
                    <td className="px-4 py-4 text-sm text-gray-900 dark:text-white">
                      <span className="font-bold">{item.name || '-'}（{item.code}）</span>
                    </td>
                    <td className="px-4 py-4 text-center text-sm">
                      <span className={`px-2 py-0.5 rounded text-xs font-medium ${item.status === 'open'
                        ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300'
                        : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                        }`}>
                        {tradeStatus(item)}
                      </span>
                    </td>
                    <td className="px-4 py-4 text-sm">
                      <div className="flex flex-wrap gap-1">
                        {(item.tags || []).map(t => (
                          <span key={t.id} className="px-1.5 py-0.5 rounded text-xs text-white" style={{ backgroundColor: t.color }}>
                            {t.name}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-4 text-sm text-gray-500 dark:text-gray-400">{formatTime(item.buy_time)}</td>
                    <td className="px-4 py-4 text-right text-sm text-gray-900 dark:text-white font-medium">{item.buy_price?.toFixed(2)}</td>
                    <td className="px-4 py-4 text-right text-sm text-gray-500 dark:text-gray-400">
                      {item.holding_quantity ?? item.buy_quantity}/{item.buy_quantity}
                    </td>
                    <td className="px-4 py-4 text-sm text-gray-500 dark:text-gray-400 max-w-[120px] truncate" title={item.buy_logic || ''}>
                      {item.buy_logic || '-'}
                    </td>
                    <td className="px-4 py-4 text-sm text-gray-500 dark:text-gray-400">{formatTime(item.sell_time)}</td>
                    <td className="px-4 py-4 text-right text-sm text-gray-900 dark:text-white font-medium">
                      {item.sell_price != null ? item.sell_price.toFixed(2) : '-'}
                    </td>
                    <td className="px-4 py-4 text-right text-sm text-yellow-600 dark:text-yellow-400 font-medium">
                      {fmtNum(item.total_fee)}
                    </td>
                    <td className={`px-4 py-4 text-right text-sm font-bold ${profitColor}`}>
                      {displayProfit != null ? (
                        <>
                          {signedAmount(displayProfit)}
                          {item.profit_percent != null && (
                            <span className="ml-1 text-xs">({percent(item.profit_percent)})</span>
                          )}
                        </>
                      ) : '-'}
                    </td>
                    <td className="px-4 py-4 text-right text-sm">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => handleStartDetail(item)}
                          className="text-gray-400 hover:text-yellow-500 transition-colors p-1" title="详情/分批操作">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                          </svg>
                        </button>
                        <button onClick={() => handleDelete(item)}
                          className="text-gray-400 hover:text-red-500 transition-colors p-1" title="删除">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 分页控件 */}
        {total > 0 && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 bg-white dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700">

            {/* 桌面端：完整版 */}
            <div className="hidden sm:flex items-center justify-between w-full">
              <div className="text-sm text-gray-600 dark:text-gray-400">
                共 <span className="font-semibold">{total}</span> 条记录
              </div>
              <div className="flex items-center gap-2">
                {/* 每页显示数量 */}
                <select
                  value={perPage}
                  onChange={(e) => { setPerPage(Number(e.target.value)); changePage(1); }}
                  className="w-full sm:w-auto px-2 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                >
                  <option value={5}>5条/页</option>
                  <option value={10}>10条/页</option>
                  <option value={20}>20条/页</option>
                </select>

                {/* 分页按钮 */}
                <div className="flex items-center gap-1">
                <button
                  onClick={() => changePage(1)}
                  disabled={page === 1}
                  className="px-2 sm:px-3 py-1 text-xs sm:text-sm border border-gray-300 dark:border-gray-600 rounded disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300"
                >
                  <span className="hidden sm:inline">首页</span>
                  <span className="sm:hidden">首</span>
                </button>
                <button
                  onClick={() => changePage(page - 1)}
                  disabled={page === 1}
                  className="px-2 sm:px-3 py-1 text-xs sm:text-sm border border-gray-300 dark:border-gray-600 rounded disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300"
                >
                  <span className="hidden sm:inline">上一页</span>
                  <span className="sm:hidden">◀</span>
                </button>
                <span className="px-2 sm:px-3 py-1 text-xs sm:text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">
                  {page}/{Math.ceil(total / perPage)}
                </span>
                <button
                  onClick={() => changePage(page + 1)}
                  disabled={page >= Math.ceil(total / perPage)}
                  className="px-2 sm:px-3 py-1 text-xs sm:text-sm border border-gray-300 dark:border-gray-600 rounded disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300"
                >
                  <span className="hidden sm:inline">下一页</span>
                  <span className="sm:hidden">▶</span>
                </button>
                <button
                  onClick={() => changePage(Math.ceil(total / perPage))}
                  disabled={page >= Math.ceil(total / perPage)}
                  className="px-2 sm:px-3 py-1 text-xs sm:text-sm border border-gray-300 dark:border-gray-600 rounded disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300"
                >
                  <span className="hidden sm:inline">末页</span>
                  <span className="sm:hidden">末</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
